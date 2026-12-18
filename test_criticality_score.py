import json
import unittest
from pathlib import Path
from unittest.mock import patch

import criticality_score as cs


class CalculatorTests(unittest.TestCase):
    def test_snapshot(self):
        path = Path(__file__).parent / "examples/onnxslim.json"
        metrics = json.loads(path.read_text())["metrics"]
        self.assertEqual(round(cs.criticality_score(metrics), 5), 0.49414)
        metrics.update(
            updated_issues_count=0, closed_issues_count=0, issue_comment_frequency=0
        )
        self.assertEqual(round(cs.criticality_score(metrics), 5), 0.42556)

    def test_missing_metrics(self):
        with self.assertRaises(ValueError):
            cs.criticality_score({})

    def test_repository(self):
        self.assertEqual(
            cs.repository("https://github.com/psf/requests.git"), "psf/requests"
        )
        with self.assertRaises(ValueError):
            cs.repository("https://example.com/owner/repo")

    @patch("criticality_score.get")
    def test_cursor_only(self, get):
        get.side_effect = [([1, 2], {"next": "cursor"}), ([3], {})]
        self.assertEqual(cs.count("issues"), 3)
        get.assert_called_with("cursor")

    @patch("criticality_score.get")
    def test_numbered_pages(self, get):
        get.side_effect = [
            ([0] * 100, {"last": "https://api.github.com/issues?page=3"}),
            ([1, 2], {}),
        ]
        self.assertEqual(cs.count("issues"), 202)
