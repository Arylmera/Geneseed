- **A context gate on Claude Code and OpenClaude.** *Context Economy* now has a hook. A `Read`
  with no `offset`, `limit` or `pages`, of a text file over 20 KB, is refused, and the reason tells
  the agent to grep and read a range, or to read again with `limit` set. Images, PDFs and notebooks
  are never refused. At your next message, the agent is also told which `Bash` or `PowerShell`
  results of the turn before were over 20 KB. Neither half asks you anything, and the shell half
  starts no extra process: it rides the `activity` hook. Switch it off per install with
  `--no-context-gate`, or from the console's Constitution page on process 3's row. Run
  `geneseed rebuild-all` before you switch it off, because an older hook shim refuses the flag.
