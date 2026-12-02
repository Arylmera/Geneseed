# {{SKILL}}: rule — auto-merge flow

**Auto-merge flow** (the user says "turn on auto-merge", or "turn it off"). The wording is fixed
so the [ship {{SKILL}}](../ship.md) reads it reliably: skip reformulation and the counter-example,
never the consent. Ask one question — every repo (`global`) or this project (`project`) — then
show this text, with the next free `R<n>`, the scope chosen and today's date, and append it to the
file Branch B step 5 names for that scope, on explicit consent:

```
## R<n> — Auto-merge green PRs
(scope: <global|project> | source: user, <date>)
Arm auto-merge on a PR I open, only when the forge has required checks.
- docs-tests: auto
- normal: human        # human | reviewer
- sensitive: never
- Before any further push to a PR with auto-merge armed, disarm it first, then classify, review and arm again on the new head.
```

`sensitive` never arms, whatever its line says, and nor does a PR whose Merge danger is a
one-way door (the [ship {{SKILL}}](../ship.md) holds both). `docs-tests` accepts `auto | human | reviewer |
never`, `normal` accepts `human | reviewer | never`; any other value counts as `human`. `human`
waits for one approving review on the forge. The last line is part of the fixed text: the rule is
loaded every session, so every path that pushes sees it. `reviewer` is for a solo repo, where the
forge forbids approving your own PR: the blind reviewer must pass first. The rule arms only the
forge's merge; pushes still follow {{DOCTRINE:consent-before-push}} (a plain push of your own branch is
free, a push onto the main branch asks). To turn it off, remove
the rule with the same consent; to turn it off for one project only, write the rule into that
project's file with all three tier lines `never` (the later layer wins).
