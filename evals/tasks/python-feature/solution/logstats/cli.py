import argparse
import sys
from datetime import date

from .parser import read_entries
from .report import LEVELS, errors, format_errors, format_summary, summarize


def parse_date(text):
    try:
        return date.fromisoformat(text)
    except ValueError:
        raise argparse.ArgumentTypeError("invalid date '{}' (expected YYYY-MM-DD)".format(text))


def build_parser():
    parser = argparse.ArgumentParser(prog="logstats", description="Summarize application logs.")
    commands = parser.add_subparsers(dest="command", required=True)

    summary = commands.add_parser("summary", help="count entries by level and service")
    summary.add_argument("file")
    summary.add_argument("--level", choices=LEVELS)
    summary.add_argument("--since", type=parse_date, metavar="YYYY-MM-DD")

    errors_command = commands.add_parser("errors", help="list ERROR entries")
    errors_command.add_argument("file")
    errors_command.add_argument("--service")
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    try:
        entries, skipped = read_entries(args.file)
    except FileNotFoundError:
        print("logstats: no such file: {}".format(args.file), file=sys.stderr)
        return 1

    if args.command == "summary":
        print(format_summary(summarize(entries, level=args.level, since=args.since), skipped))
    else:
        print(format_errors(errors(entries, service=args.service)))
    return 0
