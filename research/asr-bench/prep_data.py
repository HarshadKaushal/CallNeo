"""Build a small, fixed benchmark set: 16 kHz mono wavs + manifest.csv.

Categories:
  mixed  - Hindi-English code-switched (CoSHE-Eval, Trelis cs-fleurs-hineng read test)
  hi     - pure Hindi read speech (FLEURS hi_in test)
  en     - pure English read speech (FLEURS en_us test)
"""
import csv, io, random, sys, tarfile
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf
from datasets import Audio, load_dataset
from huggingface_hub import hf_hub_download

ROOT = Path(__file__).parent
OUT = ROOT / "data"
SR = 16000
MAX_SEC = 29.5
N = int(sys.argv[1]) if len(sys.argv) > 1 else 40  # clips per source
SEED = int(sys.argv[2]) if len(sys.argv) > 2 else 0
random.seed(SEED)

rows = []


def save(cat, src, idx, audio, sr, ref):
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    if sr != SR:
        audio = librosa.resample(audio.astype(np.float32), orig_sr=sr, target_sr=SR)
    dur = len(audio) / SR
    if dur > MAX_SEC or dur < 1.0 or not ref.strip():
        return False
    p = OUT / cat / f"{src}_{idx}.wav"
    p.parent.mkdir(parents=True, exist_ok=True)
    sf.write(p, audio, SR, subtype="PCM_16")
    rows.append({"id": f"{src}_{idx}", "path": str(p.relative_to(ROOT)), "category": cat,
                 "source": src, "duration": round(dur, 2), "ref": ref.strip()})
    return True


def from_hf(repo, split, text_col, cat, src):
    ds = load_dataset(repo, split=split, streaming=True)
    ds = ds.cast_column("audio", Audio(decode=False)).shuffle(seed=SEED, buffer_size=400)
    got = 0
    for i, ex in enumerate(ds):
        a = ex["audio"]
        data = a.get("bytes") or open(a["path"], "rb").read()
        audio, sr = sf.read(io.BytesIO(data), dtype="float32")
        if save(cat, src, i, audio, sr, ex[text_col]):
            got += 1
        if got >= N:
            break
    print(f"{src}: {got} clips")


def from_fleurs(locale, cat):
    tsv = hf_hub_download("google/fleurs", f"data/{locale}/test.tsv", repo_type="dataset")
    tgz = hf_hub_download("google/fleurs", f"data/{locale}/audio/test.tar.gz", repo_type="dataset")
    # TSV (no header): id, file_name, raw_transcription, transcription, phonemes, num_samples, gender
    refs = {}
    with open(tsv, encoding="utf-8") as f:
        for line in f:
            parts = line.rstrip("\n").split("\t")
            refs[parts[1]] = parts[2]
    names = sorted(refs)
    random.shuffle(names)
    wanted = set(names[: N * 2])
    got = 0
    with tarfile.open(tgz) as tf:
        for m in tf:
            name = Path(m.name).name
            if name not in wanted or got >= N:
                continue
            audio, sr = sf.read(io.BytesIO(tf.extractfile(m).read()), dtype="float32")
            if save(cat, f"fleurs_{locale}", Path(name).stem, audio, sr, refs[name]):
                got += 1
    print(f"fleurs_{locale}: {got} clips")


if __name__ == "__main__":
    from_hf("soketlabs/CoSHE-Eval", "eval", "transcription", "mixed", "coshe")
    from_hf("Trelis/cs-fleurs-hineng-read-test", "test", "transcription", "mixed", "csfleurs")
    from_fleurs("hi_in", "hi")
    from_fleurs("en_us", "en")
    with open(ROOT / "manifest.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    tot = sum(r["duration"] for r in rows)
    print(f"manifest: {len(rows)} clips, {tot/60:.1f} min")
