"""Bounded full video decoding. Only generated file paths enter argv; no shell."""
import json
import logging
import math
import os
from pathlib import Path
import shutil
import signal
import subprocess
from fractions import Fraction
import statistics
from app.services.dataset_errors import DatasetError

logger = logging.getLogger(__name__)


class VideoInspector:
    def __init__(self, settings):
        self.settings = settings

    def run_tool(self, tool, args, directory, name, file_limit=1048576, timeout_seconds=None):
        executable = shutil.which(tool)
        limiter = shutil.which("prlimit")
        if os.name != "posix" or not executable or not limiter:
            raise DatasetError(503, "media_tools_unavailable", "FFmpeg, FFprobe dan pembatas resource Linux diperlukan.")
        timeout = self.settings.process_timeout_seconds if timeout_seconds is None else timeout_seconds
        stdout, stderr = directory / (name + ".out"), directory / (name + ".err")
        command = [limiter, "--as=" + str(self.settings.process_memory_mib * 1024 * 1024),
                   "--cpu=" + str(timeout + 1),
                   "--fsize=" + str(file_limit), "--nofile=64", "--", executable, *args]
        environment = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "LANG": "C", "LC_ALL": "C",
                       "OMP_NUM_THREADS": "1", "OPENBLAS_NUM_THREADS": "1"}
        try:
            with stdout.open("wb") as out, stderr.open("wb") as err:
                process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=out, stderr=err,
                                           cwd=directory, env=environment, start_new_session=True)
                try:
                    result = process.wait(timeout=timeout)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait()
                    raise DatasetError(422, "media_processing_limit", "Pemeriksaan video melewati batas pemrosesan.") from None
            if result != 0 or stdout.stat().st_size > 1048576:
                raise DatasetError(422, "invalid_video", "Video tidak dapat dibaca atau didekode secara utuh.")
            return stdout.read_bytes()
        except OSError:
            raise DatasetError(503, "media_resource_unavailable", "Resource pemeriksaan video belum tersedia.") from None

    def extract_standardized_frames(self, source: Path, frames_dir: Path):
        """Extract standardized JPEG frames sequentially to disk inside prlimit bounds."""
        frames_dir.mkdir(parents=True, exist_ok=True)
        short_side = int(self.settings.preprocess_short_side_px)
        fps = int(self.settings.preprocess_target_fps)
        qscale = int(self.settings.preprocess_jpeg_qscale)
        vf = (
            f"fps={fps},"
            f"scale='if(lt(iw,ih),min({short_side},iw),-2)':'if(lt(iw,ih),-2,min({short_side},ih))',"
            "format=yuvj420p"
        )
        output_pattern = str(frames_dir / "frame_%04d.jpg")
        self.run_tool(
            self.settings.ffmpeg,
            [
                "-v", "error", "-nostdin", "-max_alloc", "67108864",
                "-protocol_whitelist", "file,pipe", "-format_whitelist", "avi,mov,matroska,webm",
                "-cpucount", "1", "-threads", "1", "-filter_threads", "1", "-filter_complex_threads", "1",
                "-i", str(source),
                "-map", "0:v:0", "-an", "-sn", "-dn",
                "-vf", vf,
                "-c:v", "mjpeg", "-q:v", str(qscale),
                "-map_metadata", "-1",
                "-f", "image2", output_pattern,
            ],
            source.parent,
            "preprocess_frames",
            file_limit=4 * 1024 * 1024,
            timeout_seconds=self.settings.preprocess_timeout_seconds,
        )

    def inspect_frame(self, frame_path: Path):
        """Verify an extracted JPEG frame is readable and return its dimensions and codec."""
        output = self.run_tool(
            self.settings.ffprobe,
            [
                "-v", "error", "-max_alloc", "67108864",
                "-protocol_whitelist", "file,pipe",
                "-show_streams", "-of", "json", str(frame_path),
            ],
            frame_path.parent,
            "probe_frame",
        )
        try:
            data = json.loads(output)
            videos = [s for s in data.get("streams", []) if s.get("codec_type") == "video"]
            if len(videos) != 1:
                raise ValueError()
            stream = videos[0]
            width, height = int(stream["width"]), int(stream["height"])
            codec = str(stream.get("codec_name") or "")
            if width <= 0 or height <= 0 or codec != "mjpeg":
                raise ValueError()
            return {"width": width, "height": height, "codec": codec}
        except (ValueError, KeyError, TypeError):
            raise DatasetError(422, "preprocess_frame_corrupt", "Frame hasil preprocessing tidak dapat dibaca.") from None

    def browser_preview(self, source: Path):
        """Create a temporary universally playable H.264 MP4 copy; never modify the submitted source."""
        target = source.parent / "preview.mp4"
        try:
            self.run_tool(self.settings.ffmpeg, [
                "-v", "error", "-nostdin", "-y", "-max_alloc", "67108864",
                "-protocol_whitelist", "file,pipe", "-format_whitelist", "avi,mov,matroska,webm",
                "-cpucount", "2", "-threads", "2", "-filter_threads", "1", "-i", str(source),
                "-map", "0:v:0", "-an", "-sn", "-dn",
                "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2:out_range=tv,format=yuv420p",
                "-c:v", "libx264", "-threads", "2",
                "-preset", "veryfast", "-profile:v", "main", "-level", "4.0",
                "-pix_fmt", "yuv420p", "-color_range", "tv",
                "-movflags", "+faststart",
                "-map_metadata", "-1", "-f", "mp4", str(target),
            ], source.parent, "preview", file_limit=self.settings.playback_max_bytes)
        except DatasetError:
            err_path = source.parent / "preview.err"
            err_tail = err_path.read_text(errors="replace")[:400].strip() if err_path.is_file() else ""
            if "libx264" in err_tail or "Unknown encoder" in err_tail:
                logger.warning("dataset_browser_preview_libx264_unavailable detail=%s", err_tail)
            raise
        if not target.is_file() or not 0 < target.stat().st_size <= self.settings.playback_max_bytes:
            raise DatasetError(422, "video_preview_failed", "Pratinjau video tidak dapat dibuat.")
        return target.read_bytes(), "video/mp4"

    def inspect(self, source: Path, policy):
        size_bytes = source.stat().st_size
        if size_bytes < policy.min_size_bytes:
            raise DatasetError(422, "video_too_small", "Ukuran video di bawah batas minimum policy.",
                               details={"size_bytes": size_bytes, "min_size_bytes": policy.min_size_bytes})
        if size_bytes > policy.max_size_bytes:
            raise DatasetError(413, "video_too_large", "Ukuran video melebihi policy aktif.")
        directory = source.parent
        common = ["-v", "error", "-max_alloc", "67108864", "-protocol_whitelist", "file,pipe",
                  "-format_whitelist", "avi,mov,matroska,webm"]
        output = self.run_tool(self.settings.ffprobe,
                               [*common, "-show_streams", "-show_format", "-of", "json", str(source)],
                               directory, "probe")
        try:
            data = json.loads(output)
            videos = [s for s in data["streams"] if s.get("codec_type") == "video"]
            if len(videos) != 1:
                raise ValueError()
            stream = videos[0]
            width, height = int(stream["width"]), int(stream["height"])
            codec = stream["codec_name"]
            rotation = next((float(s["rotation"]) for s in stream.get("side_data_list", [])
                             if "rotation" in s), float(stream.get("tags", {}).get("rotate", 0)))
            if (width <= 0 or height <= 0 or not codec
                    or not math.isfinite(rotation) or rotation % 90):
                raise ValueError()
            if int(rotation) % 180:
                width, height = height, width
            fmt = data["format"]["format_name"]
            if fmt == "avi":
                mime = "video/x-msvideo"
            elif "mov" in fmt.split(","):
                brand = data["format"].get("tags", {}).get("major_brand", "")
                mime = "video/quicktime" if brand.strip() == "qt" else "video/mp4"
            elif "matroska" in fmt.split(","):
                with source.open("rb") as handle:
                    prefix = handle.read(4096)
                mime = "video/webm" if b"webm" in prefix else "video/x-matroska"
            else:
                raise ValueError()
        except (ValueError, KeyError, TypeError, OverflowError, ZeroDivisionError):
            raise DatasetError(422, "video_metadata_incomplete", "Metadata atau stream video tidak lengkap.") from None
        if mime not in policy.allowed_mime_types:
            raise DatasetError(422, "container_not_allowed", "Container video tidak sesuai policy aktif.")
        if min(width, height) < policy.min_short_side_px or max(width, height) > policy.max_long_side_px:
            raise DatasetError(422, "resolution_not_allowed", "Resolusi video tidak sesuai policy aktif.")
        # Live MediaRecorder/WebM streams may report avg_frame_rate=0/0.
        # Validate the full stream and derive FPS from decoded frames/timestamps.
        progress = directory / "decode.progress"
        decoded = self.run_tool(self.settings.ffmpeg,
                      [*common, "-cpucount", "1", "-nostdin", "-xerror", "-err_detect", "explode", "-threads", "1",
                       "-filter_threads", "1", "-filter_complex_threads", "1", "-i", str(source),
                       "-map", "0:v:0", "-an", "-sn", "-dn", "-fps_mode", "passthrough",
                       "-enc_time_base", "demux", "-threads", "1",
                       "-progress", str(progress), "-f", "framecrc", "-"], directory, "decode")
        try:
            if progress.stat().st_size > 1048576:
                raise ValueError()
            values = dict(line.split("=", 1) for line in progress.read_text().splitlines() if "=" in line)
            frames = int(values["frame"])
            if frames <= 0 or values.get("progress") != "end":
                raise ValueError()
            # FFmpeg 6 progress may stop at the last PTS, excluding its duration.
            # Use decoded presentation intervals in the original demux time base.
            time_base = None
            first_pts = last_pts = end_pts = None
            decoded_frames = 0
            unique_crcs: set[str] = set()
            pts_intervals_ms: list[float] = []
            for line in decoded.decode("ascii").splitlines():
                if line.startswith("#tb 0: "):
                    if time_base is not None:
                        raise ValueError()
                    time_base = Fraction(line.split(":", 1)[1].strip())
                elif line and not line.startswith("#"):
                    stream_index, _dts, pts, frame_duration, _size, crc = line.split(",", 5)
                    pts, frame_duration = int(pts), int(frame_duration)
                    if (int(stream_index) != 0 or frame_duration <= 0
                            or (last_pts is not None and pts <= last_pts)):
                        raise ValueError()
                    if first_pts is None:
                        first_pts = pts
                    elif time_base is not None and last_pts is not None:
                        pts_intervals_ms.append(float((pts - last_pts) * time_base * 1000))
                    last_pts = pts
                    frame_end = pts + frame_duration
                    end_pts = frame_end if end_pts is None else max(end_pts, frame_end)
                    unique_crcs.add(crc.strip())
                    decoded_frames += 1
            if time_base is None or time_base <= 0 or decoded_frames != frames:
                raise ValueError()
            elapsed = (end_pts - first_pts) * time_base
            duration = math.ceil(elapsed * 1000)
            fps = float(frames / elapsed)
        except (OSError, KeyError, ValueError, ZeroDivisionError, OverflowError):
            raise DatasetError(422, "video_metadata_incomplete", "Durasi hasil dekode tidak tersedia.") from None
        if not policy.min_duration_ms <= duration <= policy.max_duration_ms:
            raise DatasetError(422, "duration_not_allowed", "Durasi aktual video tidak sesuai policy aktif.")
        if duration >= 3000 and frames >= 15 and len(unique_crcs) <= 1:
            raise DatasetError(422, "frozen_video", "Video terlihat statis tanpa perubahan frame; silakan rekam ulang.")
        if len(pts_intervals_ms) >= 2:
            median_dt = statistics.median(pts_intervals_ms)
            drop_threshold = max(1.8 * median_dt, 80.0)
            frame_drop_ratio = round(sum(1 for dt in pts_intervals_ms if dt > drop_threshold) / len(pts_intervals_ms), 4)
            mad = statistics.median(abs(dt - median_dt) for dt in pts_intervals_ms)
            pts_jitter_ms = round(1.4826 * mad, 2)
        else:
            frame_drop_ratio = 0.0
            pts_jitter_ms = 0.0
        frame_orientation = "landscape" if width > height else ("portrait" if height > width else "square")
        bitrate_kbps = round((size_bytes * 8.0) / float(elapsed) / 1000.0, 1)
        aspect_ratio = round(width / height, 4)
        unique_crc_ratio = round(len(unique_crcs) / frames, 4)
        return {
            "duration_ms": duration, "width": width, "height": height,
            "fps": fps, "mime_type": mime, "container": fmt, "codec": codec,
            "frame_count": frames, "frame_orientation": frame_orientation,
            "server_media_metrics": {
                "analyzer_version": "ffmpeg-framecrc-v1",
                "frame_drop_ratio": frame_drop_ratio,
                "pts_jitter_ms": pts_jitter_ms,
                "bitrate_kbps": bitrate_kbps,
                "aspect_ratio": aspect_ratio,
                "unique_crc_ratio": unique_crc_ratio,
            },
        }
