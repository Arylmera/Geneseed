---
group: concepts
kind: "concept"
section: "Loops"
order: 21
title: "Risk, trust and validation levels"
description: "How a loop scores a change, the trust presets, and the silent, soft and blocking levels."
---
Before a `mutate` brick runs, the loop scores the card the brick's setup declared: one risk weight
per action kind it named, and the score is the **max**, not a sum — one contract change outweighs
ten trivial renames, and ten trivial renames never add up to one. After the brick runs, the loop
re-scores against the real diff, and the diff can only raise the score, never lower it:

- a file touched outside the declared write set raises the score to at least **api** (`0.8`);
- more than 20 deleted lines raises it to at least the **delete** weight;
- touching a file listed in the loop's `contracts` raises it to at least the **api** weight.

`LOOP.md` itself is excluded from every score and every diff check — it's the engine's own
bookkeeping, rewritten on every action, never part of the work being judged.

The score is checked against a **trust preset** — `--preset` on `geneseed loop init`, editable
afterward in `LOOP.md`'s `preset` field, applying from the next score on:

| preset | silent ≤ | soft ≤ | above soft |
|---|---|---|---|
| prudent | 0.1 | 0.3 | blocking |
| balanced (default) | 0.2 | 0.6 | blocking |
| aggressive | 0.4 | 0.8 | blocking |

Three levels follow from where the score lands:

- **silent** — nothing more than the commit trailers (see [LOOP.md, trailers and the loop branch](loop-branch.md)).
- **soft** — listed under "to review" in the run's final summary; no notification during the run.
- **blocking** — the run ends. `LOOP.md` is written with `status: awaiting`, and a person has to
  answer with `geneseed loop decide --verdict ok|no|amend`. Amending a verdict marks the decision
  `blocking (amended)` in the trailers rather than silently rewriting it to something else.

[Direct mode](foreman-mode.md) scores an edit on the same weights and the same
preset (the install's `--trust`): soft goes to the final summary's "to review", blocking waits for an
approved plan. The session scores in its head and writes no card. When the turn ends, the real diff
of the files it wrote is scored against HEAD: nothing was declared, so only more than 20 deleted
lines (0.8) can raise it, and a blocking result sends the session back for your approval, once per
commit and kind of reason. A session may still write a declaration to `.geneseed/risk-card.json`;
then that card is scored again on the diff since its base, with the same three escalations.

The re-score judges the session that ends the turn, never the rest of the tree. Several agents can
work in one checkout, so the gate reads only the files the session wrote with a write tool
(`rule-gate` records them; OpenCode keeps them in memory), and only a card that session wrote last.
Another session's card, dirty files, commits and new files are not its change. A file another agent
had already changed before the session wrote it is a reason of its own: the session asks the user.
Such a file counts only when it was last changed before the session started (Claude Code reads the
start from its transcript, OpenCode from `session.created`): a file the session first changed
through its own shell, then edited, is its own. With no start known, the content alone decides.
Without a card, only a file the session first wrote since HEAD last moved (read off the reflog) is
checked so, because an earlier one may be its own committed work. A file changed only through a
shell is not recorded, so the gate does not see it.
