- **The risk re-score no longer blocks a session for another agent's work.** In a tree that several
  sessions share, direct mode's Stop-side re-score read the one card at the git root and the whole
  diff, so a session that changed nothing was blocked by another session's card, dirty files,
  commits and new files. It now judges only a card the stopping session wrote last, and only the
  files it wrote with a write tool, recorded by `rule-gate` (in memory on OpenCode). A file another
  agent had changed before the session wrote it is a reason to ask the user. A risk card write
  gives `.geneseed/` its personal `.gitignore`. Files changed through a shell are not recorded.
