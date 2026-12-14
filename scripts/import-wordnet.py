#!/usr/bin/env python3
# createdAt: 2026-12-15 | createdBy: Antigravity | updatedAt: 2026-12-15 | updatedBy: Antigravity
"""Import the full Princeton WordNet dictionary into PostgreSQL `wordnet_entries`.

1. Download NLTK's official `wordnet.zip` into the OS temp directory (reusing cached copy).
2. Parse `data.noun`, `data.verb`, `data.adj`, and `data.adv` in wndb(5) format.
3. Aggregate senses, synonyms, and first example per `(headword.lower(), pos)`.
4. Bulk-load via `COPY` into a temp table inside `translation-app-db` and upsert.
"""

from collections import defaultdict
import os
import re
import subprocess
import tempfile
import urllib.request
import zipfile

WORDNET_URL = "https://raw.githubusercontent.com/nltk/nltk_data/gh-pages/packages/corpora/wordnet.zip"
POS_FILES = {
    "wordnet/data.noun": "noun",
    "wordnet/data.verb": "verb",
    "wordnet/data.adj": "adjective",
    "wordnet/data.adv": "adverb",
}
ADJ_MARKER_RE = re.compile(r"\((?:p|a|ip)\)$")


def clean_pg_tsv(val: str | None) -> str:
    """Escape a field for PostgreSQL text COPY FROM STDIN."""
    if val is None:
        return r"\N"
    return (
        val.replace("\\", "\\\\")
        .replace("\t", " ")
        .replace("\n", " ")
        .replace("\r", " ")
    )


def ensure_wordnet_zip() -> str:
    """1. Download wordnet.zip to the OS temp directory if not already cached."""
    zip_path = os.path.join(tempfile.gettempdir(), "wordnet.zip")
    if os.path.exists(zip_path) and os.path.getsize(zip_path) > 5_000_000:
        print(f"Using cached {zip_path}")
        return zip_path
    print(f"Downloading Princeton WordNet from {WORDNET_URL} ...")
    urllib.request.urlretrieve(WORDNET_URL, zip_path)
    print(f"Downloaded {os.path.getsize(zip_path)} bytes to {zip_path}")
    return zip_path


def parse_gloss(gloss: str) -> tuple[str, str | None]:
    """Split a wndb(5) gloss into definition text and optional first example sentence."""
    parts = [p.strip() for p in gloss.split("; ") if p.strip()]
    defs = []
    example = None
    for part in parts:
        if part.startswith('"') and part.endswith('"') and len(part) > 2:
            if example is None:
                example = part.strip('"')
        else:
            defs.append(part)
    definition = "; ".join(defs) if defs else gloss.strip()
    return definition, example


def parse_wordnet(zip_path: str) -> dict[tuple[str, str], dict]:
    """2. Parse wndb(5) data files and 3. aggregate senses/synonyms by (headword, pos)."""
    entries: dict[tuple[str, str], dict] = defaultdict(
        lambda: {"defs": [], "syns": [], "example": None}
    )

    with zipfile.ZipFile(zip_path, "r") as zf:
        for member, pos in POS_FILES.items():
            with zf.open(member, "r") as fh:
                for raw_line in fh:
                    line = raw_line.decode("utf-8", errors="replace").rstrip("\r\n")
                    # Header/copyright lines start with two spaces
                    if not line or line.startswith("  ") or " | " not in line:
                        continue
                    meta, gloss = line.split(" | ", 1)
                    tokens = meta.split()
                    if len(tokens) < 6:
                        continue
                    try:
                        w_cnt = int(tokens[3], 16)
                    except ValueError:
                        continue

                    words = []
                    for i in range(w_cnt):
                        idx = 4 + 2 * i
                        if idx >= len(tokens):
                            break
                        w = ADJ_MARKER_RE.sub("", tokens[idx]).replace("_", " ").strip()
                        if w:
                            words.append(w)

                    if not words:
                        continue

                    definition, example = parse_gloss(gloss)
                    for w in words:
                        key = (w.lower(), pos)
                        rec = entries[key]
                        if len(rec["defs"]) < 3 and definition and definition not in rec["defs"]:
                            rec["defs"].append(definition)
                        if rec["example"] is None and example:
                            rec["example"] = example
                        for syn in words:
                            if syn.lower() != w.lower() and len(rec["syns"]) < 8:
                                if syn not in rec["syns"]:
                                    rec["syns"].append(syn)

    print(f"Parsed {len(entries)} unique (headword, pos) entries from WordNet.")
    return entries


def bulk_import(entries: dict[tuple[str, str], dict]) -> None:
    """4. Stream TSV rows into Postgres via docker exec psql COPY + upsert."""
    lines = [
        "BEGIN;",
        "CREATE TEMP TABLE wn_import (headword TEXT, lemma TEXT, pos TEXT, definition_en TEXT, synonyms TEXT, example_en TEXT);",
        "COPY wn_import (headword, lemma, pos, definition_en, synonyms, example_en) FROM STDIN;",
    ]
    for (hw, pos), rec in entries.items():
        if len(rec["defs"]) > 1:
            def_text = " ".join(f"{i + 1}. {d}" for i, d in enumerate(rec["defs"]))
        else:
            def_text = rec["defs"][0] if rec["defs"] else ""
        syns_text = ", ".join(rec["syns"]) if rec["syns"] else None
        ex_text = rec["example"]
        lines.append(
            "\t".join(
                [
                    clean_pg_tsv(hw),
                    clean_pg_tsv(hw),
                    clean_pg_tsv(pos),
                    clean_pg_tsv(def_text),
                    clean_pg_tsv(syns_text),
                    clean_pg_tsv(ex_text),
                ]
            )
        )
    lines.extend(
        [
            r"\.",
            """INSERT INTO wordnet_entries (headword, lemma, pos, definition_en, synonyms, example_en)
               SELECT headword, lemma, pos, definition_en, synonyms, example_en FROM wn_import
               ON CONFLICT (headword, pos) DO UPDATE SET
                   definition_en = EXCLUDED.definition_en,
                   synonyms = COALESCE(wordnet_entries.synonyms, EXCLUDED.synonyms),
                   example_en = COALESCE(wordnet_entries.example_en, EXCLUDED.example_en);""",
            "COMMIT;",
            "SELECT count(*) AS total_wordnet_entries FROM wordnet_entries;",
        ]
    )
    sql_payload = "\n".join(lines).encode("utf-8")

    proc = subprocess.run(
        [
            "docker",
            "exec",
            "-i",
            "translation-app-db",
            "psql",
            "-v",
            "ON_ERROR_STOP=1",
            "-U",
            "app",
            "-d",
            "translation_app",
        ],
        input=sql_payload,
        capture_output=True,
    )
    if proc.returncode != 0:
        raise RuntimeError(
            f"psql import failed (exit {proc.returncode}):\n{proc.stderr.decode('utf-8', errors='replace')}"
        )
    print(proc.stdout.decode("utf-8", errors="replace").strip())


if __name__ == "__main__":
    zp = ensure_wordnet_zip()
    data = parse_wordnet(zp)
    bulk_import(data)
