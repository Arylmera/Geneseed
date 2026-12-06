# Vendored skill — daydream

This folder is a third-party skill vendored into Geneseed, not a Geneseed-authored
skill. It rides along in the rendered bundle and is exempt from Geneseed's authoring
gates (token, dead-link, hermeticity, skill counts) — it is listed in the
generator's `VENDORED_SKILL_DIRS`.

- **Upstream key:** daydream (repo, pinned commit, author and licence: `src/upstreams.json`)
- **Credit:** {{CREDIT:daydream:daydream}}
- **Inspired by:** Gwern's [LLM Daydreaming](https://gwern.net/ai-daydreaming)

The licence (MIT, declared upstream in `.claude-plugin/plugin.json`) is in `LICENSE`, copied
from upstream's root `LICENSE` as added in 93677f479f40ab43520883e7a6c954b755ab39ef (an
ancestor of the pinned commit, which carries the same text; its copyright line covers 2025-2026).

## Geneseed adaptation

Vault resolution is adapted to read the harness's `geneseed-wiki.jsonc` knowledge-base
manifest first (a declared vault's `path`), falling back to the upstream cwd/`.obsidian`
auto-detection when no wiki is declared. The synthesis/critique still run as parallel
subagents over recency-weighted note pairs. The model-name references (`sonnet`,
`haiku`) and the `.claude/skills/daydream/…` prompt paths are upstream's; on a
non-Claude host, read the sibling `synthesizer-prompt.md` / `critic-prompt.md`
directly and dispatch through whatever subagent mechanism the host provides.

`SKILL.md` also carries a `name`/`description` frontmatter that upstream lacks — without it
a host that registers skills from frontmatter (the Agent Skills format: Claude Code, Bob, …)
never lists the skill — and points the agent at `instructions.md`, which upstream leaves to
its slash command. Sibling files are named through the this-skill-directory placeholder (see
`SKILL_DIR_PLACEHOLDER` in `js/hosts/native.mjs`), which the emit resolves for a host that
does not tell the model where a skill lives.

To update, re-copy the upstream folder, re-apply the geneseed-wiki.jsonc adaptation, the
frontmatter and the placeholder paths in `SKILL.md` / `instructions.md`, and
bump the `daydream` entry's `commit` in `src/upstreams.json`.

`SKILL.md`'s frontmatter also carries `disable-model-invocation: true`, which upstream lacks: the
skill is user-only (`/daydream`), so its description stays out of the model's always-on catalogue —
it is personal to one vault. Re-apply it on update.

The cost line in `SKILL.md` reads "0.40-0.50 USD" where upstream writes a dollar sign before the
number: Claude Code substitutes a dollar sign followed by a digit with the skill's arguments, so
upstream's text renders mangled. Re-apply it on update.

At emit time the `description:` of `SKILL.md` is replaced with the skill's line in
`src/skill-descriptions.json` (at most 80 characters: the host's skill listing has a budget), and
the description written here is kept as the first body line, a blockquote
(`vendoredWithCatalogueLine`, `js/hosts/native.mjs`). This file is not changed; nothing to
re-apply on update.
