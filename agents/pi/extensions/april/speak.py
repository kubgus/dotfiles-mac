# /// script
# requires-python = ">=3.12,<3.14"
# dependencies = ["kokoro-onnx==0.6.1", "soundfile==0.14.0"]
# ///
"""Kokoro, loaded once: speak.py <voice>.

Reads {"text", "path"} per line, writes the speech to path as a wav and answers {"path"},
or {"error"} for a text it cannot speak.
"""
import json
import sys
from pathlib import Path

import soundfile as sf
from kokoro_onnx import Kokoro

MODEL = Path.home() / ".cache/kokoro-onnx"
SPEED = 1.25

kokoro = Kokoro(str(MODEL / "kokoro-v1.0.onnx"), str(MODEL / "voices-v1.0.bin"))
for line in sys.stdin:
    job = json.loads(line)
    try:
        samples, rate = kokoro.create(job["text"], voice=sys.argv[1], speed=SPEED, lang="en-us")
        sf.write(job["path"], samples, rate)
        answer = {"path": job["path"]}
    except Exception as error:
        answer = {"error": str(error)}
    print(json.dumps(answer), flush=True)
