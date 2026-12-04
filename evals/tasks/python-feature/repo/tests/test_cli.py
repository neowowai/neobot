import unittest

from helpers import run_cli, write_log


class CliTest(unittest.TestCase):
    def test_summary(self):
        result = run_cli("summary", write_log(self))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(result.stdout.startswith("Entries: 8\n"))
        self.assertIn("Skipped lines: 1", result.stdout)

    def test_summary_by_level(self):
        result = run_cli("summary", write_log(self), "--level", "ERROR")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(result.stdout.startswith("Entries: 3\n"))

    def test_errors_for_one_service(self):
        result = run_cli("errors", write_log(self), "--service", "payments")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(
            result.stdout.splitlines(),
            [
                "2026-03-01 23:59:59 payments: card declined for order 1181",
                "2026-03-03 18:20:00 payments: card declined for order 1199",
            ],
        )

    def test_missing_file(self):
        result = run_cli("summary", "no-such-file.log")
        self.assertEqual(result.returncode, 1)
        self.assertIn("no-such-file.log", result.stderr)

    def test_unknown_level_is_a_usage_error(self):
        result = run_cli("summary", write_log(self), "--level", "LOUD")
        self.assertEqual(result.returncode, 2)


if __name__ == "__main__":
    unittest.main()
