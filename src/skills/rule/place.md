# {{SKILL}}: rule — placement

**Where does the rule bite?** Every line of `user-rules.md` is paid at every session and every
sub-agent start. A rule that bites only in one kind of work goes where that work already loads.
Ask the questions in order; the first yes decides.

| The rule bites… | Its home |
| --- | --- |
| on an action a script can check (a command, a file shape, a banned call) | a hook, a lint or a CI check (Branch B step 1, the mechanical case) |
| on one type of task (a deploy, a release, a Discord message) | the skill that runs that task |
| on one role (the reviewer, the tester, a curator) | that agent |
| on one type of file (`*.sql`, `src/api/**`) | a path-scoped rule: `.claude/rules/<name>.md` with a `paths:` list. Claude Code only — on any other host, use the skill that edits those files, the portable vessel |
| everywhere, with no trigger | `user-rules.md` |

**The guard question.** Before a rule leaves `user-rules.md`, ask: *if the skill or agent does not
load, is the harm acceptable?* A skill loads when routing picks it, and routing can miss. When a
miss costs data, a secret, money or a published act, the rule stays always-on — shorten it, do not
move it.

**Writing it in its home.** Show the exact text and get consent, as for `user-rules.md`.
- **A Geneseed {{SKILL}} or {{AGENT}}** (one this harness ships): never edit its rendered file — a
  rebuild overwrites it. Append one line to its notes, which it reads before its first step:
  `{{PATH_NOTES}}/skill-notes/<id>.md` or `{{PATH_NOTES}}/agent-notes/<id>.md` (machine), or the
  same file under `{{PATH_PROJECT_NOTES}}/` for this repo only. Write it as
  `- [rule] <the rule> (source: user <date> "<their words>")`. The `[rule]` tag keeps the hook's
  trim off it and lets the console list it with its cost.
- **The user's own skill** (no Geneseed manifest claims it): edit that skill. Put
  `<!-- rule: <short id> -->` on its own line, then the rule as one paragraph, so the console
  lists it.
- **A hook or check**: propose it as Branch B step 1 says; the rule is the check, not prose.

Then report one line: the rule, its home, and the always-on characters it saved.
