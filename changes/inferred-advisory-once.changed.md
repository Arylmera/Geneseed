- **The inferred-checks warning comes once per session.** With no `.geneseed/done-checks.txt`, the
  done gate infers checks from the project's manifests and warns when a turn ends without them.
  That warning came at every turn. It now comes at the session's first turn that owes them; later
  turns write only the stderr line. A project's own `done-checks.txt` still blocks as before.
