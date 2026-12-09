"""Devanagari -> casual Roman Hinglish, for showing Nemotron 3.5's live text.

Follows everyday Hinglish spelling ("aap", "kuchh", "mein", "shaam") rather than a
scholarly scheme. Words already in Latin script pass through unchanged. English
words that the model wrote in Devanagari come out phonetic (वेबसाइट -> vebsaait);
Apex's final text replaces them at the next pause.
"""
import re

from indic_transliteration import sanscript

from score import schwa_delete

DEVA_WORD = re.compile(r"[ऀ-ॿ]+")
ANUSVARA = "ंँ"

# IAST -> Hinglish. Order matters: "ch" (IAST छ) before "c" (IAST च).
IAST_MAP = [
    ("ā", "aa"), ("ī", "i"), ("ū", "oo"), ("ṛ", "ri"), ("ē", "e"), ("ō", "o"), ("ŏ", "o"), ("ô", "o"),
    ("ś", "sh"), ("ṣ", "sh"), ("ṭ", "t"), ("ḍ", "d"), ("ṇ", "n"), ("ñ", "n"), ("ṅ", "n"), ("ṃ", "n"),
    ("m̐", "n"), ("ḥ", "h"), ("ḷ", "l"),
]
FIXES = {"men": "mein", "mem": "mein", "nahin": "nahin", "kya": "kya", "yah": "ye", "vah": "vo", "hun": "hoon"}


def _word(w: str) -> str:
    w = schwa_delete(w)
    w = re.sub(f"[{ANUSVARA}]", "ṃ", w)
    r = sanscript.transliterate(w, sanscript.DEVANAGARI, sanscript.IAST)
    r = re.sub(r"ch|c", lambda m: "chh" if m.group() == "ch" else "ch", r)
    for a, b in IAST_MAP:
        r = r.replace(a, b)
    r = re.sub(r"[^\x00-\x7f]", "", r)          # any leftover combining marks
    r = re.sub(r"aa$", "a", r)                   # word-final आ is written -a: "kya", "jaaega", "chuka"
    return FIXES.get(r, r)


def to_roman(text: str) -> str:
    text = text.replace("।", ".")
    return DEVA_WORD.sub(lambda m: _word(m.group()), text)


if __name__ == "__main__":
    for s in ["उसकी विल पावर के आगे बड़ी से बड़ी बीमारी भी कुछ नहीं कर सकती",
              "अगर आप अपनी वेबसाइट बनाना चाहते हो तो नीचे डिस्क्रिप्शन में आपको लिंक मिल जाएगा।",
              "मैं अराउंड साढ़े सात सौ videos बना चुका हूं", "शाम को क्या कर रहे हो"]:
        print(to_roman(s))
