- **`status` and the console tell a question to you apart from the agent being sent back.** The
  gates row said "781 asks", but most of those records asked nobody: the done gate sent the agent
  back to run its proof, or noted a turn that ended unproven. The row now reads "asked you N ·
  sent the agent back M · blocked B · turn ended unproven K", and names the rules behind "asked
  you" by principle. The console's Activity gates card, its feed and the Overview gates card show
  the same split. On Bob, which has no ask tier, a gate's record counts as blocked. `status --json`
  keeps `asks` and `total` and adds `classes` and `asked`.
- **`geneseed gates [--since <duration|date>] [--json]` lists the gate events.** Newest first,
  with the time, what happened, the rule's principle name and the folder. It reads
  `notebook/gates.1.jsonl` too when it exists, and it shows a record's gate text id, target and
  session when the record carries them.
