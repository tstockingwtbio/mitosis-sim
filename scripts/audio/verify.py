# Transcribe many short clips with one Whisper model load (the cutter's self-check).
#   py -3 scripts/audio/verify.py <list.txt> <out.json> [model]
# list.txt: one audio path per line. Writes {"<path>": "heard text", ...}.
import json
import sys

import whisper

paths = [p.strip() for p in open(sys.argv[1], encoding="utf-8") if p.strip()]
model = whisper.load_model(sys.argv[3] if len(sys.argv) > 3 else "base.en")
out = {p: model.transcribe(p, language="en", fp16=False)["text"].strip() for p in paths}
with open(sys.argv[2], "w", encoding="utf-8") as f:
    json.dump(out, f)
