"""Read-only repository/video inventory; writes evidence beside this script.

Uses Python standard library only. MP4 headers are NOT a full decode or a
semantic validation. Signer/session/source IDs are deliberately left unknown.
Run from any directory: rtk proxy python3 <path-to-this-file>
"""
from collections import Counter, defaultdict
import csv
import hashlib
import json
from pathlib import Path
import shutil
import struct
import sys

OUT = Path(__file__).resolve().parent
ROOT = OUT.parents[1]
RAW = ROOT / "data/bisindo_kata/raw_video"


def boxes(data, start=0, end=None):
    end = len(data) if end is None else end
    cursor = start
    while cursor < end:
        if cursor + 8 > end:
            raise ValueError("truncated box header")
        size, kind = struct.unpack_from(">I4s", data, cursor)
        header = 8
        if size == 1:
            size = struct.unpack_from(">Q", data, cursor + 8)[0]
            header = 16
        elif size == 0:
            size = end - cursor
        if size < header or cursor + size > end:
            raise ValueError("invalid box size")
        yield kind, cursor + header, cursor + size
        cursor += size


def timed_header(data, start):
    version = data[start]
    if version == 0:
        scale = struct.unpack_from(">I", data, start + 12)[0]
        duration = struct.unpack_from(">I", data, start + 16)[0]
    elif version == 1:
        scale = struct.unpack_from(">I", data, start + 20)[0]
        duration = struct.unpack_from(">Q", data, start + 24)[0]
    else:
        raise ValueError("unsupported timed header")
    if not scale:
        raise ValueError("zero timescale")
    return scale, duration


def child(data, parent, name):
    return next((b for b in boxes(data, parent[1], parent[2]) if b[0] == name), None)


def mp4_headers(data):
    moov = next(b for b in boxes(data) if b[0] == b"moov")
    mvhd = child(data, moov, b"mvhd")
    scale, duration = timed_header(data, mvhd[1])
    result = {"container_duration_s": round(duration / scale, 6)}
    for trak in boxes(data, moov[1], moov[2]):
        if trak[0] != b"trak":
            continue
        mdia = child(data, trak, b"mdia")
        hdlr = child(data, mdia, b"hdlr")
        if data[hdlr[1] + 8:hdlr[1] + 12] != b"vide":
            continue
        tkhd = child(data, trak, b"tkhd")
        width, height = struct.unpack_from(">II", data, tkhd[2] - 8)
        result.update(width=width / 65536, height=height / 65536)
        mdhd = child(data, mdia, b"mdhd")
        track_scale, track_duration = timed_header(data, mdhd[1])
        result["video_track_duration_s"] = round(track_duration / track_scale, 6)
        minf = child(data, mdia, b"minf")
        stbl = child(data, minf, b"stbl")
        stts = child(data, stbl, b"stts")
        entries = struct.unpack_from(">I", data, stts[1] + 4)[0]
        frames, ticks = 0, 0
        for i in range(entries):
            count, delta = struct.unpack_from(">II", data, stts[1] + 8 + i * 8)
            frames += count
            ticks += count * delta
        result["sample_count"] = frames
        result["average_sample_fps"] = round(frames * track_scale / ticks, 6) if ticks else None
        result["stts_entries"] = entries
        return result
    raise ValueError("no video track")


def main():
    rows, digest_paths = [], defaultdict(list)
    for p in sorted(RAW.rglob("*")):
        if not p.is_file():
            continue
        data = p.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        relative = p.relative_to(ROOT).as_posix()
        row = {"path": relative, "label_directory": p.parent.name,
               "size_bytes": len(data), "sha256": digest,
               "signer_id": "UNKNOWN", "session_id": "UNKNOWN",
               "source_video_id": "UNKNOWN", "split": "UNASSIGNED",
               "header_error": ""}
        try:
            row.update(mp4_headers(data))
        except (ValueError, StopIteration, TypeError, struct.error, IndexError) as error:
            row["header_error"] = type(error).__name__ + ": " + str(error)
        rows.append(row)
        digest_paths[digest].append(relative)
    fields = list(rows[0]) + sorted(set().union(*(r.keys() for r in rows)) - set(rows[0]))
    with (OUT / "dataset_inventory.csv").open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fields)
        writer.writeheader()
        writer.writerows(rows)
    counts = Counter(r["label_directory"] for r in rows)
    with (OUT / "class_counts.csv").open("w", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["label", "files", "train", "validation", "test", "signers"])
        writer.writerows((label, count, "UNASSIGNED", "UNASSIGNED", "UNASSIGNED", "UNKNOWN")
                         for label, count in sorted(counts.items()))
    durations = [r["container_duration_s"] for r in rows if "container_duration_s" in r]
    summary = {"audit_date_jakarta": "2026-11-15", "root": str(ROOT),
               "video_root": str(RAW.relative_to(ROOT)),
               "files": len(rows), "classes": len(counts),
               "per_class_counts": dict(sorted(counts.items())),
               "total_bytes": sum(r["size_bytes"] for r in rows),
               "unique_sha256": len(digest_paths),
               "identical_byte_groups": {k: v for k, v in digest_paths.items() if len(v) > 1},
               "header_parse_errors": [r["path"] for r in rows if r["header_error"]],
               "container_duration_min_s": min(durations) if durations else None,
               "container_duration_max_s": max(durations) if durations else None,
               "container_duration_outside_3_5_s": sum(not 3 <= d <= 5 for d in durations),
               "container_duration_outside_3_7_s": sum(not 3 <= d <= 7 for d in durations),
               "dimensions": dict(Counter(f'{r.get("width")}x{r.get("height")}' for r in rows)),
               "average_sample_fps": dict(Counter(str(r.get("average_sample_fps")) for r in rows)),
               "tools": {t: shutil.which(t) for t in ("ffprobe", "ffmpeg", "pnpm", "node")},
               "limitations": ["MP4 headers only; no frame decoding", "No semantic BISINDO validation",
                               "No signer/session identity inferred from video filenames",
                               "Identical-byte hashes do not detect edited/near-duplicate clips",
                               "No training, split selection, or model performance measurement"]}
    manifest = ROOT / "apps/frontend/public/models/bisindo-yolo11n/manifest.json"
    m = json.loads(manifest.read_text())
    model = manifest.parent / "v1/best.onnx"
    summary["alphabet_artifact"] = {"labels": len(m["labels"]), "architecture": m["architecture"],
                                    "sha256_matches_manifest": hashlib.sha256(model.read_bytes()).hexdigest() == m["sha256"]}
    report = ROOT / "LaporanProyekAkhir_Meiske_3312401001.md"
    summary["original_report_sha256"] = hashlib.sha256(report.read_bytes()).hexdigest()
    skip = {".git", "node_modules", ".next", "__pycache__", ".pytest_cache"}
    import os
    sources = []
    for directory, dirs, files in os.walk(ROOT):
        dirs[:] = [d for d in dirs if d not in skip and not d.startswith(".venv")]
        for name in sorted(files):
            p = Path(directory) / name
            if p.suffix in {".py", ".ts", ".tsx", ".ipynb", ".onnx", ".pt", ".h5", ".keras", ".pth", ".npy", ".npz"}:
                sources.append(p.relative_to(ROOT).as_posix())
    (OUT / "source_inventory.txt").write_text("\n".join(sorted(sources)) + "\n")
    (OUT / "summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n")
    print(json.dumps({k: v for k, v in summary.items() if k not in ("per_class_counts", "identical_byte_groups")}, indent=2))
    if "--decode" in sys.argv:
        import cv2
        cv2.setNumThreads(1)
        decoded = []
        for i, row in enumerate(rows):
            capture = cv2.VideoCapture(str(ROOT / row["path"]))
            opened = capture.isOpened()
            count, shapes = 0, set()
            while opened:
                ok, frame = capture.read()
                if not ok:
                    break
                count += 1
                shapes.add(f"{frame.shape[1]}x{frame.shape[0]}")
            capture.release()
            decoded.append({"path": row["path"], "opened": opened, "decoded_frames": count,
                            "header_samples": row.get("sample_count"),
                            "matches_header_samples": count == row.get("sample_count"),
                            "decoded_dimensions": ";".join(sorted(shapes))})
            if (i + 1) % 500 == 0:
                print(f"Decoded {i + 1}/{len(rows)}", flush=True)
        with (OUT / "decode_inventory.csv").open("w", newline="") as handle:
            writer = csv.DictWriter(handle, list(decoded[0]))
            writer.writeheader()
            writer.writerows(decoded)
        result = {"opencv_version": cv2.__version__, "files": len(decoded),
                  "opened": sum(d["opened"] for d in decoded),
                  "all_samples_read": sum(d["matches_header_samples"] for d in decoded),
                  "total_decoded_frames": sum(d["decoded_frames"] for d in decoded),
                  "decoded_dimensions": dict(Counter(d["decoded_dimensions"] for d in decoded)),
                  "limitations": "OpenCV frame reads compared to MP4 sample table; no audio, semantic, signer, or FFmpeg strict-error validation"}
        (OUT / "decode_summary.json").write_text(json.dumps(result, indent=2) + "\n")
        print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
