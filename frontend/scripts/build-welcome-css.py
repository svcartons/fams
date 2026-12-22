"""Combine the landing page's stylesheets into one smaller file.

The landing page (public/welcome/index.html) loads public/welcome/assets/welcome.min.css.
After changing any of the source stylesheets listed below, run:
    python3 frontend/scripts/build-welcome-css.py
"""
import re
from pathlib import Path

ASSETS = Path(__file__).resolve().parent.parent / "public" / "welcome" / "assets"
SOURCES = [
    "system.css",
    "ui/cards.css",
    "motion/motion.css",
    "backgrounds/backgrounds.css",
    "layout/layout.css",
    "icons/icon.css",
    "ui/base.css",
]


def shrink(css: str) -> str:
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)          # comments
    css = re.sub(r"[ \t]+", " ", css)                         # runs of spaces
    css = re.sub(r"\s*\n\s*", "\n", css)                      # indentation and blank lines
    css = re.sub(r"\s*([{};,>])\s*", r"\1", css)              # space around punctuation
    css = re.sub(r";}", "}", css)
    return css.strip() + "\n"


def main() -> None:
    parts = [f"/* {name} */\n" + shrink((ASSETS / name).read_text()) for name in SOURCES]
    out = ASSETS / "welcome.min.css"
    out.write_text("".join(parts))
    print(f"wrote {out} ({out.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
