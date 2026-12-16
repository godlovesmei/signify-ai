"""Prepare a private frame sequence from one verified preprocessing bundle."""
import hashlib
import json
import math
import re
import tarfile
from pathlib import Path

from app.services.dataset_errors import DatasetError
from app.services.dataset_gateway import PREPROCESSED_BUCKET
from app.services.dataset_preprocessing import CHUNK_BYTES
from app.services.dataset_service import _normalize_preprocessing


def unavailable():
    return DatasetError(422, "sequence_unavailable", "Hasil preprocessing belum dapat diputar.")


def prepare_sequence(gateway, row, directory: Path):
    raw_prep = row.get("preprocessing")
    if isinstance(raw_prep, list):
        raw_prep = raw_prep[0] if raw_prep else None
    raw_artifact_path = raw_prep.get("artifact_object_path") if isinstance(raw_prep, dict) else None
    job = _normalize_preprocessing(raw_prep)
    if row.get("deleted_at") or not row.get("consent_version") or not row.get("consented_at"):
        raise DatasetError(403, "operation_forbidden", "Persetujuan kontribusi tidak tersedia.")
    if (row.get("raw_retention_state") != "PURGED" or row.get("status") != "APPROVED"
            or not job or job["status"] != "READY" or not job["integrity_verified_at"]):
        raise DatasetError(404, "sequence_unavailable", "Hasil preprocessing belum tersedia.")

    version = job["preprocess_version"]
    if (not isinstance(version, str) or not re.fullmatch(r"[a-zA-Z0-9_-][a-zA-Z0-9._-]*", version)
            or not re.fullmatch(r"[a-f0-9]{64}", job["artifact_sha256"] or "")
            or not re.fullmatch(r"[a-f0-9]{64}", job["frames_json_sha256"] or "")):
        raise unavailable()
    # The DB constrains the object key to either the legacy template or the
    # content-addressed template bound to left(artifact_sha256, 16).
    legacy_path = f"{row['id']}/{version}/preprocessed.tar.gz"
    hashed_path = f"{row['id']}/{version}/{job['artifact_sha256'][:16]}/preprocessed.tar.gz"
    if raw_artifact_path is None:
        object_path = legacy_path
    elif raw_artifact_path in (legacy_path, hashed_path):
        object_path = raw_artifact_path
    else:
        raise unavailable()
    bundle = directory / "preview.tar.gz"
    gateway.download_bucket_object(
        PREPROCESSED_BUCKET, object_path, bundle,
        max_bytes=gateway.settings.preprocess_max_artifact_bytes,
        expected_size=job["artifact_size_bytes"], expected_sha256=job["artifact_sha256"], service=True,
    )
    try:
        with tarfile.open(bundle, "r:gz") as archive:
            metadata = archive.getmember("frames.json")
            if not metadata.isfile() or metadata.size > 2 * 1024 * 1024:
                raise unavailable()
            raw = archive.extractfile(metadata).read()
            if hashlib.sha256(raw).hexdigest() != job["frames_json_sha256"]:
                raise unavailable()
            doc = json.loads(raw)
            frames = sorted(doc["frames"], key=lambda entry: entry["index"])
            if (doc["contribution_id"] != row["id"] or not frames or len(frames) != job["frame_count"]
                    or len(frames) > 300):
                raise unavailable()
            timeline = []
            total = 0
            members = []
            previous = -1
            for index, entry in enumerate(frames):
                stamp = entry["timestamp_ms"]
                if (entry["index"] != index or not math.isfinite(stamp) or stamp <= previous
                        or (index == 0 and stamp != 0)
                        or not re.fullmatch(r"frames/frame_\d+\.jpg", entry["path"])):
                    raise unavailable()
                member = archive.getmember(entry["path"])
                total += member.size
                if (not member.isfile() or member.size != entry["size_bytes"] or member.size < 4
                        or total > gateway.settings.playback_max_bytes):
                    raise unavailable()
                timeline.append([stamp, member.size])
                members.append(member)
                previous = stamp
            hz = doc["preprocessing"]["sampling_hz"]
            if not math.isfinite(hz) or hz <= 0:
                raise unavailable()
            duration = previous + 1000 / hz
            # Private scratch space bounds RAM and releases the preparation slot
            # before the browser starts consuming the response.
            output = directory / "sequence"
            with output.open("wb") as handle:
                header = json.dumps({"frames": timeline, "duration_ms": duration}, allow_nan=False).encode()
                handle.write(len(header).to_bytes(4, "big"))
                handle.write(header)
                for entry, member in zip(frames, members):
                    digest = hashlib.sha256()
                    with archive.extractfile(member) as source:
                        while chunk := source.read(CHUNK_BYTES):
                            digest.update(chunk)
                            handle.write(chunk)
                    if digest.hexdigest() != entry["sha256"]:
                        raise unavailable()
        bundle.unlink()
        return output
    except (KeyError, TypeError, ValueError, tarfile.TarError, EOFError, OSError, OverflowError) as error:
        raise unavailable() from error
