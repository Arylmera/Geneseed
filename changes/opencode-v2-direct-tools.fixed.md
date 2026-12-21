- **`memory_search` and `workflow` are direct tool calls again on OpenCode 2.3.** OpenCode 2.3
  offers a plugin tool only as JavaScript inside Code Mode's `execute` unless the tool opts out, so
  a model had to write code to search memory or run a workflow, and a weak model often could not.
  Both tools now register with `codemode: false`. OpenCode 1 is unchanged.
