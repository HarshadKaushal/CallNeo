"""Caption engine: live text from Nemotron 3.5 (CPU), finals from Apex (GPU).

Moved from research/asr-bench/live_demo.py and split per stream:

    reader thread ─► Segmenter.push(100 ms chunk)
    engine thread, every 100 ms:
        each Segmenter.feed()           gain control, pause detection, accept audio
        recognizer.decode_streams(...)  one batched Nemotron step for all ready streams
        each Segmenter.after_decode()   live text (throttled) / utterance end ─► ApexWorker
    ApexWorker thread: one Apex pass at a time ─► final text

Messages go out through an emit(dict) callback given per stream; it must be thread-safe.
A live caption and the final that replaces it share a segmentId. A final with empty
text means "drop this line" (Apex heard no speech and the live text was only noise).
"""
import collections
import logging
import queue
import re
import threading
import time

import numpy as np

from .models import SR, Apex, make_recognizer
from .roman import to_roman

# Nemotron 3.5 is multilingual. With language "auto" it sometimes hears Hindi as Arabic (Urdu-looking
# script) or another language mid-sentence. Hindi and English are the only languages expected, so
# words in any other script are dropped from the live text (Apex's final rewrites the utterance anyway).
OTHER_SCRIPT = re.compile(r"[^\x00-\x7f\u0900-\u097f\u2000-\u206f]")


def live_text(words: list[str]) -> str:
    """Nemotron words -> Roman Hinglish live text, without words in unexpected scripts."""
    return to_roman(" ".join(w for w in words if not OTHER_SCRIPT.search(w)))

CHUNK = 0.1
CHUNK_SAMPLES = int(SR * CHUNK)
MAX_GAIN = 10.0
LIVE_INTERVAL = 0.2     # send live text at most this often per stream
NO_RTP_AFTER = 0.3      # no audio this long mid-utterance: feed silence so the pause is still seen
STATS_EVERY = 10.0
NO_SPEECH = {"", "nan"}  # Apex prints "nan" when it hears no speech (silence or noise)

log = logging.getLogger("captions.engine")


class Agc:
    """Rough stand-in for WebRTC auto gain, with a noise gate.

    Tracks the mic's noise floor; a chunk is speech when it is well above it.
    Gain is set from speech peaks only and capped, so silence is never pumped up
    (boosting the hiss made every chunk look like speech and fed noise to the models).
    """
    def __init__(self):
        self.recent = collections.deque(maxlen=int(10 / CHUNK))  # last 10 s of chunk levels
        self.floor, self.peak, self.gain = 0.003, 0.1, 1.0

    def __call__(self, x):
        rms = float(np.sqrt(np.mean(x ** 2))) if len(x) else 0.0
        if rms > 1e-4:  # ignore digital silence, which would drag the floor to zero
            self.recent.append(rms)
        if len(self.recent) >= 10:
            self.floor = float(np.percentile(self.recent, 20))  # robust to single quiet or loud chunks
        voiced = rms > max(2.5 * self.floor, 0.002)
        if voiced:
            self.peak = max(float(np.abs(x).max()), self.peak * 0.995)
            self.gain = min(0.5 / max(self.peak, 1e-4), MAX_GAIN)
        return np.clip(x * self.gain, -1.0, 1.0).astype(np.float32), voiced


class ApexWorker:
    """One thread, one queue: Apex re-transcribes each finished utterance.

    If Apex cannot load (no GPU, missing model) or fails on a job, the live text
    is sent as the final instead, so captions keep working without it.
    """
    def __init__(self, enabled: bool = True):
        self.q: queue.Queue = queue.Queue()
        self.model = None
        if enabled:
            try:
                t = time.perf_counter()
                self.model = Apex()
                self.model.transcribe(np.zeros(SR, dtype=np.float32))  # warm-up (CUDA kernels)
                log.info("Apex loaded in %.1f s", time.perf_counter() - t)
            except Exception:
                log.exception("Apex failed to load; finals will repeat the live text")
        threading.Thread(target=self._run, name="apex", daemon=True).start()

    def submit(self, job: dict):
        self.q.put(job)

    def stop(self):
        self.q.put(None)

    def _run(self):
        while True:
            job = self.q.get()
            if job is None:
                return
            live, final, apex_s = job["live"], job["live"], None
            started = time.perf_counter()
            if self.model is not None:
                try:
                    final = self.model.transcribe(job["audio"])
                    apex_s = time.perf_counter() - started
                except Exception:
                    log.exception("Apex failed on %s/%s; using live text", job["streamId"], job["segmentId"])
                    final = live
                if final.lower().strip(" .") in NO_SPEECH:
                    # a stray word or noise: drop the line; otherwise Apex missed real speech, keep live
                    final = "" if len(live.split()) <= 2 else live
            done = time.perf_counter()
            job["emit"]({"type": "caption", "streamId": job["streamId"], "segmentId": job["segmentId"],
                         "text": final, "isFinal": True, "startedAt": job["startedAt"]})
            log.info("final %s/%s audio=%.1fs queued=%.2fs apex=%s after_speech_end=%s | %s",
                     job["streamId"][:8], job["segmentId"], len(job["audio"]) / SR, started - job["queued_at"],
                     f"{apex_s:.2f}s" if apex_s is not None else "-",
                     f"{done - job['speech_end']:.2f}s" if job["speech_end"] else "?", final)


class Segmenter:
    """One per audio stream: a continuous Nemotron stream, pause detection and the utterance buffer.

    One Nemotron stream runs for the whole call: resetting it after every pause made each new
    utterance pay the model's ~1.2 s start-up again. Pauses come from the gain control's speech
    flag; live text is only the words since the last final (`committed` words are skipped).
    Everything except push() runs on the engine thread.
    """
    def __init__(self, stream_id, rec, emit, apex: ApexWorker, pause=0.8, max_utt=15.0, language="hi"):
        self.stream_id, self.rec, self.emit, self.apex = stream_id, rec, emit, apex
        self.pause, self.max_utt = pause, max_utt
        self.s = rec.create_stream()
        self.s.set_option("language", language)
        self.agc = Agc()
        self.inbox: collections.deque = collections.deque()  # raw float32 chunks from the reader thread
        self.closing = False
        self.last_audio = time.monotonic()
        self.audio_s = self.decode_s = 0.0  # for per-stream CPU logging
        self.win_chunks = self.win_voiced = 0  # input level stats since the last log line
        self.win_peak = 0.0
        self.seg = 0
        self.buf = []
        self.committed = 0        # words of the stream's running text already finalised
        self.absorbing = False    # after a final: words still arriving for the old utterance
        self.onset = self.last_voiced = None
        self.seg_start_ms = None  # wall-clock ms when this segment's speech began, for transcript timestamps
        self.silent_for = self.speech_len = 0.0
        self.shown, self.sent, self.sent_at = "", "", 0.0

    # reader thread
    def push(self, chunk: np.ndarray):
        self.inbox.append(chunk)

    # engine thread
    def feed(self):
        n = 0
        while self.inbox:
            self._accept(self.inbox.popleft())
            n += 1
        now = time.monotonic()
        if n:
            self.last_audio = now
        elif self.onset is not None and now - self.last_audio > NO_RTP_AFTER:
            self._accept(np.zeros(CHUNK_SAMPLES, dtype=np.float32))

    def _accept(self, raw):
        x, voiced = self.agc(raw)
        if voiced:
            self.absorbing = False  # new speech: later words belong to the new utterance
            self.last_voiced, self.silent_for = time.perf_counter(), 0.0
            if self.onset is None:
                self.onset = self.last_voiced
                if self.seg_start_ms is None:
                    self.seg_start_ms = int(time.time() * 1000 - CHUNK * 1000)  # the chunk began 100 ms ago
        else:
            self.silent_for += CHUNK
        if self.onset is not None:
            self.buf.append(raw)  # Apex gets the unboosted audio; Whisper models cope with low levels
            self.speech_len += CHUNK
        self.s.accept_waveform(SR, x)
        self.audio_s += len(raw) / SR
        self.win_chunks += 1
        self.win_voiced += voiced
        self.win_peak = max(self.win_peak, float(np.abs(raw).max()) if len(raw) else 0.0)

    def stats(self) -> str:
        """rtf, plus the input since the last call: seconds received, % judged speech, peak level.
        audio=0s means no RTP is arriving; peak near 0 means silence (mic off or muted at the source)."""
        n = self.win_chunks
        text = (f"{self.stream_id[:8]} rtf={self.decode_s / max(self.audio_s, 1e-6):.2f} "
                f"audio={n * CHUNK:.0f}s speech={100 * self.win_voiced / max(n, 1):.0f}% peak={self.win_peak:.3f}")
        self.win_chunks = self.win_voiced = 0
        self.win_peak = 0.0
        return text

    def _words(self):
        return self.rec.get_result(self.s).strip().split()

    def _started_at(self) -> int:
        if self.seg_start_ms is None:
            self.seg_start_ms = int(time.time() * 1000)
        return self.seg_start_ms

    def _send_live(self, now):
        self.emit({"type": "caption", "streamId": self.stream_id, "segmentId": self.seg,
                   "text": self.shown, "isFinal": False, "startedAt": self._started_at()})
        self.sent, self.sent_at = self.shown, now

    def after_decode(self):
        now = time.monotonic()
        w = self._words()
        if self.absorbing:  # the model is still emitting the end of the utterance just finalised
            self.committed = len(w)
        self.shown = live_text(w[self.committed:])
        if self.shown != self.sent and now - self.sent_at >= LIVE_INTERVAL:
            self._send_live(now)
        if self.onset is not None and (self.silent_for >= self.pause or self.speech_len >= self.max_utt):
            if self.shown:
                self._finish(now)
            elif self.silent_for >= self.pause:  # a noise blip with no words: drop it
                self.buf, self.onset, self.last_voiced, self.speech_len = [], None, None, 0.0
                self.seg_start_ms = None

    def _finish(self, now):
        if self.shown != self.sent:  # make sure the frontend has the line the final will replace
            self._send_live(now)
        if self.buf:
            self.apex.submit({"streamId": self.stream_id, "segmentId": self.seg, "emit": self.emit,
                              "audio": np.concatenate(self.buf), "live": self.shown,
                              "speech_end": self.last_voiced, "queued_at": time.perf_counter(),
                              "startedAt": self._started_at()})
        else:
            self.emit({"type": "caption", "streamId": self.stream_id, "segmentId": self.seg,
                       "text": self.shown, "isFinal": True, "startedAt": self._started_at()})
        self.committed, self.absorbing = len(self._words()), True
        self.seg += 1
        self.buf, self.onset, self.last_voiced, self.speech_len = [], None, None, 0.0
        self.shown, self.sent, self.seg_start_ms = "", "", None

    def flush(self):
        """Stream is closing: finish the open utterance, if any."""
        self.s.accept_waveform(SR, np.zeros(int(0.66 * SR), dtype=np.float32))  # flush right context
        self.s.input_finished()
        while self.rec.is_ready(self.s):
            self.rec.decode_stream(self.s)
        self.absorbing = False
        w = self._words()
        self.shown = live_text(w[self.committed:])
        if self.shown:
            self._finish(time.monotonic())


class Engine:
    """Owns the shared Nemotron recognizer, the Apex worker and the 100 ms decode loop."""

    def __init__(self, threads=4, pause=0.8, max_utt=15.0, apex=True, language="hi"):
        t = time.perf_counter()
        self.rec = make_recognizer(threads)
        s = self.rec.create_stream()  # warm-up
        s.set_option("language", language)
        s.accept_waveform(SR, np.zeros(SR, dtype=np.float32))
        while self.rec.is_ready(s):
            self.rec.decode_stream(s)
        log.info("Nemotron loaded in %.1f s (%d CPU threads)", time.perf_counter() - t, threads)
        self.apex = ApexWorker(apex)
        self.pause, self.max_utt, self.language = pause, max_utt, language
        self.lock = threading.Lock()
        self.streams: dict[str, Segmenter] = {}
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, name="engine", daemon=True)
        self._thread.start()

    def open(self, stream_id: str, emit) -> Segmenter:
        with self.lock:
            seg = Segmenter(stream_id, self.rec, emit, self.apex, self.pause, self.max_utt, self.language)
            self.streams[stream_id] = seg
        log.info("stream %s opened (%d active)", stream_id, len(self.streams))
        return seg

    def close(self, stream_id: str):
        """Flush and remove on the next tick (the decode thread owns the stream)."""
        with self.lock:
            seg = self.streams.get(stream_id)
            if seg:
                seg.closing = True

    def stop(self):
        self._stop.set()
        self._thread.join()
        self.apex.stop()

    def _run(self):
        next_tick = time.perf_counter()
        stats_at, busy = next_tick + STATS_EVERY, 0.0
        while not self._stop.is_set():
            next_tick += CHUNK
            delay = next_tick - time.perf_counter()
            if delay > 0:
                time.sleep(delay)
            elif delay < -1.0:
                log.warning("decode loop is %.1f s behind real time (CPU overloaded?)", -delay)
                next_tick = time.perf_counter()
            with self.lock:
                segs = list(self.streams.values())
                t = time.perf_counter()
                try:
                    self._tick(segs)
                except Exception:
                    log.exception("decode tick failed")
                busy += time.perf_counter() - t
            now = time.perf_counter()
            if now >= stats_at:
                if segs:
                    per = ", ".join(g.stats() for g in segs)
                    log.info("decode load %.0f%% of real time, %d streams: %s",
                             100 * busy / STATS_EVERY, len(segs), per)
                stats_at, busy = now + STATS_EVERY, 0.0

    def _tick(self, segs):
        for g in segs:
            g.feed()
        ready = [g for g in segs if self.rec.is_ready(g.s)]
        while ready:
            t = time.perf_counter()
            self.rec.decode_streams([g.s for g in ready])
            share = (time.perf_counter() - t) / len(ready)  # batched: split the step's time evenly
            for g in ready:
                g.decode_s += share
            ready = [g for g in ready if self.rec.is_ready(g.s)]
        for g in segs:
            if g.closing:
                g.flush()
                del self.streams[g.stream_id]
                log.info("stream %s closed after %.0f s of audio (%d active)",
                         g.stream_id, g.audio_s, len(self.streams))
            else:
                g.after_decode()
