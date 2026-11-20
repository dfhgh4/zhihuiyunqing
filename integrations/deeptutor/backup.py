#!/usr/bin/env python3
"""Back up DeepTutor runtime data into a consistent ZIP archive.

Includes ``data/system`` (accounts, grants), ``data/user`` (settings and the
default workspace) and ``data/users/<uid>`` (per-user workspaces). SQLite
databases are copied through the SQLite backup API so a live server cannot
produce a torn file.

Usage (from the DeepTutor repository root):

    python integrations/deeptutor/backup.py
    python integrations/deeptutor/backup.py --data-dir data --output backups --keep 7

The archive contains model API keys and user data. Store it encrypted.
"""

from __future__ import annotations

import argparse
import shutil
import sqlite3
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path

_SQLITE_SUFFIXES = {".db", ".sqlite", ".sqlite3"}


def _copy_sqlite(source: Path, target: Path) -> None:
    """Snapshot a live SQLite database through its online backup API."""
    with sqlite3.connect(f"file:{source}?mode=ro", uri=True) as src:
        with sqlite3.connect(target) as dst:
            src.backup(dst)


def _copy_file(source: Path, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    if source.suffix.lower() in _SQLITE_SUFFIXES:
        try:
            _copy_sqlite(source, target)
            return
        except sqlite3.Error:
            # Not a SQLite file (or an exotic build): fall back to a byte copy.
            pass
    shutil.copy2(source, target)


def build_archive(data_dir: Path, output_dir: Path, *, keep: int | None) -> Path:
    if not data_dir.is_dir():
        raise SystemExit(f"data directory not found: {data_dir}")

    timestamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    output_dir.mkdir(parents=True, exist_ok=True)
    archive = output_dir / f"deeptutor-backup-{timestamp}.zip"
    file_count = 0

    with tempfile.TemporaryDirectory(prefix="deeptutor-backup-") as tmp:
        staging = Path(tmp)
        for source in sorted(data_dir.rglob("*")):
            if not source.is_file():
                continue
            relative = source.relative_to(data_dir)
            # Runtime caches and logs are not part of a restorable backup.
            if relative.parts[:1] and relative.parts[0] == "parse_cache":
                continue
            if "logs" in relative.parts:
                continue
            _copy_file(source, staging / relative)
            file_count += 1

        with zipfile.ZipFile(
            archive,
            "w",
            compression=zipfile.ZIP_DEFLATED,
            compresslevel=6,
        ) as zf:
            for path in sorted(staging.rglob("*")):
                if path.is_file():
                    zf.write(path, path.relative_to(staging))

    if keep is not None and keep > 0:
        archives = sorted(output_dir.glob("deeptutor-backup-*.zip"))
        for stale in archives[:-keep]:
            stale.unlink(missing_ok=True)

    size_mb = archive.stat().st_size / (1024 * 1024)
    print(f"backup: {archive} ({file_count} files, {size_mb:.1f} MB)")
    return archive


def main() -> None:
    parser = argparse.ArgumentParser(description="Back up DeepTutor runtime data")
    parser.add_argument(
        "--data-dir",
        type=Path,
        default=Path("data"),
        help="DeepTutor data directory (default: ./data)",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("backups"),
        help="Archive output directory (default: ./backups)",
    )
    parser.add_argument(
        "--keep",
        type=int,
        default=0,
        help="Keep the newest N archives in the output directory (0 = keep all)",
    )
    args = parser.parse_args()
    build_archive(
        args.data_dir.resolve(),
        args.output.resolve(),
        keep=args.keep or None,
    )


if __name__ == "__main__":
    main()
