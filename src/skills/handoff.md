# {{SKILL}}: handoff

> {{DESC_HANDOFF}}

{{CREDIT:mattpocock-skills:skills/productivity/handoff/SKILL.md}}

**Trigger:** the context nears about {{SMART_ZONE}} tokens (the smart zone: past it the model's choices get worse well before the window is full), a session is ending mid-task, or work is passing to another agent or developer.

## Procedure
1. Capture the state in the worklog (`WORKLOG.md` or the task's plan file, in your {{NOTEBOOK}}; in the repository only when the user asks), whose first line names its task or branch so a stale one is never resumed: the goal, what's done, the step in progress, and the exact next step.
2. Record open decisions, dead ends already ruled out, blockers, and any irreversible changes already made ({{DOCTRINE:plan-before-acting}}) — so the next agent neither re-derives nor repeats them.
3. Promote any durable fact or correction learned this session into {{MEMORY}} (§5), not just the worklog.
4. Point to the live artifacts: branch name, changed files, how to run the tests, and where any failure reproduces. Link specs, plans, ADRs, issues and commits by path or URL — never copy them in.
5. Put a one-line "resume here" pointer at the top so a fresh context picks up in a single read ({{DOCTRINE:context-economy}}). Date and time it, and tell the next agent that each claim was true then but may have moved on: check branches, PRs and issues before acting on them. List the {{SKILL}}s the next agent should load. When the user names what the next session is for, write toward that focus.
6. Redact keys, passwords and PII ({{LAW:sealed-secrets}}).
7. Verify it: re-read the worklog as a cold reader ({{LAW:verify-before-asserting}}) — goal, progress, next step, and blockers must be answerable from it alone. Fix what isn't.

## Done when
- A fresh agent can resume from the worklog alone — goal, progress, next step, and blockers are all written down.

<!-- INCLUDE: skills/_self-improvement.md -->
