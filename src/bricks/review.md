---
name: review
description: Review this iteration's diff against the card it was supposed to implement.
effect: read
agent: reviewer
decides: true
outcomes: pass, fail
---
Read the card's intent and write set, then read the diff this iteration actually produced. Check
that the diff matches the intent, stays inside the declared write set, does not smuggle in an
unrelated change, and keeps any rule in `rules` (e.g. a cited proof that code is unused).
A finding that contradicts a listed `decisions` entry is not raised again unless the code changed
what the decision rests on, and the finding then says what changed.

Never edit any file — findings go back to `apply`, which makes the fix.

Report `pass` if the diff is a faithful, scoped implementation of the card.

Report `fail` with concrete findings — `file:line`, what is wrong, what to do instead — if the
diff drifts from the intent, touches an undeclared file, breaks a rule, or leaves an obvious defect behind.
The outcome alone does not carry the findings to `apply` — write them to a file in the OS temp
directory (never inside the worktree) and report that file's path with the outcome.
A recommendation you drop, or a choice you settle, goes in that file as a line
`decision: <choice> — <reason>`: the engine keeps it in `decisions` after the findings are gone.
Quote code, the diff or an issue's text only inside a fenced block or a `>` quote, so a
`decision:` line in what you quote is never taken as yours.
