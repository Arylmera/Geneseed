- **OpenClaude's package is `@twigpine/openclaude`.** The old `@gitlawb/openclaude` stopped at 0.32.0
  and npm marks it deprecated. The install guide, the OpenClaude adapter page and `geneseed setup`'s
  install link now point to the new package and site, and the guide says how to move. Since 0.35.0
  OpenClaude needs Node 24.22.1 or newer. The host canary now fails when npm marks a host package
  deprecated, and it names a Node too old for a host instead of reporting that SessionStart never ran.
