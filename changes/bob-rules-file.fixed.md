- **On Bob your rules reach each task whole.** The session-start hook keeps its output under
  9 000 characters, so a long `user-rules.md` was cut near its middle. A global Bob build now
  copies the shared and host rules layers to `~/.bob/rules/geneseed-user-rules.md`, which Bob loads
  whole into every task, and the hook leaves those layers out while the copy still matches your
  files. When you change a rule after the build, the hook carries the layers again and says that
  the copy is out of date, until a rebuild refreshes it. A project install writes no copy, because
  its `.bob/` is committed. Read from the Bob IDE's code; Bob Shell is not verified.
