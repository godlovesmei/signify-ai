"""Immutable checkpoint inference, bounded even if the HTTP request times out."""
import threading
import time
import numpy as np
from app.services.dataset_errors import DatasetError
from .contract import FEATURE_VERSION, FEATURE_VERSION_V2, LABELS, canonical_hash, get_feature_spec
from .features import InvalidSequence, preprocess
from .segmentation import SEGMENTATION, SEGMENTATION_V2


def score_logits(logits: np.ndarray, policy: dict) -> dict:
    """Apply optional temperature scaling, confidence/margin, and energy OOD gate."""
    arr = np.asarray(logits, dtype=np.float64)
    if arr.shape != (len(LABELS),) or not np.isfinite(arr).all():
        raise DatasetError(503, "invalid_model_output", "Keluaran model belum dapat digunakan.", True)
    temperature = float(policy.get("temperature", 1.0))
    if not np.isfinite(temperature) or temperature <= 0:
        temperature = 1.0
    scaled = arr / temperature
    shifted = scaled - float(np.max(scaled))
    exp_vals = np.exp(shifted)
    scores = exp_vals / float(np.sum(exp_vals))
    log_sum_exp = float(np.max(scaled) + np.log(np.sum(exp_vals)))
    energy = float(-temperature * log_sum_exp)
    order = np.argsort(scores)[::-1]
    first, second = int(order[0]), int(order[1])
    confidence, margin = float(scores[first]), float(scores[first] - scores[second])
    energy_threshold = policy.get("energy_threshold")
    energy_ok = energy_threshold is None or energy <= float(energy_threshold)
    recognized = (
        confidence >= float(policy["threshold"])
        and margin >= float(policy["margin"])
        and energy_ok
    )
    reason = None
    if not recognized:
        reason = "high_ood_energy" if (not energy_ok and confidence >= float(policy["threshold"])) else "insufficient_score_or_margin"
    return {
        "recognized": recognized,
        "first": first,
        "confidence": confidence,
        "margin": margin,
        "energy": round(energy, 4),
        "reason": reason,
        "top_k": [{"label": LABELS[int(i)], "confidence": float(scores[i])} for i in order[:3]],
    }


class WordRuntime:
    def __init__(self, settings):
        self.settings = settings
        self.model = self.metadata = None
        self.load_error = None
        self.slots = threading.BoundedSemaphore(settings.max_parallel_inference)

    def load(self):
        from .artifacts import load_artifact
        try:
            self.model, self.metadata = load_artifact(self.settings.artifact_dir, self.settings.inference_device)
            spec = get_feature_spec(self.metadata.get("feature_version", FEATURE_VERSION))
            import torch
            with torch.inference_mode():
                self.model(
                    torch.zeros((1, 8, spec["feature_count"]), device=self.settings.inference_device),
                    torch.tensor([8]),
                )
        except (OSError, ValueError, RuntimeError, KeyError) as error:
            self.model = self.metadata = None
            self.load_error = type(error).__name__

    def config(self):
        metadata = self.metadata
        feature_version = metadata.get("feature_version", FEATURE_VERSION) if metadata else FEATURE_VERSION
        spec = get_feature_spec(feature_version)
        segmentation_cfg = SEGMENTATION_V2 if feature_version == FEATURE_VERSION_V2 else SEGMENTATION
        return {"ready": metadata is not None, "task": "isolated_words_automatic_segments",
                "model_version": metadata["model_version"] if metadata else None,
                "architecture": metadata["architecture"] if metadata else None,
                "labels": list(LABELS), "preprocess": spec["preprocess"],
                "feature_version": feature_version,
                "extractor": metadata["extractor"] if metadata else None,
                "extractor_id": canonical_hash(metadata["extractor"]) if metadata else None,
                "policy": metadata["policy"] if metadata else None,
                "release_stage": metadata["release_stage"] if metadata else "not_ready",
                "stream": {"segmentation_location": "browser", "unit": "one final segment per attempt_id",
                           "per_word_buttons": False, "single_hand_is_valid": True, "segmentation": segmentation_cfg},
                "inference_device": self.settings.inference_device,
                "max_frames": 150, "max_body_bytes": self.settings.max_body_bytes}

    def predict(self, request):
        if self.metadata is None:
            raise DatasetError(503, "model_not_ready", "Model temporal belum tersedia.", True)
        metadata = self.metadata
        expected_feature_version = metadata.get("feature_version", FEATURE_VERSION)
        if (request.model_version != metadata["model_version"]
                or request.feature_version != expected_feature_version
                or request.extractor_id != canonical_hash(metadata["extractor"])):
            raise DatasetError(409, "model_contract_mismatch", "Muat ulang konfigurasi model dan ekstraktor.")
        if not self.slots.acquire(blocking=False):
            raise DatasetError(429, "inference_capacity", "Model sedang memproses segmen lain.", True)
        try:
            started = time.perf_counter()
            base = {"attempt_id": str(request.attempt_id), "model_version": metadata["model_version"],
                    "feature_version": expected_feature_version, "policy_status": metadata["policy"]["status"],
                    "release_stage": metadata["release_stage"]}
            try:
                transformed = preprocess(
                    request.landmarks,
                    request.mask,
                    request.timestamps_ms,
                    request.width,
                    request.height,
                    feature_version=expected_feature_version,
                )
            except InvalidSequence as error:
                return {**base, "decision": "INVALID_INPUT", "label": None, "class_index": None,
                        "confidence": None, "margin": None, "reason": error.code, "top_k": [],
                        "quality": None, "inference_ms": 0., "processing_ms": round((time.perf_counter() - started) * 1000, 3)}
            import torch
            values = torch.from_numpy(transformed.values).unsqueeze(0).to(self.settings.inference_device)
            lengths = torch.tensor([len(transformed.values)])
            model_start = time.perf_counter()
            with torch.inference_mode():
                logits = self.model(values, lengths)[0].cpu().numpy()
            inference_ms = (time.perf_counter() - model_start) * 1000
            scored = score_logits(logits, metadata["policy"])
            recognized = scored["recognized"]
            return {**base, "decision": "RECOGNIZED" if recognized else "UNRECOGNIZED",
                    "label": LABELS[scored["first"]] if recognized else None,
                    "class_index": scored["first"] if recognized else None,
                    "confidence": scored["confidence"], "margin": scored["margin"],
                    "energy": scored["energy"],
                    "reason": scored["reason"],
                    "top_k": scored["top_k"],
                    "quality": transformed.quality, "inference_ms": round(inference_ms, 3),
                    "processing_ms": round((time.perf_counter() - started) * 1000, 3)}
        finally:
            # This executes in the worker thread, not in the cancelled HTTP
            # coroutine. A timeout must not free capacity while Torch still runs.
            self.slots.release()

