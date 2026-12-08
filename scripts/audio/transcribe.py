# Word-level timestamps for one recording, with OpenAI Whisper (runs locally).
#   py -3 scripts/audio/transcribe.py <audio file> <out.json> [model]
# Writes {"words": [{"word": "...", "start": s, "end": s}, ...]}.
import json
import sys

import whisper

audio, out = sys.argv[1], sys.argv[2]
model_name = sys.argv[3] if len(sys.argv) > 3 else "base.en"
model = whisper.load_model(model_name)
result = model.transcribe(audio, language="en", word_timestamps=True, condition_on_previous_text=False, fp16=False)
words = [
    {"word": w["word"].strip(), "start": round(w["start"], 3), "end": round(w["end"], 3)}
    for seg in result["segments"]
    for w in seg.get("words", [])
]
with open(out, "w", encoding="utf-8") as f:
    json.dump({"model": model_name, "words": words}, f)
print(f"{len(words)} words")
