"""GitHub Pages için ortak kaynakları kopyalar."""

from pathlib import Path
from shutil import copyfile


def build_site():
    package = Path(__file__).resolve().parent
    docs = package.parent / "docs"
    for name in ("app.js", "style.css"):
        copyfile(package / "static" / name, docs / name)
