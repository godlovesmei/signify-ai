"""7-day review SLA overdue indicator without automatic status mutation."""
from datetime import datetime, timedelta, timezone
from uuid import uuid4
import httpx
from fastapi.testclient import TestClient
from app.config.dataset_settings import DatasetSettings
from app.services.dataset_service import public_row
from dataset_main import create_app
from test_dataset_api import LABEL, SECRET, TECHNICAL, UID, FakeSupabase, token


def test_review_sla_marks_overdue_after_7_days_without_changing_pending_status():
    now = datetime(2026, 12, 15, 12, 0, 0, tzinfo=timezone.utc)
    within = public_row(
        {"id": str(uuid4()), "status": "PENDING", "created_at": (now - timedelta(days=6, hours=23)).isoformat()},
        review_target_days=7,
        now=now,
    )
    assert within["status"] == "PENDING"
    assert within["is_review_overdue"] is False
    assert within["review_overdue_days"] == 0
    assert within["review_due_at"] is not None

    overdue = public_row(
        {"id": str(uuid4()), "status": "PENDING", "created_at": (now - timedelta(days=9, hours=2)).isoformat()},
        review_target_days=7,
        now=now,
    )
    assert overdue["status"] == "PENDING"
    assert overdue["is_review_overdue"] is True
    assert overdue["review_overdue_days"] == 3

    approved_old = public_row(
        {"id": str(uuid4()), "status": "APPROVED", "created_at": (now - timedelta(days=14)).isoformat()},
        review_target_days=7,
        now=now,
    )
    assert approved_old["is_review_overdue"] is False
    assert approved_old["review_overdue_days"] == 0


def test_review_sla_summary_and_overdue_pending_can_still_be_approved_anytime(tmp_path):
    cid = str(uuid4())
    old_created = (datetime.now(timezone.utc) - timedelta(days=10)).isoformat()
    row = {
        "id": cid, "user_id": UID, "status": "PENDING", "revision": 1,
        "proposed_label_id": LABEL, "created_at": old_created, "updated_at": old_created, **TECHNICAL,
    }
    role_state = {"curator": True, "admin": False}
    upstream = FakeSupabase()

    def handle(request: httpx.Request):
        path = request.url.path
        if path == "/rest/v1/rpc/dataset_access_info":
            return httpx.Response(200, json={"is_admin": role_state["admin"], "is_curator": role_state["curator"], "review_available": True})
        if path == "/rest/v1/rpc/dataset_review_sla_summary":
            return httpx.Response(200, json={"target_days": 7, "overdue_pending": 3,
                                          "cutoff_at": (datetime.now(timezone.utc) - timedelta(days=7)).isoformat()})
        if path == "/rest/v1/dataset_contributions":
            if request.method == "HEAD":
                assert request.url.params["status"] == "eq.PENDING"
                assert request.url.params["created_at"].startswith("lt.")
                return httpx.Response(200, headers={"Content-Range": "*/3"})
            return httpx.Response(200, json=[row], headers={"Content-Range": "*/1"})
        if path == "/rest/v1/rpc/dataset_review_contribution":
            row["status"] = "APPROVED"
            row["revision"] = 2
            return httpx.Response(200, json={
                "contribution_id": cid, "review_id": str(uuid4()), "status": "APPROVED",
                "revision": 2, "preprocessing_status": "QUEUED",
            })
        return upstream(request)

    settings = DatasetSettings(
        _env_file=None, anon_key="synthetic-public", service_role_key="synthetic-service",
        jwt_hs256_secret=SECRET, work_dir=tmp_path,
    )
    headers = {"Authorization": "Bearer " + token()}
    with TestClient(create_app(settings, httpx.MockTransport(handle), start_worker=False)) as client:
        info = client.get("/api/v1/dataset/review-info", headers=headers)
        assert info.status_code == 200 and info.json()["target_business_days"] == 7

        sla = client.get("/api/v1/dataset/review-sla-summary", headers=headers)
        assert sla.status_code == 200
        assert sla.json()["target_days"] == 7
        assert sla.json()["overdue_pending"] == 3

        queue = client.get("/api/v1/dataset/review-queue", headers=headers)
        item = queue.json()["items"][0]
        assert item["status"] == "PENDING"
        assert item["is_review_overdue"] is True
        assert item["review_overdue_days"] >= 3

        # Curator can still approve an overdue PENDING contribution anytime.
        decision = client.post(
            f"/api/v1/dataset/reviews/{cid}", headers=headers,
            json={"expected_revision": 1, "decision": "APPROVED", "final_label_id": LABEL},
        )
        assert decision.status_code == 200
        assert decision.json()["status"] == "APPROVED"
        assert decision.json()["preprocessing_status"] == "QUEUED"

        # Non-curator (admin) cannot access curator SLA summary.
        role_state.update(curator=False, admin=True)
        assert client.get("/api/v1/dataset/review-sla-summary", headers=headers).status_code == 403
