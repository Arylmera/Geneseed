## 13. Reporting a Problem With the Skill

When the skill itself fails or falls short, draft a GitHub issue. That covers docs that contradict each other, a template that renders wrong, and a request the skill can't serve yet. A user's own mistake or a difference in taste is not a bug, so don't report it.

1. Upstream's `scripts/report_issue.py` is not shipped in this copy, so draft the issue by hand: a title, the area, what happened, the steps, and your agent host for a bug; a title, what the user wants to show, and the scope for a missing capability.
2. Scrub the draft before you show it: shrink every path to its file name, and redact emails, secrets and IP addresses. Name a diagram's file, never paste its contents.
3. Show the user the draft. This copy never submits it: the user files it at https://github.com/cathrynlavery/diagram-design/issues if they choose to.
4. Draft one issue per distinct problem.

Never file a suspected security problem as an issue. Point the user to the private advisory form: https://github.com/cathrynlavery/diagram-design/security/advisories/new.
