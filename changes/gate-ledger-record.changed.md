- **A gate record now says which prompt it was, where, and in which session.** Each line of
  `notebook/gates.jsonl` carries the gate text id (`discard-work`, `outbound`, `secret`), a
  target and the host's session id, beside the rule. The target says only where: a file gate's
  path, relative to the working folder, or a shell gate's command head (`git reset --hard`,
  `npm publish`), never the rest of the command or what was written, masked with Law I's
  credential pattern and capped at 120 characters. The Claude-family hooks and the OpenCode guard
  build the line through one function, so `geneseed gates` reads one record shape on every host.
- **The gate ledger rotates instead of dropping its oldest lines.** Past 256 KiB the file becomes
  `notebook/gates.1.jsonl` and a new one starts, so no record is lost before it has spent a whole
  rotation in the older file. A backup leaves `gates.1.jsonl` on the machine, as it does `gates.jsonl`.
