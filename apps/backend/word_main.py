"""Temporal word API. It never loads the legacy YOLO or MediaPipe extractor."""
import asyncio
from contextlib import asynccontextmanager
import logging
import sqlite3
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fastapi import FastAPI, Request, Query, Depends
from fastapi.security import HTTPBearer
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from app.config.word_settings import WordSettings
from app.schemas.words import WordSequence
from app.services.dataset_auth import DatasetAuth
from app.services.dataset_errors import DatasetError
from app.services.dataset_gateway import DatasetGateway
from app.words.contract import canonical_hash
from app.words.events import SQLiteEvents, SupabaseEvents, public_event
from app.words.runtime import WordRuntime

logger = logging.getLogger(__name__)
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)


def error_response(error):
    body = {"code": error.code, "message": error.message, "retryable": error.retryable}
    if getattr(error, "details", None) is not None:
        body["details"] = error.details
    headers = {}
    if error.status == 401:
        headers["WWW-Authenticate"] = "Bearer"
    elif error.retryable:
        headers["Retry-After"] = "1"
    return JSONResponse({"error": body}, status_code=error.status, headers=headers)


async def require_actor(request: Request, _credentials=Depends(HTTPBearer(auto_error=False))):
    if getattr(request.state, "word_actor", None) is None:
        raise DatasetError(401, "authentication_required", "Token pengguna wajib disertakan.")


class WordGate:
    """Authenticate before parsing/buffering a bounded prediction body."""
    def __init__(self, app, auth, maximum):
        self.app, self.auth, self.maximum = app, auth, maximum

    async def __call__(self, scope, receive, send):
        if (scope["type"] != "http" or not scope["path"].startswith("/api/v1/words")
                or scope["method"] == "OPTIONS"):
            return await self.app(scope, receive, send)
        try:
            headers = dict(scope["headers"])
            actor = await asyncio.to_thread(self.auth.authenticate, headers.get(b"authorization", b"").decode("latin1"))
            scope.setdefault("state", {})["word_actor"] = actor
            body = bytearray()
            if scope["method"] == "POST":
                length = headers.get(b"content-length")
                if length is not None:
                    try:
                        size = int(length)
                    except ValueError:
                        raise DatasetError(400, "invalid_content_length", "Ukuran request tidak valid.") from None
                    if size < 0:
                        raise DatasetError(400, "invalid_content_length", "Ukuran request tidak valid.")
                    if size > self.maximum:
                        raise DatasetError(413, "sequence_too_large", "Payload sekuens melebihi batas.")
                while True:
                    message = await receive()
                    if message["type"] == "http.disconnect":
                        return
                    body.extend(message.get("body", b""))
                    if len(body) > self.maximum:
                        raise DatasetError(413, "sequence_too_large", "Payload sekuens melebihi batas.")
                    if not message.get("more_body", False):
                        break
                delivered = False

                async def bounded_receive():
                    nonlocal delivered
                    if not delivered:
                        delivered = True
                        return {"type": "http.request", "body": bytes(body), "more_body": False}
                    return await receive()

                return await self.app(scope, bounded_receive, send)
            return await self.app(scope, receive, send)
        except DatasetError as error:
            await error_response(error)(scope, receive, send)


def create_app(settings=None, transport=None, runtime=None, events=None, auth=None):
    settings = settings or WordSettings()
    gateway = DatasetGateway(settings, transport)
    runtime = runtime or WordRuntime(settings)
    events = events or (SQLiteEvents(settings.sqlite_path) if settings.event_store == "sqlite" else SupabaseEvents(gateway))
    auth = auth or DatasetAuth(gateway)

    @asynccontextmanager
    async def lifespan(application):
        try:
            await asyncio.to_thread(runtime.load)
            if runtime.metadata:
                try:
                    await asyncio.to_thread(events.register_model, runtime.metadata)
                    application.state.event_store_ready = True
                except (DatasetError, OSError, sqlite3.Error) as error:
                    logger.error("Word event store is not ready: %s", type(error).__name__)
            yield
        finally:
            gateway.close()

    application = FastAPI(title="Signify AI - Temporal Words API", version="0.1.0", lifespan=lifespan)
    application.state.word_runtime = runtime
    application.state.word_events = events
    application.state.event_store_ready = False
    application.add_middleware(WordGate, auth=auth, maximum=settings.max_body_bytes)
    application.add_middleware(CORSMiddleware, allow_origins=settings.allowed_origins,
                               allow_methods=["GET", "POST", "OPTIONS"],
                               allow_headers=["Authorization", "Content-Type"], expose_headers=["Retry-After"])

    @application.exception_handler(DatasetError)
    async def expected_error(_request, error):
        return error_response(error)

    @application.exception_handler(RequestValidationError)
    async def validation_error(_request, error):
        return JSONResponse({"error": {"code": "invalid_sequence", "message": "Kontrak sekuens tidak valid.", "retryable": False},
                             "fields": [{"loc": list(e["loc"]), "type": e["type"]} for e in error.errors()]}, status_code=422)

    @application.exception_handler(sqlite3.Error)
    async def storage_error(_request, _error):
        return error_response(DatasetError(503, "event_store_unavailable", "Penyimpanan hasil belum tersedia.", True))

    @application.get("/health")
    async def health():
        return {"status": "ok", "service": "words", "model_ready": runtime.metadata is not None,
                "event_store_ready": application.state.event_store_ready}

    @application.get("/ready")
    async def ready():
        valid = bool(runtime.metadata and application.state.event_store_ready and settings.anon_key.get_secret_value())
        return JSONResponse({"ready": valid}, status_code=200 if valid else 503)

    @application.get("/api/v1/words/config", dependencies=[Depends(require_actor)])
    async def config():
        return {**runtime.config(), "event_store_ready": application.state.event_store_ready}

    @application.post("/api/v1/words/predict", dependencies=[Depends(require_actor)])
    async def predict(request: Request, sequence: WordSequence):
        actor = request.state.word_actor
        fingerprint = canonical_hash(sequence.model_dump(mode="json"))
        old = await asyncio.to_thread(events.get_attempt, actor, sequence.attempt_id, fingerprint)
        if old:
            return public_event(old, True)
        if not application.state.event_store_ready:
            raise DatasetError(503, "event_store_not_ready", "Penyimpanan hasil belum tersedia.", True)
        try:
            result = await asyncio.wait_for(asyncio.to_thread(runtime.predict, sequence),
                                            timeout=settings.inference_timeout_seconds)
        except asyncio.TimeoutError:
            raise DatasetError(504, "inference_timeout", "Layanan model melewati batas waktu.", True) from None
        except DatasetError:
            raise
        except Exception:
            logger.exception("Word inference failed")
            raise DatasetError(503, "inference_unavailable", "Layanan model belum tersedia.", True) from None
        row, replayed = await asyncio.to_thread(events.record, actor, sequence.attempt_id, fingerprint, result)
        return public_event(row, replayed)

    @application.get("/api/v1/words/events", dependencies=[Depends(require_actor)])
    async def history(request: Request, limit: int = Query(default=20, ge=1, le=100), offset: int = Query(default=0, ge=0)):
        rows = await asyncio.to_thread(events.list, request.state.word_actor, limit, offset)
        return {"items": [public_event(row) for row in rows[:limit]],
                "next_offset": offset + limit if len(rows) > limit else None}

    return application


app = create_app()
