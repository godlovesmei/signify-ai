"""Deterministic video/group manifests. Unknown recording parents stay unknown."""
from collections import Counter, defaultdict
import json
from pathlib import Path
import random
from app.words.contract import FEATURE_VERSION, LABELS, canonical_hash, get_feature_spec
from app.words.artifacts import file_hash, write_json


def grouped_split(rows, fractions, seed):
    """Greedy class-balanced assignment of whole groups, not individual frames."""
    groups = defaultdict(list)
    for row in rows:
        groups[row["group_id"]].append(row)
    total = Counter(r["label"] for r in rows)
    targets = {s: {label: n * f for label, n in total.items()} for s, f in fractions.items()}
    counts = {s: Counter() for s in fractions}
    order = list(groups)
    random.Random(seed).shuffle(order)
    order.sort(key=lambda key: -len(groups[key]))
    assigned = {}
    for key in order:
        group_counts = Counter(r["label"] for r in groups[key])

        def cost(split):
            return sum(((counts[split][label] + n - targets[split][label]) ** 2
                        - (counts[split][label] - targets[split][label]) ** 2)
                       / max(targets[split][label], 1) for label, n in group_counts.items())

        winner = min(fractions, key=cost)
        assigned[key] = winner
        counts[winner].update(group_counts)
    if any(counts[s][label] == 0 for s in fractions for label in total):
        raise ValueError("Whole-group split cannot cover all classes. Supply more independent groups; do not split a parent.")
    return {row["id"]: assigned[row["group_id"]] for row in rows}


def prepare(raw, work, groups_file=None, allow_unverified=False, seed=17, feature_version=FEATURE_VERSION):
    spec = get_feature_spec(feature_version)
    raw, work = Path(raw).resolve(), Path(work).resolve()
    if {p.name for p in raw.iterdir() if p.is_dir()} != set(LABELS):
        raise ValueError("Raw dataset must contain exactly the canonical 40 label directories.")
    overrides = json.loads(Path(groups_file).read_text()) if groups_file else {}
    if not isinstance(overrides, dict):
        raise ValueError("Group file must map relative video paths to recording group IDs.")
    rows, seen = [], {}
    for label in LABELS:
        for path in sorted((raw / label).iterdir()):
            if not path.is_file() or path.suffix.lower() != ".mp4":
                continue
            relative = path.relative_to(raw).as_posix()
            sha = file_hash(path)
            group = overrides.get(relative)
            if group is not None and (not isinstance(group, str) or not group.strip()):
                raise ValueError("Group IDs must be non-empty strings.")
            if group is None and not allow_unverified:
                raise ValueError("Unknown recording parents. Supply --groups or explicitly use --allow-unverified-source-groups for a provisional file split.")
            if sha in seen and seen[sha]["label"] != label:
                raise ValueError("Identical video has conflicting labels.")
            row = {"id": sha, "path": relative, "label": label, "class_index": LABELS.index(label),
                   "sha256": sha, "bytes": path.stat().st_size,
                   "group_id": group or "unverified-file:" + sha,
                   "parent_verified": group is not None,
                   "signer_evidence": "one visible signer reported by Meiske; not independently identified",
                   "included": sha not in seen, "split": None, "inner_split": None}
            rows.append(row)
            seen.setdefault(sha, row)
    included = [r for r in rows if r["included"]]
    if set(r["label"] for r in included) != set(LABELS):
        raise ValueError("Every class must have eligible videos.")
    outer = grouped_split(included, {"train": .70, "validation": .14, "test": .16}, seed)
    inner = grouped_split([r for r in included if outer[r["id"]] == "train"],
                          {"fit": .80, "selection": .20}, seed + 1)
    for row in included:
        row["split"], row["inner_split"] = outer[row["id"]], inner.get(row["id"])
    status = "provisional_same_signer_file_split" if any(not r["parent_verified"] for r in included) else "same_signer_recording_group_split"
    manifest = {"version": 1, "raw_root": str(raw), "seed": seed, "labels": list(LABELS),
                "feature_version": spec["feature_version"], "preprocess_hash": spec["preprocess_hash"],
                "source": {"url": "https://www.kaggle.com/datasets/anggiyohanespardede/bisindo-40-kata-mp4/data",
                           "license": "MIT (reported by Meiske)", "download_version": None},
                "split_status": status, "signer_independent": False,
                "limitations": ["Source labels are reference labels, not an independently validated BISINDO annotation.",
                                "No claim of generalization to a new signer.",
                                "Unknown recording ancestry is not evidence of independent takes."],
                "rows": rows}
    manifest["manifest_hash"] = canonical_hash(manifest)
    write_json(work / "manifest.json", manifest)
    summary = {label: dict(Counter(r["split"] for r in included if r["label"] == label)) for label in LABELS}
    write_json(work / "split_counts.json", {"split_status": status, "counts": summary})
    return manifest


def load_manifest(work):
    manifest = json.loads((Path(work) / "manifest.json").read_text())
    digest = manifest.pop("manifest_hash")
    if canonical_hash(manifest) != digest:
        raise ValueError("Manifest changed after split. Rebuild and version the dataset explicitly.")
    manifest["manifest_hash"] = digest
    spec = get_feature_spec(manifest.get("feature_version", FEATURE_VERSION))
    if manifest["labels"] != list(LABELS) or manifest["preprocess_hash"] != spec["preprocess_hash"]:
        raise ValueError("Manifest feature/label contract is incompatible.")
    return manifest
