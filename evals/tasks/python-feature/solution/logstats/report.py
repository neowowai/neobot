from collections import Counter

LEVELS = ("DEBUG", "INFO", "WARN", "ERROR")


def summarize(entries, level=None, since=None):
    selected = [
        entry
        for entry in entries
        if (level is None or entry.level == level) and (since is None or entry.timestamp.date() >= since)
    ]
    levels = Counter(entry.level for entry in selected)
    services = Counter(entry.service for entry in selected)
    timestamps = [entry.timestamp for entry in selected]
    return {
        "total": len(selected),
        "by_level": {name: levels[name] for name in LEVELS if levels[name]},
        "by_service": dict(sorted(services.items())),
        "first": min(timestamps) if timestamps else None,
        "last": max(timestamps) if timestamps else None,
    }


def format_summary(summary, skipped=0):
    lines = ["Entries: {}".format(summary["total"])]
    if summary["first"] is not None:
        lines.append("From: {:%Y-%m-%d %H:%M:%S}".format(summary["first"]))
        lines.append("To: {:%Y-%m-%d %H:%M:%S}".format(summary["last"]))
    lines.append("By level:")
    for name, count in summary["by_level"].items():
        lines.append("  {}: {}".format(name, count))
    lines.append("By service:")
    for name, count in summary["by_service"].items():
        lines.append("  {}: {}".format(name, count))
    if skipped:
        lines.append("Skipped lines: {}".format(skipped))
    return "\n".join(lines)


def errors(entries, service=None):
    return [
        entry
        for entry in entries
        if entry.level == "ERROR" and (service is None or entry.service == service)
    ]


def format_errors(entries):
    if not entries:
        return "No errors."
    return "\n".join(
        "{:%Y-%m-%d %H:%M:%S} {}: {}".format(entry.timestamp, entry.service, entry.message)
        for entry in entries
    )
