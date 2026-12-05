# Provenance

Vendored from https://github.com/nextlevelbuilder/ui-ux-pro-max-skill (MIT),
path `.claude/skills/ui-ux-pro-max`, pinned at commit
`d13dcbe5d2ebc8c31b9bc140614fe3ca55e2634f` (2026-12-05, v2.15.0).

Removed from the upstream copy (maintainer-only, not used at runtime):
`scripts/tests/`, `scripts/validate_data.py`, `data/phosphor-icons-upstream.json`,
`data/google-font-licenses.json`.

Audit at vendoring time: runtime scripts use only the Python standard library,
make no network requests, spawn no processes, and write files only when called
with `--persist`/`--preview` (to the given `--output-dir` or a temp file).
No hidden Unicode or prompt-injection text found in SKILL.md, references or data.
Re-audit before updating to a newer upstream commit.
