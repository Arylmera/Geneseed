---
group: concepts
order: 13
title: "Kits"
kind: "concept"
section: "Configuration"
description: "Opt-in bundles of skills, agents and rules for one stack, off unless you name them."
---
A **kit** is an opt-in bundle of skills, agents and rules for one stack. Kits are off by default and switched on per install, project or global, on every host. An install without a kit pays nothing for it, with one exception: with the [superpowers kit](superpowers-kit.md) off, the instructions file carries a short Workflow provider block that says where those five Rites come from. Inside an install that has it on, a kit's skills and agents are ordinary: the model picks them as it picks any other.

> **You already know this:** an optional dependency group, like `pip install pkg[postgres]`. The core install stays small, and you opt into the extra parts for your stack.

The first kit is `spring-boot`, for Spring Boot 4 (Spring Framework 7, Java 21+) projects. It adds nine members:

| Member | Kind | What it is for |
|---|---|---|
| `spring-boot` | skill | Building a Spring Boot service: web layer, configuration, security, HTTP clients, logging, cloud-native packaging, and a table of Boot 4 pitfalls |
| `spring-data-jpa` | skill | Spring Data JPA and Hibernate: entities, repositories, transactions, N+1 and fetch problems, migrations |
| `spring-testing` | skill | Spring Boot tests: slices, `MockMvcTester`, `@MockitoBean`, Testcontainers with `@ServiceConnection` |
| `spring-boot-engineer` | agent | Implements a Spring Boot feature end to end |
| `spring-reviewer` | agent | Framework-aware review: layering, transactions, JPA, configuration, test slices |
| `spring-security` | agent | Security pass on a Spring Security change |
| `kubernetes-specialist` | agent | Kubernetes manifests, probes, resources and rollout for a Spring Boot service |
| `docker-expert` | agent | Dockerfile, layered or native image for a Spring Boot service |
| `devops-engineer` | agent | Build and delivery pipeline, on whatever CI the project already uses |

The kit is adapted from [piomin/claude-ai-spring-boot](https://github.com/piomin/claude-ai-spring-boot) by Piotr Mińkowski (Apache-2.0), rewritten and condensed for Boot 4. Each of its skill folders ships `LICENSE-piomin-spring-boot.txt` (`spring-data-jpa` also ships the same text under its second, frozen key), and each agent carries a credit line.

The second kit is `react`, for React 18 or 19 apps built with Vite or webpack, in TypeScript or JavaScript, tested with Jest and React Testing Library. It adds five members:

| Member | Kind | What it is for |
|---|---|---|
| `react` | skill | Components, hooks, state placement, data fetching, TypeScript or JavaScript, React security; side files for Vite and for webpack (config, client-side routing, env variables, build failures), read by whichever the project uses, and accessibility |
| `react-testing` | skill | Jest and Testing Library: role queries, `userEvent`, MSW network mocks, `jest-axe`, and the Jest configuration a Vite or webpack project needs |
| `react-view-transitions` | folder skill | Animating React UIs with the View Transition API: `<ViewTransition>`, shared elements, Next.js |
| `react-engineer` | agent | Implements a React feature, or makes a broken Vite or webpack build or Jest run green |
| `react-reviewer` | agent | Framework-aware review: hooks, state, data fetching, accessibility, React security, tests |

It is adapted from [affaan-m/everything-claude-code](https://github.com/affaan-m/everything-claude-code) by Affaan Mustafa (MIT), rewritten and condensed for Vite and Jest; the webpack side file is first-party. It has no Server Components material: a client-rendered app has no server render. `react-view-transitions` is the vendored skill from [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills) by Vercel Engineering (MIT), which shipped in every install before it moved here. An install that still holds it and does not have the kit on is told at its next rebuild, in one line, to pass `--kits react` to keep it; the kit is not turned on for it, because that would add four members the install never had.

The third kit is `ci-pipelines`, for CI pipelines on Jenkins and GitLab CI. It adds two skills and no agent:

| Member | Kind | What it is for |
|---|---|---|
| `jenkins-pipeline` | skill | Declarative `Jenkinsfile`, shared-library layout (`vars/`, `src/`, `resources/`), CPS and `@NonCPS`, sandbox and script approval, credentials binding, `parallel` and `when`, tests with JenkinsPipelineUnit |
| `gitlab-ci` | skill | `.gitlab-ci.yml`: `rules:`, the `needs:` DAG, `include:` and `extends:`, caching and artifacts, protected and masked variables, environments, CI lint |

Its rules keep the pipeline in one source of truth, take secrets only from the CI's own store, pin images and tool versions, and run fast feedback first. Its `banned` list refuses GitLab's older job-condition keywords, which GitLab no longer actively develops, in its files. It is first-party.

The fourth kit is `docker`, for Docker and Compose operations on any stack. It adds one skill:

| Member | Kind | What it is for |
|---|---|---|
| `compose-ops` | skill | Health-ordered startup (`depends_on` with `condition: service_healthy`), named volumes against bind mounts, pinned tags or digests, `.env` and secrets, restart policies, resource limits, logging, networks, minimal non-root multi-stage images, and safe updates: pull, recreate, roll back |

It does not overlap the spring-boot kit's `docker-expert` agent: that agent builds a Spring Boot service's own image (Buildpacks, layered or native) and its local-dev Compose file, and `compose-ops` operates any Compose stack. Either kit works without the other. `compose-ops` is adapted in part from the `docker-patterns` skill of [affaan-m/everything-claude-code](https://github.com/affaan-m/everything-claude-code) by Affaan Mustafa (MIT), rewritten for operations; its skill folder ships `LICENSE-everything-claude-code.txt`.

The fifth kit is `terminal-tools`, for terminal programs the agent drives through their own CLI. It adds two skills:

| Member | Kind | What it is for |
|---|---|---|
| `herdr` | skill | Herdr workspaces, tabs, panes and agents, from inside a Herdr pane (`HERDR_ENV=1`) and only when the user names Herdr: split a sibling pane, start and prompt another agent, wait on state, read output. It carries the Windows notes of herdr's own docs page (signed binaries unsupported, so SmartScreen may warn) |
| `opencode-cli` | skill | OpenCode V2 from another session: headless `opencode run` (JSON output, model, agent, continue and fork), the background service against `--standalone` and `--server`, `serve` and `pair`, sessions, MCP, plugins, models, stats, debug |

Its rules gate each tool on its environment, read live state before acting, close only what the agent opened, never stop the user's server or service, and leave every login and credential to the user. `herdr` is adapted from the official skill of [herdrdev/herdr](https://github.com/herdrdev/herdr) by herdrdev (Apache-2.0), condensed into house format; its skill folder ships `LICENSE-herdr.txt`. `opencode-cli` is first-party and targets OpenCode V2 only, verified against the V2 source at v2.3.0: the V1 commands top-level `export` and `import`, `attach`, `agent create` and `mcp debug` are not in its command table.

The sixth kit is `superpowers`: Geneseed's own, modified copies of five [obra/superpowers](https://github.com/obra/superpowers) skills (Jesse Vincent, MIT): `brainstorm`, `debug`, `plan`, `geneseed-code-review` and `review-response`. Unlike the others it is a stand-in: the official superpowers plugin offers the same skills, so an install has the kit or the plugin, never both. It is the one kit that core files link to, which the next section explains, and [its own page](superpowers-kit.md) covers what the plugin replaces, detection and the profiles.

The seventh kit is `council`, the multi-viewpoint debate. It adds eight members and one OpenCode workflow:

| Member | Kind | What it is for |
|---|---|---|
| `council` | skill | Convenes the seats that clash usefully on one motion, then returns a ruling with the strongest dissent kept |
| `advocate`, `pragmatist`, `visionary`, `framer`, `empiricist`, `operator`, `historian` | agents | Read-only debate seats, each arguing one assigned stance |
| `council` | OpenCode workflow | The same debate as code, through the `workflow` tool |

Three seats stay core: `skeptic`, `steward` and `user-advocate`. The shipped factories' review panel and the architecture-decision loop seat them, so they must exist with the kit off. The kit is first-party.

An install built before the kit existed keeps the council: while its manifest still owns a council member and its `Active kits:` line does not name the kit, a rebuild turns the kit on and prints one notice line. A build with the kit off prunes the members, so the kit stays off after that. A new install has the kit off.

The eighth kit is `visuals`, for pictures made as offline HTML. It adds two skills:

| Member | Kind | What it is for |
|---|---|---|
| `deck` | skill | A presentation, slides or a deck with no file format named: one offline HTML file. `/slides` and `/presentation` open it too, with the kit on |
| `diagram-design` | folder skill | Diagrams and charts (architecture, flowchart, sequence, ER, Gantt) as offline HTML/SVG, with about 1 MB of reference files |

Both shipped in every install before the kit; `diagram-design` alone was about 1 MB. Its rules keep every output offline, send a request that names a file format to a tool for that format, and draw nothing the source does not say. `deck` is first-party; `diagram-design` is vendored from [cathrynlavery/diagram-design](https://github.com/cathrynlavery/diagram-design) by Cathryn Lavery (MIT). An install built before the kit keeps it, as an install built before the council kit keeps the council: a rebuild turns the kit on while the install still owns `deck` or `diagram-design`, and prints one notice line.

The ninth kit is `wiki`, extras for the knowledge base declared in `geneseed-wiki.jsonc`. The core `wiki` skill, which reads and grows that knowledge base, stays in every install. The kit adds one skill:

| Member | Kind | What it is for |
|---|---|---|
| `daydream` | folder skill | On `/daydream`: mine an Obsidian vault for non-obvious connections between notes, with parallel synthesis and a critic pass |

It needs an Obsidian vault, so most installs never run it. Its rules hold the vault's conventions, protected folders and inbox, and write a found connection as a proposal. `daydream` is vendored from [glebis/claude-skills](https://github.com/glebis/claude-skills) by Gleb Kalinin (MIT). An install built before the kit keeps it on the same terms as the visuals kit: while the install still owns `daydream`, a rebuild turns the kit on and prints one notice line.

The tenth kit is `factories`, for long work run through a checked graph. It adds four skills:

| Member | Kind | What it is for |
|---|---|---|
| `loop` | skill | Works a requirement in small validated iterations, each committed: see [Loops](loops.md) |
| `factory` | skill | Carries one work item to an open, green pull request: see [Factories](factories.md) |
| `brick-forge` | skill | Writes or changes a loop brick |
| `factory-forge` | skill | Composes bricks and loops into a checked factory |

All four shipped in every install before the kit. The `geneseed loop` and `geneseed factory` commands and the console's Loops and Factories pages stay in every install; without the kit, no agent knows how to drive them. The seats a factory's review panel uses (`skeptic`, `steward`, `user-advocate` and the reviewers) stay core, because the council kit seats three of them too. It is first-party. An install built before the kit keeps it on the same terms as the council kit: while the install still owns one of the four skills, a rebuild turns the kit on and prints one notice line. To turn it off there, rebuild with `--reset` and a `--kits` list that leaves it out.

Two more kits hold one skill each, so a machine that writes API requests need not carry the MCP one, nor the reverse:

| Kit | Member | What it is for |
|---|---|---|
| `bruno` | `bruno` | Create, convert and test Bruno API collections |
| `forge-mcp` | `forge-mcp` | Build, extend or harden a Model Context Protocol server |

Both shipped in every install before the kits, and an install that still owns one keeps it, as for the `factories` kit. The shipped `api-endpoint` loop writes a Bruno request in each iteration, so it needs `bruno` beside `factories`. Before a loop starts, the `loop` skill checks that, tells you when the kit is off and asks whether to turn it on.

### A kit that a plugin can replace

A kit manifest may carry `replacedBy`. It is the only home of the member to plugin-skill mapping and of how each host spells a plugin skill:

```json
"replacedBy": {
  "upstream": "superpowers",
  "provider": "kits/superpowers/provider.md",
  "missing": "kits/superpowers/missing.md",
  "hosts": { "claude": "superpowers:{name}", "opencode": "{name}" },
  "skills": { "debug": "systematic-debugging" }
}
```

The one rule that normally holds, that a core file may not link to a kit member, has this exception. With such a kit **off**, the render rewrites every core link to a member in its single `renderAll` pass: the link text stays and the target becomes the plugin's skill, in the host's spelling, or plain text on a host with no plugin (Bob, OpenClaude, the plain bundle). It also leaves a **Workflow provider** block in the instructions file. With the kit on, nothing changes. `doctor` checks that every member has a mapping, that `upstream` is a key of `src/upstreams.json`, that the two block files exist inside the word budget, and that no core spec names a member in prose without a link, because only links can be rewritten.

### Switching kits on and off

```bash
geneseed build --emit claude-global --kits spring-boot
geneseed build --emit claude-global --kits react,spring-boot
geneseed build --emit claude-global --kits ci-pipelines,docker
geneseed build --emit claude-global --kits terminal-tools
geneseed build --emit claude-global --kits council
geneseed build --emit claude-global --kits factories
geneseed build --emit claude-global --kits bruno,forge-mcp
geneseed build --emit claude-global --kits visuals,wiki
geneseed build --emit claude-global --kits none
```

`--kits` takes a comma-separated list. `none` and an empty value both mean no kits. An unknown kit name is refused with exit code 2, and the error lists the kits this Geneseed ships. `none` is reserved and can never name a kit. The flag's row is in the [CLI reference](../reference/cli.md), under `build`.

A build does exactly what its flags say, so a plain `build` without `--kits` would turn off a kit the install has on. Over an existing install it refuses instead: it names the change (`kits: <k> -> none`) and prints the command that keeps the kit. With `--reset` it goes ahead and first warns: `this install has kit <k>; this build turns it off — pass --kits <k> to keep it`.

The setup wizard asks one yes/no question per kit, after the install mode, each defaulting to whether the install has that kit on. It asks them only when at least one kit exists. For a kit a plugin can replace it defaults by detection instead, and the question says what it saw.

### What an install records

An install with a kit on records it in its instructions file, under the skill section: `Active kits: spring-boot`. The line is written only when at least one kit is on. A missing line means no kits, so an install built before kits existed reads as having none.

`geneseed rebuild-all`, `geneseed update` and `geneseed migrate` read the line back and rebuild with the same kits. `geneseed diff` and the web console read it too, so they compare against or rebuild that same set. `geneseed validate` does not read it: pass `--kits` to dry-run a kit build. A plain `build` does not read it; it refuses or warns, as above. If the line names a kit this Geneseed no longer ships, the rebuild drops that kit with a notice and keeps the others. It never fails `rebuild-all`. A retired kit name is never reused for a new kit.

`geneseed status` shows `kits: spring-boot` on the install's row, and `status --json` carries the same list.

Kits stay per install: the [shared tier](shared-tier.md) holds what you teach the agent, not what an install renders.

In the web console, the **Kits** page (`#/kits`) is the one home of the kit switches: a card per kit over a kits × installs matrix, disabled installs read-only. Toggling stages the set; **Apply** asks for confirmation, then rebuilds that one install with exactly that set as a console job (replace, not replay). Files you edited in a kit that is now off are kept, and the matrix lists them under their install so you can delete them by hand. A kit's page (`#/kits/<kit>`) shows its rules, banned APIs and upstream credits with the same per-install switch, and the Library tags each member skill or agent with a `kit:` badge.

### What a kit adds to an install

- **Its skills and agents.** They are written like any core skill or agent. The members of a kit that is off are not written at all.
- **A Kits block in the instructions file**, after the doctrine layer. It holds each active kit's rules, the same text at either [footprint](footprint.md).
- **Its catalogue rows**, as the last rows of the skills table and of the agents table, only where the host does not list that kind natively. The plain bundle (`--emit files`) gets both, Bob gets the agent rows (it lists skills natively), and Claude Code, OpenClaude and OpenCode get none: their instructions file keeps its pointer.

`--exclude-skills` still applies: it can drop one kit skill while the rest of the kit stays on, and the exclusion wins. A kit's links to its own skills do not stop that, but a kit file's link to a core skill still protects that core skill from `--exclude-skills`, as any link from the harness does. Kit agents cannot be left out one by one. See [Exclusions](exclusions.md).

### Turning a kit off

Rebuild with `--kits none`, or with a list that leaves the kit out. The kit's files are removed from the install, its block and catalogue rows go, and the `Active kits:` line goes when no kit is left.

A kit file you edited is kept, as with any file Geneseed wrote and you changed. `geneseed status` names it on a row of its own, `kept from inactive kit <kit>: <files>`, and `status --json` lists it under `keptKitFiles`. Delete it by hand if you no longer want it.

### Kits are not doctrine packs

A [doctrine pack](rules.md) is part of the constitution. Kits are not:

- A kit's rules are plain text. They have no rule ids, cannot be excluded one at a time with `--exclude-rules`, and have no row in the hook ledger. No hook gate enforces them.
- A kit is not a pack. A missing `Active packs:` line reads as every pack, but a missing `Active kits:` line reads as no kits, so an old install never turns a kit on by accident.

### What a kit costs

- **Hooks:** nothing. The hook binary does not read kits, so a kit adds no time to a tool call.
- **The instructions file:** the Kits block. Each kit has its own word budget for its rules, set in its manifest and checked by `doctor`, so a kit never eats into the core ceiling.
- **The skill listing:** one line per kit skill, every session, while the kit is on. That is the same price as a core skill.

The cost of authoring one, file by file, is in [Extending](../extending.md#3bis--adding-a-kit).
