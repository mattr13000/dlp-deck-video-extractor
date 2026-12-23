"""Characterization tests for yt-dlp error text."""
import unittest

from dlp_deck.core.errors import clean_error
from dlp_deck.recovery import clean_message


class ErrorCleanupTests(unittest.TestCase):
    def test_cleanup(self):
        cases = [
            ("", "", ""),
            (None, "None", "None"),
            (ValueError("ERROR: failure"), "failure", "failure"),
            (ValueError(), "", ""),
            ("  \r\n\t ", "", ""),
            ("\x1b[31mERROR:\x1b[0m red", "red", "red"),
            ("ERROR: ERROR:\nERROR: failure", "failure", "ERROR:\nERROR: failure"),
            ("  ERROR: failure  ", "failure", "ERROR: failure"),
            ("ERROR:\nfirst\nERROR: second", "first\nERROR: second", "first\nERROR: second"),
            ("error: lower case", "error: lower case", "error: lower case"),
            ("ERROR: failed ;\tPLEASE report this issue: URL", "failed ",
             "failed ;\tPLEASE report this issue: URL"),
            ("failed\n; please report this issue\nmore", "failed\n",
             "failed\n; please report this issue\nmore"),
            ("ERROR: \x1b[0m", "", ""),
            ("\x1b[2JERROR: failure", "\x1b[2JERROR: failure", "\x1b[2JERROR: failure"),
        ]
        for value, shown, message in cases:
            with self.subTest(value=value):
                self.assertEqual(clean_error(value), shown)
                self.assertEqual(clean_message(value), message)

    def test_length_boundaries(self):
        for length in range(299, 402):
            with self.subTest(length=length):
                message = "a" * length
                value = f"ERROR: {message}; please report this issue"
                shown = message if length <= 400 else message[:400] + "\u2026"
                self.assertEqual(clean_error(value), shown)
                self.assertEqual(clean_message(value), f"{message}; please report this issue")
                self.assertEqual(clean_message(message), message)
