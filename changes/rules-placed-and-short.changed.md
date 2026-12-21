- **The rule skill keeps user rules short and places them where they bite.** A new step asks where a rule
  bites and moves a rule for one task, role or file type into that skill, agent or path-scoped rule; a
  rule for a shipped skill or agent goes into its notes as a `- [rule]` line. A rule body aims at about
  400 characters, with detail moved to the skill that uses it. An amendment rewrites the rule instead
  of appending an exception, and the earlier text goes to `user-rules-history.md`, which is never
  loaded and travels in a backup.
