---
name: plan
description: Split the requirement into an ordered list of iterations before any code changes.
effect: read
agent: architect
decides: true
outcomes: pass
---
Read the requirement and survey the code it touches. Split the work into an ordered list of
small iterations, each one sized to a single `identify` card — one testable change apiece.

Do not edit any code; this brick only plans it. `plan` is not an iteration head, so its card is
never recorded — write the ordered list, one iteration per line, to a file in the OS temp
directory (never inside the worktree) and report that file's path with the outcome, so it is
recorded into LOOP.md's notes. Report `pass`.
A design choice made while planning goes in the same file as a line
`decision: <choice> — <reason>`, so every later brick sees it in `decisions`.

If the requirement cannot be split — it is already one atomic change — say so in the note file
and let the loop proceed with a single iteration.
