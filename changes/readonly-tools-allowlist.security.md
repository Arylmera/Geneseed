- **Read-only agents on Claude Code get a tool allowlist, not a denylist.** Each read-only seat
  (the council, reviewer, security, explorer, researcher, architect, performance and the kit
  reviewers) now carries `tools: Read, Grep, Glob`, plus `Bash, PowerShell` when its spec runs
  commands and `WebFetch, WebSearch` for the researcher. A denylist could not name an MCP tool it
  had never seen, so a read-only seat could still write through an MCP server; with the allowlist
  no MCP server, skill or sub-agent is reachable. Writer agents keep their denylist and every MCP
  server. The agents' tool lines drop from 9 874 to 2 620 bytes in a council install, and each
  read-only seat lists its few granted tools instead of `All tools except …`.
