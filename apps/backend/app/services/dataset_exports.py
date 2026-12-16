"""Streaming verified dataset export builder and post-export raw video retention purge."""
from collections import Counter
import csv
from datetime import datetime, timezone
import hashlib
import io
import json
import logging
from pathlib import Path
import re
import tarfile
import tempfile
from uuid import UUID
import zipfile
from app.services.dataset_errors import DatasetError
from app.services.dataset_gateway import BUCKET, EXPORT_BUCKET, PREPROCESSED_BUCKET
from app.services.dataset_preprocessing import CHUNK_BYTES, sha256_file

logger = logging.getLogger(__name__)
LABEL_CODE_RE = re.compile(r"^[a-z0-9]+(?:_[a-z0-9]+)*$")


def _safe_label_code(value: str | None) -> str:
    candidate = str(value or "").strip().lower()
    return candidate if LABEL_CODE_RE.fullmatch(candidate) else "unlabeled"


def _build_readme(export_id: str, manifest_version: str, summary: dict) -> str:
    return (
        f"# Signify AI Preprocessed Dataset Export ({export_id[:8]})\n\n"
        f"- **Manifest version:** `{manifest_version}`\n"
        f"- **Generated at (UTC):** `{summary['generated_at']}`\n"
        f"- **Total samples:** {summary['item_count']}\n"
        f"- **Total frames:** {summary['total_frames']}\n"
        f"- **Total raw source bytes:** {summary['total_source_bytes']}\n"
        f"- **Total preprocessed bytes:** {summary['total_preprocessed_bytes']}\n\n"
        "## Archive Layout\n\n"
        "- `manifest.csv`: Tabular sample index with labels, SHA-256 digests, dimensions, FPS, consent metadata, authoritative server technical metrics, and advisory recording-condition buckets.\n"
        "- `labels.json`: Canonical final labels included in this batch.\n"
        "- `export_summary.json`: Aggregate size, signer/session counts, condition distributions, and integrity metadata.\n"
        "- `samples/<label_code>/<contribution_id>/frames.json`: Per-sample frame timeline, assessment metadata, and checksums (with extensible `landmarks` field).\n"
        "- `samples/<label_code>/<contribution_id>/frames/frame_XXXX.jpg`: Standardized JPEG frames (audio/EXIF stripped, rotation applied).\n\n"
        "## Governance Notice\n\n"
        "Only curator-approved contributions with verified preprocessing artifacts are included. "
        "This export does not automatically retrain or deploy models.\n"
    )


def verify_export_archive(archive_path: Path, expected_item_count: int) -> tuple[str, int]:
    """Verify ZIP readability, CRC integrity, and required manifest entries."""
    if not archive_path.is_file() or archive_path.stat().st_size == 0:
        raise DatasetError(422, "export_archive_empty", "Arsip ekspor kosong.")
    try:
        with zipfile.ZipFile(archive_path, "r") as zf:
            corrupt = zf.testzip()
            if corrupt is not None:
                raise DatasetError(422, "export_archive_corrupt", "Pemeriksaan integritas ZIP menemukan berkas rusak.")
            names = set(zf.namelist())
            required = {"manifest.csv", "labels.json", "export_summary.json", "README.md"}
            if not required.issubset(names):
                raise DatasetError(422, "export_archive_incomplete", "Arsip ekspor tidak memiliki berkas manifest wajib.")
            with zf.open("manifest.csv", "r") as manifest_handle:
                reader = csv.DictReader(io.TextIOWrapper(manifest_handle, encoding="utf-8", newline=""))
                rows = list(reader)
            if len(rows) != expected_item_count:
                raise DatasetError(422, "export_manifest_mismatch", "Jumlah baris manifest tidak sesuai jumlah item ekspor.")
            for row in rows:
                if row["frames_json_path"] not in names:
                    raise DatasetError(422, "export_sample_missing", "Sampel frames.json tidak ditemukan di arsip.")
    except DatasetError:
        raise
    except (zipfile.BadZipFile, OSError, KeyError, UnicodeDecodeError, ValueError) as exc:
        raise DatasetError(422, "export_archive_invalid", "Arsip ekspor tidak dapat diverifikasi.") from exc
    return sha256_file(archive_path)


class DatasetExporter:
    def __init__(self, gateway, drive_archiver=None):
        self.gateway = gateway
        self.drive_archiver = drive_archiver
        self.settings = gateway.settings

    def _ensure_drive_backup_before_purge(self, *, cid: str, video_object_path: str, item_hint: dict | None = None) -> None:
        """Fail-closed Google Drive raw backup gate executed BEFORE any raw Supabase deletion."""
        if self.drive_archiver is None or not self.drive_archiver.is_configured:
            return
        if self.drive_archiver.is_partially_configured:
            raise DatasetError(
                503,
                "drive_archive_incomplete",
                "Konfigurasi Google Drive belum lengkap (periksa GOOGLE_DRIVE_FOLDER_ID); video mentah ditahan.",
            )

        hint = item_hint or {}
        meta_snapshot = hint.get("metadata_snapshot") if isinstance(hint.get("metadata_snapshot"), dict) else {}
        source_sha256 = hint.get("source_sha256")
        size_bytes = hint.get("size_bytes") or meta_snapshot.get("size_bytes")
        label_code = hint.get("label_code") or meta_snapshot.get("label_code")
        signer_pseudonym = hint.get("signer_pseudonym") or meta_snapshot.get("signer_pseudonym")
        mime_type = hint.get("mime_type")
        container = hint.get("container")
        video_bucket_id = hint.get("video_bucket_id") or BUCKET

        db_meta = None
        if not source_sha256 or not size_bytes:
            db_meta = self.gateway.raw_archive_metadata(cid)
            if not db_meta:
                raise DatasetError(503, "drive_archive_metadata_missing", "Metadata video mentah untuk arsip tidak ditemukan.")
            source_sha256 = source_sha256 or db_meta.get("source_sha256")
            size_bytes = size_bytes or db_meta.get("size_bytes")
            mime_type = mime_type or db_meta.get("mime_type")
            container = container or db_meta.get("container")
            signer_pseudonym = signer_pseudonym or db_meta.get("signer_pseudonym")
            video_bucket_id = db_meta.get("video_bucket_id") or video_bucket_id

        if not source_sha256 or not size_bytes:
            raise DatasetError(503, "drive_archive_metadata_missing", "Checksum atau ukuran video mentah tidak tersedia.")

        # Fast path: already archived and SHA-256 verified during preprocessing.
        existing = self.drive_archiver.find_archived_video(
            cid,
            expected_sha256=str(source_sha256),
            expected_size=int(size_bytes),
        )
        if existing is not None:
            return

        # Catch-up path: download raw source from Supabase, stream-upload to Drive, verify SHA-256.
        if not mime_type and db_meta is None:
            db_meta = self.gateway.raw_archive_metadata(cid) or {}
            mime_type = mime_type or db_meta.get("mime_type")
            container = container or db_meta.get("container")
            signer_pseudonym = signer_pseudonym or db_meta.get("signer_pseudonym")
            video_bucket_id = db_meta.get("video_bucket_id") or video_bucket_id

        self.settings.work_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        with tempfile.TemporaryDirectory(dir=self.settings.work_dir, prefix="drive-archive-") as temp_dir_str:
            source = Path(temp_dir_str) / "source.bin"
            self.gateway.download_raw_for_service(
                {
                    "video_bucket_id": video_bucket_id,
                    "video_object_path": video_object_path,
                    "size_bytes": int(size_bytes),
                    "source_sha256": str(source_sha256),
                },
                source,
            )
            self.drive_archiver.archive_raw_video(
                source_path=source,
                contribution_id=cid,
                source_sha256=str(source_sha256),
                size_bytes=int(size_bytes),
                mime_type=mime_type,
                container=container,
                label_code=label_code,
                signer_pseudonym=signer_pseudonym,
            )

    def _pack_single_item(self, item: dict, zf: zipfile.ZipFile, temp_dir: Path) -> tuple[dict, dict, int, int, int]:
        """Download one preprocessed bundle, verify hashes, and stream into the export ZIP."""
        cid = str(UUID(str(item["contribution_id"])))
        meta = item.get("metadata_snapshot") or {}
        label_code = _safe_label_code(meta.get("label_code"))
        label_name = str(meta.get("label_display_name") or label_code)
        sample_root = f"samples/{label_code}/{cid}"
        bundle_path = temp_dir / "item.tar.gz"
        try:
            self.gateway.download_bucket_object(
                PREPROCESSED_BUCKET,
                item["artifact_object_path"],
                bundle_path,
                max_bytes=self.settings.preprocess_max_artifact_bytes,
                expected_size=int(item["artifact_size_bytes"]),
                expected_sha256=str(item["artifact_sha256"]),
                service=True,
            )
            frames_doc = None
            expected_frames_json_sha = meta.get("frames_json_sha256")
            frame_hashes_seen: dict[str, tuple[str, int]] = {}
            with tarfile.open(bundle_path, "r:gz") as tar:
                for member in tar:
                    if not member.isfile():
                        continue
                    rel = member.name.lstrip("./")
                    if ".." in Path(rel).parts or rel.startswith("/"):
                        raise DatasetError(422, "export_unsafe_member", "Path di dalam bundel preprocessing tidak valid.")
                    reader = tar.extractfile(member)
                    if reader is None:
                        raise DatasetError(422, "export_member_unreadable", "Berkas preprocessing tidak dapat dibaca.")
                    if rel == "frames.json":
                        raw_json = reader.read(2 * 1024 * 1024 + 1)
                        if len(raw_json) > 2 * 1024 * 1024:
                            raise DatasetError(422, "export_metadata_too_large", "Metadata frames.json melebihi batas.")
                        actual_json_sha = hashlib.sha256(raw_json).hexdigest()
                        if expected_frames_json_sha and actual_json_sha != expected_frames_json_sha:
                            raise DatasetError(422, "export_json_checksum_mismatch", "Checksum frames.json tidak cocok saat ekspor.")
                        frames_doc = json.loads(raw_json.decode("utf-8"))
                        zf.writestr(sample_root + "/frames.json", raw_json, compress_type=zipfile.ZIP_DEFLATED)
                    elif rel.startswith("frames/") and rel.endswith(".jpg"):
                        dest_info = zipfile.ZipInfo(sample_root + "/" + rel)
                        dest_info.compress_type = zipfile.ZIP_STORED
                        digest = hashlib.sha256()
                        copied = 0
                        with zf.open(dest_info, "w") as out_handle:
                            while chunk := reader.read(CHUNK_BYTES):
                                copied += len(chunk)
                                digest.update(chunk)
                                out_handle.write(chunk)
                        frame_hashes_seen[rel] = (digest.hexdigest(), copied)
                    else:
                        raise DatasetError(422, "export_unexpected_member", "Bundel preprocessing memuat berkas tidak dikenali.")
            if not isinstance(frames_doc, dict) or not isinstance(frames_doc.get("frames"), list):
                raise DatasetError(422, "export_frames_json_missing", "frames.json tidak ditemukan di dalam bundel preprocessing.")
            declared_frames = frames_doc["frames"]
            if len(declared_frames) != int(item["frame_count"]) or len(frame_hashes_seen) != len(declared_frames):
                raise DatasetError(422, "export_frame_count_mismatch", "Jumlah frame tidak cocok saat menyusun arsip ekspor.")
            for entry in declared_frames:
                seen = frame_hashes_seen.get(entry.get("path"))
                if seen is None or seen[0] != entry.get("sha256") or seen[1] != entry.get("size_bytes"):
                    raise DatasetError(422, "export_frame_checksum_mismatch", "Checksum frame tidak cocok saat menyusun arsip ekspor.")
        finally:
            bundle_path.unlink(missing_ok=True)

        source_bytes = int(meta.get("size_bytes") or 0)
        preprocessed_bytes = int(item["artifact_size_bytes"])
        frame_count = int(item["frame_count"])
        def _csv_val(val):
            return "" if val is None else val

        manifest_row = {
            "contribution_id": cid,
            "review_id": str(item["review_id"]),
            "final_label_id": str(item["final_label_id"]),
            "label_code": label_code,
            "label_display_name": label_name,
            "sample_dir": sample_root,
            "frames_json_path": sample_root + "/frames.json",
            "frame_count": frame_count,
            "target_fps": _csv_val(meta.get("target_fps")),
            "output_width": _csv_val(meta.get("output_width")),
            "output_height": _csv_val(meta.get("output_height")),
            "frame_format": meta.get("frame_format", "jpeg"),
            "preprocessing_version": item.get("preprocessing_version", ""),
            "artifact_sha256": item["artifact_sha256"],
            "frames_json_sha256": _csv_val(meta.get("frames_json_sha256")),
            "source_sha256": item["source_sha256"],
            "source_size_bytes": source_bytes,
            "preprocessed_size_bytes": preprocessed_bytes,
            "duration_ms": _csv_val(meta.get("duration_ms")),
            "signer_pseudonym": _csv_val(meta.get("signer_pseudonym")),
            "consent_version": item["consent_version"],
            "approved_at": _csv_val(meta.get("approved_at")),
            # bisindo.frames.v2 appended columns (backwards-compatible with v1 DictReader consumers)
            "recording_session_id": _csv_val(meta.get("recording_session_id")),
            "assessment_schema_version": _csv_val(meta.get("assessment_schema_version")),
            "source_frame_count": _csv_val(meta.get("source_frame_count")),
            "frame_orientation": _csv_val(meta.get("frame_orientation")),
            "frame_drop_ratio": _csv_val(meta.get("frame_drop_ratio")),
            "pts_jitter_ms": _csv_val(meta.get("pts_jitter_ms")),
            "bitrate_kbps": _csv_val(meta.get("bitrate_kbps")),
            "client_assessment_status": _csv_val(meta.get("client_assessment_status")),
            "distance_bucket": _csv_val(meta.get("distance_bucket")),
            "lighting_bucket": _csv_val(meta.get("lighting_bucket")),
            "orientation_bucket": _csv_val(meta.get("orientation_bucket")),
            "background_bucket": _csv_val(meta.get("background_bucket")),
            "device_category": _csv_val(meta.get("device_category")),
            "quality_tier": _csv_val(meta.get("quality_tier")),
            "hand_visibility_ratio": _csv_val(meta.get("hand_visibility_ratio")),
            "shoulder_visibility_ratio": _csv_val(meta.get("shoulder_visibility_ratio")),
        }
        label_entry = {
            "id": str(item["final_label_id"]),
            "code": label_code,
            "display_name": label_name,
        }
        return manifest_row, label_entry, source_bytes, preprocessed_bytes, frame_count

    def process_claimed_export(self, export_job: dict) -> bool:
        """Build, verify, upload, commit an export ZIP, then run post-export raw retention purge."""
        export_id = str(export_job["id"])
        requested_by = str(export_job["requested_by"])
        lease_id = str(export_job["worker_lease_id"])
        manifest_version = str(export_job.get("manifest_version") or self.settings.export_manifest_version)
        self.settings.work_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        try:
            items = self.gateway.export_items(export_id, service=True)
            if not items or len(items) > self.settings.export_max_items:
                raise DatasetError(422, "export_items_invalid", "Daftar item ekspor kosong atau melebihi batas batch.")

            with tempfile.TemporaryDirectory(dir=self.settings.work_dir, prefix="export-") as temp_dir_str:
                temp_dir = Path(temp_dir_str)
                archive_path = temp_dir / "archive.zip"
                manifest_rows = []
                labels_map: dict[str, dict] = {}
                total_source_bytes = 0
                total_preprocessed_bytes = 0
                total_frames = 0

                with zipfile.ZipFile(archive_path, "w") as zf:
                    for item in items:
                        row, label_entry, src_bytes, prep_bytes, frames = self._pack_single_item(item, zf, temp_dir)
                        manifest_rows.append(row)
                        labels_map[label_entry["id"]] = label_entry
                        total_source_bytes += src_bytes
                        total_preprocessed_bytes += prep_bytes
                        total_frames += frames

                    csv_buffer = io.StringIO()
                    writer = csv.DictWriter(csv_buffer, fieldnames=list(manifest_rows[0].keys()))
                    writer.writeheader()
                    writer.writerows(manifest_rows)
                    zf.writestr("manifest.csv", csv_buffer.getvalue().encode("utf-8"), compress_type=zipfile.ZIP_DEFLATED)

                    labels_sorted = sorted(labels_map.values(), key=lambda entry: (entry["display_name"].lower(), entry["code"]))
                    zf.writestr(
                        "labels.json",
                        json.dumps({"manifest_version": manifest_version, "labels": labels_sorted}, ensure_ascii=False, indent=2).encode("utf-8"),
                        compress_type=zipfile.ZIP_DEFLATED,
                    )

                    generated_at = datetime.now(timezone.utc).isoformat()
                    dist_fields = (
                        "distance_bucket",
                        "lighting_bucket",
                        "orientation_bucket",
                        "background_bucket",
                        "quality_tier",
                        "device_category",
                        "frame_orientation",
                    )
                    condition_distributions = {
                        field: dict(Counter(str(row.get(field) or "unknown") for row in manifest_rows))
                        for field in dist_fields
                    }
                    unique_signers = len({str(r["signer_pseudonym"]) for r in manifest_rows if r.get("signer_pseudonym")})
                    unique_sessions = len({str(r["recording_session_id"]) for r in manifest_rows if r.get("recording_session_id")})
                    summary = {
                        "export_id": export_id,
                        "manifest_version": manifest_version,
                        "generated_at": generated_at,
                        "item_count": len(manifest_rows),
                        "label_count": len(labels_sorted),
                        "unique_signers": unique_signers,
                        "unique_sessions": unique_sessions,
                        "total_frames": total_frames,
                        "total_source_bytes": total_source_bytes,
                        "total_preprocessed_bytes": total_preprocessed_bytes,
                        "size_delta_bytes": total_preprocessed_bytes - total_source_bytes,
                        "condition_distributions": condition_distributions,
                    }
                    zf.writestr(
                        "export_summary.json",
                        json.dumps(summary, ensure_ascii=False, indent=2, sort_keys=True).encode("utf-8"),
                        compress_type=zipfile.ZIP_DEFLATED,
                    )
                    zf.writestr(
                        "README.md",
                        _build_readme(export_id, manifest_version, summary).encode("utf-8"),
                        compress_type=zipfile.ZIP_DEFLATED,
                    )

                archive_sha256, archive_size_bytes = verify_export_archive(archive_path, len(manifest_rows))
                if archive_size_bytes > self.settings.export_max_archive_bytes:
                    raise DatasetError(422, "export_archive_too_large", "Ukuran arsip ekspor melebihi batas maksimum.")

                archive_object_path = f"{requested_by}/{export_id}/archive.zip"
                self.gateway.upload_bucket_object(
                    EXPORT_BUCKET,
                    archive_object_path,
                    archive_path,
                    "application/zip",
                    upsert=True,
                )
                remote_digest = self.gateway.object_digest(
                    archive_object_path,
                    self.settings.export_max_archive_bytes,
                    bucket=EXPORT_BUCKET,
                    expected_digest=archive_sha256,
                )
                if remote_digest != archive_sha256:
                    raise DatasetError(503, "export_upload_integrity_mismatch", "Verifikasi checksum arsip ekspor gagal.")

                committed = self.gateway.complete_export(
                    export_id=export_id,
                    lease_id=lease_id,
                    archive_object_path=archive_object_path,
                    archive_sha256=archive_sha256,
                    archive_size_bytes=archive_size_bytes,
                    item_count=len(manifest_rows),
                    total_source_bytes=total_source_bytes,
                    total_preprocessed_bytes=total_preprocessed_bytes,
                )
                if not committed:
                    return False

            if export_job.get("purge_raw_on_verify", True):
                items_by_cid = {str(item["contribution_id"]): item for item in items}
                self.run_retention_purge_for_export(export_id, items_by_cid=items_by_cid)
            return True
        except DatasetError as error:
            logger.warning("dataset_export_failed export_id=%s code=%s", export_id, error.code)
            try:
                self.gateway.fail_export(export_id, lease_id, error.message)
            except DatasetError:
                logger.warning("dataset_export_fail_commit_error export_id=%s", export_id)
            return False
        except Exception:
            logger.exception("dataset_export_unexpected_error export_id=%s", export_id)
            try:
                self.gateway.fail_export(export_id, lease_id, "Terjadi kesalahan internal saat menyusun arsip ekspor.")
            except DatasetError:
                logger.warning("dataset_export_fail_commit_error export_id=%s", export_id)
            return False

    def run_retention_purge_for_export(
        self,
        export_id: str,
        *,
        items_by_cid: dict[str, dict] | None = None,
    ) -> tuple[int, int]:
        """Delete raw videos ONLY after verified READY preprocessing, READY export, and Drive backup (if enabled)."""
        purged = 0
        failed = 0
        try:
            targets = self.gateway.mark_raw_purge_pending(export_id)
        except DatasetError:
            logger.warning("dataset_raw_purge_mark_failed export_id=%s", export_id)
            return 0, 0
        for target in targets:
            cid = str(target["contribution_id"])
            path = str(target["video_object_path"])
            try:
                self._ensure_drive_backup_before_purge(
                    cid=cid,
                    video_object_path=path,
                    item_hint=(items_by_cid or {}).get(cid),
                )
                self.gateway.delete_object(path, bucket=BUCKET)
                self.gateway.confirm_raw_purged(cid, export_id)
                purged += 1
            except DatasetError as error:
                failed += 1
                logger.warning(
                    "dataset_raw_purge_failed export_id=%s contribution_id=%s code=%s",
                    export_id, cid, error.code,
                )
                try:
                    self.gateway.record_raw_purge_failure(export_id)
                except DatasetError:
                    pass
        return purged, failed

    def recover_pending_raw_purges(self) -> int:
        """Resume any PURGE_PENDING raw video deletions left by a server restart or transient Drive outage."""
        recovered = 0
        try:
            pending = self.gateway.list_pending_raw_purges()
        except DatasetError:
            return 0
        for row in pending:
            cid = str(row["contribution_id"])
            export_id = str(row["export_id"])
            path = str(row["video_object_path"])
            try:
                self._ensure_drive_backup_before_purge(
                    cid=cid,
                    video_object_path=path,
                    item_hint=row,
                )
                self.gateway.delete_object(path, bucket=BUCKET)
                if self.gateway.confirm_raw_purged(cid, export_id):
                    recovered += 1
            except DatasetError as error:
                logger.warning("dataset_raw_purge_recovery_failed contribution_id=%s code=%s", cid, error.code)
        return recovered
