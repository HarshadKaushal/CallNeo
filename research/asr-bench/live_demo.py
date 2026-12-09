r"""Live caption demo: streaming partials from Nemotron 3.5 (CPU) + Apex finals (GPU).

    mic -> gain control -> Nemotron 3.5 streaming -> Devanagari->Roman -> grey live text
                              \- pause detected -> Apex re-transcribes the utterance -> final text

usage:
    python live_demo.py                       # microphone, Ctrl+C to stop
    python live_demo.py --file data/mixed/coshe_14.wav   # play a file in real time instead
    options: --model nemotron35 | nemotron35_160   --pause 0.8   --max-utt 15   --threads 4   --no-apex

Per utterance it logs (logs/live_<time>.jsonl, summary printed at the end):
Each utterance's audio (as Apex heard it) is saved to logs/live_<time>/seg_NNN.wav.
    first_word_s  : speech onset -> first live text on screen
    final_s       : end of speech -> Apex final on screen (includes the pause wait)
    apex_s        : Apex compute time for the utterance
    changed_pct   : % of words that changed when the final replaced the live text
Speech onset/end come from a simple energy threshold, so treat them as approximate.
"""
import argparse, collections, json, os, queue, shutil, statistics, sys, threading, time
from pathlib import Path

os.environ.setdefault("HF_HUB_OFFLINE", "1")  # Apex tokenizer is cached; the HF downloader hangs on this network

import numpy as np
import soundfile as sf

import jiwer

from roman import to_roman
from run_sherpa import MODELS, make
from score import skeleton

ROOT = Path(__file__).parent
SR, CHUNK = 16000, 0.1
MAX_GAIN = 10.0
GREY, BOLD, RESET, CLEAR = "\x1b[90m", "\x1b[1m", "\x1b[0m", "\r\x1b[2K"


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


class Screen:
    """One grey live line at the bottom; finals print above it."""
    def __init__(self):
        os.system("")  # turn on ANSI escapes in the Windows console
        self.lock, self.live = threading.Lock(), ""

    def _fit(self, s):
        w = shutil.get_terminal_size((100, 20)).columns - 4
        return s if len(s) <= w else "…" + s[-w:]

    def partial(self, text):
        with self.lock:
            self.live = text
            sys.stdout.write(CLEAR + GREY + self._fit(text) + RESET)
            sys.stdout.flush()

    def final(self, text, note):
        with self.lock:
            sys.stdout.write(CLEAR + BOLD + text + RESET + "  " + GREY + note + RESET + "\n")
            sys.stdout.write(GREY + self._fit(self.live) + RESET)
            sys.stdout.flush()


def mic_source(q, stop):
    import sounddevice as sd

    def cb(indata, frames, t, status):
        q.put((indata[:, 0].copy(), time.perf_counter()))
    with sd.InputStream(samplerate=SR, channels=1, dtype="float32", blocksize=int(SR * CHUNK), callback=cb):
        while not stop.is_set():
            time.sleep(0.05)
    q.put(None)


def file_source(path, q, stop):
    audio, sr = sf.read(path, dtype="float32", always_2d=True)
    assert sr == SR, f"{path} is {sr} Hz; need 16 kHz"
    audio = np.concatenate([audio[:, 0], np.zeros(int(1.5 * SR), dtype=np.float32)])  # trailing silence
    step, t0 = int(SR * CHUNK), time.perf_counter()
    for i, k in enumerate(range(0, len(audio), step)):
        if stop.is_set():
            break
        due = t0 + (i + 1) * CHUNK  # this chunk's audio has "arrived" only now
        time.sleep(max(0.0, due - time.perf_counter()))
        q.put((audio[k:k + step], due))
    q.put(None)


NO_SPEECH = {"", "nan"}  # Apex prints "nan" when it hears no speech (silence or noise)


def changed_pct(live, final):
    """Word edits between what was on screen and the final, as % of the longer of the two."""
    a, b = skeleton(live).split(), skeleton(final).split()
    if not a and not b:
        return 0.0
    if not a or not b:
        return 100.0
    o = jiwer.process_words(" ".join(a), " ".join(b))
    return 100.0 * (o.substitutions + o.deletions + o.insertions) / max(len(a), len(b))


def apex_worker(jobs, screen, log, results, audio_dir):
    from run_whisper import Runner
    runner = Runner("apex")
    runner.transcribe(np.zeros(SR, dtype=np.float32))  # warm-up
    jobs.ready.set()
    while True:
        job = jobs.get()
        if job is None:
            break
        t = time.perf_counter()
        final = runner.transcribe(job["audio"])[0].strip()
        done = time.perf_counter()
        wav = audio_dir / f"seg_{job['seg']:03d}.wav"
        sf.write(wav, job["audio"], SR)
        no_speech = final.lower().strip(".") in NO_SPEECH
        rec = {"seg": job["seg"], "live": job["live"], "final": final, "apex_no_speech": no_speech,
               "first_word_s": job["first_word_s"],
               "final_s": round(done - job["speech_end"], 2) if job["speech_end"] else None,
               "apex_s": round(done - t, 2),
               "changed_pct": None if no_speech else round(changed_pct(job["live"], final), 1),
               "audio_s": round(len(job["audio"]) / SR, 1), "peak": round(float(np.abs(job["audio"]).max()), 4),
               "wav": wav.name}
        log.write(json.dumps(rec, ensure_ascii=False) + "\n"); log.flush()
        if no_speech:
            if len(job["live"].split()) <= 2:  # a stray word or noise: show nothing
                continue
            final = job["live"]  # Apex missed real speech: keep the live text rather than "nan"
        results.append(rec)
        fw = f"{rec['first_word_s']:.2f}s" if rec["first_word_s"] is not None else "?"
        fs = f"{rec['final_s']:.2f}s" if rec["final_s"] is not None else "?"
        cp = f"{rec['changed_pct']:.0f}% changed" if rec["changed_pct"] is not None else "Apex heard no speech, kept live text"
        screen.final(final or "(nothing)", f"[first word {fw} · final {fs} after speech end · Apex {rec['apex_s']}s · {cp} · {wav.name}]")


def main():
    ap = argparse.ArgumentParser()
    # 560 ms is the default: the 160 ms build needs ~2.7x the CPU and was slower live next to Apex
    ap.add_argument("--model", default="nemotron35", choices=[k for k in MODELS if k.startswith("nemotron35")])
    ap.add_argument("--file")
    ap.add_argument("--pause", type=float, default=0.8, help="silence (s) that ends an utterance")
    ap.add_argument("--max-utt", type=float, default=15.0, help="force a final after this many seconds")
    ap.add_argument("--threads", type=int, default=4)
    ap.add_argument("--no-apex", action="store_true")
    a = ap.parse_args()

    screen = Screen()
    print(f"loading {a.model} (CPU){'' if a.no_apex else ' and Apex (GPU)'}…")
    rec = make(a.threads, a.model)
    session = time.strftime("%Y%m%d_%H%M%S")
    audio_dir = ROOT / "logs" / f"live_{session}"
    audio_dir.mkdir(parents=True, exist_ok=True)
    log = open(ROOT / "logs" / f"live_{session}.jsonl", "w", encoding="utf-8")
    results, jobs = [], queue.Queue()
    jobs.ready = threading.Event()
    worker = None
    if not a.no_apex:
        worker = threading.Thread(target=apex_worker, args=(jobs, screen, log, results, audio_dir), daemon=True)
        worker.start()
        jobs.ready.wait()

    q, stop = queue.Queue(), threading.Event()
    src = threading.Thread(target=file_source if a.file else mic_source,
                           args=((a.file, q, stop) if a.file else (q, stop)), daemon=True)
    agc = Agc()

    def new_stream():
        s = rec.create_stream()
        s.set_option("language", "auto")
        return s

    # One stream runs for the whole session: resetting it after every pause made each
    # new utterance pay the model's ~1.2 s start-up again. Pauses are found from the
    # gain control's speech flag, and the live line shows only words since the last final.
    s, seg, buf = new_stream(), 0, []
    committed = 0            # words of the stream's running text already sent to Apex
    absorbing = False        # after a final: words still arriving for the old utterance
    onset = first_shown = last_voiced = None
    silent_for, speech_len, shown = 0.0, 0.0, ""
    print(f"{GREY}grey = live text ({a.model}), bold = Apex final. "
          f"{'Playing ' + a.file if a.file else 'Speak now; Ctrl+C to stop.'}{RESET}\n")
    src.start()

    def words():
        return rec.get_result(s).strip().split()

    def finish_segment():
        nonlocal seg, buf, committed, absorbing, onset, first_shown, last_voiced, speech_len, shown
        w = words()
        live = to_roman(" ".join(w[committed:]))
        if live and buf and not a.no_apex:
            jobs.put({"seg": seg, "audio": np.concatenate(buf), "live": live,
                      "first_word_s": round(first_shown - onset, 2) if (first_shown and onset) else None,
                      "speech_end": last_voiced})
        elif live and a.no_apex:
            screen.final(live, "[live text only]")
        committed, absorbing = len(w), True
        seg, buf, onset, first_shown, last_voiced, speech_len, shown = seg + 1, [], None, None, None, 0.0, ""
        screen.partial("")

    try:
        while True:
            item = q.get()
            if item is None:
                break
            raw, arrived = item
            x, voiced = agc(raw)
            if voiced:
                absorbing = False  # new speech: later words belong to the new utterance
                last_voiced, silent_for = arrived, 0.0
                if onset is None:
                    onset = arrived - CHUNK
            else:
                silent_for += CHUNK
            if onset is not None:
                buf.append(raw)  # Apex gets the unboosted audio; Whisper models cope with low levels
                speech_len += CHUNK
            s.accept_waveform(SR, x)
            while rec.is_ready(s):
                rec.decode_stream(s)
            w = words()
            if absorbing:  # the model is still emitting the end of the utterance just finalised
                committed = len(w)
            text = to_roman(" ".join(w[committed:]))
            if text != shown:
                if text and first_shown is None:
                    first_shown = time.perf_counter()
                shown = text
                screen.partial(text)
            if onset is not None and (silent_for >= a.pause or speech_len >= a.max_utt):
                if text:
                    finish_segment()
                elif silent_for >= a.pause:  # a noise blip with no words: drop it
                    buf, onset, last_voiced, speech_len = [], None, None, 0.0
    except KeyboardInterrupt:
        stop.set()
    s.input_finished()
    while rec.is_ready(s):
        rec.decode_stream(s)
    absorbing = False
    finish_segment()
    if worker:
        jobs.put(None)
        worker.join()
    log.close()

    print("\n")
    if results:
        def med(k):
            xs = [r[k] for r in results if r[k] is not None]
            return f"{statistics.median(xs):.2f}" if xs else "?"
        print(f"{len(results)} utterances · median first word {med('first_word_s')} s · "
              f"median final after speech end {med('final_s')} s · median Apex compute {med('apex_s')} s · "
              f"median words changed {med('changed_pct')}%")
        print(f"log: {log.name}")


if __name__ == "__main__":
    main()
