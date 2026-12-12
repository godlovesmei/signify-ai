"""Reference automatic word segmenter for replay tests and the future browser port.

This is a prototype motion/endpointing policy, not a trained continuous-language
model. Create one instance per camera stream; no classifier label is used to
deduplicate events (the same word can be performed twice).
"""
from collections import deque
from dataclasses import dataclass
from uuid import uuid4
import numpy as np
from .contract import FEATURE_VERSION

SEGMENTATION = {
    "version": "motion-endpoint.v1", "status": "prototype_not_stream_validated",
    "prebuffer_ms": 200, "start_frames": 2, "start_velocity": .6,
    "stop_velocity": .25, "end_pause_ms": 400, "rearm_ms": 200,
    "minimum_segment_ms": 500, "maximum_segment_ms": 7000,
    "tracking_gap_ms": 200,
    "interaction": "one word at a time with a short neutral pause; no per-word button",
}


@dataclass
class Frame:
    timestamp_ms: float
    xy: np.ndarray
    mask: np.ndarray
    width: int
    height: int


@dataclass
class Segment:
    frames: list
    reason: str
    valid: bool
    attempt_id: str
    motion_end_ms: float | None = None

    def request(self, model_version, extractor_id, feature_version=FEATURE_VERSION):
        first = self.frames[0]
        return {"attempt_id": self.attempt_id, "model_version": model_version,
                "extractor_id": extractor_id, "feature_version": feature_version,
                "orientation": "unmirrored", "final": True, "width": first.width, "height": first.height,
                "timestamps_ms": [f.timestamp_ms - first.timestamp_ms for f in self.frames],
                "landmarks": [f.xy.tolist() for f in self.frames], "mask": [f.mask.tolist() for f in self.frames]}


class AutomaticSegmenter:
    def __init__(self, config=None):
        self.config = {**SEGMENTATION, **(config or {})}
        self.reset()

    def reset(self):
        self.state = "WAITING"
        self.previous = None
        self.prebuffer = deque()
        self.frames = []
        self.start_count = self.presence_count = 0
        self.quiet_since = self.lost_since = self.rearm_since = None
        self.dimensions = None

    @staticmethod
    def observed_hand(frame):
        return bool(max(frame.mask[:21].sum(), frame.mask[21:42].sum()) >= 10)

    @staticmethod
    def body_coordinates(frame):
        if not frame.mask[43] or not frame.mask[44]:
            return None
        pixels = frame.xy * [frame.width, frame.height]
        scale = np.linalg.norm(pixels[43] - pixels[44])
        if scale < 5:
            return None
        return (pixels - (pixels[43] + pixels[44]) / 2) / scale

    @staticmethod
    def hand_velocity(frame, current_body, previous, before):
        if previous is None or before is None or current_body is None:
            return 0.0
        dt_seconds = (frame.timestamp_ms - previous.timestamp_ms) / 1000.0
        if dt_seconds <= 0:
            return 0.0
        best = 0.0
        for start, end in ((0, 21), (21, 42)):
            common = (frame.mask[start:end] & previous.mask[start:end]).astype(bool)
            if int(common.sum()) >= 10:
                vel = float(
                    np.median(np.linalg.norm(current_body[start:end][common] - before[start:end][common], axis=1))
                    / dt_seconds
                )
                if vel > best:
                    best = vel
        return best

    def _trim_for_hand_exit(self):
        hand_indices = [idx for idx, frame in enumerate(self.frames) if self.observed_hand(frame)]
        if not hand_indices:
            return None
        trimmed = self.frames[hand_indices[0] : hand_indices[-1] + 1]
        if len(trimmed) < 8:
            return None
        span_ms = trimmed[-1].timestamp_ms - trimmed[0].timestamp_ms
        if span_ms < self.config["minimum_segment_ms"]:
            return None
        hand_fraction = sum(1 for frame in trimmed if self.observed_hand(frame)) / len(trimmed)
        shoulder_fraction = sum(1 for frame in trimmed if frame.mask[43] and frame.mask[44]) / len(trimmed)
        if hand_fraction < 0.7 or shoulder_fraction < 0.8:
            return None
        return trimmed

    def _finish(self, reason, valid, frames=None, motion_end=None):
        chosen = list(self.frames) if frames is None else list(frames)
        resolved_motion_end = motion_end if motion_end is not None else (
            self.quiet_since if self.quiet_since is not None else (
                chosen[-1].timestamp_ms if chosen else None
            )
        )
        result = Segment(chosen, reason, valid, str(uuid4()), motion_end_ms=resolved_motion_end)
        self.frames = []
        self.state = "WAIT_REARM"
        self.rearm_since = None
        self.quiet_since = self.lost_since = None
        self.start_count = self.presence_count = 0
        return result

    def push(self, timestamp_ms, landmarks, mask, width, height):
        xy, observed = np.asarray(landmarks, dtype=float), np.asarray(mask)
        if (xy.shape != (49, 2) or observed.shape != (49,) or not np.isfinite(xy).all()
                or not np.isfinite(timestamp_ms) or not np.isin(observed, [0, 1]).all()):
            raise ValueError("Invalid stream frame.")
        if self.previous and timestamp_ms <= self.previous.timestamp_ms:
            raise ValueError("Stream timestamps must strictly increase.")
        if self.dimensions and self.dimensions != (width, height):
            raise ValueError("Reset the stream after changing camera dimensions.")
        self.dimensions = width, height
        frame = Frame(float(timestamp_ms), xy.copy(), observed.astype(np.uint8), width, height)
        hand, previous = self.observed_hand(frame), self.previous
        current_body = self.body_coordinates(frame)
        velocity = 0.0
        if previous and hand and self.observed_hand(previous):
            before = self.body_coordinates(previous)
            velocity = self.hand_velocity(frame, current_body, previous, before)
        self.previous = frame
        self.prebuffer.append(frame)
        while self.prebuffer and timestamp_ms - self.prebuffer[0].timestamp_ms > self.config["prebuffer_ms"]:
            self.prebuffer.popleft()
        if self.state == "WAIT_REARM":
            if velocity <= self.config["stop_velocity"]:
                self.rearm_since = self.rearm_since if self.rearm_since is not None else timestamp_ms
                if timestamp_ms - self.rearm_since >= self.config["rearm_ms"]:
                    self.state = "WAITING"
            else:
                self.rearm_since = None
            return None
        if self.state == "WAITING":
            appeared = hand and (previous is None or not self.observed_hand(previous))
            if appeared:
                self.presence_count = 1
            elif hand and self.presence_count:
                self.presence_count += 1
            elif not hand:
                self.presence_count = 0
            self.start_count = self.start_count + 1 if hand and velocity >= self.config["start_velocity"] else 0
            if current_body is not None and max(self.start_count, self.presence_count) >= self.config["start_frames"]:
                self.state = "COLLECTING"
                self.frames = list(self.prebuffer)
                self.start_count = self.presence_count = 0
            return None
        self.frames.append(frame)
        age = timestamp_ms - self.frames[0].timestamp_ms
        if not hand or current_body is None:
            self.lost_since = self.lost_since if self.lost_since is not None else timestamp_ms
            hand_exit_ms = self.config.get("hand_exit_commit_ms")
            if (hand_exit_ms is not None and hand_exit_ms > 0
                    and not hand and current_body is not None):
                if timestamp_ms - self.lost_since >= hand_exit_ms:
                    trimmed = self._trim_for_hand_exit()
                    if trimmed is not None:
                        return self._finish("hand_exit", True, frames=trimmed, motion_end=trimmed[-1].timestamp_ms)
                    return self._finish("tracking_lost", False)
                return None
            if timestamp_ms - self.lost_since > self.config["tracking_gap_ms"]:
                return self._finish("tracking_lost", False)
            return None
        self.lost_since = None
        if age >= self.config["maximum_segment_ms"]:
            return self._finish("maximum_duration", False)
        if velocity <= self.config["stop_velocity"]:
            self.quiet_since = self.quiet_since if self.quiet_since is not None else timestamp_ms
        else:
            self.quiet_since = None
        if (age >= self.config["minimum_segment_ms"] and self.quiet_since is not None
                and timestamp_ms - self.quiet_since >= self.config["end_pause_ms"]):
            return self._finish("end_pause", True)
        return None
