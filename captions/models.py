"""Model loading for the caption service.

Same settings as the research scripts (research/asr-bench/run_sherpa.py make() and
run_whisper.py Runner("apex")), but with model paths taken from CAPTIONS_MODELS_DIR
(default: ../research/asr-bench/models) and no conversion step: the Apex
CTranslate2 folder must already exist (run_whisper.py apex creates it).
"""

import os
from pathlib import Path

os.environ.setdefault(
    "HF_HUB_OFFLINE", "1"
)  # Apex tokenizer is in the HF cache; the downloader hangs on this network

import numpy as np

SR = 16000
MODELS_DIR = Path(
    os.environ.get(
        "CAPTIONS_MODELS_DIR",
        Path(__file__).resolve().parent.parent / "research" / "asr-bench" / "models",
    )
)
# 560 ms build: the 160 ms build needs ~2.7x the CPU and was slower live next to Apex
NEMOTRON = "sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-560ms-int8-2026-06-11"
APEX_REPO = "Oriserve/Whisper-Hindi2Hinglish-Apex"  # tokenizer + feature extractor, from the HF cache


def make_recognizer(threads: int = 4):
    import sherpa_onnx

    md = MODELS_DIR / "sherpa" / NEMOTRON
    if not md.exists():
        raise FileNotFoundError(
            f"Nemotron model not found at {md} (set CAPTIONS_MODELS_DIR)"
        )
    return sherpa_onnx.OnlineRecognizer.from_transducer(
        tokens=str(md / "tokens.txt"),
        encoder=str(md / "encoder.int8.onnx"),
        decoder=str(md / "decoder.int8.onnx"),
        joiner=str(md / "joiner.int8.onnx"),
        num_threads=threads,
        sample_rate=SR,
        feature_dim=80,
        decoding_method="greedy_search",
        provider="cpu",
    )


class Apex:
    """Oriserve Apex (Whisper) through CTranslate2 int8_float16 on the GPU. Not thread-safe."""

    def __init__(self, device: str = "cuda"):
        import ctranslate2
        from transformers import WhisperFeatureExtractor, WhisperTokenizer

        path = MODELS_DIR / "apex"
        if not (path / "model.bin").exists():
            raise FileNotFoundError(
                f"Apex CTranslate2 model not found at {path} "
                "(run research/asr-bench/run_whisper.py apex once to convert it)"
            )
        self._ct2 = ctranslate2
        self.model = ctranslate2.models.Whisper(
            str(path),
            device=device,
            compute_type="int8_float16" if device == "cuda" else "int8",
        )
        self.fe = WhisperFeatureExtractor.from_pretrained(APEX_REPO)
        self.tok = WhisperTokenizer.from_pretrained(APEX_REPO)
        self.prompt = self.tok.convert_tokens_to_ids(
            ["<|startoftranscript|>", "<|en|>", "<|transcribe|>", "<|notimestamps|>"]
        )
        assert self.tok.unk_token_id not in self.prompt

    def transcribe(self, audio: np.ndarray) -> str:
        feats = self.fe(audio, sampling_rate=SR, return_tensors="np").input_features
        sv = self._ct2.StorageView.from_array(
            np.ascontiguousarray(feats, dtype=np.float32)
        )
        r = self.model.generate(
            sv,
            [self.prompt],
            beam_size=1,
            max_length=448,
            suppress_blank=True,
            repetition_penalty=1.05,
        )
        return self.tok.decode(r[0].sequences_ids[0], skip_special_tokens=True).strip()
