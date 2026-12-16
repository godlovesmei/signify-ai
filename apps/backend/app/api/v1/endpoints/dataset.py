"""Dataset routes, independent from translation/model dependencies."""
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Annotated, Literal
from uuid import UUID
from fastapi import APIRouter, Depends, File, Form, Header, Query, Request, UploadFile
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.security import HTTPBearer
from pydantic import ValidationError
from app.schemas.dataset import (
    ContributionInput, ContributionProposedLabelUpdateInput, ContributionReviewInput, DatasetExportCreateInput,
    DirectUploadInput, DirectUploadCompleteInput,
)
from app.services.dataset_errors import DatasetError
from app.services.dataset_service import public_row
from app.services.dataset_sequence import prepare_sequence

EXPORT_PUBLIC_FIELDS = (
    "id", "requested_by", "processing_state", "manifest_version", "item_count",
    "total_source_bytes", "total_preprocessed_bytes", "archive_size_bytes", "archive_sha256",
    "purge_raw_on_verify", "raw_purge_completed_count", "raw_purge_failed_count",
    "error_message", "created_at", "verified_at", "completed_at",
)


def _public_export(row: dict) -> dict:
    return {key: row.get(key) for key in EXPORT_PUBLIC_FIELDS}


def _target_days(request: Request) -> int:
    return int(request.app.state.dataset_gateway.settings.review_target_days)


def _wake_worker(request: Request):
    worker = getattr(request.app.state, "dataset_worker", None)
    if worker is not None:
        worker.notify()

def require_verified_actor(request: Request, _credentials=Depends(HTTPBearer(auto_error=False))):
    # Documents Bearer auth and fails closed if the router is mounted without its gate.
    if getattr(request.state, "dataset_actor", None) is None:
        raise DatasetError(401, "authentication_required", "Token pengguna yang valid wajib disertakan.")


router = APIRouter(tags=["dataset"], dependencies=[Depends(require_verified_actor)])


def require_curator(request: Request):
    gateway = request.app.state.dataset_gateway
    access = gateway.access(request.state.dataset_actor.token)
    if not access["is_curator"]:
        raise DatasetError(403, "operation_forbidden", "Akses kurasi tidak diizinkan.")
    if not gateway.settings.review_workflow_ready:
        raise DatasetError(503, "review_unavailable", "Alur peninjauan kurator sedang dinonaktifkan.")


@router.get("/api/v1/dataset/access")
def dataset_access(request: Request):
    return request.app.state.dataset_gateway.access(request.state.dataset_actor.token)


@router.get("/api/v1/dataset/review-info")
def review_info(request: Request):
    gateway = request.app.state.dataset_gateway
    access = gateway.access(request.state.dataset_actor.token)
    ready = gateway.settings.review_workflow_ready and access["review_available"]
    days = gateway.policy(request.state.dataset_actor.token).review_target_days if ready else None
    return {"available": ready, "target_days": days, "target_business_days": days,
            "can_review": ready and access["is_curator"]}


@router.get("/api/v1/dataset/review-summary", dependencies=[Depends(require_curator)])
def review_summary(request: Request):
    return request.app.state.dataset_gateway.review_summary(request.state.dataset_actor.token)


@router.get("/api/v1/dataset/review-sla-summary", dependencies=[Depends(require_curator)])
def review_sla_summary(request: Request):
    return request.app.state.dataset_gateway.review_sla_summary(request.state.dataset_actor.token)


@router.get("/api/v1/dataset/review-queue", dependencies=[Depends(require_curator)])
def review_queue(request: Request, limit: Annotated[int, Query(ge=1, le=100)] = 10,
                 offset: Annotated[int, Query(ge=0)] = 0, q: Annotated[str, Query(max_length=160)] = "",
                 status: Literal['PENDING', 'APPROVED', 'REJECTED', 'ALL'] = 'PENDING'):
    rows, total = request.app.state.dataset_gateway.review_queue(request.state.dataset_actor.token, limit, offset, q.strip(), status)
    days = _target_days(request)
    return {"items": [public_row(row, review_target_days=days) for row in rows[:limit]], "total": total,
            "next_offset": offset + limit if len(rows) > limit else None}


@router.post("/api/v1/dataset/reviews/{contribution_id}", dependencies=[Depends(require_curator)])
def review_contribution(request: Request, contribution_id: UUID, review: ContributionReviewInput):
    # The existing atomic RPC checks the current database curator role again,
    # saves the mandatory reason, updates status/revision, enqueues preprocessing on APPROVED, and creates the notice.
    result = request.app.state.dataset_gateway.review(contribution_id, request.state.dataset_actor.token, review)
    if review.decision == "APPROVED":
        _wake_worker(request)
    return result


@router.get("/api/v1/dataset/preprocessing/summary", dependencies=[Depends(require_curator)])
def preprocessing_summary(request: Request):
    return request.app.state.dataset_gateway.preprocessing_summary(request.state.dataset_actor.token)


@router.get("/api/v1/dataset/preprocessing", dependencies=[Depends(require_curator)])
def list_preprocessing(
    request: Request,
    limit: Annotated[int, Query(ge=1, le=100)] = 10,
    offset: Annotated[int, Query(ge=0)] = 0,
    q: Annotated[str, Query(max_length=160)] = "",
    status: Literal["QUEUED", "PROCESSING", "READY", "FAILED"] | None = None,
    retention: Literal["RETAINED", "PURGE_PENDING", "PURGED"] | None = None,
):
    rows, total = request.app.state.dataset_gateway.preprocessing_list(
        request.state.dataset_actor.token, limit, offset, status=status, retention=retention, search=q.strip(),
    )
    days = _target_days(request)
    return {
        "items": [public_row(row, review_target_days=days) for row in rows[:limit]],
        "total": total,
        "next_offset": offset + limit if len(rows) > limit else None,
    }


@router.post("/api/v1/dataset/preprocessing/{contribution_id}/retry", dependencies=[Depends(require_curator)])
def retry_preprocessing(request: Request, contribution_id: UUID):
    result = request.app.state.dataset_gateway.retry_preprocessing(contribution_id, request.state.dataset_actor.token)
    _wake_worker(request)
    return result


@router.post("/api/v1/dataset-exports", status_code=201, dependencies=[Depends(require_curator)])
def create_dataset_export(request: Request, payload: DatasetExportCreateInput):
    gateway = request.app.state.dataset_gateway
    if len(payload.contribution_ids) > gateway.settings.export_max_items:
        raise DatasetError(
            422,
            "invalid_export_request",
            f"Maksimal {gateway.settings.export_max_items} kontribusi per ekspor.",
            details={"max_items": gateway.settings.export_max_items},
        )
    created = gateway.create_export(
        request.state.dataset_actor.token, payload.contribution_ids, payload.purge_raw_on_verify,
    )
    _wake_worker(request)
    return created


@router.get("/api/v1/dataset-exports", dependencies=[Depends(require_curator)])
def list_dataset_exports(
    request: Request,
    limit: Annotated[int, Query(ge=1, le=100)] = 10,
    offset: Annotated[int, Query(ge=0)] = 0,
    sort: Literal["desc", "asc"] = "desc",
    date_from: Annotated[str | None, Query(pattern=r"^\d{4}-\d{2}-\d{2}$")] = None,
    date_to: Annotated[str | None, Query(pattern=r"^\d{4}-\d{2}-\d{2}$")] = None,
    tz_offset_minutes: Annotated[int, Query(ge=-840, le=840)] = 0,
):
    rows, total = request.app.state.dataset_gateway.list_exports(
        request.state.dataset_actor.token,
        limit,
        offset,
        sort=sort,
        date_from=date_from,
        date_to=date_to,
        tz_offset_minutes=tz_offset_minutes,
    )
    return {
        "items": [_public_export(row) for row in rows[:limit]],
        "total": total,
        "next_offset": offset + limit if len(rows) > limit else None,
    }


@router.get("/api/v1/dataset-exports/{export_id}", dependencies=[Depends(require_curator)])
def dataset_export_detail(request: Request, export_id: UUID):
    token = request.state.dataset_actor.token
    row = request.app.state.dataset_gateway.get_export(export_id, token)
    if row is None:
        raise DatasetError(404, "export_not_found", "Arsip ekspor tidak ditemukan.")
    items = request.app.state.dataset_gateway.export_items(export_id, token)
    return {**_public_export(row), "items": items}


@router.get("/api/v1/dataset-exports/{export_id}/download", dependencies=[Depends(require_curator)])
def download_dataset_export(request: Request, export_id: UUID):
    token = request.state.dataset_actor.token
    gateway = request.app.state.dataset_gateway
    row = gateway.get_export(export_id, token)
    if row is None:
        raise DatasetError(404, "export_not_found", "Arsip ekspor tidak ditemukan.")
    upstream = gateway.open_export_archive_stream(row, token)
    filename = f"signify-dataset-export-{str(export_id)[:8]}.zip"

    def stream_chunks():
        try:
            for chunk in upstream.iter_bytes(65536):
                yield chunk
        finally:
            upstream.close()

    return StreamingResponse(
        stream_chunks(),
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/api/v1/dataset/labels")
def active_labels(request: Request):
    actor = request.state.dataset_actor
    return {"items": request.app.state.dataset_gateway.labels(actor.token)}


@router.get("/api/v1/dataset/video-policy")
def active_policy(request: Request):
    actor = request.state.dataset_actor
    return request.app.state.dataset_gateway.policy(actor.token).model_dump(mode="json")


@router.post("/api/v1/contribution-uploads")
def prepare_direct_upload(request: Request, data: DirectUploadInput,
                          idempotency_key: Annotated[str, Header(alias="Idempotency-Key")]):
    gateway = request.app.state.dataset_gateway
    actor = request.state.dataset_actor
    result = request.app.state.dataset_direct_upload.prepare(actor, data, gateway.policy(actor.token), idempotency_key)
    if "contribution" in result:
        result["contribution"] = public_row(result["contribution"], review_target_days=_target_days(request))
    return JSONResponse(result, headers={"Cache-Control": "private, no-store"})


@router.post("/api/v1/contribution-uploads/complete")
def complete_direct_upload(request: Request, data: DirectUploadCompleteInput):
    gateway = request.app.state.dataset_gateway
    actor = request.state.dataset_actor
    row, replayed = request.app.state.dataset_direct_upload.complete(actor, data.receipt, gateway.policy(actor.token))
    return JSONResponse({"contribution": public_row(row, review_target_days=_target_days(request)), "replayed": replayed},
                        status_code=200 if replayed else 201, headers={"Cache-Control": "private, no-store"})


@router.post("/api/v1/contributions", status_code=201)
def upload_contribution(request: Request, file: Annotated[UploadFile, File()],
                        metadata: Annotated[str, Form()],
                        idempotency_key: Annotated[str, Header(alias="Idempotency-Key")]):
    try:
        if request.app.state.dataset_gateway.settings.execution_mode == "serverless":
            raise DatasetError(409, "direct_upload_required", "Gunakan alur unggah langsung ke penyimpanan privat.")
        if len(metadata) > 4096:
            raise DatasetError(422, "metadata_too_large", "Metadata terlalu panjang.")
        try:
            parsed = ContributionInput.model_validate_json(metadata)
        except ValidationError:
            raise DatasetError(422, "invalid_metadata", "Label dan persetujuan penggunaan data wajib lengkap.") from None
        policy = request.state.dataset_policy
        if file.size is not None and file.size > policy.max_size_bytes:
            raise DatasetError(413, "video_too_large", "Ukuran video melebihi policy aktif.",
                               details={"size_bytes": file.size, "max_size_bytes": policy.max_size_bytes})
        row, replayed = request.app.state.dataset_service.upload(
            request.state.dataset_actor, file.file, parsed, request.state.dataset_policy, idempotency_key)
        return JSONResponse({"contribution": public_row(row, review_target_days=_target_days(request)), "replayed": replayed},
                            status_code=200 if replayed else 201)
    finally:
        file.file.close()


@router.get("/api/v1/contributions")
def list_contributions(request: Request, limit: Annotated[int, Query(ge=1, le=100)] = 10,
                       offset: Annotated[int, Query(ge=0)] = 0,
                       status: Literal["PENDING", "APPROVED", "REJECTED"] | None = None,
                       q: Annotated[str, Query(max_length=160)] = "",
                       sort: Literal["desc", "asc"] = "desc",
                       date_from: Annotated[str | None, Query(pattern=r"^\d{4}-\d{2}-\d{2}$")] = None,
                       date_to: Annotated[str | None, Query(pattern=r"^\d{4}-\d{2}-\d{2}$")] = None,
                       tz_offset_minutes: Annotated[int, Query(ge=-840, le=840)] = 0):
    actor = request.state.dataset_actor
    rows, total = request.app.state.dataset_gateway.list_rows(
        actor.id, actor.token, limit, offset,
        status=status, search=q.strip(), sort=sort,
        date_from=date_from, date_to=date_to, tz_offset_minutes=tz_offset_minutes,
    )
    days = _target_days(request)
    return {"items": [public_row(r, review_target_days=days) for r in rows[:limit]], "total": total,
            "next_offset": offset + limit if len(rows) > limit else None}


@router.get("/api/v1/contributions/summary")
def contribution_summary(request: Request):
    actor = request.state.dataset_actor
    return request.app.state.dataset_gateway.summary(actor.id, actor.token)


@router.get("/api/v1/contributions/{contribution_id}")
def contribution_detail(request: Request, contribution_id: UUID):
    actor = request.state.dataset_actor
    row = request.app.state.dataset_gateway.row(contribution_id, actor.id, actor.token)
    if row is None:
        raise DatasetError(404, "contribution_not_found", "Kontribusi tidak ditemukan.")
    return public_row(row, review_target_days=_target_days(request))


@router.post("/api/v1/contributions/{contribution_id}/proposed-label")
def update_proposed_label(request: Request, contribution_id: UUID, payload: ContributionProposedLabelUpdateInput):
    actor = request.state.dataset_actor
    return request.app.state.dataset_gateway.update_proposed_label(contribution_id, actor.token, payload)


@router.post("/api/v1/contributions/{contribution_id}/video-access")
def video_access(request: Request, contribution_id: UUID):
    actor = request.state.dataset_actor
    # Caller JWT + existing RLS authorize the owner or an explicitly assigned curator.
    row = request.app.state.dataset_gateway.row(contribution_id, actor.id, actor.token, owner_only=False)
    if row is None:
        raise DatasetError(404, "contribution_not_found", "Kontribusi tidak ditemukan.")
    return request.app.state.dataset_gateway.video_access(row, actor.token)


def preview_directory(request: Request):
    root = request.app.state.dataset_gateway.settings.work_dir
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    with TemporaryDirectory(dir=root) as directory:
        yield Path(directory)


@router.get("/api/v1/contributions/{contribution_id}/sequence")
def sequence_preview(request: Request, contribution_id: UUID, directory: Path = Depends(preview_directory)):
    actor = request.state.dataset_actor
    gateway = request.app.state.dataset_gateway
    row = gateway.row(contribution_id, actor.id, actor.token, owner_only=False)
    if (not row or row.get("id") != str(contribution_id)
            or (row.get("user_id") != str(actor.id) and not gateway.access(actor.token)["is_curator"])):
        raise DatasetError(404, "contribution_not_found", "Kontribusi tidak ditemukan.")
    slots = request.app.state.dataset_service.playback_slots
    if not slots.acquire(blocking=False):
        raise DatasetError(429, "playback_capacity", "Pemutar sedang sibuk. Coba lagi.", True)
    try:
        sequence = prepare_sequence(gateway, row, directory)
    finally:
        slots.release()

    def chunks():
        with sequence.open("rb") as source:
            while chunk := source.read(65536):
                yield chunk

    return StreamingResponse(chunks(), media_type="application/octet-stream",
                             headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


@router.get("/api/v1/contributions/{contribution_id}/video")
def video_playback(request: Request, contribution_id: UUID, compat: bool = Query(default=False)):
    actor = request.state.dataset_actor
    row = request.app.state.dataset_gateway.row(contribution_id, actor.id, actor.token, owner_only=False)
    if row is None:
        raise DatasetError(404, "contribution_not_found", "Kontribusi tidak ditemukan.")
    content, mime = request.app.state.dataset_service.playback(row, actor.token, compat=compat)
    return StreamingResponse((content[start:start + 65536] for start in range(0, len(content), 65536)),
                             media_type=mime, headers={"Cache-Control": "private, no-store",
                                                       "X-Content-Type-Options": "nosniff"})
