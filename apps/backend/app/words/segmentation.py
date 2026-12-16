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

SEGMENTATION_V2 = {
    "version": "motion-endpoint.v2",
    "status": "webcam_replay_calibrated",
    "prebuffer_ms": 200,
    "start_frames": 2,
    "start_velocity": 0.6,
    "stop_velocity": 0.28,
    "resume_velocity": 0.4,
    "velocity_ema_alpha": 0.6,
    "quiet_spike_grace": 1,
    "end_pause_ms": 320,
    "rearm_ms": 150,
    "minimum_segment_ms": 600,
    "maximum_segment_ms": 7000,
    "tracking_gap_ms": 350,
    "hand_exit_commit_ms": 300,
    "hand_exit_anchor_last_hand": True,
    "bypass_rearm_on_hand_exit": True,
    "min_peak_velocity": 0.45,
    "min_active_frames": 2,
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
    emitted_at_ms: float | None = None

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
        self._ema_velocity: float | None = None
        self._quiet_spikes = 0
        self._last_hand_timestamp_ms: float | None = None
        self._active_motion_frames = 0
        self._peak_raw_velocity = 0.0
        self.last_raw_velocity = 0.0
        self.last_velocity = 0.0
        self._last_timestamp_ms: float | None = None

    @property
    def quiet_elapsed_ms(self) -> float:
        if self.state != "COLLECTING" or self.quiet_since is None or self._last_timestamp_ms is None:
            return 0.0
        return max(0.0, self._last_timestamp_ms - self.quiet_since)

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

    def _finish(self, reason, valid, frames=None, motion_end=None, emitted_at=None):
        chosen = list(self.frames) if frames is None else list(frames)
        last_ts = chosen[-1].timestamp_ms if chosen else None
        resolved_motion_end = motion_end if motion_end is not None else (
            self.quiet_since if self.quiet_since is not None else last_ts
        )
        resolved_emitted_at = float(emitted_at) if emitted_at is not None else last_ts
        result = Segment(
            chosen,
            reason,
            valid,
            str(uuid4()),
            motion_end_ms=resolved_motion_end,
            emitted_at_ms=resolved_emitted_at,
        )
        self.frames = []
        bypass_rearm = bool(self.config.get("bypass_rearm_on_hand_exit", False)) and reason == "hand_exit"
        self.state = "WAITING" if bypass_rearm else "WAIT_REARM"
        self.rearm_since = None
        self.quiet_since = self.lost_since = None
        self._last_hand_timestamp_ms = None
        self.start_count = self.presence_count = 0
        self._quiet_spikes = 0
        self._active_motion_frames = 0
        self._peak_raw_velocity = 0.0
        return result

    def _has_sufficient_motion(self) -> bool:
        min_active = max(0, int(self.config.get("min_active_frames", 0) or 0))
        min_peak = float(self.config.get("min_peak_velocity", 0.0) or 0.0)
        if min_active > 0 and self._active_motion_frames < min_active:
            return False
        if np.isfinite(min_peak) and min_peak > 0.0 and self._peak_raw_velocity < min_peak:
            return False
        return True

    def _discard_to_waiting(self):
        self.frames = []
        self.state = "WAITING"
        self.rearm_since = None
        self.quiet_since = self.lost_since = None
        self._last_hand_timestamp_ms = None
        self.start_count = self.presence_count = 0
        self._quiet_spikes = 0
        self._active_motion_frames = 0
        self._peak_raw_velocity = 0.0
        return None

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
        ts = float(timestamp_ms)
        frame = Frame(ts, xy.copy(), observed.astype(np.uint8), width, height)
        hand, previous = self.observed_hand(frame), self.previous
        previous_hand = previous is not None and self.observed_hand(previous)
        current_body = self.body_coordinates(frame)
        raw_velocity = 0.0
        if previous and hand and previous_hand:
            before = self.body_coordinates(previous)
            raw_velocity = self.hand_velocity(frame, current_body, previous, before)
        alpha = float(self.config.get("velocity_ema_alpha", 1.0))
        if not np.isfinite(alpha) or alpha <= 0.0 or alpha > 1.0:
            alpha = 1.0
        if not hand or current_body is None:
            self._ema_velocity = 0.0
        elif self._ema_velocity is None or alpha >= 1.0:
            self._ema_velocity = raw_velocity
        else:
            self._ema_velocity = alpha * raw_velocity + (1.0 - alpha) * self._ema_velocity
        velocity = self._ema_velocity
        self.last_raw_velocity = raw_velocity
        self.last_velocity = velocity
        self._last_timestamp_ms = ts
        self.previous = frame
        self.prebuffer.append(frame)
        while self.prebuffer and ts - self.prebuffer[0].timestamp_ms > self.config["prebuffer_ms"]:
            self.prebuffer.popleft()
        if self.state == "WAIT_REARM":
            if velocity <= self.config["stop_velocity"]:
                self.rearm_since = self.rearm_since if self.rearm_since is not None else ts
                if ts - self.rearm_since >= self.config["rearm_ms"]:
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
            self.start_count = self.start_count + 1 if hand and raw_velocity >= self.config["start_velocity"] else 0
            if current_body is not None and max(self.start_count, self.presence_count) >= self.config["start_frames"]:
                self.state = "COLLECTING"
                self.frames = list(self.prebuffer)
                self.start_count = self.presence_count = 0
                self.quiet_since = self.lost_since = None
                self._quiet_spikes = 0
                self._last_hand_timestamp_ms = ts if hand else None
                self._active_motion_frames = 1 if raw_velocity > self.config["stop_velocity"] else 0
                self._peak_raw_velocity = raw_velocity
            return None
        self.frames.append(frame)
        age = ts - self.frames[0].timestamp_ms
        if not hand or current_body is None:
            self.quiet_since = None
            self._quiet_spikes = 0
            self.lost_since = self.lost_since if self.lost_since is not None else ts
            hand_exit_ms = self.config.get("hand_exit_commit_ms")
            if (hand_exit_ms is not None and hand_exit_ms > 0
                    and not hand and current_body is not None):
                anchor_ts = (
                    self._last_hand_timestamp_ms
                    if bool(self.config.get("hand_exit_anchor_last_hand", False))
                    and self._last_hand_timestamp_ms is not None
                    else self.lost_since
                )
                if ts - anchor_ts >= hand_exit_ms:
                    trimmed = self._trim_for_hand_exit()
                    if trimmed is not None and self._has_sufficient_motion():
                        return self._finish(
                            "hand_exit",
                            True,
                            frames=trimmed,
                            motion_end=trimmed[-1].timestamp_ms,
                            emitted_at=ts,
                        )
                    if not self._has_sufficient_motion():
                        return self._discard_to_waiting()
                    return self._finish("tracking_lost", False, emitted_at=ts)
                return None
            if ts - self.lost_since > self.config["tracking_gap_ms"]:
                return self._finish("tracking_lost", False, emitted_at=ts)
            return None
        self.lost_since = None
        self._last_hand_timestamp_ms = ts
        if previous_hand:
            if raw_velocity > self._peak_raw_velocity:
                self._peak_raw_velocity = raw_velocity
            if raw_velocity > self.config["stop_velocity"]:
                self._active_motion_frames += 1
        if age >= self.config["maximum_segment_ms"]:
            return self._finish("maximum_duration", False, emitted_at=ts)
        if not previous_hand:
            self.quiet_since = None
            self._quiet_spikes = 0
            return None
        stop_vel = float(self.config["stop_velocity"])
        resume_vel = float(self.config.get("resume_velocity", stop_vel))
        if not np.isfinite(resume_vel) or resume_vel < stop_vel:
            resume_vel = stop_vel
        max_spikes = max(0, int(self.config.get("quiet_spike_grace", 0)))
        if self.quiet_since is None:
            if velocity <= stop_vel:
                self.quiet_since = ts
                self._quiet_spikes = 0
        else:
            if velocity <= stop_vel:
                self._quiet_spikes = 0
            elif velocity <= resume_vel and self._quiet_spikes < max_spikes:
                self._quiet_spikes += 1
            else:
                self.quiet_since = None
                self._quiet_spikes = 0
        if (age >= self.config["minimum_segment_ms"] and self.quiet_since is not None
                and ts - self.quiet_since >= self.config["end_pause_ms"]):
            if not self._has_sufficient_motion():
                return self._discard_to_waiting()
            return self._finish("end_pause", True, emitted_at=ts)
        return None
