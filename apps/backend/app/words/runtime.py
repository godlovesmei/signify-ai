"""Immutable checkpoint inference, bounded even if the HTTP request times out."""
import threading
import time
import numpy as np
from app.services.dataset_errors import DatasetError
from .contract import FEATURE_VERSION, LABELS, PREPROCESS, canonical_hash
from .features import InvalidSequence, preprocess
from .segmentation import SEGMENTATION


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
            import torch
            with torch.inference_mode():
                self.model(torch.zeros((1, 8, 147), device=self.settings.inference_device), torch.tensor([8]))
        except (OSError, ValueError, RuntimeError, KeyError) as error:
            self.model = self.metadata = None
            self.load_error = type(error).__name__

    def config(self):
        metadata = self.metadata
        return {"ready": metadata is not None, "task": "isolated_words_automatic_segments",
                "model_version": metadata["model_version"] if metadata else None,
                "architecture": metadata["architecture"] if metadata else None,
                "labels": list(LABELS), "preprocess": PREPROCESS,
                "feature_version": FEATURE_VERSION,
                "extractor": metadata["extractor"] if metadata else None,
                "extractor_id": canonical_hash(metadata["extractor"]) if metadata else None,
                "policy": metadata["policy"] if metadata else None,
                "release_stage": metadata["release_stage"] if metadata else "not_ready",
                "stream": {"segmentation_location": "browser", "unit": "one final segment per attempt_id",
                           "per_word_buttons": False, "single_hand_is_valid": True, "segmentation": SEGMENTATION},
                "inference_device": self.settings.inference_device,
                "max_frames": 150, "max_body_bytes": self.settings.max_body_bytes}

    def predict(self, request):
        if self.metadata is None:
            raise DatasetError(503, "model_not_ready", "Model temporal belum tersedia.", True)
        metadata = self.metadata
        if (request.model_version != metadata["model_version"] or request.feature_version != FEATURE_VERSION
                or request.extractor_id != canonical_hash(metadata["extractor"])):
            raise DatasetError(409, "model_contract_mismatch", "Muat ulang konfigurasi model dan ekstraktor.")
        if not self.slots.acquire(blocking=False):
            raise DatasetError(429, "inference_capacity", "Model sedang memproses segmen lain.", True)
        try:
            started = time.perf_counter()
            base = {"attempt_id": str(request.attempt_id), "model_version": metadata["model_version"],
                    "feature_version": FEATURE_VERSION, "policy_status": metadata["policy"]["status"],
                    "release_stage": metadata["release_stage"]}
            try:
                transformed = preprocess(request.landmarks, request.mask, request.timestamps_ms, request.width, request.height)
            except InvalidSequence as error:
                return {**base, "decision": "INVALID_INPUT", "label": None, "class_index": None,
                        "confidence": None, "margin": None, "reason": error.code, "top_k": [],
                        "quality": None, "inference_ms": 0., "processing_ms": round((time.perf_counter() - started) * 1000, 3)}
            import torch
            values = torch.from_numpy(transformed.values).unsqueeze(0).to(self.settings.inference_device)
            lengths = torch.tensor([len(transformed.values)])
            model_start = time.perf_counter()
            with torch.inference_mode():
                scores = torch.softmax(self.model(values, lengths), 1)[0].cpu().numpy()
            if scores.shape != (40,) or not np.isfinite(scores).all():
                raise DatasetError(503, "invalid_model_output", "Keluaran model belum dapat digunakan.", True)
            inference_ms = (time.perf_counter() - model_start) * 1000
            order = np.argsort(scores)[::-1]
            first, second = int(order[0]), int(order[1])
            confidence, margin = float(scores[first]), float(scores[first] - scores[second])
            policy = metadata["policy"]
            recognized = confidence >= policy["threshold"] and margin >= policy["margin"]
            return {**base, "decision": "RECOGNIZED" if recognized else "UNRECOGNIZED",
                    "label": LABELS[first] if recognized else None,
                    "class_index": first if recognized else None,
                    "confidence": confidence, "margin": margin,
                    "reason": None if recognized else "insufficient_score_or_margin",
                    "top_k": [{"label": LABELS[int(i)], "confidence": float(scores[i])} for i in order[:3]],
                    "quality": transformed.quality, "inference_ms": round(inference_ms, 3),
                    "processing_ms": round((time.perf_counter() - started) * 1000, 3)}
        finally:
            # This executes in the worker thread, not in the cancelled HTTP
            # coroutine. A timeout must not free capacity while Torch still runs.
            self.slots.release()

