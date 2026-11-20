import json
from types import SimpleNamespace
import numpy as np
import pytest
import torch
from app.words.artifacts import file_hash, write_json
from app.words.contract import LABELS, PREPROCESS_HASH, canonical_hash
from app.words.model import TemporalClassifier
from helpers import raw_sequence
from training.words import extraction, parity


def _make_artifact(directory):
    directory.mkdir(parents=True, exist_ok=True)
    model = TemporalClassifier("lstm", 64).eval()
    torch.save(model.state_dict(), directory / "model.pt")
    metadata = {
        "architecture": "lstm",
        "hidden_size": 64,
        "dropout": 0.3,
        "labels": list(LABELS),
        "preprocess_hash": PREPROCESS_HASH,
        "checkpoint_sha256": file_hash(directory / "model.pt"),
        "model_version": "parity-fixture-v1",
        "release_stage": "experimental",
        "extractor": {"runtime": "mediapipe-tasks-python", "version": "0.10.21"},
        "policy": {"status": "development_only", "threshold": 0.8, "margin": 0.15},
    }
    metadata["artifact_hash"] = canonical_hash(metadata)
    write_json(directory / "manifest.json", metadata)
    return metadata


def _make_fixtures(tmp_path, metadata, split="validation"):
    work = tmp_path / "work"
    features = work / "features"
    fixtures = tmp_path / "fixtures"
    features.mkdir(parents=True)
    fixtures.mkdir(parents=True)

    videos = []
    for index in range(2):
        vid = f"vid-{index}"
        xy, mask, times = raw_sequence(frames=20, both_hands=(index == 0))
        np.savez_compressed(
            features / f"{vid}.npz",
            landmarks=xy.astype(np.float32),
            mask=mask.astype(np.uint8),
            timestamps_ms=times.astype(np.float64),
            width=640,
            height=480,
        )
        videos.append({
            "id": vid,
            "path": f"{LABELS[index]}/clip_{index}.mp4",
            "label": LABELS[index],
            "width": 640,
            "height": 480,
            "frames": [
                {"file": f"frames/{vid}/{f:03d}.png", "timestamp_ms": float(t), "rgb_sha256": f"hash-{vid}-{f}"}
                for f, t in enumerate(times)
            ],
        })

    write_json(
        fixtures / "manifest.json",
        {
            "format": 1,
            "created_at": "2026-11-20T00:00:00Z",
            "split": split,
            "pilot_per_class": None,
            "cache_root": str(features),
            "python_extractor": metadata["extractor"],
            "videos": videos,
        },
    )
    write_json(
        fixtures / "python_reference.json",
        {
            "summary": {
                "videos": len(videos),
                "reproducible": True,
                "timestamps_equal": len(videos),
                "mask_equal": len(videos),
                "landmarks_max_abs_diff": 0.0,
            },
            "videos": [],
        },
    )
    return fixtures, features, videos


def test_map_results_picks_highest_handedness_score_and_filters_pose_thresholds():
    def hand(base):
        return [SimpleNamespace(x=base + i * 0.001, y=0.5) for i in range(21)]

    def category(name, score):
        return [SimpleNamespace(category_name=name, score=score)]

    pose = [SimpleNamespace(x=0.1 + i * 0.01, y=0.2, visibility=0.9, presence=0.9) for i in range(33)]
    pose[13] = SimpleNamespace(x=0.3, y=0.3, visibility=0.49, presence=0.9)
    pose[14] = SimpleNamespace(x=0.4, y=0.4, visibility=0.9, presence=0.49)

    xy, mask = extraction.map_results(
        SimpleNamespace(
            hand_landmarks=[hand(0.1), hand(0.7), hand(0.2)],
            handedness=[category("Left", 0.6), category("Left", 0.9), category("Right", 0.8)],
        ),
        SimpleNamespace(pose_landmarks=[pose]),
    )
    assert mask[:21].all() and mask[21:42].all()
    assert xy[0, 0] == pytest.approx(0.7, abs=1e-6)
    assert xy[21, 0] == pytest.approx(0.2, abs=1e-6)
    # POSE_INDICES = (0, 11, 12, 13, 14, 15, 16) -> 42..48
    assert mask[42:].tolist() == [1, 1, 1, 0, 0, 1, 1]


def test_parity_compare_rejects_test_split_and_validates_input_identity(tmp_path):
    artifact = tmp_path / "artifact"
    metadata = _make_artifact(artifact)

    test_fixtures, _, _ = _make_fixtures(tmp_path / "t", metadata, split="test")
    browser_jsonl = tmp_path / "browser.jsonl"
    browser_jsonl.write_text(json.dumps({"type": "runtime", "runtime": {"browser": "chromium"}, "extractor": {"runtime": "web"}}) + "\n")
    with pytest.raises(ValueError, match="validation"):
        parity.compare(test_fixtures, browser_jsonl, artifact, tmp_path / "out.json")

    fixtures, features, videos = _make_fixtures(tmp_path / "v", metadata, split="validation")
    lines = [json.dumps({"type": "runtime", "runtime": {"browser": "chromium"}, "extractor": {"runtime": "web"}})]
    for video in videos:
        cached = np.load(features / f"{video['id']}.npz")
        lines.append(json.dumps({
            "type": "video",
            "id": video["id"],
            "rgb_sha256": [f["rgb_sha256"] for f in video["frames"]],
            "timestamps_ms": [f["timestamp_ms"] for f in video["frames"]],
            "landmarks": cached["landmarks"].tolist(),
            "mask": cached["mask"].tolist(),
            "detect_ms": [5.0] * len(video["frames"]),
        }))
    browser_jsonl.write_text("\n".join(lines) + "\n")
    report_path = tmp_path / "report.json"
    summary = parity.compare(fixtures, browser_jsonl, artifact, report_path)
    assert summary["verdict"] == "pass"
    assert summary["decision_agreement"] == 1.0
    assert summary["label_agreement"] == 1.0

    # Tampering one RGB hash must trip input_identity -> invalid_harness.
    bad_lines = [lines[0]]
    tampered = json.loads(lines[1])
    tampered["rgb_sha256"][0] = "tampered"
    bad_lines.append(json.dumps(tampered))
    bad_lines.append(lines[2])
    browser_jsonl.write_text("\n".join(bad_lines) + "\n")
    tampered_summary = parity.compare(fixtures, browser_jsonl, artifact, report_path)
    assert tampered_summary["verdict"] == "invalid_harness"
    assert tampered_summary["gates"]["input_identity"] is False
