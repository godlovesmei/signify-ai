"""Shared artifact integrity checks. Loading a model never imports training jobs."""
import hashlib
import json
from pathlib import Path
from .contract import FEATURE_VERSION, LABELS, canonical_hash, get_feature_spec


def file_hash(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def write_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n")
    temporary.replace(path)


def load_artifact(directory, device="cpu"):
    import torch
    from .model import build_word_model
    directory = Path(directory)
    metadata = json.loads((directory / "manifest.json").read_text())
    artifact_hash = metadata.pop("artifact_hash")
    if canonical_hash(metadata) != artifact_hash:
        raise ValueError("Artifact manifest checksum mismatch.")
    metadata["artifact_hash"] = artifact_hash
    feature_version = metadata.get("feature_version", FEATURE_VERSION)
    spec = get_feature_spec(feature_version)
    input_size = int(metadata.get("input_size", spec["feature_count"]))
    if (metadata["labels"] != list(LABELS) or metadata["preprocess_hash"] != spec["preprocess_hash"]
            or input_size != spec["feature_count"]
            or file_hash(directory / "model.pt") != metadata["checkpoint_sha256"]):
        raise ValueError("Artifact label, preprocessing, or checkpoint contract mismatch.")
    model = build_word_model(
        metadata["architecture"],
        input_size=input_size,
        hidden_size=metadata["hidden_size"],
        dropout=metadata["dropout"],
    )
    model.load_state_dict(torch.load(directory / "model.pt", map_location="cpu", weights_only=True))
    model.to(device).eval()
    return model, metadata
