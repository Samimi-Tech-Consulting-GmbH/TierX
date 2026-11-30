"""Keep repository-local Markdown destinations valid without external requests."""

from pathlib import Path
import re
import unittest
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]


class DocumentationLinksTests(unittest.TestCase):
    def test_local_markdown_destinations_exist(self):
        paths = {
            ROOT / "README.md",
            *ROOT.glob("docs/**/*.md"),
            *ROOT.glob("examples/**/*.md"),
            *ROOT.glob("test-samples/**/*.md"),
        }
        missing = []
        for path in sorted(paths):
            text = re.sub(
                r"^```[^\n]*\n.*?^```\s*$",
                "",
                path.read_text(),
                flags=re.MULTILINE | re.DOTALL,
            )
            for value in re.findall(r"!?\[[^\]]*\]\(([^\s)]+)", text):
                value = value.strip("<>")
                parsed = urlsplit(value)
                if parsed.scheme or parsed.netloc or value.startswith(("#", "/")):
                    continue
                target = unquote(parsed.path)
                if target and not (path.parent / target).exists():
                    missing.append(f"{path.relative_to(ROOT)}: {value}")
        self.assertEqual(
            missing, [], "Broken local documentation links:\n" + "\n".join(missing)
        )


if __name__ == "__main__":
    unittest.main()
