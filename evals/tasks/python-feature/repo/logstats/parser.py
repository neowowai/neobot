import re
from dataclasses import dataclass
from datetime import datetime

LINE = re.compile(
    r"^(?P<ts>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}) "
    r"(?P<level>DEBUG|INFO|WARN|ERROR) "
    r"(?P<service>[\w.-]+): (?P<message>.*)$"
)


@dataclass(frozen=True)
class Entry:
    timestamp: datetime
    level: str
    service: str
    message: str


def parse_line(line):
    match = LINE.match(line.rstrip("\n"))
    if not match:
        return None
    try:
        timestamp = datetime.strptime(match["ts"], "%Y-%m-%dT%H:%M:%S")
    except ValueError:
        return None
    return Entry(timestamp, match["level"], match["service"], match["message"])


def read_entries(path):
    entries = []
    skipped = 0
    with open(path, encoding="utf-8") as handle:
        for line in handle:
            if not line.strip():
                continue
            entry = parse_line(line)
            if entry is None:
                skipped += 1
            else:
                entries.append(entry)
    return entries, skipped
