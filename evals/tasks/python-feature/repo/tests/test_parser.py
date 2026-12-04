import unittest
from datetime import datetime

from helpers import write_log
from logstats.parser import parse_line, read_entries


class ParseLineTest(unittest.TestCase):
    def test_parses_a_valid_line(self):
        entry = parse_line("2026-03-14T09:15:02 ERROR payments: card declined\n")
        self.assertEqual(entry.timestamp, datetime(2026, 3, 14, 9, 15, 2))
        self.assertEqual(entry.level, "ERROR")
        self.assertEqual(entry.service, "payments")
        self.assertEqual(entry.message, "card declined")

    def test_rejects_unknown_levels_and_garbage(self):
        self.assertIsNone(parse_line("2026-03-14T09:15:02 FATAL payments: boom"))
        self.assertIsNone(parse_line("hello"))

    def test_rejects_impossible_timestamps(self):
        self.assertIsNone(parse_line("2026-02-30T09:15:02 INFO api: started"))


class ReadEntriesTest(unittest.TestCase):
    def test_skips_blank_lines_and_counts_bad_ones(self):
        entries, skipped = read_entries(write_log(self))
        self.assertEqual(len(entries), 8)
        self.assertEqual(skipped, 1)


if __name__ == "__main__":
    unittest.main()
