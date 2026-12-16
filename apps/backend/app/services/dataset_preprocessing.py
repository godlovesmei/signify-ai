"""Streaming FFmpeg + stdlib Python post-approval preprocessing (<=512 MiB safe)."""
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import json
import logging
from pathlib import Path
import tarfile
import tempfile
from uuid import UUID
from app.services.dataset_errors import DatasetError
from app.services.dataset_gateway import PREPROCESSED_BUCKET

logger = logging.getLogger(__name__)
CHUNK_BYTES = 65536


@dataclass(frozen=True)
class PreprocessResult:
    bundle_path: Path
    artifact_object_path: str
    artifact_sha256: str
    artifact_size_bytes: int
    frame_count: int
    target_fps: float
    output_width: int
    output_height: int
    frame_format: str
    frames_json_sha256: str


def sha256_file(path: Path) -> tuple[str, int]:
    digest = hashlib.sha256()
    total = 0
    with path.open("rb") as handle:
        while chunk := handle.read(CHUNK_BYTES):
            total += len(chunk)
            digest.update(chunk)
    return digest.hexdigest(), total


def is_valid_jpeg_file(path: Path) -> bool:
    size = path.stat().st_size
    if size < 4:
        return False
    with path.open("rb") as handle:
        start = handle.read(2)
        handle.seek(size - 2)
        end = handle.read(2)
    return start == b"\xff\xd8" and end == b"\xff\xd9"


def verify_preprocessed_bundle(bundle_path: Path, expected_frames_json_sha256: str | None = None) -> dict:
    """Re-read a preprocessed .tar.gz bundle in streaming mode and verify every hash."""
    if not bundle_path.is_file() or bundle_path.stat().st_size == 0:
        raise DatasetError(422, "preprocess_bundle_empty", "Bundel hasil preprocessing kosong.")
    frames_doc = None
    actual_members: dict[str, tuple[str, int]] = {}
    try:
        with tarfile.open(bundle_path, "r:gz") as archive:
            for member in archive:
                if not member.isfile():
                    continue
                name = member.name.lstrip("./")
                if ".." in Path(name).parts or name.startswith("/"):
                    raise DatasetError(422, "preprocess_bundle_unsafe_path", "Path di dalam bundel tidak valid.")
                reader = archive.extractfile(member)
                if reader is None:
                    raise DatasetError(422, "preprocess_bundle_unreadable", "Isi bundel preprocessing tidak dapat dibaca.")
                digest = hashlib.sha256()
                size = 0
                if name == "frames.json":
                    chunks = []
                    while block := reader.read(CHUNK_BYTES):
                        size += len(block)
                        if size > 2 * 1024 * 1024:
                            raise DatasetError(422, "preprocess_metadata_too_large", "Metadata frames.json terlalu besar.")
                        digest.update(block)
                        chunks.append(block)
                    if expected_frames_json_sha256 and digest.hexdigest() != expected_frames_json_sha256:
                        raise DatasetError(422, "preprocess_json_checksum_mismatch", "Checksum frames.json tidak cocok.")
                    frames_doc = json.loads(b"".join(chunks).decode("utf-8"))
                elif name.startswith("frames/") and name.endswith(".jpg"):
                    while block := reader.read(CHUNK_BYTES):
                        size += len(block)
                        digest.update(block)
                    actual_members[name] = (digest.hexdigest(), size)
                else:
                    raise DatasetError(422, "preprocess_unexpected_member", "Bundel memuat berkas tidak dikenali.")
    except DatasetError:
        raise
    except (tarfile.TarError, OSError, UnicodeDecodeError, ValueError) as exc:
        raise DatasetError(422, "preprocess_bundle_corrupt", "Bundel hasil preprocessing rusak atau tidak lengkap.") from exc

    if not isinstance(frames_doc, dict) or not isinstance(frames_doc.get("frames"), list) or not frames_doc["frames"]:
        raise DatasetError(422, "preprocess_json_invalid", "Struktur frames.json tidak lengkap.")
    expected_frames = frames_doc["frames"]
    if len(actual_members) != len(expected_frames):
        raise DatasetError(422, "preprocess_frame_count_mismatch", "Jumlah frame pada bundel tidak sesuai frames.json.")
    for entry in expected_frames:
        path = entry.get("path")
        expected_hash = entry.get("sha256")
        expected_size = entry.get("size_bytes")
        actual = actual_members.get(path)
        if actual is None or actual[0] != expected_hash or actual[1] != expected_size:
            raise DatasetError(422, "preprocess_frame_checksum_mismatch", "Checksum frame di dalam bundel tidak cocok.")
    return frames_doc


class DatasetPreprocessor:
    def __init__(self, gateway, inspector, drive_archiver=None):
        self.gateway = gateway
        self.inspector = inspector
        self.drive_archiver = drive_archiver
        self.settings = gateway.settings

    def _archive_raw_if_enabled(self, source: Path, job: dict) -> None:
        """Best-effort early backup to Google Drive while the verified raw file is already on local scratch disk."""
        if self.drive_archiver is None or not self.drive_archiver.is_configured:
            return
        cid = str(job["contribution_id"])
        if self.drive_archiver.is_partially_configured:
            logger.warning("dataset_drive_archive_incomplete contribution_id=%s", cid)
            return
        try:
            self.drive_archiver.archive_raw_video(
                source_path=source,
                contribution_id=cid,
                source_sha256=str(job["source_sha256"]),
                size_bytes=int(job["size_bytes"]),
                mime_type=job.get("mime_type"),
                container=job.get("container"),
                label_code=job.get("final_label_code"),
                signer_pseudonym=job.get("signer_pseudonym"),
            )
        except DatasetError as error:
            # Preprocessing continues; retention purge enforces a strict fail-closed backup check before deletion.
            logger.warning("dataset_drive_backup_during_preprocess_failed contribution_id=%s code=%s", cid, error.code)

    def preprocess_local_video(self, source: Path, job: dict, work_dir: Path) -> PreprocessResult:
        """Extract standardized JPEG frames, generate frames.json, package and verify .tar.gz."""
        cid = str(UUID(str(job["contribution_id"])))
        version = str(job.get("preprocess_version") or self.settings.preprocess_version)
        frames_dir = work_dir / "frames"
        self.inspector.extract_standardized_frames(source, frames_dir)

        frame_paths = sorted(frames_dir.glob("frame_*.jpg"))
        frame_count = len(frame_paths)
        if not (self.settings.preprocess_min_frames <= frame_count <= self.settings.preprocess_max_frames):
            raise DatasetError(
                422,
                "preprocess_frame_count_invalid",
                f"Jumlah frame hasil ekstraksi ({frame_count}) di luar batas yang diizinkan.",
            )

        first_info = self.inspector.inspect_frame(frame_paths[0])
        last_info = first_info if frame_count == 1 else self.inspector.inspect_frame(frame_paths[-1])
        width, height = first_info["width"], first_info["height"]
        if (last_info["width"], last_info["height"]) != (width, height):
            raise DatasetError(422, "preprocess_frame_dimensions_inconsistent", "Dimensi frame hasil preprocessing tidak seragam.")
        if min(width, height) > self.settings.preprocess_short_side_px or width % 2 or height % 2:
            raise DatasetError(422, "preprocess_frame_dimensions_invalid", "Resolusi frame hasil standarisasi tidak sesuai ketentuan.")

        target_fps = float(self.settings.preprocess_target_fps)
        frames_meta = []
        total_frames_bytes = 0
        for index, frame_path in enumerate(frame_paths):
            if not is_valid_jpeg_file(frame_path):
                raise DatasetError(422, "preprocess_frame_corrupt", "Ditemukan frame JPEG tidak valid setelah ekstraksi.")
            frame_hash, frame_size = sha256_file(frame_path)
            total_frames_bytes += frame_size
            frames_meta.append({
                "index": index,
                "timestamp_ms": round(index * 1000.0 / target_fps, 2),
                "path": "frames/" + frame_path.name,
                "width": width,
                "height": height,
                "size_bytes": frame_size,
                "sha256": frame_hash,
            })

        server_metrics = job.get("server_media_metrics") if isinstance(job.get("server_media_metrics"), dict) else {}
        client_metrics = job.get("client_assessment_metrics") if isinstance(job.get("client_assessment_metrics"), dict) else None
        has_assessment = any(
            job.get(key) is not None
            for key in (
                "assessment_schema_version", "frame_count", "frame_orientation",
                "server_media_metrics", "client_assessment_status", "recording_session_id",
            )
        )
        assessment_block = None
        if has_assessment:
            assessment_block = {
                "schema_version": job.get("assessment_schema_version") or "dataset.assessment.v1",
                "recording_session_id": job.get("recording_session_id"),
                "server_media": {
                    "frame_count": job.get("frame_count"),
                    "frame_orientation": job.get("frame_orientation"),
                    "frame_drop_ratio": server_metrics.get("frame_drop_ratio"),
                    "pts_jitter_ms": server_metrics.get("pts_jitter_ms"),
                    "bitrate_kbps": server_metrics.get("bitrate_kbps"),
                    "aspect_ratio": server_metrics.get("aspect_ratio"),
                    "unique_crc_ratio": server_metrics.get("unique_crc_ratio"),
                    "analyzer_version": server_metrics.get("analyzer_version"),
                },
                "client_advisory": {
                    "status": job.get("client_assessment_status"),
                    "distance_bucket": job.get("distance_bucket"),
                    "lighting_bucket": job.get("lighting_bucket"),
                    "orientation_bucket": job.get("orientation_bucket"),
                    "background_bucket": job.get("background_bucket"),
                    "device_category": job.get("device_category"),
                    "quality_tier": job.get("quality_tier"),
                    "hand_visibility_ratio": job.get("hand_visibility_ratio"),
                    "shoulder_visibility_ratio": job.get("shoulder_visibility_ratio"),
                    "metrics": client_metrics,
                },
            }

        frames_document = {
            "schema_version": version,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "contribution_id": cid,
            "review_id": str(job["review_id"]),
            "final_label": {
                "id": job.get("final_label_id"),
                "code": job.get("final_label_code"),
                "display_name": job.get("final_label_display_name"),
            },
            "signer_pseudonym": job.get("signer_pseudonym"),
            "source_video": {
                "source_sha256": job.get("source_sha256"),
                "size_bytes": job.get("size_bytes"),
                "duration_ms": job.get("duration_ms"),
                "width": job.get("width"),
                "height": job.get("height"),
                "fps": job.get("fps"),
                "mime_type": job.get("mime_type"),
                "container": job.get("container"),
                "codec": job.get("codec"),
            },
            "assessment": assessment_block,
            "preprocessing": {
                "version": version,
                "sampling_hz": self.settings.preprocess_target_fps,
                "target_short_side_px": self.settings.preprocess_short_side_px,
                "jpeg_qscale": self.settings.preprocess_jpeg_qscale,
                "frame_format": "jpeg",
                "output_width": width,
                "output_height": height,
                "frame_count": frame_count,
                "total_frames_bytes": total_frames_bytes,
                "strip_audio": True,
                "strip_metadata": True,
                "rotation_applied": True,
            },
            "frames": frames_meta,
            "landmarks": None,
            "extensions": {
                "landmarks_contract": "bisindo.xy49.v2",
                "landmarks_status": "not_extracted",
            },
        }

        frames_json_path = work_dir / "frames.json"
        frames_json_path.write_text(json.dumps(frames_document, ensure_ascii=False, indent=2, sort_keys=True), encoding="utf-8")
        frames_json_sha256, _ = sha256_file(frames_json_path)

        bundle_path = work_dir / "preprocessed.tar.gz"
        with tarfile.open(bundle_path, "w:gz", compresslevel=6) as archive:
            archive.add(frames_json_path, arcname="frames.json")
            for frame_path in frame_paths:
                archive.add(frame_path, arcname="frames/" + frame_path.name)
                # Free scratch disk immediately as each frame is packed.
                frame_path.unlink(missing_ok=True)

        artifact_sha256, artifact_size_bytes = sha256_file(bundle_path)
        if artifact_size_bytes <= 0 or artifact_size_bytes > self.settings.preprocess_max_artifact_bytes:
            raise DatasetError(422, "preprocess_artifact_too_large", "Ukuran bundel preprocessing melebihi batas maksimum.")

        verify_preprocessed_bundle(bundle_path, expected_frames_json_sha256=frames_json_sha256)

        # Content-addressed immutable key so re-preprocessing after a label edit
        # or retry never overwrites a CDN-cached storage object path.
        artifact_object_path = f"{cid}/{version}/{artifact_sha256[:16]}/preprocessed.tar.gz"
        return PreprocessResult(
            bundle_path=bundle_path,
            artifact_object_path=artifact_object_path,
            artifact_sha256=artifact_sha256,
            artifact_size_bytes=artifact_size_bytes,
            frame_count=frame_count,
            target_fps=target_fps,
            output_width=width,
            output_height=height,
            frame_format="jpeg",
            frames_json_sha256=frames_json_sha256,
        )

    def process_claimed_job(self, job: dict) -> bool:
        """Download raw source, preprocess, verify, upload artifact, and commit status."""
        cid = str(job["contribution_id"])
        lease_id = str(job["worker_lease_id"])
        self.settings.work_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        try:
            with tempfile.TemporaryDirectory(dir=self.settings.work_dir, prefix="prep-") as temp_dir_str:
                temp_dir = Path(temp_dir_str)
                source = temp_dir / "source.bin"
                self.gateway.download_raw_for_service(job, source)
                self._archive_raw_if_enabled(source, job)
                result = self.preprocess_local_video(source, job, temp_dir)
                source.unlink(missing_ok=True)
                self.gateway.upload_bucket_object(
                    PREPROCESSED_BUCKET,
                    result.artifact_object_path,
                    result.bundle_path,
                    "application/gzip",
                    upsert=True,
                )
                remote_digest = self.gateway.object_digest(
                    result.artifact_object_path,
                    self.settings.preprocess_max_artifact_bytes,
                    bucket=PREPROCESSED_BUCKET,
                    expected_digest=result.artifact_sha256,
                )
                if remote_digest != result.artifact_sha256:
                    logger.warning(
                        "dataset_preprocessing_digest_mismatch contribution_id=%s expected_prefix=%s actual_prefix=%s size=%s",
                        cid,
                        result.artifact_sha256[:12],
                        (remote_digest or "none")[:12],
                        result.artifact_size_bytes,
                    )
                    raise DatasetError(503, "preprocess_upload_integrity_mismatch", "Verifikasi checksum artefak preprocessing gagal.")
                committed = self.gateway.complete_preprocessing_job(
                    contribution_id=cid,
                    lease_id=lease_id,
                    preprocess_version=str(job.get("preprocess_version") or self.settings.preprocess_version),
                    artifact_object_path=result.artifact_object_path,
                    artifact_sha256=result.artifact_sha256,
                    artifact_size_bytes=result.artifact_size_bytes,
                    frame_count=result.frame_count,
                    target_fps=result.target_fps,
                    output_width=result.output_width,
                    output_height=result.output_height,
                    frame_format=result.frame_format,
                    frames_json_sha256=result.frames_json_sha256,
                )
                return bool(committed)
        except DatasetError as error:
            logger.warning("dataset_preprocessing_failed contribution_id=%s code=%s", cid, error.code)
            try:
                self.gateway.fail_preprocessing_job(cid, lease_id, error.code, error.message)
            except DatasetError:
                logger.warning("dataset_preprocessing_fail_commit_error contribution_id=%s", cid)
            return False
        except Exception:
            logger.exception("dataset_preprocessing_unexpected_error contribution_id=%s", cid)
            try:
                self.gateway.fail_preprocessing_job(
                    cid, lease_id, "preprocessing_internal_error",
                    "Terjadi kesalahan internal saat preprocessing video. Gunakan Retry untuk mencoba lagi.",
                )
            except DatasetError:
                logger.warning("dataset_preprocessing_fail_commit_error contribution_id=%s", cid)
            return False
