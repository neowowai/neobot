# logstats

Summarizes application logs. Python 3.9+, standard library only.

Each log line looks like this:

```
2026-03-14T09:15:02 ERROR payments: card declined for order 1182
```

a timestamp (local time, no time zone), a level (`DEBUG`, `INFO`, `WARN` or `ERROR`),
the service name, and the message. Blank lines are ignored; other lines that do not
match are counted as skipped.

## Command line

```
python3 -m logstats summary FILE [--level LEVEL] [--since YYYY-MM-DD]
python3 -m logstats errors FILE [--service NAME]
```

`summary` prints the number of entries, the first and last timestamp, and counts by
level and by service.

- `--level LEVEL` counts only entries of that level.
- `--since YYYY-MM-DD` counts only entries logged on or after that date, judged by the
  entry's own timestamp (no time zone conversion). It combines with `--level`.
  An invalid date is a usage error: logstats prints a message that includes the bad
  value to stderr and exits with status 2, like any other usage error.

`errors` lists the `ERROR` entries, optionally for one service.

A missing file prints an error and exits with status 1.

## Python API

- `logstats.parser.parse_line(line)` → `Entry` or `None`
- `logstats.parser.read_entries(path)` → `(entries, skipped)`
- `logstats.report.summarize(entries, level=None, since=None)` → a dict with `total`,
  `by_level`, `by_service`, `first` and `last`. `since` is a `datetime.date`; entries
  logged before that date are left out.
- `logstats.report.format_summary(summary, skipped=0)` → text

## Tests

```
python3 -m unittest discover -s tests
```
