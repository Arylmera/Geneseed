- **The OpenCode activity plugin no longer writes credentials to disk.** It saved prompt, reply and
  step snippets with no redaction, while the hook writer replaced every credential with
  `[redacted]`. The plugin now redacts the same way, with the same pattern, before it cuts a
  snippet to length.
