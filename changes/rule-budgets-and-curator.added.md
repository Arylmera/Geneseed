- **User rules have budgets, and a `rule-curator` agent sweeps them.** `geneseed doctor` notes each
  rule body over 400 characters, each rules file over 8 000 characters as the host loads it (raw where Claude Code imports it), a
  lapsed trial and two rules that look alike, without failing. A one-line `[rules-sweep]` reminder at
  session start (all hosts, OpenCode included) offers a sweep when a file is over its total, a trial
  has lapsed, two rules overlap, or the last sweep is over 30 days old. The new `rule-curator` agent
  reads every rule wherever it lives and proposes merges, moves, compressions and retirements as
  exact text; the rule skill still applies each one with your consent. The learn hook dates a
  finished sweep when that agent ends, so the reminder resets without anyone writing a file; a rule
  added after the sweep brings it back.
