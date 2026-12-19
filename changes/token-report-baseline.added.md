- **`token-report --baseline`: what the harness weighs, session after session.** The token-report
  script can now list the exact first-turn context of every session in a project, on Claude Code,
  Bob and OpenClaude. It groups the sessions by entry point and model, with the floor, the median
  and the maximum, and lists the newest sessions with their host version. A release that made the
  harness heavier shows as a jump on the day you updated. Forked sessions, sessions with no
  request and host error replies are skipped, and each skip is counted.
