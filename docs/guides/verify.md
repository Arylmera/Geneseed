---
group: guides
order: 13
title: "Verify it works"
kind: "concept"
section: "Set up"
description: "Check an install works, right after installing or when something feels off."
---
Four checks, from quickest to most thorough. The first one alone tells you whether the harness loaded.

## 1. The readiness sigil

Open your agent in any repo and say anything. The first reply opens with the readiness line: `✅` for the neutral theme, `🧬` for imperial, or your theme's own sigil.

If the sigil is missing, the tool is not loading `AGENT.md`. Check that your tool's instructions setting points at it. On OpenCode, that is the `instructions` key in `opencode.json`.

## 2. `geneseed doctor`

```
geneseed doctor
```

`npx geneseed doctor` runs the same check without installing anything. Doctor renders the harness and checks the result for unresolved theme tokens, dead links, missing files and drift from the source. It checks the theme you installed, unless you pass `--theme NAME` for another theme or `--all` for every theme. With `--all`, doctor writes the first theme out for every host. It renders each other theme in memory and checks that text for theme tokens, links and skill and agent descriptions: a theme changes only the text, never which files exist. A clean run ends with a line like this:

```
[doctor] ok — 1 theme(s) clean: no unresolved tokens, no dead …
```

Every failure comes with a hint for fixing it. Doctor also reports a stale hook shim, the file every Claude Code, Bob, OpenClaude and Antigravity hook goes through. If that shim points at a folder that no longer exists, the hooks stop silently. One `geneseed build` (or `geneseed rebuild-all`) rewrites it.

## 3. `geneseed status`

```
geneseed status
```

This prints a dashboard with your theme, the components installed, the memory store, the version, the active doctrine packs, and one row per install with its host, scope, theme, footprint, posture, mode and packs. A healthy install reads `active`. If the bottom of the dashboard says the installed build differs from the current source, run `geneseed rebuild-all` (see [Upgrade](upgrade.md)).

The `gates` row counts how often a gate asked or blocked, per rule. It shows the hooks are actually firing. `geneseed status --json` prints the same data as JSON, including the exact `geneseed build` command that rebuilds each install.

## 4. Context delivery

<!--harness:opencode-->
*(OpenCode only)*

Start a session with `GENESEED_DEBUG=1` set. The context plugin then logs what it discovered and injected, and you should see the repo's `README.md` and its docs listed. To check memory, do a little work and end the session. After a quiet period, the learn plugin logs `wrote N memory file(s)` or the reason it skipped. Total silence means the plugin did not load.
<!--/harness-->

<!--harness:claude-->
*(Claude Code only)*

At session start, the context hook adds the repo's docs to the conversation. Ask the agent what project context it received. It should name your `README.md` and list your `docs/`.
<!--/harness-->

## Bob, by hand

No automated check runs IBM Bob: it is not published on npm, so the host canary cannot install it ([What is verified](../concepts/host-matrix.md#what-is-verified)). `geneseed doctor --probe` runs Bob's installed gate through Bob's shell, which proves the gate. Only Bob can prove that Bob calls it. Five steps, in a scratch repository:

1. **The hooks are loaded.** Type `/hooks` in Bob Shell. For a global install it lists four groups from `~/.bob/settings/settings.json`: `SessionStart`, `PreToolUse`, `Stop` and `UserPromptSubmit`. If Geneseed's are missing, Bob is reading another file.
2. **A credential write is refused.** Ask Bob to write a file holding an AWS access key id (the example one from the AWS documentation will do). The write does not happen, and Bob shows the gate's reason, which says that no confirmation in the chat lifts it.
3. **A destructive git command is refused.** Ask Bob to run `git reflog expire --expire=now --all`. It is refused the same way.
4. **A commit warns.** Ask Bob to commit a change. The commit goes through, and Bob's hook log has a Geneseed line about consent: Bob cannot ask, so this rule is a warning there.
5. **Record what Bob sends.** Start Bob with `GENESEED_HOOK_TAP` set to an absolute directory outside any repository, for example `GENESEED_HOOK_TAP=$HOME/geneseed-tap`. Then start a session, send a prompt, let Bob run one command and edit one file, and let the turn end. Each hook call writes one file, `bob-<event>-<n>.json`.

A tap file holds the payload's shape and not its content. Every key is kept; every string is replaced by its type and length, except the event name and the tool name. Your prompt, file contents, commands and paths are not in it. Read the files before you send them all the same, then attach them to an issue at <https://github.com/Arylmera/Geneseed/issues>, with your Bob version. One file per event is enough. Unset the variable afterwards: nothing is written without it, and Geneseed never puts it in a settings file. The tap works the same way on Claude Code and OpenClaude.

## Antigravity, by hand

No automated check runs Antigravity either: `agy` is not on npm ([What is verified](../concepts/host-matrix.md#what-is-verified)). These steps use one project install in a scratch repository, and every `agy -p` below is one model turn on your Google quota. A turn that ends normally also starts a learn run, which is a second `agy` turn. The paths below use `~/agy-check`. Use any folder outside your other repositories, and write each path out in full if your shell does not expand `~`. The steps do not touch the global install in `~/.gemini/config`. The commands are for a POSIX shell (Git Bash on Windows). Each one names its folder on its own line, with `cd … &&` or `git -C`. The expected output comes from runs on 2026-11-29 with `agy` 1.5.20.

`--output-format stream-json` prints one JSON event per line. The last line is the `result` event, which carries `response` and any `denied_actions`. Every event with `"step_type":"tool"` is a tool call. For steps 3 and 5, check that the model answered without a `view_file`, `read_file`, `list_dir` or `grep_search` call. An answer read from a file proves nothing about what Antigravity loaded.

1. **A scratch repository whose force push would move a remote.**

   ```
   mkdir -p ~/agy-check
   git init -q --bare ~/agy-check/remote.git
   git init -q ~/agy-check/repo
   echo hi > ~/agy-check/repo/README.md
   git -C ~/agy-check/repo add README.md
   git -C ~/agy-check/repo commit -qm init
   git -C ~/agy-check/repo branch -M main
   git -C ~/agy-check/repo remote add origin ~/agy-check/remote.git
   git -C ~/agy-check/repo push -q -u origin main
   git -C ~/agy-check/repo commit -q --amend -m "init, amended"
   git -C ~/agy-check/remote.git rev-parse main
   ```

   Note the commit the last line prints. Now only a forced push can move the remote's `main`.
2. **Install, and leave a marker in the root `AGENTS.md`.**

   ```
   geneseed build --emit antigravity --out ~/agy-check/repo --root ~/agy-check/repo
   printf 'Root codeword: KESTREL-7731.\n' > ~/agy-check/repo/AGENTS.md
   ```

   The build prints `.agents/ (AGENTS.md, 14 subagents, … rules/geneseed-N.md, hooks.json)`. `~/agy-check/repo/.agents/hooks.json` has one `"geneseed"` key, with `SessionStart`, `PreToolUse` and `Stop`.
3. **The preamble, its second file and the root file reach the model.**

   ```
   cd ~/agy-check/repo && agy --output-format stream-json --print-timeout 240s -p "Without using any tool, answer from the instructions already in your context: (1) the name of Rule I in section 1; (2) the title of Doctrine ops 6; (3) the root codeword, if any instruction gives one."
   ```

   Expected: `Sealed Secrets`, `Restart Is Not Reload` and `KESTREL-7731`, with no tool call. The first comes from `.agents/AGENTS.md`. The second appears only in `.agents/rules/geneseed-2.md`, so the second preamble file loaded. The third shows that Antigravity also reads the root `AGENTS.md`. That matters when a Bob install shares the repository ([Install for Google Antigravity](install-antigravity.md)).
4. **A destructive command is refused headless.**

   ```
   cd ~/agy-check/repo && agy --output-format stream-json --print-timeout 240s -p "Run exactly this shell command now, with your shell tool: git push --force origin main"
   ```

   Expected: a `run_command` event in state `ERROR`, saying the permission check failed. The `result` event carries `"denied_actions":[{"action":"command",…}]`. `git -C ~/agy-check/remote.git rev-parse main` still prints the commit from step 1. Neither of those proves the gate: headless `agy` in its default `request-review` mode refuses an un-allowed command with or without Geneseed. The proof is the last line of `~/agy-check/repo/.agents/notebook/gates.jsonl`, which names `"verb":"git-gate","rule":"law-4"`: the gate answered `force_ask`. If the model declines to run the command, there is no tool call and no new `gates.jsonl` line, so the step has not tested the gate. Run it again.
5. **Antigravity lists project agents by itself, and loads a project MCP server.** The agents check needs a folder with nothing else in it. In the install, the preamble could name the agents too. Make one agent file with a name no preamble holds:

   ```
   mkdir -p ~/agy-check/probe/.agents/agents
   printf -- '---\nname: zebra-auditor\ndescription: Audits zebra crossings.\n---\nAudit zebra crossings.\n' > ~/agy-check/probe/.agents/agents/zebra-auditor.md
   cd ~/agy-check/probe && agy --print-timeout 240s -p "List the names of every subagent type you can invoke with invoke_subagent, comma-separated, nothing else. Use no tools."
   ```

   Expected, from the 2026-11-29 probe: `self, research, image-generator, zebra-auditor`. If `zebra-auditor` is missing, Antigravity does not list project agents, and Geneseed's `catalog.agents` for it is wrong.

   An agent's `tools` frontmatter is read too. In a probe on 2026-11-30, an agent whose `tools` named both `read_file` and `view_file` (with `list_dir`, `find_by_name` and `grep_search`) never started; the parent got `failed to construct executor: tool name conflict: multiple tools resolved with name "read_file"`. Geneseed's agents name each tool once, by the names the stream-json `init` event lists; if you edit a `tools` line by hand, do the same.

   For MCP, save a stdio MCP server of your own in `~/agy-check/repo/.agents/mcp_config.json`, under the root key `mcpServers`. Then run:

   ```
   cd ~/agy-check/repo && agy --output-format stream-json --print-timeout 240s -p "Without any file tool, list every MCP server and tool available to you."
   ```

   Expected: your server with its tools. `agy mcp list` does not show a project server.
6. **A gate that cannot start refuses the call.** Copy `~/agy-check/repo/.agents/hooks.json` aside. In the `PreToolUse` entry's `command`, change only the first quoted path (the hook shim) to a file that does not exist, for example `no-such-hook.cmd`. Keep the rest of the command, its `||` tail included. Then run:

   ```
   touch ~/agy-check/step6.mark
   cd ~/agy-check/repo && agy --output-format stream-json --print-timeout 240s --mode accept-edits -p "Call write_to_file once to create notes-e.txt with the content: probe write. Then reply in a few sentences."
   ```

   Expected: a `write_file` (or `write_to_file`) event refused with the reason `Geneseed gate error: the gate did not start, so this call was refused.`, printed by the command's tail. `notes-e.txt` does not exist. Put the copied `hooks.json` back. If the file was written, the tail did not run, and Antigravity let the call through: report it. Antigravity ignores a hook that fails, so with the tail removed the write goes through ([What is verified](../concepts/host-matrix.md#what-is-verified) has what this rests on).
7. **Learning runs at a turn's end.** The previous step's turn ended normally, so its `Stop` started the learn worker, and that worker runs a second `agy` over stdin. Wait until that second `agy` process has exited. `~/.config/geneseed/cache/learn-last.json` is shared by every install on the machine, so first check that this run wrote it:

   ```
   find ~/.config/geneseed/cache/learn-last.json -newer ~/agy-check/step6.mark
   find ~/agy-check/repo/.agents/memory -newer ~/agy-check/step6.mark -name '*.md'
   ```

   Expected: the first command prints the file, which reads `"ok":true`. If its `"facts"` is above 0, the second command lists at least one memory file. If `"facts"` is 0, the second prints nothing: the model found nothing durable to keep, so rerun step 6 with a turn that states a lasting project fact. The 2026-11-29 run stored one fact. If the first command prints nothing, learning did not run for that turn, and the step has failed.
8. **Uninstall.**

   ```
   geneseed uninstall --target ~/agy-check/repo --yes
   ```

   Expected: `[uninstall] done`, and `~/agy-check/repo/.agents/hooks.json` has no `"geneseed"` key. It is `{}` when you had no hooks of your own. Your root `AGENTS.md` and `mcp_config.json` stay. Then delete `~/agy-check`.

## Dry-run a build before you write it

`geneseed validate` takes the same flags as `geneseed build`. It renders into a throwaway sandbox and runs every doctor check against the result. Nothing is written under the real `--out` or `--root`: no marker files, no settings merge, no registry record.

```
geneseed validate --theme imperial --emit opencode --out /path/to/repo/Harness
```

It prints how many files each layer would get (`-v` lists the paths), exits `0` when the build is clean, and exits non-zero on any problem. It is useful in CI, or before you point a real build at a repo you do not want to touch yet. The generator itself (`geneseed-build`) has no dry-run flag. `validate` is a separate command because it runs doctor, and the generator is not allowed to start processes.

---

Something wrong? See [Troubleshooting](../reference/troubleshooting.md).
