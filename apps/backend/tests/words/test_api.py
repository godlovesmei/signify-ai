import asyncio
import time
from uuid import uuid4
import httpx
import jwt
import pytest
from app.config.word_settings import WordSettings
from app.words.events import SQLiteEvents
from app.services.dataset_errors import DatasetError
from word_main import create_app
from helpers import payload

UID, OTHER = uuid4(), uuid4()
SECRET = "synthetic-word-test-secret-minimum-thirty-two-bytes"


def token(uid=UID, **updates):
    claims = {"sub": str(uid), "role": "authenticated", "aud": "authenticated",
              "iss": "http://127.0.0.1:55431/auth/v1", "exp": int(time.time()) + 300}
    claims.update(updates)
    return jwt.encode(claims, SECRET, algorithm="HS256")


class FakeRuntime:
    def __init__(self):
        self.metadata = {"model_version": "test-v1", "artifact_hash": "f" * 64}
        self.calls, self.failure, self.delay = 0, False, 0.

    def load(self):
        pass

    def config(self):
        return {"ready": True, "model_version": "test-v1"}

    def predict(self, sequence):
        self.calls += 1
        if self.delay:
            time.sleep(self.delay)
        if self.failure:
            raise RuntimeError("synthetic failure; must not appear in public response")
        return {"attempt_id": str(sequence.attempt_id), "model_version": "test-v1",
                "decision": "RECOGNIZED", "label": "Terima Kasih", "confidence": .95}


def make_app(tmp_path, **settings_updates):
    settings = WordSettings(_env_file=None, anon_key="synthetic-public", service_role_key="synthetic-service",
                            jwt_hs256_secret=SECRET, sqlite_path=tmp_path / "events.sqlite", **settings_updates)
    runtime = FakeRuntime()

    def upstream(request):
        assert request.url.host == "127.0.0.1"
        assert request.url.path == "/auth/v1/user"
        claims = jwt.decode(request.headers["Authorization"][7:], SECRET, algorithms=["HS256"], audience="authenticated")
        return httpx.Response(200, json={"id": claims["sub"]})

    return create_app(settings, httpx.MockTransport(upstream), runtime=runtime), runtime


async def exercise(app, callback):
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            await callback(client)


def test_api_requires_verified_auth_before_body_parse(tmp_path):
    app, runtime = make_app(tmp_path)

    async def scenario(client):
        for path, method in [("config", "GET"), ("predict", "POST"), ("events", "GET")]:
            response = await client.request(method, "/api/v1/words/" + path, content=b"malformed")
            assert response.status_code == 401
        response = await client.post("/api/v1/words/predict", headers={"Authorization": "Bearer " + token(exp=1)}, json=payload())
        assert response.status_code == 401
        assert runtime.calls == 0

    asyncio.run(exercise(app, scenario))


def test_final_prediction_retry_history_and_owner_isolation(tmp_path):
    app, runtime = make_app(tmp_path)

    async def scenario(client):
        headers = {"Authorization": "Bearer " + token()}
        body = payload()
        first = await client.post("/api/v1/words/predict", headers=headers, json=body)
        assert first.status_code == 200
        repeat = await client.post("/api/v1/words/predict", headers=headers, json=body)
        assert repeat.status_code == 200 and repeat.json()["replayed"] is True
        assert first.json()["event_id"] == repeat.json()["event_id"]
        assert first.json()["label"] == "Terima Kasih" and runtime.calls == 1
        mine = await client.get("/api/v1/words/events", headers=headers)
        assert len(mine.json()["items"]) == 1
        other = await client.get("/api/v1/words/events", headers={"Authorization": "Bearer " + token(OTHER)})
        assert other.json()["items"] == []
        body["landmarks"][0][0][0] += .01
        conflict = await client.post("/api/v1/words/predict", headers=headers, json=body)
        assert conflict.status_code == 409 and runtime.calls == 1

    asyncio.run(exercise(app, scenario))


@pytest.mark.parametrize("problem", ["shape", "timestamp", "nan", "version_field_extra", "not_final", "oversize"])
def test_bad_sequence_never_reaches_model_or_history(tmp_path, problem):
    app, runtime = make_app(tmp_path)

    async def scenario(client):
        body = payload()
        if problem == "shape": body["landmarks"][0].pop()
        if problem == "timestamp": body["timestamps_ms"][2] = 0
        if problem == "nan": body["landmarks"][0][0][0] = "NaN"
        if problem == "version_field_extra": body["user_id"] = str(OTHER)
        if problem == "not_final": body["final"] = False
        headers = {"Authorization": "Bearer " + token()}
        if problem == "oversize":
            response = await client.post("/api/v1/words/predict", headers=headers, content=b"x" * 524289)
            assert response.status_code == 413
        else:
            response = await client.post("/api/v1/words/predict", headers=headers, json=body)
            assert response.status_code == 422
        assert runtime.calls == 0
        assert (await client.get("/api/v1/words/events", headers=headers)).json()["items"] == []

    asyncio.run(exercise(app, scenario))


def test_timeout_and_model_failure_do_not_create_successful_events(tmp_path):
    app, runtime = make_app(tmp_path, inference_timeout_seconds=.01)

    async def scenario(client):
        headers = {"Authorization": "Bearer " + token()}
        runtime.delay = .05
        response = await client.post("/api/v1/words/predict", headers=headers, json=payload())
        assert response.status_code == 504
        assert response.headers.get("retry-after") == "1"
        await asyncio.sleep(.06)
        runtime.delay, runtime.failure = 0., True
        response = await client.post("/api/v1/words/predict", headers=headers, json=payload())
        assert response.status_code == 503
        assert response.headers.get("retry-after") == "1"
        assert "synthetic failure" not in response.text
        assert (await client.get("/api/v1/words/events", headers=headers)).json()["items"] == []

    asyncio.run(exercise(app, scenario))


def test_cors_and_openapi_contract(tmp_path):
    app, _ = make_app(tmp_path)

    async def scenario(client):
        response = await client.options("/api/v1/words/predict", headers={"Origin": "https://untrusted.example",
            "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type"})
        assert response.status_code == 400 and "access-control-allow-origin" not in response.headers
        schema = (await client.get("/openapi.json")).json()
        assert schema["paths"]["/api/v1/words/predict"]["post"]["security"]
        assert (await client.get("/ready")).status_code == 200

    asyncio.run(exercise(app, scenario))
