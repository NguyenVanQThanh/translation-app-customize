# E2E report — Phase M2 (quick-translate popup)

<!-- createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe -->

- generated: 2026-12-14 (UTC) via autobot `--phase M2` against real Postgres

| Case | Result | Detail |
|---|---|---|
| translate.lookup_en_en | PASS | [mock definition] order |
| translate.en_vi | PASS | [mock en->vi] hello |
| vocab.add_and_search | PASS | id=8 hits=3 |

Deliverables: `crates/capture` (Windows-only UIA → clipboard capture via `uiautomation` + `arboard`, global hotkey via `global-hotkey`), `TranslationProvider` trait with `HybridProvider` (WordNet-in-Postgres EN-EN + LibreTranslate EN↔VI) and `MockProvider`, popup window + `popup.html` flow (translate / add to study list / copy), `add_vocab` + FTS search in `app-core::db`.

Note: UIA/clipboard paths are `cfg(windows)` stubs in this Linux CI — they compile but only run on Windows. UI screenshot capture requires a Windows desktop.

## Screenshots
(no images captured — headless CI; see `images/` on a Windows run)
