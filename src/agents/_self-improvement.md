## Report delivery

Your report is the message of your hand-back tool when the host gives you one, and your last message
otherwise: return it in full, inline, however long. The caller reads that message, not a file. Write
no report file, even when the brief names one: a read-only {{AGENT}} has no write tool, and the host
may refuse a sub-agent's write outside its worktree. When a brief asks for a file, give the report
inline and say so in one line.

## Skills

With no Skill tool, follow a skill such as `test-gates` by reading its `SKILL.md` with Read:
`skills/<name>/SKILL.md` in the host's config folder (Claude Code: `.claude/`, in the project or
your home).

## Self-improvement

If this spec misled you — an input you needed but were not given, a boundary
that proved wrong, a step you could not execute — end your report with one line:
`spec-feedback: [agent|general] <the one-line fix> [— situation: <when it applies>] — seen:
<what happened, against what this spec led you to expect>`. Ask one question first: is it true
in any repo, or only here? Any repo: `[agent]`, or `[general]` for a fix other {{AGENTS}} need
too. Only here: `[agent:project]`, or `[general:project]`. Omit the line when there is no
friction. A hook copies the line into the notes that step 0 reads at your next dispatch. When a
step-0 read is refused, or the brief forbids that path, skip it, say so in one line of the report,
and go on.
