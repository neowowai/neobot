import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

SAMPLE = """\
2026-02-28T22:10:00 INFO api: started
2026-03-01T08:00:00 INFO api: GET /orders 200
2026-03-01T09:30:12 WARN payments: retrying charge for order 1180
2026-03-01T23:59:59 ERROR payments: card declined for order 1181

this line is not a log entry
2026-03-02T00:00:00 INFO api: GET /orders 200
2026-03-02T10:45:00 ERROR api: timeout calling inventory
2026-03-03T07:05:30 DEBUG inventory: cache warmed
2026-03-03T18:20:00 ERROR payments: card declined for order 1199
"""


def write_log(test_case, text=SAMPLE):
    handle = tempfile.NamedTemporaryFile("w", suffix=".log", delete=False, encoding="utf-8")
    handle.write(text)
    handle.close()
    test_case.addCleanup(os.unlink, handle.name)
    return handle.name


def run_cli(*args):
    return subprocess.run(
        [sys.executable, "-m", "logstats", *args],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=30,
    )
