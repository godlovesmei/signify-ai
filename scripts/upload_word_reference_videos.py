#!/usr/bin/env python3
"""Select, verify, and upload 40 curated BISINDO word reference MP4 clips to Supabase Storage.

Uses only Python standard library modules. Never hardcodes or logs service-role credentials.

Usage:
  python3 scripts/upload_word_reference_videos.py --export-manifest
  python3 scripts/upload_word_reference_videos.py --check
  SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=... \
    python3 scripts/upload_word_reference_videos.py --upload --verify
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import re
import statistics
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
MODEL_MANIFEST_PATH = (
    REPO_ROOT / "apps/frontend/public/models/bisindo-words/manifest.json"
)
REFERENCE_MANIFEST_PATH = (
    REPO_ROOT / "apps/frontend/public/models/bisindo-words/reference-manifest.json"
)
INVENTORY_CSV_PATH = (
    REPO_ROOT / "docs/audit-meiske-2026-11-15/dataset_inventory.csv"
)
RAW_VIDEO_ROOT = (REPO_ROOT / "data/bisindo_kata/raw_video").resolve()
TEST_PREDICTIONS_PATH = (
    REPO_ROOT / "models/words/temporal-v2/test_predictions.json"
)
VAL_PREDICTIONS_PATH = (
    REPO_ROOT / "models/words/temporal-v2/validation_predictions.json"
)
BUCKET_ID = "word-reference-videos"
CACHE_CONTROL_SECONDS = "31536000"
SLUG_PATTERN = re.compile(r"^[a-z0-9-]+$")
SHA256_PATTERN = re.compile(r"^[0-9a-f]{64}$")
MAX_CLIP_BYTES = 2 * 1024 * 1024  # 2 MB upper bound safety guard


def label_to_slug(label: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", label.strip().lower()).strip("-")
    if not slug or not SLUG_PATTERN.fullmatch(slug):
        raise ValueError(f"Derived invalid slug {slug!r} for label {label!r}")
    return slug


def resolve_raw_video_path(relative_path: str) -> Path:
    candidate = (REPO_ROOT / relative_path).resolve()
    root_prefix = str(RAW_VIDEO_ROOT) + os.sep
    if not str(candidate).startswith(root_prefix):
        raise ValueError(
            f"Refusing path outside {RAW_VIDEO_ROOT}: {relative_path!r}"
        )
    if candidate.suffix.lower() != ".mp4":
        raise ValueError(f"Expected .mp4 clip, got: {relative_path!r}")
    return candidate


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_model_manifest() -> tuple[str, list[str]]:
    data = json.loads(MODEL_MANIFEST_PATH.read_text(encoding="utf-8"))
    model_version = str(data["model_version"]).strip()
    labels = [str(item) for item in data["labels"]]
    if len(labels) != 40:
        raise ValueError(f"Expected 40 labels in model manifest, got {len(labels)}")
    return model_version, labels


def load_predictions(path: Path) -> dict[str, dict[str, Any]]:
    if not path.exists():
        return {}
    entries = json.loads(path.read_text(encoding="utf-8"))
    by_id: dict[str, dict[str, Any]] = {}
    for entry in entries:
        if (
            entry.get("truth") == entry.get("prediction")
            and entry.get("accepted") is True
            and isinstance(entry.get("id"), str)
        ):
            by_id[entry["id"]] = entry
    return by_id


def build_reference_manifest() -> dict[str, Any]:
    model_version, labels = load_model_manifest()
    if not INVENTORY_CSV_PATH.exists():
        raise FileNotFoundError(f"Dataset inventory not found: {INVENTORY_CSV_PATH}")

    by_label: dict[str, list[dict[str, str]]] = {label: [] for label in labels}
    with INVENTORY_CSV_PATH.open("r", encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            label = row.get("label_directory", "")
            if label not in by_label:
                continue
            if (row.get("header_error") or "").strip():
                continue
            by_label[label].append(row)

    test_preds = load_predictions(TEST_PREDICTIONS_PATH)
    val_preds = load_predictions(VAL_PREDICTIONS_PATH)

    items: list[dict[str, Any]] = []
    seen_slugs: set[str] = set()
    total_bytes = 0

    for label in labels:
        candidates = by_label[label]
        if not candidates:
            raise ValueError(f"No valid dataset videos found for label {label!r}")

        durations = [
            float(row["video_track_duration_s"] or row["container_duration_s"] or 2.0)
            for row in candidates
        ]
        median_duration = statistics.median(durations)

        def rank_key(row: dict[str, str]) -> tuple[int, float, float, int, str]:
            sha = row["sha256"]
            duration = float(
                row["video_track_duration_s"] or row["container_duration_s"] or 2.0
            )
            size_bytes = int(row["size_bytes"])
            if sha in test_preds:
                split_priority = 0
                conf = float(test_preds[sha]["confidence"])
            elif sha in val_preds:
                split_priority = 1
                conf = float(val_preds[sha]["confidence"])
            else:
                split_priority = 2
                conf = 0.0
            return (
                split_priority,
                -round(conf, 6),
                abs(duration - median_duration),
                size_bytes,
                row["path"],
            )

        selected = min(candidates, key=rank_key)
        sha = selected["sha256"].strip().lower()
        if not SHA256_PATTERN.fullmatch(sha):
            raise ValueError(f"Invalid SHA-256 in inventory for {label!r}")

        source_path = resolve_raw_video_path(selected["path"])
        if not source_path.is_file():
            raise FileNotFoundError(f"Selected video file missing: {source_path}")

        actual_size = source_path.stat().st_size
        if actual_size <= 0 or actual_size > MAX_CLIP_BYTES:
            raise ValueError(
                f"Clip {source_path.name} size {actual_size} exceeds safety bounds"
            )

        actual_sha = file_sha256(source_path)
        if actual_sha != sha:
            raise ValueError(
                f"SHA-256 mismatch for {source_path.name}: expected {sha}, got {actual_sha}"
            )

        slug = label_to_slug(label)
        if slug in seen_slugs:
            raise ValueError(f"Duplicate slug generated: {slug!r}")
        seen_slugs.add(slug)

        if sha in test_preds:
            eval_split = "test"
            eval_confidence: float | None = round(
                float(test_preds[sha]["confidence"]), 5
            )
        elif sha in val_preds:
            eval_split = "validation"
            eval_confidence = round(float(val_preds[sha]["confidence"]), 5)
        else:
            eval_split = "inventory"
            eval_confidence = None

        duration_s = float(
            selected["video_track_duration_s"]
            or selected["container_duration_s"]
            or 2.0
        )
        object_path = f"{model_version}/{slug}.mp4"
        total_bytes += actual_size
        items.append(
            {
                "label": label,
                "slug": slug,
                "bucketId": BUCKET_ID,
                "objectPath": object_path,
                "sourcePath": selected["path"],
                "sourceFile": source_path.name,
                "sha256": actual_sha,
                "durationMs": max(1, round(duration_s * 1000)),
                "width": round(float(selected["width"])),
                "height": round(float(selected["height"])),
                "sizeBytes": actual_size,
                "evalSplit": eval_split,
                "evalConfidence": eval_confidence,
            }
        )

    return {
        "schemaVersion": 1,
        "modelVersion": model_version,
        "bucketId": BUCKET_ID,
        "clipCount": len(items),
        "totalBytes": total_bytes,
        "selectionPolicy": (
            "1 clip per BISINDO word label ranked by accepted correct prediction "
            "(test split preferred over validation), highest confidence, duration "
            "closest to class median, then smallest byte size."
        ),
        "items": items,
    }


def export_manifest() -> dict[str, Any]:
    manifest = build_reference_manifest()
    REFERENCE_MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)
    REFERENCE_MANIFEST_PATH.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(
        f"[ok] Exported {manifest['clipCount']} clip entries "
        f"({manifest['totalBytes'] / (1024 * 1024):.2f} MB total) to "
        f"{REFERENCE_MANIFEST_PATH.relative_to(REPO_ROOT)}"
    )
    return manifest


def check_manifest() -> dict[str, Any]:
    if not REFERENCE_MANIFEST_PATH.exists():
        raise FileNotFoundError(
            f"Reference manifest missing: {REFERENCE_MANIFEST_PATH}. Run --export-manifest first."
        )
    model_version, labels = load_model_manifest()
    manifest = json.loads(REFERENCE_MANIFEST_PATH.read_text(encoding="utf-8"))

    if manifest.get("modelVersion") != model_version:
        raise ValueError(
            f"Manifest modelVersion mismatch: {manifest.get('modelVersion')} != {model_version}"
        )
    if manifest.get("bucketId") != BUCKET_ID:
        raise ValueError(f"Unexpected bucketId: {manifest.get('bucketId')!r}")

    items = manifest.get("items")
    if not isinstance(items, list) or len(items) != len(labels):
        raise ValueError(f"Expected {len(labels)} manifest items")

    item_labels = [item["label"] for item in items]
    if item_labels != labels:
        raise ValueError("Manifest labels do not match bisindo-words/manifest.json order")

    slugs: set[str] = set()
    verified_local = 0
    for item in items:
        slug = item["slug"]
        if not SLUG_PATTERN.fullmatch(slug) or slug in slugs:
            raise ValueError(f"Invalid or duplicate slug: {slug!r}")
        slugs.add(slug)

        expected_obj_path = f"{model_version}/{slug}.mp4"
        if item["objectPath"] != expected_obj_path:
            raise ValueError(
                f"Unexpected objectPath {item['objectPath']!r} != {expected_obj_path!r}"
            )
        if not SHA256_PATTERN.fullmatch(item["sha256"]):
            raise ValueError(f"Invalid SHA-256 in manifest for {item['label']!r}")

        if RAW_VIDEO_ROOT.exists():
            source_path = resolve_raw_video_path(item["sourcePath"])
            if not source_path.is_file():
                raise FileNotFoundError(f"Source clip missing: {source_path}")
            if source_path.stat().st_size != item["sizeBytes"]:
                raise ValueError(f"Size mismatch for {source_path.name}")
            if file_sha256(source_path) != item["sha256"]:
                raise ValueError(f"SHA-256 mismatch for {source_path.name}")
            verified_local += 1

    print(
        f"[ok] Verified reference manifest: {len(items)}/40 labels "
        f"(local raw clips verified: {verified_local}/40, "
        f"total {manifest['totalBytes'] / (1024 * 1024):.2f} MB)"
    )
    return manifest


ALLOWED_ENV_KEYS = frozenset(
    {"SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"}
)


def load_env_file(env_path: str) -> None:
    candidate = Path(env_path).resolve()
    if not candidate.is_file():
        raise FileNotFoundError(f"Env file not found: {env_path}")
    for raw_line in candidate.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if key not in ALLOWED_ENV_KEYS:
            continue
        cleaned = value.strip()
        if len(cleaned) >= 2 and cleaned[0] == cleaned[-1] and cleaned[0] in ("'", '"'):
            cleaned = cleaned[1:-1]
        if cleaned and not os.environ.get(key):
            os.environ[key] = cleaned


def validate_supabase_url(raw: str) -> str:
    value = raw.strip().rstrip("/")
    parsed = urllib.parse.urlparse(value)
    if parsed.scheme == "https" and parsed.netloc:
        return value
    if parsed.scheme == "http" and parsed.hostname in ("127.0.0.1", "localhost"):
        return value
    raise ValueError(
        "SUPABASE_URL must be a valid https:// origin (or http://127.0.0.1 / localhost for local dev)."
    )


def upload_clips_and_metadata(manifest: dict[str, Any]) -> None:
    supabase_url = validate_supabase_url(os.environ.get("SUPABASE_URL", ""))
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not service_key:
        raise ValueError(
            "SUPABASE_SERVICE_ROLE_KEY environment variable is required for --upload."
        )

    items = manifest["items"]
    rows: list[dict[str, Any]] = []

    for index, item in enumerate(items, start=1):
        source_path = resolve_raw_video_path(item["sourcePath"])
        payload = source_path.read_bytes()
        if len(payload) != item["sizeBytes"] or hashlib.sha256(payload).hexdigest() != item["sha256"]:
            raise ValueError(f"Integrity check failed before upload for {item['label']!r}")

        object_path = item["objectPath"]
        upload_url = f"{supabase_url}/storage/v1/object/{BUCKET_ID}/{object_path}"
        req = urllib.request.Request(
            upload_url,
            data=payload,
            method="POST",
            headers={
                "Authorization": f"Bearer {service_key}",
                "apikey": service_key,
                "Content-Type": "video/mp4",
                "x-upsert": "true",
                "cache-control": CACHE_CONTROL_SECONDS,
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                if resp.status not in (200, 201):
                    raise RuntimeError(f"HTTP {resp.status} uploading {object_path}")
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")[:200]
            raise RuntimeError(
                f"Upload failed for {object_path} (HTTP {exc.code}): {detail}"
            ) from None

        print(f"  [{index:02d}/{len(items)}] uploaded {object_path} ({len(payload) // 1024} KB)")
        rows.append(
            {
                "model_version": manifest["modelVersion"],
                "word_label": item["label"],
                "slug": item["slug"],
                "bucket_id": BUCKET_ID,
                "object_path": object_path,
                "source_file": item["sourceFile"],
                "sha256": item["sha256"],
                "duration_ms": item["durationMs"],
                "width": item["width"],
                "height": item["height"],
                "size_bytes": item["sizeBytes"],
                "eval_split": item["evalSplit"],
                "eval_confidence": item["evalConfidence"],
            }
        )

    upsert_url = (
        f"{supabase_url}/rest/v1/word_reference_media"
        "?on_conflict=model_version,word_label"
    )
    meta_req = urllib.request.Request(
        upsert_url,
        data=json.dumps(rows).encode("utf-8"),
        method="POST",
        headers={
            "Authorization": f"Bearer {service_key}",
            "apikey": service_key,
            "Content-Type": "application/json",
            "Prefer": "resolution=merge-duplicates,return=minimal",
        },
    )
    try:
        with urllib.request.urlopen(meta_req, timeout=30) as resp:
            if resp.status not in (200, 201, 204):
                raise RuntimeError(f"HTTP {resp.status} upserting word_reference_media")
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")[:200]
        raise RuntimeError(
            f"Metadata upsert failed (HTTP {exc.code}): {detail}"
        ) from None

    print(f"[ok] Upserted {len(rows)} rows into public.word_reference_media")


def verify_remote_clips(manifest: dict[str, Any]) -> None:
    supabase_url = validate_supabase_url(
        os.environ.get("SUPABASE_URL") or os.environ.get("NEXT_PUBLIC_SUPABASE_URL", "")
    )
    items = manifest["items"]
    for item in items:
        public_url = (
            f"{supabase_url}/storage/v1/object/public/{BUCKET_ID}/{item['objectPath']}"
        )
        req = urllib.request.Request(
            public_url,
            method="GET",
            headers={
                "Range": "bytes=0-63",
                "Origin": "https://signify.local",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                if resp.status not in (200, 206):
                    raise RuntimeError(f"Unexpected HTTP {resp.status} for {public_url}")
                content_type = (resp.headers.get("Content-Type") or "").lower()
                if "video/mp4" not in content_type:
                    raise RuntimeError(
                        f"Unexpected Content-Type {content_type!r} for {item['objectPath']}"
                    )
                acao = resp.headers.get("Access-Control-Allow-Origin")
                if not acao:
                    raise RuntimeError(
                        f"Missing Access-Control-Allow-Origin header on {item['objectPath']} "
                        "(required for COEP: require-corp + crossOrigin='anonymous')"
                    )
        except urllib.error.HTTPError as exc:
            raise RuntimeError(
                f"Verification failed for {item['objectPath']} (HTTP {exc.code})"
            ) from None

    print(
        f"[ok] Verified all {len(items)} public video URLs "
        "(HTTP 200/206, video/mp4, Access-Control-Allow-Origin present)"
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Manage 40 curated BISINDO word reference MP4 videos in Supabase Storage."
    )
    parser.add_argument(
        "--export-manifest",
        action="store_true",
        help="Select best 40 clips from local dataset and write reference-manifest.json.",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Validate reference-manifest.json against model manifest and local clip SHA-256.",
    )
    parser.add_argument(
        "--upload",
        action="store_true",
        help="Upload 40 clips to Supabase Storage and upsert public.word_reference_media.",
    )
    parser.add_argument(
        "--env-file",
        default=None,
        help="Optional .env file providing SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
    )
    parser.add_argument(
        "--verify",
        action="store_true",
        help="Verify all 40 public Storage URLs return video/mp4 + CORS header.",
    )
    args = parser.parse_args(argv)

    if not any((args.export_manifest, args.check, args.upload, args.verify)):
        parser.print_help()
        return 1

    try:
        if args.env_file:
            load_env_file(args.env_file)
        manifest: dict[str, Any] | None = None
        if args.export_manifest:
            manifest = export_manifest()
        if args.check or manifest is None:
            manifest = check_manifest()
        if args.upload:
            upload_clips_and_metadata(manifest)
        if args.verify:
            verify_remote_clips(manifest)
    except Exception as exc:
        print(f"[error] {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
