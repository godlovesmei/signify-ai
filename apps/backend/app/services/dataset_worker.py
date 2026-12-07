"""Single-concurrency crash-recoverable background worker for preprocessing and exports."""
import logging
import threading
from uuid import uuid4
from app.services.dataset_errors import DatasetError

logger = logging.getLogger(__name__)


class DatasetPipelineWorker:
    """Processes at most one preprocessing or export job at a time to stay within 512 MiB."""

    def __init__(self, gateway, preprocessor, exporter, media_slot: threading.Semaphore):
        self.gateway = gateway
        self.preprocessor = preprocessor
        self.exporter = exporter
        self.settings = gateway.settings
        self.media_slot = media_slot
        self._stop = threading.Event()
        self._wake = threading.Event()
        self._thread: threading.Thread | None = None
        self._run_lock = threading.Lock()

    def start(self):
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, name="dataset-pipeline-worker", daemon=True)
        self._thread.start()

    def stop(self, timeout: float = 5.0):
        self._stop.set()
        self._wake.set()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=timeout)
        self._thread = None

    def notify(self):
        self._wake.set()

    def run_once(self) -> bool:
        """Execute at most one queued preprocessing job, export job, or raw purge recovery."""
        with self._run_lock:
            self.media_slot.acquire()
            try:
                lease_id = str(uuid4())
                try:
                    job = self.gateway.claim_next_preprocessing_job(
                        lease_id=lease_id,
                        lease_seconds=self.settings.worker_lease_seconds,
                        max_attempts=self.settings.preprocess_max_attempts,
                    )
                except DatasetError as error:
                    logger.warning("dataset_worker_claim_preprocessing_failed code=%s", error.code)
                    job = None
                if job:
                    self.preprocessor.process_claimed_job(job)
                    return True

                try:
                    export_job = self.gateway.claim_next_export_job(
                        lease_id=lease_id,
                        lease_seconds=self.settings.export_lease_seconds,
                    )
                except DatasetError as error:
                    logger.warning("dataset_worker_claim_export_failed code=%s", error.code)
                    export_job = None
                if export_job:
                    self.exporter.process_claimed_export(export_job)
                    return True
            finally:
                self.media_slot.release()

            recovered = self.exporter.recover_pending_raw_purges()
            return recovered > 0

    def _loop(self):
        while not self._stop.is_set():
            did_work = False
            try:
                did_work = self.run_once()
            except Exception:
                logger.exception("dataset_worker_iteration_failed")
            if did_work and not self._stop.is_set():
                continue
            self._wake.wait(timeout=self.settings.worker_poll_interval_seconds)
            self._wake.clear()
