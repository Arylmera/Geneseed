---
group: guides
order: 5
title: "Install for OpenClaude"
kind: "concept"
section: "Install"
description: "The OpenClaude install: Claude Code's pieces under OpenClaude's own config folder."
---
The setup wizard runs this for you (see [Install](install.md)). Use the commands directly when you script an install, or when you want a scope the wizard did not offer you.

```
geneseed build --emit openclaude-global                                   # ~/.openclaude
geneseed build --emit openclaude --out /path/to/repo --root /path/to/repo # one repo
```

[OpenClaude](https://openclaude.twigpine.com/) is a fork of Claude Code that can drive any model. You get the same agents, skills and hooks as Claude Code, under a different config directory. OpenClaude reads neither a project `.claude/` nor Claude Code's settings, agents or `CLAUDE.md`, so the two installs can sit side by side. OpenClaude 0.39.0 can also load `~/.claude/skills`, when you turn on `claudeCodeSkillsEnabled` (off by default); a skill of the same name in OpenClaude's own folder wins, so Geneseed's skills do not load twice. It also loads `~/.agents/skills` by default (`agentsSkillsEnabled`); Geneseed writes nothing there. The differences:

- Per repo, the preamble is written to `.openclaude/CLAUDE.md` rather than a root file, and the hooks go into `.openclaude/settings.local.json`.
- `$OPENCLAUDE_CONFIG_DIR` moves the global directory (default `~/.openclaude`).

OpenClaude is published on npm as `@twigpine/openclaude`. The old `@gitlawb/openclaude` stopped at 0.32.0 and npm marks it deprecated, so move with `npm uninstall -g @gitlawb/openclaude && npm install -g @twigpine/openclaude`. Since 0.35.0 OpenClaude needs Node 24.22.1 or newer, and it refuses to start on an older Node.

For what was checked against OpenClaude itself, see [What is verified](../concepts/host-matrix.md#what-is-verified).

---

**Next:** [Verify it works](verify.md) · [Choose your setup](choose-your-setup.md) · [What lands on your machine](../understand/on-your-machine.md)
