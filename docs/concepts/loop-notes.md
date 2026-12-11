---
group: concepts
kind: "concept"
section: "Loops"
order: 20
title: "Notes and rules"
description: "What survives an iteration in LOOP.md's notes, the decision log nothing prunes, and the rules a template hands every brick."
---
Three ways words travel through a loop: the notes a brick leaves in `LOOP.md`, the decisions the engine keeps from those notes, and the rules a template hands every brick.

## Notes: what survives an iteration

A `read` brick can find something worth keeping — a plan, a review finding, a mutation gap, a
classified CI failure — that the next brick needs but the outcome string alone can't carry.
`geneseed loop record --note "<text>"` (or `--note-file <path>` for anything multi-line or that
mentions `git commit`/`push`, which a shell argument can't carry safely) appends it to `LOOP.md`'s
notes, so it survives into the next node and the next iteration instead of evaporating with the
brick's own context. The brick never records a note itself — a brick only ever reports its
outcome, plus the path to a file it wrote; the loop skill records it with `--note-file` on the
brick's behalf. This applies to `plan` and `review` as much as to the newer bricks: any `read`
brick whose finding the next brick needs writes it to a file in the OS temp directory and reports
that file's path with the outcome.

Two exceptions keep the verdict fresh: each `test` report replaces every earlier `test` note, so a
repair reads only the findings for the code as it stands, never a trace from an older version; and
when `apply` reports, every `review` and `mutation-check` note goes, since `apply` has just acted
on those findings.

## Decisions: what is never pruned

A choice settled in review ("keep the v1 route — clients pin it") would leave with the review's
notes when `apply` reports, and the next review would raise it again. So the engine copies each
note line that opens with `decision:` into `LOOP.md`'s `decisions`, stamped
`iteration N (<source>): <text>`. No note filter and no unit reset trims that list, and
`geneseed loop next` hands it to every brick beside `rules`, omitted while empty.

Only a trusted source is read. A brick is read only when its frontmatter says `decides: true`:
shipped, that is `review` (a recommendation it drops, a choice it settles) and `plan` (its design
choices). A person's `geneseed loop decide --note` is read too, stamped `decide at <node>`. Every
other note, `test`'s above all, can echo a fixture, an issue or runner output, so a `decision:`
line in it is data and is never logged. The trust ends at the bricks: a project or global brick
that overrides a shipped one by name may set `decides: true`, even on `test`, so a decision is
only as trusted as the bricks your catalogue loads (`geneseed loop check` lists the overrides).

The brick writes the line; the engine decides what counts. These shapes count, case aside:
`decision: x`, `decision:x`, after up to three spaces, as a `- `, `* ` or `+ ` list item, and the
bold `**decision:** x` and `**Decision**: x`. These never do: `no decision: x`, `decisions: x`, a
quoted `> decision: x`, a line indented four spaces or a tab (an indented code block), the word in
the middle of a sentence, and any line inside a ```` ``` ```` or `~~~` fenced block. A fence closes
only on a line of its own character, at least as long as the opener, with nothing after it, and
an unclosed fence hides the rest of the note. So a reviewer quoting untrusted text — a diff line,
an issue, tool output — fences it, quotes it with `>` or indents it four spaces, and the quote can
never plant a decision.

The log keeps the first 20 decisions, each cut to 300 characters (the cut is marked `…`), and an
exact duplicate text is kept once. Past 20 a new decision is dropped, never an old one: a settled
decision must stay settled, and a later one that contradicts it is the very oscillation the log
exists to stop. The first report that drops one leaves one note with the count and the first
three texts it dropped; later drops add none. A `LOOP.md` written before the log existed reads as
an empty one.

The log lives in one `LOOP.md` and goes with it. A factory that routes back to a loop starts a
fresh `LOOP.md`, so its decisions do not cross a factory lap; the factory's `retro` reads each
loop's last `LOOP.md` from git and lists the decisions in the run report.

When a loop ends, on `$close` or `$stop`, the `loop` skill reads the decisions and the notes and
keeps at most one lesson that holds beyond that loop as a memory entry. A loop inside a factory
skips that step: `retro` keeps the lesson for the whole run.

## `description` and `rules`: what a template is for, and what every brick must do

A template's JSON carries two prose fields, and they are never confused:

- **`description`** — the catalogue blurb: what the template is for and when to pick it. The
  `loop` skill and the console read it to choose a template; no brick ever receives it.
- **`rules`** — optional, a list of one-line instructions every brick of this loop must follow
  (`["Each card's intent cites the proof it is unused: …", "Generated sources do not count as
  unused."]`). `geneseed loop check` refuses anything but a list of non-empty strings.

`geneseed loop next` hands the template's `rules` to every node — not only the iteration head that
reads `LOOP.md` — so a template-wide proviso (cite your deletion proof, a flaky test is never fixed
with a retry, contract edits stop for a human by design) is visible to whichever brick runs,
including `review`, which checks the diff against it. A graph with no `rules`, or an empty list,
omits the field; there is no fallback to `description`.

A template may also carry a **`category`** — one of `architecture`, `tests`, `development`,
`refactoring`, `day-to-day` — the shelf the console's Loops page files it under, in that order.
It is optional (a template without one is listed under *Other*); `geneseed loop check` refuses
any other value.
