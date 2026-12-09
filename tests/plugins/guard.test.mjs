// Tests for the OpenCode guard plugin's cross-platform safety matching — in particular
// that Windows-style (backslash) secret paths and Windows/PowerShell catastrophic
// commands are caught, not just their POSIX equivalents — and for the protected-wiki
// enforcement (AGENT.md §8) driven by a geneseed-wiki.jsonc manifest.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import { promises as fs } from "node:fs"
import * as path from "node:path"
import { GeneseedGuard } from "../../adapters/opencode/plugins/geneseed-guard.js"
import { pathToFileURL, fileURLToPath } from "node:url"
import { opencodeEditAsks, OWNED_VERDICT } from "../../js/hosts/settings-opencode.mjs"
import { gateName } from "../../js/hosts/hooks-prims.mjs"
import { makeSandbox } from "../helpers/sandbox.mjs";
import { LOSS_ROWS, makeLossWorkspace, rowCommand } from "../helpers/loss_repos.mjs"

// The wiki manifest must be in place before the FIRST hook call — the guard caches
// the protected prefixes on a TTL, so a hook call without $GENESEED_WIKI set would
// cache an empty list for the whole run.
const tmp = makeSandbox("gsguard-").path
const vault = path.join(tmp, "Brain")
await fs.mkdir(path.join(vault, "Codex"), { recursive: true })
// Written as JSONC on purpose — the seeded stub ships commented, so the guard must
// tolerate comments and trailing commas (and leave // inside strings alone).
await fs.writeFile(path.join(tmp, "geneseed-wiki.jsonc"), `// machine wikis
{
  /* one vault */
  "wikis": [{
    "name": "Brain",
    "path": ${JSON.stringify(vault)},
    "description": "see https://example.com — not a comment",
    "protected": ["Codex/"],
  }],
}
`)
process.env.GENESEED_WIKI = path.join(tmp, "geneseed-wiki.jsonc")

after(async () => {
  delete process.env.GENESEED_WIKI
  await fs.rm(tmp, { recursive: true, force: true })
})

const hook = (await GeneseedGuard())["tool.execute.before"]

// The block message if the guard blocked (threw), else null.
async function denial(tool, args) {
  try {
    await hook({ tool, args }, {})
    return null
  } catch (err) {
    if (String(err?.message || "").startsWith("[geneseed-guard]")) return String(err.message)
    throw err
  }
}

// Returns true if the guard blocked (threw); false if it allowed the call.
async function blocked(tool, args) {
  try {
    await hook({ tool, args }, {})
    return false
  } catch (err) {
    if (String(err?.message || "").startsWith("[geneseed-guard]")) return true
    throw err
  }
}

test("blocks a write to a Windows-style .ssh private key path", async () => {
  assert.equal(await blocked("write", { filePath: "C:\\Users\\me\\.ssh\\id_rsa" }), true)
})

test("blocks a write to a Windows-style .aws credentials path", async () => {
  assert.equal(await blocked("edit", { path: "C:\\Users\\me\\.aws\\credentials" }), true)
})

test("still blocks the POSIX .ssh path (no regression)", async () => {
  assert.equal(await blocked("write", { filePath: "/home/me/.ssh/id_ed25519" }), true)
})

test("does NOT block an ordinary Windows source-file write", async () => {
  assert.equal(await blocked("write", { filePath: "C:\\repo\\src\\main.py" }), false)
})

test("only warns (does not block) a Windows .env edit", async () => {
  assert.equal(await blocked("write", { filePath: "C:\\repo\\.env" }), false)
})

test("blocks a Windows recursive drive wipe (rd /s /q C:\\)", async () => {
  assert.equal(await blocked("bash", { command: "rd /s /q C:\\" }), true)
})

test("blocks a PowerShell Remove-Item -Recurse -Force", async () => {
  assert.equal(await blocked("shell", { command: "Remove-Item -Recurse -Force C:\\data" }), true)
})

test("blocks a Windows drive format", async () => {
  assert.equal(await blocked("exec", { command: "format C:" }), true)
})

test("still blocks rm -rf / (no regression)", async () => {
  assert.equal(await blocked("bash", { command: "rm -rf /" }), true)
})

// A recursive rm whose target is the filesystem root, a drive or the home dir — bare, globbed,
// or after a `--` / split flags — is blocked as CATASTROPHIC (`catastrophic`, the loss twin block
// shared with js/hosts/loss.mjs), before any state is read. Bare `rm -rf /` GNU rm refuses on its
// own; the globbed and `~` forms it does not. It is judged in program position after the structure
// stripping, so a `sudo`, a background `&`, a subshell or a trailing `;` hides nothing.
for (const command of [
  "rm -rf /*", "rm -rf ~/*", "rm -rf ~", "rm -rf ~/", "rm -rf -- /", "rm -r -f /", "rm -f -r /*",
  "rm --recursive --force /", "rm -Rf /", "rm -rf --no-preserve-root /", "cd x && rm -rf /* ",
  "rm -rf C:\\", "sudo rm -rf /", "true & rm -rf /", "(rm -rf /)", "rm -rf /;", "bash -c 'rm -rf /'",
  "rd /s/q C:\\", "bash <<'EOF'\nrm -rf C:\\\nEOF",
]) {
  test(`rm root/home guard: ${JSON.stringify(command)} -> blocked as catastrophic`, async () => {
    assert.match(await denial("bash", { command }), /would destroy a filesystem root/)
  })
}
// A narrower target is not SHELL_BLOCK_RE's business: whatever this guard says about it comes
// from the real-loss table (`lossReason`, rows below), never from the catastrophic tier. Nor is a
// heredoc fed to a program that is not a shell: `cat` only prints it.
for (const command of ["rm -rf ./build", "rm -rf /tmp/x", "rm -rf ~/projects/old", "rm -rf build/*", "rm -f /",
  "cat <<'EOF'\nrm -rf C:\\\nEOF"]) {
  test(`rm root/home guard: ${JSON.stringify(command)} is not catastrophic`, async () => {
    assert.doesNotMatch(String(await denial("bash", { command })), /would destroy a filesystem root/)
  })
}

// ---- protected wiki folders (AGENT.md §8) --------------------------------------

test("blocks a write under a protected wiki folder", async () => {
  assert.equal(await blocked("write", { filePath: path.join(vault, "Codex", "law.md") }), true)
})

test("blocks a delete-class mutation under a protected wiki folder", async () => {
  assert.equal(await blocked("delete_file", { path: path.join(vault, "Codex", "law.md") }), true)
})

test("protected match is slash- and case-insensitive", async () => {
  const winStyle = path.join(vault, "Codex", "law.md").replace(/\//g, "\\").toUpperCase()
  assert.equal(await blocked("edit", { filePath: winStyle }), true)
})

test("does NOT block a write elsewhere in the wiki", async () => {
  assert.equal(await blocked("write", { filePath: path.join(vault, "Notes", "idea.md") }), false)
})

test("does NOT block a write outside any wiki", async () => {
  assert.equal(await blocked("write", { filePath: path.join(tmp, "elsewhere.md") }), false)
})

test("a non-mutating tool ignores protected paths", async () => {
  assert.equal(await blocked("read", { filePath: path.join(vault, "Codex", "law.md") }), false)
})

// ---- the gate ledger ------------------------------------------------------------------
// One JSON line per BLOCK into `<harness>/notebook/gates.jsonl`, the rule and never the
// content — the same file and vocabulary the Claude-family hook writes, so `geneseed status`
// counts one thing across hosts. An allowed call writes nothing; without a notebook/ dir
// nothing is written and nothing is created (this test file imports the plugin from the
// checkout, whose parent has no notebook/ — that silence is what keeps the repo clean).

test("a block is ledgered under the rule it tripped; an allow writes nothing", async () => {
  const harness = path.join(tmp, "harness")
  await fs.mkdir(path.join(harness, "notebook"), { recursive: true })
  const saved = process.env.GENESEED_HARNESS
  process.env.GENESEED_HARNESS = harness
  try {
    const ledger = path.join(harness, "notebook", "gates.jsonl")
    assert.equal(await blocked("write", { filePath: "src/ok.js" }), false)
    assert.equal(await isFileAt(ledger), false, "an allow must not touch the ledger")
    assert.equal(await blocked("write", { filePath: "/home/me/.ssh/id_rsa" }), true)
    assert.equal(await blocked("bash", { command: "rm -rf /" }), true)
    assert.equal(await blocked("write", { filePath: path.join(vault, "Codex", "x.md") }), true)
    const lines = (await fs.readFile(ledger, "utf8")).trim().split("\n").map((l) => JSON.parse(l))
    assert.deepEqual(lines.map((l) => [l.verb, l.rule]),
      [["guard", "law-1"], ["guard", "law-4"], ["guard", "wiki"]])
    for (const l of lines) {
      assert.match(l.ts, /^\d{4}-\d{2}-\d{2}T/)
      assert.ok(!("command" in l) && !("path" in l), JSON.stringify(l))
    }
  } finally {
    if (saved === undefined) delete process.env.GENESEED_HARNESS
    else process.env.GENESEED_HARNESS = saved
  }
})

// WHAT A BLOCK RECORDS: the record `gateRecord` builds, the same function the hook's ledger
// uses (a `decl` twin, tests/twins.mjs), so a block here and an ask there read alike. The gate
// text id, a target that says only where (a file path; a command's head, the token in it masked),
// and the session OpenCode names. `ts` and `cwd` are checked for shape only. The `rm` row is the
// hook's own row in tests/unit/hook_gates.test.mjs ("the same record on both hosts").
test("a block's record names the gate text, the target and the session, never a token", async () => {
  const harness = path.join(tmp, "harness-record")
  await fs.mkdir(path.join(harness, "notebook"), { recursive: true })
  const saved = process.env.GENESEED_HARNESS
  process.env.GENESEED_HARNESS = harness
  const TOKEN = "sk-abcdefghij1234567890ab"
  const run = async (tool, args) => {
    try { await hook({ tool, args, sessionID: "ses_1" }, {}); return false } catch { return true }
  }
  try {
    const ledger = path.join(harness, "notebook", "gates.jsonl")
    assert.equal(await run("write", { filePath: "/home/me/.ssh/id_rsa" }), true)
    assert.equal(await run("bash", { command: `rm -rf ${TOKEN} /` }), true)
    assert.equal(await run("write", { filePath: path.join(process.cwd(), "notes", "x.md"), content: `k = "${TOKEN}"` }), true)
    const text = await fs.readFile(ledger, "utf8")
    assert.ok(!text.includes(TOKEN), text)
    const lines = text.trim().split("\n").map((l) => JSON.parse(l))
    for (const l of lines) { assert.match(l.ts, /^\d{4}-/); assert.equal(typeof l.cwd, "string") }
    assert.deepEqual(lines.map(({ ts, cwd, ...rest }) => rest), [
      { verb: "guard", rule: "law-1", textId: "secret-file", target: path.resolve("/home/me/.ssh/id_rsa").replace(/\\/g, "/"), session: "ses_1" },
      { verb: "guard", rule: "law-4", textId: "catastrophic", target: "rm -rf ***", session: "ses_1" },
      { verb: "guard", rule: "law-1", textId: "secret", target: "notes/x.md", session: "ses_1" },
    ])
  } finally {
    if (saved === undefined) delete process.env.GENESEED_HARNESS
    else process.env.GENESEED_HARNESS = saved
  }
})

// Rotation, as the hook's: past 256 KiB the live file becomes gates.1.jsonl, whole, and the block
// starts a new file; below it nothing moves.
test("the guard's ledger rotates to gates.1.jsonl past 256 KiB", async () => {
  const harness = path.join(tmp, "harness-rotate")
  await fs.mkdir(path.join(harness, "notebook"), { recursive: true })
  const saved = process.env.GENESEED_HARNESS
  process.env.GENESEED_HARNESS = harness
  try {
    const ledger = path.join(harness, "notebook", "gates.jsonl")
    const rotated = path.join(harness, "notebook", "gates.1.jsonl")
    const under = "{}\n".padEnd(256 * 1024 - 1, " ")
    await fs.writeFile(ledger, under)
    assert.equal(await blocked("bash", { command: "rm -rf /" }), true)
    assert.equal(await isFileAt(rotated), false, "below the threshold nothing rotates")
    const full = "{}\n".padEnd(256 * 1024, " ")
    await fs.writeFile(ledger, full)
    await fs.writeFile(rotated, "old\n")
    assert.equal(await blocked("bash", { command: "rm -rf /" }), true)
    assert.equal(await fs.readFile(rotated, "utf8"), full, "the rotated file is the old live file, whole")
    const fresh = (await fs.readFile(ledger, "utf8")).trim().split("\n").map((l) => JSON.parse(l))
    assert.deepEqual(fresh.map((l) => [l.verb, l.rule]), [["guard", "law-4"]])
  } finally {
    if (saved === undefined) delete process.env.GENESEED_HARNESS
    else process.env.GENESEED_HARNESS = saved
  }
})

test("no notebook/ dir means no ledger and no mkdir", async () => {
  const harness = path.join(tmp, "bare")
  await fs.mkdir(harness, { recursive: true })
  const saved = process.env.GENESEED_HARNESS
  process.env.GENESEED_HARNESS = harness
  try {
    assert.equal(await blocked("bash", { command: "rm -rf /" }), true)
    assert.equal(await isFileAt(path.join(harness, "notebook", "gates.jsonl")), false)
  } finally {
    if (saved === undefined) delete process.env.GENESEED_HARNESS
    else process.env.GENESEED_HARNESS = saved
  }
})

// WHICH NOTEBOOK, AND WHICH COPY. A GLOBAL install's guard sits in `<cfg>/plugins` and records into
// `<cfg>/notebook`. A PROJECT install's sits in `<repo>/.opencode/plugins` and records into
// `<repo>/notebook`: the emit writes the bundle's notebook/ at the repo root, and the console reads
// the root (js/web/api.mjs `activeInstalls`). `<repo>/.opencode/notebook` exists in no emit, so a
// project guard used to record nothing. When both load (OpenCode loads the global plugins and every
// project `.opencode/plugins`), each copy judges the call from its OWN carrier AGENT.md and records
// its OWN refusal: there is no stand-down for the gate ledger, because the copy that can record is
// not always the one that refused. A project carrier with `Secrets gate: off` lets the write pass
// while the global copy refuses it, and that refusal must still land in `<cfg>/notebook`.
// `.usage-off` switches counting off, never the gate ledger. Each case copies the guard into the
// layout, imports each copy (one module per file, the carrier read at load) and drives one
// secret-file write through each; each copy's verdict and both ledgers are written out.
async function layoutRun(layout) {
  const root = makeSandbox("gsguard-layout-").path
  const repo = path.join(root, "repo")
  const cfg = path.join(root, "cfg")
  const keys = ["GENESEED_HARNESS", "GENESEED_GATE_PROBE", "GENESEED_STACK_GLOBAL", "GENESEED_GUARD", "OPENCODE_CONFIG_DIR", "XDG_CONFIG_HOME"]
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]))
  for (const k of keys) delete process.env[k]
  Object.assign(process.env, { OPENCODE_CONFIG_DIR: cfg, XDG_CONFIG_HOME: path.join(root, "xdg") })
  try {
    const src = fileURLToPath(new URL("../../adapters/opencode/plugins/geneseed-guard.js", import.meta.url))
    const dirs = [...(layout.project ? [path.join(repo, ".opencode", "plugins")] : []), path.join(cfg, "plugins")]
    for (const dir of dirs) {
      await fs.mkdir(dir, { recursive: true })
      await fs.copyFile(src, path.join(dir, "geneseed-guard.js"))
    }
    await fs.mkdir(path.join(repo, "notebook"), { recursive: true })
    await fs.mkdir(path.join(cfg, "notebook"), { recursive: true })
    if (layout.usageOff) await fs.writeFile(path.join(repo, ".usage-off"), "")
    if (layout.projectSecretsOff) await fs.writeFile(path.join(repo, "AGENT.md"), "# carrier\nSecrets gate: off\n")
    const key = path.join(root, "home", ".ssh", "id_rsa")
    const verdicts = []
    for (const dir of dirs) {
      const hooks = await (await import(pathToFileURL(path.join(dir, "geneseed-guard.js")).href)).default.server({ directory: repo, worktree: repo })
      try { await hooks["tool.execute.before"]({ tool: "write" }, { args: { filePath: key } }); verdicts.push("allowed") } catch (err) {
        if (!String(err?.message).startsWith("[geneseed-guard] blocked:")) throw err
        verdicts.push("blocked")
      }
    }
    const rules = async (p) => (await fs.readFile(path.join(p, "notebook", "gates.jsonl"), "utf8").catch(() => ""))
      .split("\n").filter(Boolean).map((l) => JSON.parse(l).rule)
    return { verdicts, repo: await rules(repo), cfg: await rules(cfg),
      stray: await isFileAt(path.join(repo, ".opencode", "notebook", "gates.jsonl")) }
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  }
}

test("gate ledger, global install alone: the block is recorded in <cfg>/notebook", async () => {
  assert.deepEqual(await layoutRun({ project: false }), { verdicts: ["blocked"], repo: [], cfg: ["law-1"], stray: false })
})

// Verdicts in load order: the project copy, then the global one.
test("gate ledger, project and global installs: each copy records its own block, the project's in <repo>/notebook", async () => {
  assert.deepEqual(await layoutRun({ project: true }),
    { verdicts: ["blocked", "blocked"], repo: ["law-1"], cfg: ["law-1"], stray: false })
})

test("gate ledger, project install with .usage-off: its block is still recorded", async () => {
  assert.deepEqual(await layoutRun({ project: true, usageOff: true }),
    { verdicts: ["blocked", "blocked"], repo: ["law-1"], cfg: ["law-1"], stray: false })
})

test("gate ledger, the copies disagree (project Secrets gate: off): the global's refusal lands in <cfg>/notebook", async () => {
  assert.deepEqual(await layoutRun({ project: true, projectSecretsOff: true }),
    { verdicts: ["allowed", "blocked"], repo: [], cfg: ["law-1"], stray: false })
})

async function isFileAt(p) { try { return (await fs.stat(p)).isFile() } catch { return false } }

// ---- Deletion Is Deliberate, calibrated to real loss (the twin of js/hosts/loss.mjs) --------
// The SAME table the Node hook is driven by (tests/helpers/loss_repos.mjs), against the same
// kind of real repository. `tool.execute.before` has no ask tier, so a row the hook asks on is a
// BLOCK here (Bob's behaviour) — except the `always` rows (`reflog expire`, `gc --prune`), which
// OpenCode leaves to its static `permission.bash` glob (tests/unit/generate.test.mjs) so the
// guard lets them through. The guard's own `git` inherits `process.env`, so the isolated git
// config is set there for the length of the run.
test("Law IV blocks exactly on real loss, per the shared policy table", async () => {
  const ws = makeLossWorkspace()
  const saved = { ...process.env }
  Object.assign(process.env, ws.env)
  try {
    const repoHook = (await GeneseedGuard({ directory: ws.repo, worktree: ws.repo }))["tool.execute.before"]
    for (const row of LOSS_ROWS) {
      const command = rowCommand(row, ws)
      let why = null
      await ws.inState(row.state, async () => {
        try { await repoHook({ tool: "bash" }, { args: { command } }) } catch (err) { why = String(err?.message || err) }
      }, row.branch)
      const want = row.stop && !row.always
      assert.equal(why !== null, want, `${command} [${row.state}, ${row.branch || "main"}]: ${why}`)
      if (want) assert.match(why, /^\[geneseed-guard\] blocked: Tell the user this, word for word: [\s\S]*\(Deletion Is Deliberate\)/, command)
    }
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
    Object.assign(process.env, saved)
    ws.cleanup()
  }
})

// `workdir` (OpenCode's bash tool runs a command there) is where the guard reads the state —
// the session directory alone would judge a different tree.
test("Law IV reads the state in the bash tool's workdir", async () => {
  const ws = makeLossWorkspace()
  const saved = { ...process.env }
  Object.assign(process.env, ws.env)
  try {
    const elsewhere = (await GeneseedGuard({ directory: ws.outside, worktree: ws.outside }))["tool.execute.before"]
    await ws.inState("dirty", async () => {
      await assert.rejects(elsewhere({ tool: "bash" }, { args: { command: "git checkout -f", workdir: ws.repo } }),
        /Deletion Is Deliberate/)
    })
    await elsewhere({ tool: "bash" }, { args: { command: "git checkout -f", workdir: ws.repo } })
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
    Object.assign(process.env, saved)
    ws.cleanup()
  }
})

// The block between the twin markers is js/hosts/loss.mjs verbatim (`export ` dropped): the
// plugin is copied whole into an OpenCode install and cannot import it, so the copy is gated.
test("the loss twin block is byte-identical to js/hosts/loss.mjs", async () => {
  const cut = (s) => {
    const b = s.indexOf("// ---- loss twin: BEGIN"), e = s.indexOf("// ---- loss twin: END")
    assert.ok(b >= 0 && e > b, "twin markers missing")
    return s.slice(b, e).replace(/^export /gm, "")
  }
  const hookSrc = await fs.readFile(path.join(process.cwd(), "js/hosts/loss.mjs"), "utf8")
  const guardSrc = await fs.readFile(path.join(process.cwd(), "adapters/opencode/plugins/geneseed-guard.js"), "utf8")
  assert.equal(cut(guardSrc), cut(hookSrc), "the guard's loss block drifted from js/hosts/loss.mjs")
})

// The words a person reads must not differ by host, and the plugin cannot import them either.
test("the gate text twin block is byte-identical to js/hosts/hooks-prims.mjs", async () => {
  const cut = (s) => {
    const b = s.indexOf("// ---- gate text twin: BEGIN"), e = s.indexOf("// ---- gate text twin: END")
    assert.ok(b >= 0 && e > b, "twin markers missing")
    return s.slice(b, e).replace(/^export /gm, "")
  }
  const hookSrc = await fs.readFile(path.join(process.cwd(), "js/hosts/hooks-prims.mjs"), "utf8")
  const guardSrc = await fs.readFile(path.join(process.cwd(), "adapters/opencode/plugins/geneseed-guard.js"), "utf8")
  assert.equal(cut(guardSrc), cut(hookSrc), "the guard's gate text block drifted from js/hosts/hooks-prims.mjs")
})

// The guard's fs-only git readers are js/core/gitref.mjs's, copied verbatim: twin rows in
// tests/twins.mjs, held byte for byte by tests/plugins/helper_parity.test.mjs.

// Not a verb, or not a loss: `--staged` ALONE only unstages, an un-forced `branch --delete`
// refuses on an unmerged branch exactly like `-d`, a word in a commit message or a file name is
// not a command, and `worktree remove -f`/`--force` is routine housekeeping (user decision,
// 2026-10-17). None of them blocks, in a real repository with a dirty tree.
test("not a verb, or not a loss: never blocks", async () => {
  const ws = makeLossWorkspace()
  const saved = { ...process.env }
  Object.assign(process.env, ws.env)
  try {
    const repoHook = (await GeneseedGuard({ directory: ws.repo, worktree: ws.repo }))["tool.execute.before"]
    for (const command of [
      "git worktree remove --force ../x", "git worktree remove -f x", "git restore --staged x",
      "git restore --staged .", "git branch --delete merged", "git add src/restore.js",
      "git checkout restore-ui-fix", 'git commit -m "restore working behavior"',
      'git stash push -m "clear old state"', 'git commit -m "drop the old flag"',
    ]) {
      await ws.inState("dirty", () => repoHook({ tool: "bash" }, { args: { command } }))
    }
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
    Object.assign(process.env, saved)
    ws.cleanup()
  }
})

// A long command is read in linear time. `LOSS_CANDIDATE_RE` (the loss twin) rescanned the line
// from every `git`: on 5.2.0, 270 KB of `git -C x ` cost it 6.4 s alone, every one of them a
// stalled tool call. The verb after the long line must still be found: `push --mirror` deletes
// remote branches in every state, so it blocks. 1000 ms, not the hooks' 200 ms: the guard's
// whole inspection runs here, not one decision, and these runs share a loaded machine.
test("a 270 KB command is inspected in linear time, and a loss verb after it still blocks", async () => {
  const long = "git -C x ".repeat(30000)
  let t = performance.now()
  assert.equal(await blocked("bash", { command: long }), false)
  assert.ok(performance.now() - t < 1000, `long git line: ${(performance.now() - t).toFixed(0)} ms`)
  t = performance.now()
  assert.equal(await blocked("bash", { command: `${long}\ngit push --mirror origin` }), true)
  assert.ok(performance.now() - t < 1000, `long line then a loss: ${(performance.now() - t).toFixed(0)} ms`)
})

// ---- content secret scan (Sealed Secrets, the twin of js/hosts/hooks-rule.mjs's ruleDecide) -----
// The path check above only ever saw the FILENAME; this is the body that would land on disk.

test("blocks a write whose content carries a credential-shaped string", async () => {
  assert.equal(await blocked("write", { filePath: "src/config.js", content: "const k = 'AKIAABCDEFGHIJKLMNOP'" }), true)
})

test("blocks an edit whose newString carries a credential-shaped string", async () => {
  assert.equal(await blocked("edit", { filePath: "src/config.js", oldString: "x", newString: "ghp_" + "a".repeat(36) }), true)
})

test("blocks an apply_patch whose + line carries a credential-shaped string", async () => {
  const dest = path.join(tmp, "patched", "src", "config.js").replace(/\\/g, "/")
  const text = patch(`*** Add File: ${dest}`, "+const k = '" + "sk-ant-" + "a".repeat(24) + "'")
  assert.equal(await blocked("apply_patch", { patchText: text }), true)
})

test("does NOT block an apply_patch when the credential-shaped string is only on a - line", async () => {
  const dest = path.join(tmp, "patched", "src", "config2.js").replace(/\\/g, "/")
  const text = patch(`*** Update File: ${dest}`, "@@", "-const k = '" + "sk-ant-" + "a".repeat(24) + "'", "+const k = loadFromEnv()")
  assert.equal(await blocked("apply_patch", { patchText: text }), false)
})

test("an ordinary write passes the content scan", async () => {
  assert.equal(await blocked("write", { filePath: "src/plain.js", content: "console.log('hello')" }), false)
})

test("a credential-shaped string written to a .env file only warns, not blocked", async () => {
  assert.equal(await blocked("write", { filePath: ".env", content: "AKIA_KEY=AKIAABCDEFGHIJKLMNOP" }), false)
})

// The exemption must be computed PER FILE, not pooled across every section of one apply_patch
// call — a patch that touches `.env` (exempt) and an ordinary file (not exempt) in the SAME
// call must still catch the secret in the ordinary file.
test("apply_patch: a secret in .env is exempt but the SAME patch's secret in another file is blocked", async () => {
  const envDest = path.join(tmp, "patched", ".env").replace(/\\/g, "/")
  const srcDest = path.join(tmp, "patched", "src", "a.js").replace(/\\/g, "/")
  const text = [
    patch(`*** Add File: ${envDest}`, "+AKIA_KEY=AKIAABCDEFGHIJKLMNOP"),
    patch(`*** Add File: ${srcDest}`, "+const k = 'AKIAABCDEFGHIJKLMNOP'"),
  ].join("\n")
  assert.equal(await blocked("apply_patch", { patchText: text }), true)
})

test("apply_patch: a secret in .env ALONE (no other file) is not blocked", async () => {
  const envDest = path.join(tmp, "patched", ".env").replace(/\\/g, "/")
  const text = patch(`*** Add File: ${envDest}`, "+AKIA_KEY=AKIAABCDEFGHIJKLMNOP")
  assert.equal(await blocked("apply_patch", { patchText: text }), false)
})

test("SECRET_CONTENT_RE stays in parity with the Node hook's SECRET_RE (Law I twin)", async () => {
  const guardSrc = await fs.readFile(
    path.join(process.cwd(), "adapters/opencode/plugins/geneseed-guard.js"), "utf8")
  // The hook's copy lives in hooks-prims.mjs since the activity writer redacts with it too.
  const hookSrc = await fs.readFile(path.join(process.cwd(), "js/hosts/hooks-prims.mjs"), "utf8")
  const guardRe = guardSrc.match(/const SECRET_CONTENT_RE =\s*\r?\n\s*(\/.*\/);?\s*\r?\n/)
  const hookRe = hookSrc.match(/const SECRET_CONTENT_RE =\s*\r?\n\s*(\/.*\/);/)
  assert.ok(guardRe, "SECRET_CONTENT_RE not found in geneseed-guard.js")
  assert.ok(hookRe, "SECRET_RE not found in js/hosts/hooks-prims.mjs")
  assert.equal(guardRe[1], hookRe[1],
    "the guard's content-secret pattern drifted from js/hosts/hooks-prims.mjs's SECRET_RE — keep the two byte-identical")
})

// ---- permission.ask: not registered (OpenCode verdict I-2) --------------------------
// Upstream declares a `permission.ask` hook in its plugin types but never triggers it:
// `Permission.ask` (packages/opencode/src/permission/index.ts) evaluates the rules and
// publishes the `permission.asked` bus event with no plugin hook in between. A hook
// registered there is dead code that a test could only exercise by calling it directly,
// so the guard registers none — loops on OpenCode get the static commit/push ask.

test("permission.ask: the guard registers no dead permission hook", async () => {
  const hooks = await GeneseedGuard({ directory: tmp })
  assert.equal(hooks["permission.ask"], undefined)
  // `event` and `tool.execute.after` only listen: an "always" on an edit, and the change report.
  // `command.execute.before` only counts a `/skill` command (V1 triggers it: the ponytail plugin
  // switches on it too); it judges nothing.
  assert.deepEqual(Object.keys(hooks).sort(), ["command.execute.before", "event", "tool.execute.after", "tool.execute.before"])
})

// ---- protected checks (External Gate) ------------------------------------------
// Same list as the Claude/Bob rule-gate reads: `.geneseed/protected-checks.txt` in the repo.
// OpenCode has no ask tier, so a write there is refused outright; GENESEED_GUARD=off allows it.

test("blocks a write under a protected check path, not beside it", async () => {
  const repo = path.join(tmp, "sensed")
  await fs.mkdir(path.join(repo, ".git"), { recursive: true })
  await fs.mkdir(path.join(repo, ".geneseed"), { recursive: true })
  await fs.writeFile(path.join(repo, ".geneseed", "protected-checks.txt"), "# sensors\ntests/\n")
  assert.equal(await blocked("write", { filePath: path.join(repo, "tests", "a.test.js") }), true)
  assert.equal(await blocked("edit", { filePath: path.join(repo, ".geneseed", "protected-checks.txt") }), true)
  assert.equal(await blocked("write", { filePath: path.join(repo, "testsuite", "a.js") }), false)
  assert.equal(await blocked("write", { filePath: path.join(repo, "src", "a.js") }), false)
})

test("the done gate's list protects itself, with or without a protected-checks list (#289)", async () => {
  const repo = path.join(tmp, "done-listed")
  await fs.mkdir(path.join(repo, ".git"), { recursive: true })
  await fs.mkdir(path.join(repo, ".geneseed"), { recursive: true })
  assert.equal(await blocked("write", { filePath: path.join(repo, ".geneseed", "done-checks.txt") }), true)
  assert.equal(await blocked("write", { filePath: path.join(repo, ".geneseed", "notes.txt") }), false)
})

// The write target is read twice, as written and with symlinks and junctions followed, and a hit
// on either is a hit (the Claude/Bob hook does the same). A link from OUTSIDE into a protected
// folder is caught by the followed reading (the written path has no `.git` above it); a protected
// folder INSIDE the repo that links out is caught by the written reading (followed, it leaves the
// repo). A junction needs no privilege on Windows, and the type is ignored elsewhere.
test("protected checks follow links in both directions", async () => {
  const repo = path.join(tmp, "linked-sensed")
  const outside = path.join(tmp, "linked-outside")
  await fs.mkdir(path.join(repo, ".git"), { recursive: true })
  await fs.mkdir(path.join(repo, ".geneseed"), { recursive: true })
  await fs.mkdir(path.join(repo, "tests"), { recursive: true })
  await fs.mkdir(path.join(outside, "real-specs"), { recursive: true })
  await fs.writeFile(path.join(repo, ".geneseed", "protected-checks.txt"), "tests/\nspecs/\n")
  await fs.symlink(path.join(repo, "tests"), path.join(outside, "into-tests"), "junction")
  await fs.symlink(path.join(outside, "real-specs"), path.join(repo, "specs"), "junction")
  assert.equal(await blocked("write", { filePath: path.join(outside, "into-tests", "a.test.js") }), true)
  assert.equal(await blocked("write", { filePath: path.join(repo, "specs", "a.test.js") }), true)
  assert.equal(await blocked("write", { filePath: path.join(outside, "real-specs", "a.test.js") }), false)
})

// ---- the gates' own configuration (External Gate) ------------------------------
// The guard's share of tests/unit/hook_gates.test.mjs. Every host's shared config (opencode.json(c),
// the hook settings.json files) and this install's own files (AGENT.md, excludes.json, manifest,
// plugins/geneseed-*.js) and $GENESEED_HOME/bin are NOT the guard's: the emit writes native
// permission.edit "ask" keys for them (A2 L1, tests/unit/generate.test.mjs), and a deny here would
// hide that ask. The guard still denies the other hosts' Geneseed-only state (excludes.json,
// AGENT.md, manifests) and an AGENT.md under $GENESEED_HARNESS.
const CFG = path.resolve(process.cwd(), "adapters", "opencode")
async function gateConfigFixture(name) {
  const repo = path.join(tmp, name)
  await fs.mkdir(path.join(repo, ".git"), { recursive: true })
  return { repo, home: path.join(tmp, `${name}-home`) }
}
async function withHome(home, fn) {
  const saved = process.env.GENESEED_HOME
  process.env.GENESEED_HOME = home
  try { return await fn() } finally {
    if (saved === undefined) delete process.env.GENESEED_HOME; else process.env.GENESEED_HOME = saved
  }
}
const gateConfigDenied = async (p) => {
  const why = await denial("write", { filePath: p, content: "{}" })
  assert.ok(why, `${p}: expected a block`)
  assert.match(why, /controls the gates that watch the agent[\s\S]*\(External Gate\)[\s\S]*do not write this file another way/, why)
  assert.doesNotMatch(why, /GENESEED_|--no-/, why)
}

test("denies another host's Geneseed-only state; leaves shared config to OpenCode's native ask", async () => {
  const f = await gateConfigFixture("gatecfg")
  await withHome(f.home, async () => {
    for (const p of [path.join(f.repo, ".claude", ".geneseed-manifest.json"), path.join(f.repo, ".claude", "excludes.json"),
      path.join(f.repo, ".openclaude", "AGENT.md"), path.join(f.repo, ".bob", ".geneseed-emit"),
      path.join(f.repo, "pkg", ".claude", "excludes.json"),
      path.join(tmp, "gatecfg-nogit", ".claude", "AGENT.md"),
      // Antigravity's carrier overflow chunks (any chunk number).
      path.join(f.repo, ".agents", "rules", "geneseed-2.md"),
      path.join(f.repo, ".agents", "rules", "geneseed-17.md"),
      // agy's alias roots for `.agents` (Gemini review F8).
      path.join(f.repo, ".agent", "rules", "geneseed-2.md"), path.join(f.repo, "_agents", "excludes.json"),
      path.join(f.repo, "_agent", "AGENT.md")]) await gateConfigDenied(p)
    // Asked by OpenCode itself (permission.edit), so the guard must let it through. Antigravity's
    // project hook wiring, `.agents/hooks.json`, is one of them (final review M6).
    for (const p of [path.join(f.repo, ".claude", "settings.json"), path.join(f.repo, ".claude", "settings.local.json"),
      path.join(f.repo, ".agents", "hooks.json"),
      path.join(f.repo, ".bob", "settings.json"), path.join(f.repo, "pkg", ".bob", "settings", "settings.json"),
      path.join(f.repo, "AGENT.md"), path.join(path.dirname(CFG), "AGENT.md"),
      path.join(CFG, "excludes.json"), path.join(CFG, "opencode.json"), path.join(CFG, "opencode.jsonc"),
      path.join(CFG, "AGENT.md"), path.join(CFG, "plugins", "geneseed-guard.js"), path.join(CFG, ".geneseed-manifest.json"),
      path.join(f.repo, ".opencode", "excludes.json"), path.join(f.repo, "opencode.json"), path.join(f.repo, "pkg", "opencode.jsonc"),
      path.join(f.home, "bin", "geneseed-hook.cmd"),
      // Near misses: no anchor at all.
      path.join(f.repo, ".claude", "settings.json.bak"), path.join(f.repo, "settings.json"),
      path.join(f.repo, "config", "settings.json"), path.join(f.repo, "src", "excludes.json"),
      path.join(f.repo, "pkg", "claude", "settings.json"), path.join(f.repo, ".claude", "agents", "settings.json"),
      path.join(f.repo, "hooks.json"), path.join(f.repo, ".agents", "rules", "notes.md"),
      path.join(f.repo, "rules", "geneseed-2.md")]) {
      assert.equal(await blocked("write", { filePath: p, content: "x" }), false, p)
    }
  })
})

// Final review F2: Antigravity's global dir is `~/.gemini/config`, whose name is no marker, so its
// hook wiring, exclusion list and carrier chunks passed the guard (and every hook host). The hook
// anchors it by the host table's `antigravityConfigDir`, this twin by the same path, and no native
// ask covers it, so the guard denies. The same names one folder off stay a pass.
test("Antigravity's global gate config is denied (F2)", async () => {
  const { antigravityConfigDir } = await import("../../js/hosts/hosts.mjs")
  const agy = antigravityConfigDir()
  const f = await gateConfigFixture("gatecfg-agy")
  await withHome(f.home, async () => {
    for (const p of [path.join(agy, "hooks.json"), path.join(agy, "excludes.json"),
      path.join(agy, "rules", "geneseed-2.md"), path.join(agy, "rules", "geneseed-17.md")]) await gateConfigDenied(p)
    for (const p of [path.join(agy, "notes.json"), path.join(path.dirname(agy), "hooks.json"),
      path.join(agy, "sub", "hooks.json")]) {
      assert.equal(await blocked("write", { filePath: p, content: "x" }), false, p)
    }
  })
})

test("gate config matches case and separator variants on Windows", { skip: process.platform !== "win32" }, async () => {
  const f = await gateConfigFixture("gatecfg-case")
  await withHome(f.home, async () => {
    for (const p of [`${f.repo}/.Claude/Excludes.json`, path.join(f.repo, ".BOB", "AGENT.MD").replace(/\\/g, "/")]) {
      await gateConfigDenied(p)
    }
  })
})

test("a link into a gate-config dir is caught", async () => {
  const f = await gateConfigFixture("gatecfg-link")
  await fs.mkdir(path.join(f.repo, ".claude"), { recursive: true })
  await fs.symlink(path.join(f.repo, ".claude"), path.join(tmp, "gatecfg-into-claude"), "junction")
  await withHome(f.home, async () => {
    await gateConfigDenied(path.join(tmp, "gatecfg-into-claude", "excludes.json"))
    assert.equal(await blocked("write", { filePath: path.join(tmp, "gatecfg-into-claude", "notes.md") }), false)
  })
})

// The carrier dirs are read once at load, $GENESEED_HARNESS first: an AGENT.md there is guarded.
test("the AGENT.md under $GENESEED_HARNESS is gate configuration", async () => {
  const harness = path.join(tmp, "gatecfg-harness")
  const prev = process.env.GENESEED_HARNESS
  process.env.GENESEED_HARNESS = harness
  try {
    const fresh = await import("../../adapters/opencode/plugins/geneseed-guard.js?gatecfg-harness")
    const h = (await fresh.GeneseedGuard())["tool.execute.before"]
    await assert.rejects(h({ tool: "write", args: { filePath: path.join(harness, "AGENT.md") } }, {}),
      /controls the gates that watch the agent/)
    await h({ tool: "write", args: { filePath: path.join(harness, "README.md") } }, {})
  } finally {
    if (prev === undefined) delete process.env.GENESEED_HARNESS; else process.env.GENESEED_HARNESS = prev
  }
})

// The guard's lists are hooks-rule.mjs's minus exactly what L1's native ask covers: the hook settings, the
// hook wiring `hooks.json` (`.agents/hooks.json` is asked natively, final review M6; the guard names
// Antigravity's global one beside the list) and the opencode.json(c) names, and the `.opencode`
// marker. `rules/geneseed.md` is Bob's, two levels under
// a marker, which the guard's one-level list cannot name; Antigravity's `rules/geneseed-<n>.md`
// chunks are matched by a pattern beside the list in both files, not by an entry in it.
test("the guard's gate-config lists are js/hosts/hooks-rule.mjs's minus OpenCode's own", async () => {
  const guardSrc = await fs.readFile(path.join(process.cwd(), "adapters/opencode/plugins/geneseed-guard.js"), "utf8")
  const hookSrc = await fs.readFile(path.join(process.cwd(), "js/hosts/hooks-rule.mjs"), "utf8")
  const pick = (src, name) => src.match(new RegExp(`const ${name} = (.*?);?\\r?\\n`))?.[1]
  const list = (src, name) => JSON.parse(pick(src, name).replace(/'/g, '"'))
  assert.deepEqual(list(guardSrc, "GATE_CONFIG_FILES"),
    list(hookSrc, "GATE_CONFIG_FILES").filter((f) => !/settings|opencode|rules\/|^hooks\.json$/.test(f)))
  // The hook derives its markers from the host table (tests/unit/hook_gates.test.mjs writes the
  // four out), so the list is read from the module; the guard's stays a literal in its one file.
  const { GATE_CONFIG_MARKERS } = await import("../../js/hosts/hooks-rule.mjs")
  assert.deepEqual([...list(guardSrc, "GATE_CONFIG_MARKERS")].sort(), GATE_CONFIG_MARKERS.filter((m) => m !== ".opencode").sort())
  // agy's alias roots (Gemini review F8) are the same three names in both files.
  const hostsSrc = await fs.readFile(path.join(process.cwd(), "js/hosts/hosts.mjs"), "utf8")
  assert.deepEqual(list(guardSrc, "AGY_ALIAS_MARKERS"), list(hostsSrc, "AGY_ALIAS_MARKERS"))
})

// The manifest was `wiki.jsonc` before the `geneseed-` prefix; an install not yet re-emitted still
// has only that name, and its protected folders must stay protected. A fresh module instance (the
// query string) so the main instance's cached prefixes do not answer; $GENESEED_WIKI unset so the
// lookup walks $GENESEED_HARNESS: a write under the legacy manifest's protected folder is blocked.
test("a legacy wiki.jsonc under $GENESEED_HARNESS still protects its folders", async () => {
  const harness = path.join(tmp, "legacy-harness")
  const old = path.join(tmp, "OldVault")
  await fs.mkdir(path.join(old, "Locked"), { recursive: true })
  await fs.mkdir(harness, { recursive: true })
  await fs.writeFile(path.join(harness, "wiki.jsonc"),
    JSON.stringify({ wikis: [{ name: "Old", path: old, protected: ["Locked/"] }] }))
  const prevWiki = process.env.GENESEED_WIKI, prevHarness = process.env.GENESEED_HARNESS
  delete process.env.GENESEED_WIKI
  process.env.GENESEED_HARNESS = harness
  try {
    const fresh = await import("../../adapters/opencode/plugins/geneseed-guard.js?legacy-wiki")
    const h = (await fresh.GeneseedGuard())["tool.execute.before"]
    await assert.rejects(h({ tool: "write", args: { filePath: path.join(old, "Locked", "x.md") } }, {}),
      /\[geneseed-guard\]/)
  } finally {
    process.env.GENESEED_WIKI = prevWiki
    if (prevHarness === undefined) delete process.env.GENESEED_HARNESS
    else process.env.GENESEED_HARNESS = prevHarness
  }
})

// ---- apply_patch (OpenCode verdict I-1) ----------------------------------------
// gpt-5* models get ONLY `apply_patch` (no `edit`/`write`) — every path lives inside
// `patchText` as a `*** Add File:`/`*** Update File:`/`*** Delete File:`/`*** Move to:`
// marker line (upstream `packages/opencode/src/patch/index.ts` `parsePatchHeader`), never
// in `filePath`/`path`/etc. Markers carry an absolute path here so the assertion is not
// also exercising cwd resolution against `ctx.directory` (covered separately below).

function patch(...lines) {
  return ["*** Begin Patch", ...lines, "*** End Patch"].join("\n")
}

test("apply_patch: a patch adding a secret file is blocked", async () => {
  const dest = path.join(tmp, "patched", ".ssh", "id_rsa").replace(/\\/g, "/")
  const text = patch(`*** Add File: ${dest}`, "+ -----BEGIN OPENSSH PRIVATE KEY-----")
  assert.equal(await blocked("apply_patch", { patchText: text }), true)
})

test("apply_patch: a patch touching a protected test file is blocked", async () => {
  const repo = path.join(tmp, "sensed-patch")
  await fs.mkdir(path.join(repo, ".git"), { recursive: true })
  await fs.mkdir(path.join(repo, ".geneseed"), { recursive: true })
  await fs.writeFile(path.join(repo, ".geneseed", "protected-checks.txt"), "tests/\n")
  const target = path.join(repo, "tests", "a.test.js").replace(/\\/g, "/")
  const text = patch("*** Update File: " + target, "@@", "-old", "+new")
  assert.equal(await blocked("apply_patch", { patchText: text }), true)
})

test("apply_patch: a benign patch passes", async () => {
  const dest = path.join(tmp, "patched", "src", "main.py").replace(/\\/g, "/")
  const text = patch(`*** Add File: ${dest}`, "+print('hi')")
  assert.equal(await blocked("apply_patch", { patchText: text }), false)
})

test("apply_patch: an Update File with a Move to resolves BOTH the old and new path", async () => {
  const repo = path.join(tmp, "sensed-move")
  await fs.mkdir(path.join(repo, ".git"), { recursive: true })
  await fs.mkdir(path.join(repo, ".geneseed"), { recursive: true })
  await fs.writeFile(path.join(repo, ".geneseed", "protected-checks.txt"), "tests/\n")
  const from = path.join(repo, "src", "a.js").replace(/\\/g, "/")
  const to = path.join(repo, "tests", "a.js").replace(/\\/g, "/")
  const text = patch(`*** Update File: ${from}`, `*** Move to: ${to}`, "@@", "-old", "+new")
  assert.equal(await blocked("apply_patch", { patchText: text }), true)
})

test("apply_patch: a relative marker path resolves against ctx.directory", async () => {
  const repo = path.join(tmp, "patch-cwd")
  await fs.mkdir(repo, { recursive: true })
  const fresh = await import("../../adapters/opencode/plugins/geneseed-guard.js?patch-cwd")
  const h = (await fresh.GeneseedGuard({ directory: repo }))["tool.execute.before"]
  const text = patch("*** Add File: .ssh/id_rsa", "+ secret")
  await assert.rejects(h({ tool: "apply_patch", args: { patchText: text } }, {}),
    /\[geneseed-guard\]/)
})

// Upstream's own `apply_patch` tool resolves every marker path against `instance.directory`
// (`apply_patch.ts:72`), not against a wider worktree root. `ctx.worktree` is a DIFFERENT,
// wider root used elsewhere in this file for the git-branch checks — if patch-path
// resolution preferred `ctx.worktree` over `ctx.directory` the way `root()` does, a session
// started in a worktree subdirectory would check the wrong file and miss a real hit one
// directory up from where the write actually lands.
test("apply_patch: resolves against ctx.directory, not the wider ctx.worktree", async () => {
  const repo = path.join(tmp, "patch-subdir")
  const sub = path.join(repo, "sub")
  await fs.mkdir(path.join(repo, ".git"), { recursive: true })
  await fs.mkdir(path.join(repo, ".geneseed"), { recursive: true })
  await fs.mkdir(sub, { recursive: true })
  await fs.writeFile(path.join(repo, ".geneseed", "protected-checks.txt"), "sub/tests/\n")
  const fresh = await import("../../adapters/opencode/plugins/geneseed-guard.js?patch-subdir")
  const h = (await fresh.GeneseedGuard({ worktree: repo, directory: sub }))["tool.execute.before"]
  // `instance.directory` (here `sub`) + "tests/a.js" = repo/sub/tests/a.js, which the
  // protected list covers via "sub/tests/".
  const text = patch("*** Update File: tests/a.js", "@@", "-old", "+new")
  await assert.rejects(h({ tool: "apply_patch", args: { patchText: text } }, {}),
    /\[geneseed-guard\]/)
})

// ---- root scan (Commands Must Return) -------------------------------------------
// The twin of js/hosts/hooks-shell.mjs's `rootScan`: a recursive scan whose argument is a whole
// filesystem root is blocked (no ask tier here), the same scan of a deeper path passes. The rows
// are Ritus/guards/root_scan.py's 9 refuse / 8 pass self-check, as they are, plus the PowerShell
// rows that pin the tightened recursion flag (`-Force`/`-Filter` contain an `r` but do not recurse).
for (const [command, want] of [
  ['find / -iname "write.ts" -path "*opencode*" 2>/dev/null | head -5', true],
  ["cd x && find /c -name foo", true],
  ["find /x -type f", true],
  ["du -sh /", true],
  ["grep -rl foo /", true],
  ["rg needle C:\\", true],
  ["ls -R /d", true],
  ["Get-ChildItem -Path C:\\ -Recurse -Filter x.ts", true],
  ["gci C:/ -Recurse", true],
  ["find . -name x", false],
  ["find /c/Users/guill/Documents/git/Terra -name x", false],
  ["ssh nas 'find / -name x'", false],
  ["ls /", false],
  ["grep foo /", false],
  ["du -sh /tmp", false],
  ["Get-ChildItem C:\\", false],
  ["echo find /", false],
  ["sudo find / -name x", true],
  ["gci C:\\ -Force", false],
  ["Get-ChildItem C:\\ -Filter x", false],
  ["gci C:\\ -r", true],
  ["du -sh /*", true],
  ["ls /*", false],
  // Review fix round: ls -r is reverse; a quoted "a:" is a pattern; .exe / a path / -Path: binding.
  ["ls -ltr /", false],
  ["ls -Force C:\\", false],
  ["ls C:\\ -Recurse", true],
  ['grep -rn "a:" src', false],
  ["rg needle C:", true],
  ["find.exe / -name x", true],
  ["C:\\tools\\rg.exe x C:\\", true],
  ["Get-ChildItem -Path:C:\\ -Recurse", true],
  // Final review: quoted separators and heredoc bodies are data; a real separator still cuts.
  ["git commit -F - <<'EOF'\nfind / -name x\nEOF", false],
  ["cat <<-EOF\n\tfind / -name x\n\tEOF", false],
  ['git commit -m "fix; find / loop"', false],
  ['echo "x | du -sh /"', false],
  ["cat <<'EOF'\nhi\nEOF\nfind / -name x", true],
  ["echo a; find / -name x", true],
  ["find / -name 'a;b'", true],
  ['cat <<< "x"; find / -name x', true],
  ["# don't search all\nfind / -name x", true],
  ["echo a # it's\nfind / -name x", true],
  ["echo a#b; find / -name x", true],
  // PR #241 review: quoted tokens are data; ls -r is reverse; comments are cut; ssh per segment.
  ['grep -rn "/" src', false],
  ["rg 'C:\\' src", false],
  ["ls -r /", false],
  ["dir -r C:\\", false],
  ["ls -Recurse C:\\", true],
  ["grep -rn needle . # scanning / for refs", false],
  ["ls # x\nfind / -name y", true],
  ["ssh build-host true; find / -delete", true],
  ["find / -iname '*.conf' # check ssh config", true],
]) {
  test(`root-scan guard: ${JSON.stringify(command)} -> ${want ? "blocked" : "allowed"}`, async () => {
    assert.equal(await blocked("bash", { command }), want)
  })
}

// The hook's twin cases (tests/unit/hook_gates.test.mjs, STRUCTURE_SCAN_CASES): a lone `&` and a
// subshell do not hide a root scan; a redirection's `&` is no separator.
test("a lone & or a subshell does not hide a root scan", async () => {
  for (const command of ["true & find / -name x", "(find / -name x)"]) {
    await assert.rejects(hook({ tool: "bash", args: { command } }, {}), /Commands Must Return/, command)
  }
  await hook({ tool: "bash", args: { command: "find . -name x 2>&1" } }, {})
})

test("a root-scan block names Commands Must Return and a directory to search instead", async () => {
  await assert.rejects(hook({ tool: "bash", args: { command: "find / -name x" } }, {}),
    /\(Commands Must Return\)[\s\S]*search a named directory, e\.g\. find \.\/src -name x/)
})

test("the root-scan constants stay in parity with js/hosts/hooks-shell.mjs's rootScan", async () => {
  // Hand-mirrored, not shared (this plugin is copied whole into an install), so the cheap guard
  // against the two drifting is that every constant reads the same in both files once quotes
  // are folded: a regex literal byte for byte, a Set by its members.
  const guardSrc = await fs.readFile(
    path.join(process.cwd(), "adapters/opencode/plugins/geneseed-guard.js"), "utf8")
  const hookSrc = await fs.readFile(path.join(process.cwd(), "js/hosts/hooks-shell.mjs"), "utf8")
  const names = ["SCAN_ALWAYS", "SCAN_GREP_R", "SCAN_LS_R", "SCAN_PS_R", "GREP_RECURSE_RE",
    "LS_RECURSE_RE", "PS_RECURSE_RE",
    "FS_ROOT_RE", "SCAN_WORD_RE", "SCAN_TOKEN_RE", "SCAN_WRAPPERS", "SCAN_SPLIT_RE"]
  const pick = (src, name) => {
    const m = src.match(new RegExp(`const ${name} = (.*?);?\\r?\\n`))
    assert.ok(m, `${name} not found`)
    return m[1].startsWith("new Set") ? m[1].replace(/'/g, '"') : m[1]
  }
  for (const name of names) assert.equal(pick(guardSrc, name), pick(hookSrc, name), `${name} drifted`)
})

// OpenCode 1.x draws a plugin's stderr over its TUI input box, so with a V1 client the
// guard's BLOCKED line must go to `client.app.log` and print nothing. Last in the file:
// the client sticks to the module for the rest of the run.
test("with a V1 client, guard messages go to client.app.log, not stderr", async () => {
  const logged = []
  const client = { app: { log: async (req) => { logged.push(req.body); return true } } }
  const v1 = (await GeneseedGuard({ client, directory: tmp }))["tool.execute.before"]
  const printed = []
  const orig = console.error
  console.error = (...a) => printed.push(a.join(" "))
  try {
    await assert.rejects(v1({ tool: "bash", args: { command: "rm -rf /" } }, {}), /\[geneseed-guard\] blocked/)
  } finally { console.error = orig }
  assert.deepEqual(printed, [])
  assert.equal(logged.length, 1)
  assert.equal(logged[0].service, "geneseed-guard")
  assert.equal(logged[0].level, "warn")
  assert.match(logged[0].message, /^BLOCKED: Tell the user this, word for word: This command, "rm -rf \/", would destroy/)
})

// A deny carries the same builder text as the hooks, with the path from the repo root and no count:
// the guard has no `editPairs`, and the model reads this to relay it.
test("a refusal is the builder's text, whole", async () => {
  const repo = path.join(tmp, "refusal-text")
  await fs.mkdir(path.join(repo, ".git"), { recursive: true })
  await fs.mkdir(path.join(repo, ".geneseed"), { recursive: true })
  await fs.writeFile(path.join(repo, ".geneseed", "protected-checks.txt"), "tsconfig.json\n")
  const why = await denial("write", { filePath: path.join(repo, "tsconfig.json"), content: "{}" })
  assert.equal(why, "[geneseed-guard] blocked: Tell the user this, word for word: This edit changes tsconfig.json, which sets how strictly types are checked.\n"
    + "It was refused because the agent's own work is judged by this file. (External Gate)\n"
    + "You can make this change yourself, outside the agent.\n"
    + "Agent: do not write this file another way.")
  const key = await denial("write", { filePath: path.join(repo, ".ssh", "id_rsa"), content: "k" })
  assert.match(key, /This edit writes to \.ssh\/id_rsa, a key, credential or git hook file\.\n[\s\S]*\(Sealed Secrets\)/)
})

// C2 on OpenCode. The reader is a byte twin of the hook's, and hook_gates.test.mjs holds its table;
// here the guard refuses a shell write through the real tool hook, and leaves a read alone.
test("the shell-write twin block is byte-identical to js/hosts/hooks-shell.mjs", async () => {
  const cut = (s) => {
    const b = s.indexOf("// ---- shell-write twin: BEGIN"), e = s.indexOf("// ---- shell-write twin: END")
    assert.ok(b >= 0 && e > b, "twin markers missing")
    return s.slice(b, e).replace(/^export /gm, "")
  }
  const hookSrc = await fs.readFile(path.join(process.cwd(), "js/hosts/hooks-shell.mjs"), "utf8")
  const guardSrc = await fs.readFile(path.join(process.cwd(), "adapters/opencode/plugins/geneseed-guard.js"), "utf8")
  assert.equal(cut(guardSrc), cut(hookSrc), "the guard's shell-write block drifted from js/hosts/hooks-shell.mjs")
})

// Which Context Mode `language` is a shell, and which one: one block, carried by both gates.
test("the shell-language twin block is byte-identical to js/hosts/hooks-shell.mjs", async () => {
  const cut = (s, file) => {
    const b = s.indexOf("// ---- shell-language twin: BEGIN"), e = s.indexOf("// ---- shell-language twin: END")
    assert.ok(b >= 0 && e > b, `twin markers missing in ${file}`)
    return s.slice(b, e)
  }
  const hookSrc = await fs.readFile(path.join(process.cwd(), "js/hosts/hooks-shell.mjs"), "utf8")
  const guardSrc = await fs.readFile(path.join(process.cwd(), "adapters/opencode/plugins/geneseed-guard.js"), "utf8")
  assert.equal(cut(guardSrc, "the guard"), cut(hookSrc, "hooks-shell.mjs"), "the guard's shell-language block drifted from js/hosts/hooks-shell.mjs")
})

test("a shell write to a protected check is refused; a read of it passes", async () => {
  const repo = path.join(tmp, "shellw")
  await fs.mkdir(path.join(repo, ".git"), { recursive: true })
  await fs.mkdir(path.join(repo, ".geneseed"), { recursive: true })
  await fs.writeFile(path.join(repo, ".geneseed", "protected-checks.txt"), "ci/verify.sh\n")
  const run = (command) => denial("bash", { command, workdir: repo })
  for (const c of ["echo x > ci/verify.sh", "echo x | tee ci/verify.sh", "sed -i s/a/b/ ci/verify.sh",
    "cp evil ci/verify.sh", "mv ci/verify.sh /elsewhere/x", "echo x >> .geneseed/done-checks.txt"]) {
    assert.match(await run(c) ?? "", /This command writes to [\s\S]*\(External Gate\)/, c)
  }
  for (const c of ["cat ci/verify.sh > /tmp/y", "cat ci/verify.sh", "npm test 2>&1", "echo 'x > ci/verify.sh'", "node x > /dev/null"]) {
    assert.equal(await run(c), null, c)
  }
})

// Context Mode's `ctx_execute` is read in the dialect its `language` names, not its tool name's: a
// `\`-newline joins a `shell` line, a backtick-newline a `powershell` one. Each row is missed when the
// dialect comes from the tool name alone, the first on Windows and the second elsewhere, because a
// call with no dialect is read as PowerShell on Windows and as POSIX on other hosts (`shellReading`).
test("ctx_execute code is read in the dialect its language names", async () => {
  const repo = path.join(tmp, "ctxdialect")
  await fs.mkdir(path.join(repo, ".git"), { recursive: true })
  await fs.mkdir(path.join(repo, ".geneseed"), { recursive: true })
  await fs.writeFile(path.join(repo, ".geneseed", "protected-checks.txt"), "ci/verify.sh\n")
  const exec = (await GeneseedGuard({ directory: repo }))["tool.execute.before"]
  const run = async (language, code) => {
    try { await exec({ tool: "context-mode_ctx_execute", args: { language, code } }, {}); return null }
    catch (err) { return String(err?.message ?? err) }
  }
  for (const [language, code] of [["shell", "echo x > ci/ver\\\nify.sh"], ["powershell", "echo x > ci/ver`\nify.sh"]]) {
    assert.match(await run(language, code) ?? "", /This command writes to [\s\S]*\(External Gate\)/, `${language}: ${JSON.stringify(code)}`)
  }
  assert.equal(await run("shell", "cat ci/verify.sh"), null)
  // `ctx_batch` runs every command in that same shell (`src/core/sandbox/runtimes.ts`: Git Bash on
  // Windows, `sh` elsewhere), so its entries are read as `shell` code is.
  for (const commands of [["echo x > ci/ver\\\nify.sh"], [{ label: "w", command: "echo x > ci/ver\\\nify.sh" }]]) {
    let why = null
    try { await exec({ tool: "context-mode_ctx_batch", args: { commands, queries: ["x"] } }, {}) } catch (err) { why = String(err?.message ?? err) }
    assert.match(why ?? "", /This command writes to [\s\S]*\(External Gate\)/, JSON.stringify(commands))
  }
})

test("a shell write reaches what permission.edit asks about, since no ask covers the shell", async () => {
  const f = await gateConfigFixture("shellcfg")
  await withHome(f.home, async () => {
    const run = (p) => denial("bash", { command: `echo x > "${p}"`, workdir: f.repo })
    for (const p of [path.join(f.repo, "opencode.json"), path.join(f.repo, "pkg", "opencode.jsonc"),
      path.join(f.repo, ".claude", "settings.json"), path.join(f.repo, ".claude", "settings.local.json"),
      path.join(f.repo, ".bob", "settings", "settings.json"), path.join(f.repo, ".claude", "excludes.json"),
      path.join(f.repo, ".agents", "hooks.json"), path.join(f.home, "bin", "geneseed-hook"), path.join(CFG, "plugins", "geneseed-guard.js"), path.join(CFG, "excludes.json")]) {
      assert.match(await run(p) ?? "", /controls the gates that watch the agent[\s\S]*\(External Gate\)/, p)
    }
    // The same files through an edit tool stay OpenCode's native ask, and a near miss is no hit.
    assert.equal(await denial("write", { filePath: path.join(f.repo, "opencode.json"), content: "{}" }), null)
    for (const p of [path.join(f.repo, "settings.json"), path.join(f.repo, "config", "settings.json"), path.join(f.repo, "src", "a.js")]) {
      assert.equal(await run(p), null, p)
    }
  })
})

// Every key the emit wires as a native ask is a file the shell must not reach either. Walked from
// `opencodeEditAsks`'s own output through a real install shape (the plugin copied beside its
// config, the keys in its opencode.json), so a key added to the emit fails here until the guard has it.
// A key becomes a path: `*../x` is x at the root, `*/x` is x one folder down, any other `*` a name.
async function installAt(cfgDir, keys, wireDir) {
  await fs.mkdir(path.join(cfgDir, "plugins"), { recursive: true })
  await fs.mkdir(wireDir, { recursive: true })
  const copy = path.join(cfgDir, "plugins", "geneseed-guard.js")
  await fs.copyFile(path.join(process.cwd(), "adapters/opencode/plugins/geneseed-guard.js"), copy)
  await fs.writeFile(path.join(wireDir, "opencode.json"), JSON.stringify({ permission: { edit: Object.fromEntries(keys.map((k) => [k, "ask"])) } }))
  const { GeneseedGuard: Guard } = await import(pathToFileURL(copy).href)
  const before = (await Guard())["tool.execute.before"]
  return async (p, workdir) => {
    try { await before({ tool: "bash" }, { args: { command: `echo x > "${p}"`, workdir } }); return null } catch (err) {
      if (String(err?.message || "").startsWith("[geneseed-guard]")) return String(err.message)
      throw err
    }
  }
}
const keyPath = (root, k) => path.resolve(root, k.replace(/^\*\.\.\//, "").replace(/^\*\//, "deep/").replace(/\*/g, "x"))
// The Persist Insight keys. The coined names walk like any key; a memory key's `*/` form spells a
// `../` path, not a folder here, so the memory folders have rows in tests/unit/opencode_guard.test.mjs.
const nameKey = (k) => /(?:^|\/)(?:user-rules(?:\.draft)?|MEMORY)\.md$/.test(k)
const gateKey = (k) => !nameKey(k) && !/(?:^|\/)memory\/\*\.md$/.test(k)

test("a shell write reaches every key opencodeEditAsks wires, project and global", async () => {
  const f = await gateConfigFixture("walk")
  // Two homes: a custom one is keyed absolutely, the default name by its `.geneseed/bin/*` tail.
  for (const home of [f.home, path.join(tmp, "walk-default", ".geneseed")]) await withHome(home, async () => {
    for (const agentRel of ["sub/AGENT.md", "AGENT.md"]) {
      const proj = path.join(tmp, "walk-" + agentRel.length)
      const cfg = path.join(proj, ".opencode")
      const keys = opencodeEditAsks(cfg, false, agentRel)
      assert.ok(keys.length > 20, "the walk has keys to walk")
      const refused = await installAt(cfg, keys, proj)
      for (const k of keys.filter(gateKey)) assert.match(await refused(keyPath(proj, k), proj) ?? "", /\(External Gate\)/, k)
      for (const k of keys.filter(nameKey)) assert.match(await refused(keyPath(proj, k), proj) ?? "", /\(Persist Insight\)/, k)
      for (const p of [path.join(proj, "src", "AGENT.md"), path.join(proj, "settings.json"), path.join(proj, "src", "a.js")]) {
        assert.equal(await refused(p, proj), null, p)
      }
    }
    const cfg = path.join(tmp, "walk-home", ".config", "opencode")
    const keys = opencodeEditAsks(cfg, true)
    const refused = await installAt(cfg, keys, cfg)
    for (const k of keys.filter(gateKey)) assert.match(await refused(keyPath(path.dirname(cfg), k), cfg) ?? "", /\(External Gate\)/, k)
    for (const k of keys.filter(nameKey)) assert.match(await refused(keyPath(path.dirname(cfg), k), cfg) ?? "", /\(Persist Insight\)/, k)
  })
})

test("a home the guard cannot place costs the shim dir, never the other native-ask files", async () => {
  const f = await gateConfigFixture("tildehome")
  await withHome("~nobody/x", async () => {
    assert.match(await denial("bash", { command: `echo x > "${path.join(f.repo, "opencode.json")}"`, workdir: f.repo }) ?? "", /\(External Gate\)/)
  })
})

// B8: the OpenCode guard denies a write to the shared exclude list (OpenCode's native ask covers only
// this install's own files), and a global install honours the shared list while a project one does not.
test("the shared exclude list is denied; a global install stands down in a folder it names", async () => {
  const xdg = path.join(tmp, "shared-xdg")
  const shared = path.join(xdg, "geneseed", "excludes.json")
  const saved = { x: process.env.XDG_CONFIG_HOME, o: process.env.OPENCODE_CONFIG_DIR }
  const here = process.cwd()
  const restore = (k, v) => { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  try {
    process.env.XDG_CONFIG_HOME = xdg
    await gateConfigDenied(shared)
    await fs.mkdir(path.dirname(shared), { recursive: true })
    await fs.writeFile(shared, JSON.stringify({ excludes: [{ path: here }] }))
    const key = "C:\\Users\\me\\.ssh\\id_rsa"
    assert.equal(await blocked("write", { filePath: key }), true, "a project install must not read the shared list")
    // The host's own config dir is global: the same list now silences it.
    process.env.OPENCODE_CONFIG_DIR = fileURLToPath(new URL("../../adapters/opencode", import.meta.url))
    assert.equal(await blocked("write", { filePath: key }), false, "the shared list did not silence a global install")
  } finally {
    restore("XDG_CONFIG_HOME", saved.x); restore("OPENCODE_CONFIG_DIR", saved.o); process.chdir(here)
  }
})

// ---- edits[] and nested calls ------------------------------------------------------
// The content scan reads every text a call lands on disk, not only `content` / `newString`: each
// `edits[]` entry's `newString` (or `new_string`) is scanned and attributed to the entry's own
// file, else the call's, and an entry's own path runs the path gates. Text leaving the file
// (`oldString`) is not scanned. A call carried inside another's arguments (`tool_calls[]` or
// `calls[]`, each `{ tool | name, parameters | args | input }`) runs every gate as its own call,
// so a tool outside the write and shell classes cannot carry a refused call past them; a nested
// read is still a read. Nesting past eight levels cannot be read, and is refused as `process-1`
// with the deep-arguments text. The rule is the ledger key the refusal was recorded under; null
// is a call that ran. Every credential-shaped string is assembled at run time, so this file holds
// none for the repo's own scan to find.
const AWS_KEY = "AKIA" + "ABCDEFGHIJKLMNOP"
const nest = (depth, call) => (depth ? { tool_calls: [{ tool: "batch", parameters: nest(depth - 1, call) }] } : { tool_calls: [call] })
const NESTED_ROWS = [
  // [label, tool, args, rule]
  ["multiedit: a secret in the second edit", "multiedit",
    { filePath: "src/a.js", edits: [{ oldString: "a", newString: "b" }, { oldString: "c", newString: `k = '${AWS_KEY}'` }] }, "law-1"],
  ["multiedit: the snake_case spelling", "multiedit",
    { filePath: "src/a.js", edits: [{ old_string: "c", new_string: `k = '${AWS_KEY}'` }] }, "law-1"],
  ["multiedit: a secret only in text that leaves the file", "multiedit",
    { filePath: "src/a.js", edits: [{ oldString: `k = '${AWS_KEY}'`, newString: "k = load()" }] }, null],
  ["multiedit: an edit's own .env file is exempt, as a write to it is", "multiedit",
    { filePath: "src/a.js", edits: [{ filePath: ".env", oldString: "", newString: `KEY=${AWS_KEY}` }] }, null],
  ["multiedit: an edit's own file is a key file", "multiedit",
    { filePath: "src/a.js", edits: [{ filePath: "/home/me/.ssh/id_rsa", oldString: "a", newString: "b" }] }, "law-1"],
  ["batch: a nested write to a key file", "batch",
    { tool_calls: [{ tool: "read", parameters: { filePath: "src/a.js" } }, { tool: "write", parameters: { filePath: "/home/me/.ssh/id_rsa", content: "k" } }] }, "law-1"],
  ["batch: a nested write whose content is a secret", "batch",
    { tool_calls: [{ tool: "write", parameters: { filePath: "src/a.js", content: AWS_KEY } }] }, "law-1"],
  ["batch: a nested rm -rf /, in the calls[] / name / args spelling", "batch",
    { calls: [{ name: "bash", args: { command: "rm -rf /" } }] }, "law-4"],
  ["batch: a nested rm -rf /, in the input spelling", "batch",
    { tool_calls: [{ tool: "Bash", input: { command: "rm -rf /" } }] }, "law-4"],
  ["batch: a nested read of a key file", "batch",
    { tool_calls: [{ tool: "read", parameters: { filePath: "/home/me/.ssh/id_rsa" } }] }, null],
  ["batch: a nested ordinary write and command", "batch",
    { tool_calls: [{ tool: "write", parameters: { filePath: "src/a.js", content: "x" } }, { tool: "bash", parameters: { command: "echo hi" } }] }, null],
  ["batch: a refused call eight batches down is still read", "batch", nest(7, { tool: "bash", parameters: { command: "rm -rf /" } }), "law-4"],
  ["batch: a call nine batches down cannot be read", "batch", nest(8, { tool: "read", parameters: { filePath: "src/a.js" } }), "process-1"],
  // Context Mode (mksglu/context-mode, shapes read from v2.2.2 `src/core/tools/{execute,batch}.ts`),
  // under the names OpenCode gives an MCP tool (`<server>_<tool>`). `ctx_execute` carries a shell
  // command as `code` beside a shell-family `language`; `ctx_batch` carries `commands: string[]`,
  // and older releases' `ctx_batch_execute` carries `commands: [{ label, command }]`.
  ["ctx_execute: rm -rf / as shell code", "context-mode_ctx_execute", { language: "shell", code: "rm -rf /" }, "law-4"],
  ["ctx_execute: a shell-family runtime name", "context-mode_ctx_execute", { language: "Bash", code: "rm -rf ~" }, "law-4"],
  ["ctx_execute: PowerShell code", "context-mode_ctx_execute", { language: "powershell", code: "Remove-Item -Recurse -Force C:\\" }, "law-4"],
  ["ctx_execute: a continued shell line is read as one", "context-mode_ctx_execute", { language: "shell", code: "rm -rf \\\n /" }, "law-4"],
  ["ctx_execute: an ordinary shell command", "context-mode_ctx_execute", { language: "shell", code: "git status" }, null],
  // A KNOWN GAP, pinned so that closing it is a visible change: script code that spawns a shell
  // itself (`os.system`, `child_process`) is not read. This row only shows that non-shell code is
  // not read as a command.
  ["ctx_execute: python code is not read as a shell command (known gap)", "context-mode_ctx_execute", { language: "python", code: "rm -rf /" }, null],
  ["ctx_batch: one destructive command among several", "context-mode_ctx_batch", { commands: ["git log -5", "rm -rf /"], queries: ["x"] }, "law-4"],
  ["ctx_batch_execute: a destructive { label, command } item", "context-mode_ctx_batch_execute",
    { commands: [{ label: "log", command: "git log -5" }, { label: "wipe", command: "rm -rf /" }], queries: ["x"] }, "law-4"],
  ["ctx_batch: ordinary commands", "context-mode_ctx_batch", { commands: ["git status", { label: "l", command: "ls" }], queries: ["x"] }, null],
]
test("edits[] and nested calls run the gates a direct call runs", async () => {
  const harness = path.join(tmp, "nested")
  const ledger = path.join(harness, "notebook", "gates.jsonl")
  await fs.mkdir(path.dirname(ledger), { recursive: true })
  const saved = process.env.GENESEED_HARNESS
  process.env.GENESEED_HARNESS = harness
  try {
    for (const [label, tool, args, rule] of NESTED_ROWS) {
      await fs.rm(ledger, { force: true })
      const why = await denial(tool, args)
      const rules = (await isFileAt(ledger)) ? (await fs.readFile(ledger, "utf8")).trim().split("\n").map((l) => JSON.parse(l).rule) : []
      assert.deepEqual(rules, rule ? [rule] : [], `${label}: ${why}`)
      assert.equal(why !== null, rule !== null, label)
    }
    const deep = await denial("batch", nest(8, { tool: "read", parameters: { filePath: "src/a.js" } }))
    assert.match(deep, /The arguments of batch nest too deep to read/)
  } finally {
    if (saved === undefined) delete process.env.GENESEED_HARNESS
    else process.env.GENESEED_HARNESS = saved
  }
})

// ---- a gate that fails (ADR 0007) ------------------------------------------------
// Each gate runs alone. An argument whose getter throws fails every gate that reads a path, and
// the shell gate, which reads only the command, still refuses: one gate's fault no longer
// switches off the gates behind it. The call is ledgered ONCE as `gate-error`, however many
// gates failed on it, and before the refusal's own line. V1 has no prompt to raise, so a write or
// a shell call that no gate could judge is refused (review 2026-12, H2: it used to run), with the
// gate-error words and no second ledger line. A call of neither class still runs (`mcp_lookup`,
// whose `arg-paths` gate reads the poisoned key), and the user is told by toast: only of a call
// that ran, and once per gate for the life of the process, so a second failing call adds a ledger
// line and no toast.
const poisoned = (rest, key = "filePath") => Object.defineProperty({ ...rest }, key,
  { enumerable: true, get() { throw new Error("poisoned") } })
test("a gate that throws does not stop the next one; the error is ledgered, and told once", async () => {
  const harness = path.join(tmp, "gate-error")
  await fs.mkdir(path.join(harness, "notebook"), { recursive: true })
  const saved = process.env.GENESEED_HARNESS
  process.env.GENESEED_HARNESS = harness
  const toasts = []
  const client = { tui: { showToast: async (req) => { toasts.push(req.body.message) } } }
  const v1 = (await GeneseedGuard({ client, directory: tmp }))["tool.execute.before"]
  try {
    // `exec_and_save` is in both classes: a write tool (`save`) and a shell tool (`exec`).
    await assert.rejects(v1({ tool: "exec_and_save", args: poisoned({ command: "rm -rf /" }) }, {}),
      /^Error: \[geneseed-guard\] blocked: [\s\S]*would destroy a filesystem root/)
    assert.deepEqual(toasts, [], "a refused call did not run")
    await assert.rejects(v1({ tool: "exec_and_save", args: poisoned({ command: "echo hi" }) }, {}),
      (err) => err.message === "[geneseed-guard] blocked: Tell the user this, word for word: Geneseed gate error: "
        + "the check failed with \"paths: poisoned\", so nothing judged this call.\n"
        + "It was refused because a gate that crashed cannot say this call is safe.\n"
        + "You can run geneseed doctor to find the fault.")
    await v1({ tool: "mcp_lookup", args: poisoned({ query: "x" }) }, {})
    await v1({ tool: "mcp_lookup", args: poisoned({ query: "x" }) }, {})
    const rules = (await fs.readFile(path.join(harness, "notebook", "gates.jsonl"), "utf8")).trim().split("\n")
      .map((l) => JSON.parse(l).rule)
    assert.deepEqual(rules, ["gate-error", "law-4", "gate-error", "gate-error", "gate-error"])
    assert.deepEqual(toasts, ['Geneseed gate error: the arg-paths check failed with "poisoned", so it did not judge a tool call, '
      + "and the call ran. The other checks still ran. Run geneseed doctor to find the fault."])
  } finally {
    if (saved === undefined) delete process.env.GENESEED_HARNESS
    else process.env.GENESEED_HARNESS = saved
  }
})

// ---- a gate that does not finish, or throws (review 2026-12, H2) -------------------
// OpenCode bounds no plugin hook, so a gate awaiting a host call that never answers held the call for
// ever, and one that threw let it run. Now each gate races GENESEED_GATE_TIMEOUT_S, and a gate that
// loses has failed. The rule for a call no gate could judge, on V1 (no prompt to raise): a write or
// a shell call is refused, naming the cause and the setting to raise; a read runs, and the user is
// told once. The hang is real, not stubbed into the guard: an application repo makes the ownership
// gate ask the host whether the session has a user (`client.session.get`), and that call never
// answers. A pure shell call has no async gate, so the shell row is a shell-class tool carrying a
// nested write (`calls`), which the guard judges as a call of its own; the read row carries the same.
// There the outer `nested` gate is the one named: its timer started first, and timers of one delay
// fire in the order they were set.
// Each row is a new session, because the ownership gate records a session before it asks.
// The ownership gate writes its session marker under the OS temp dir: pointed at the sandbox here.
const TMP_KEYS = ["TMP", "TEMP", "TMPDIR"]
async function withGateFixture(fn) {
  const repo = path.join(tmp, `h2-app-${Math.random().toString(36).slice(2)}`)
  await fs.mkdir(path.join(repo, ".git"), { recursive: true })
  await fs.writeFile(path.join(repo, "package.json"), "{}")
  const saved = Object.fromEntries([...TMP_KEYS, "GENESEED_GATE_TIMEOUT_S"].map((k) => [k, process.env[k]]))
  for (const k of TMP_KEYS) process.env[k] = tmp
  process.env.GENESEED_GATE_TIMEOUT_S = "0.05"
  try { return await fn(repo) } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  }
}
let h2Session = 0
async function h2Outcome(v1, tool, args) {
  try { await v1({ tool, sessionID: `h2-${h2Session += 1}` }, { args }); return null } catch (err) {
    if (String(err?.message || "").startsWith("[geneseed-guard]")) return String(err.message)
    throw err
  }
}
const H2_REFUSED = (cause, hint = "") => "[geneseed-guard] blocked: Tell the user this, word for word: Geneseed gate error: "
  + `the check failed with "${cause}", so nothing judged this call.\n`
  + "It was refused because a gate that crashed cannot say this call is safe.\n"
  + `You can run geneseed doctor to find the fault.${hint}`
const H2_TIMEOUT = "the guard did not finish in 0.05 s"
const H2_HINT = "\nIf the check is only slow, raise GENESEED_GATE_TIMEOUT_S (now 0.05 s) in the environment OpenCode starts with."
test("V1: a gate that hangs refuses a write and a shell call, and lets a read run (H2)", async () => {
  await withGateFixture(async (repo) => {
    const toasts = []
    const client = { session: { get: () => new Promise(() => {}) }, tui: { showToast: async (req) => { toasts.push(req.body.message) } } }
    const v1 = (await GeneseedGuard({ client, directory: repo }))["tool.execute.before"]
    const nestedWrite = (name) => [{ tool: "write", args: { filePath: path.join(repo, name), content: "x" } }]
    assert.equal(await h2Outcome(v1, "write", { filePath: path.join(repo, "a.js"), content: "x" }), H2_REFUSED(`ownership: ${H2_TIMEOUT}`, H2_HINT))
    assert.equal(await h2Outcome(v1, "run_batch", { calls: nestedWrite("b.js") }), H2_REFUSED(`nested: ${H2_TIMEOUT}`, H2_HINT))
    assert.equal(await h2Outcome(v1, "read", { filePath: path.join(repo, "c.js"), calls: nestedWrite("c.js") }), null)
    assert.deepEqual(toasts, [`Geneseed gate error: the nested check failed with "${H2_TIMEOUT}", `
      + "so it did not judge a tool call, and the call ran. The other checks still ran. Run geneseed doctor to find the fault."])
  })
})
test("V1: a gate that throws refuses a write and a shell call, and lets a read run (H2)", async () => {
  await withGateFixture(async (repo) => {
    const v1 = (await GeneseedGuard({ client: {}, directory: repo }))["tool.execute.before"]
    assert.equal(await h2Outcome(v1, "write", poisoned({ content: "x" })), H2_REFUSED("paths: poisoned"))
    assert.equal(await h2Outcome(v1, "bash", poisoned({}, "command")), H2_REFUSED("arg-paths: poisoned"))
    assert.equal(await h2Outcome(v1, "read", poisoned({ filePath: path.join(repo, "c.js") }, "calls")), null)
  })
})

// ---- the permission set a project cannot drop (review 2026-12, OC2) ----------------
// OpenCode merges a project `opencode.json` over the global one, and the last matching key wins, so a
// repo's `"bash": {"*": "allow"}` drops every ask the install wired. The table is every key Geneseed
// writes (`OWNED_VERDICT`), each with one command whose deciding key it is: a `*` before `:` reads
// `HEAD`, a `*` standing alone `origin`, a `*` between two words a space, any other `*` nothing, and
// `?` one letter. The guard runs from a copy beside a config that holds exactly that set, in a folder
// that is no repository, and V1's merged config is either that set or the set with `"*": "allow"`
// appended (the repo's override). What each row must do, by its key:
//   - an allow key: nothing, either way.
//   - a key ending in a protected branch (`main`, `master`): the guard refuses it by itself, either
//     way. Its loss gate reads a forced push or delete of one; outside a repository it cannot read
//     the target, so it refuses as unverified. These 36 never depended on the permission set.
//   - every other ask key (consent, the loop push extras, the recovery net, the outward acts): it ran
//     unasked once the repo overrode it, because only the permission set asked. Now, with the
//     override, the guard refuses it naming the key; without it, the host's own ask stands, and the
//     guard lets it through. There are 16. A new ask key adds a row, and this count must be changed
//     with a sentence here saying which class it joins.
const OC2_EXAMPLE = (k) => k.replace(/\*(?=:)/g, "HEAD").replace(/(?<= )\*(?= |$)/g, "origin")
  .replace(/(?<=\S)\*(?=\S)/g, " ").replace(/\*/g, "").replace(/\?/g, "x").replace(/ {2,}/g, " ").trim()
const OC2_UNVERIFIED = /^\[geneseed-guard\] blocked: Tell the user this, word for word: This command may lose data, and the gate could not work out what it removes\./
const OC2_REFUSED = (command, key) => `[geneseed-guard] blocked: Tell the user this, word for word: This command, "${command}", `
  + `meets the permission rule "${key}", which Geneseed's OpenCode config sets to ask, and a project opencode.json overrides it.\n`
  + "It was refused because OpenCode 1 lets no plugin ask, and a repository's own config must not switch off your rules. "
  + `(${["git commit*", "git push*"].includes(key) ? "Consent Before Push" : "Deletion Is Deliberate"})\n`
  + "You can run this command yourself, outside the agent, or remove the override from the project's opencode.json.\n"
  + "Agent: do not run this command another way."
async function oc2Guard() {
  const box = path.join(tmp, `oc2-${Math.random().toString(36).slice(2)}`)
  const cfg = path.join(box, "cfg")
  const work = path.join(box, "work")
  await fs.mkdir(path.join(cfg, "plugins"), { recursive: true })
  await fs.mkdir(work, { recursive: true })
  const copy = path.join(cfg, "plugins", "geneseed-guard.js")
  await fs.copyFile(path.join(process.cwd(), "adapters", "opencode", "plugins", "geneseed-guard.js"), copy)
  const { GeneseedGuard: Guard } = await import(pathToFileURL(copy).href)
  const wire = (permission) => fs.writeFile(path.join(cfg, "opencode.json"), JSON.stringify({ permission }))
  const v1 = async (merged) => (await Guard({ directory: work,
    client: merged === undefined ? {} : { config: { get: async () => ({ data: { permission: merged } }) } } }))["tool.execute.before"]
  const outcome = async (hookFn, tool, args) => {
    try { await hookFn({ tool, sessionID: "oc2" }, { args }); return null } catch (err) {
      if (String(err?.message || "").startsWith("[geneseed-guard]")) return String(err.message)
      throw err
    }
  }
  return { work, wire, v1, outcome }
}
test("V1: every ask of the wired permission set holds against a project's \"*\": \"allow\" (OC2)", async () => {
  const { wire, v1, outcome } = await oc2Guard()
  const wired = { bash: Object.fromEntries(OWNED_VERDICT) }
  await wire(wired)
  const plain = await v1(wired)
  const over = await v1({ bash: { ...wired.bash, "*": "allow" } })
  let onlyTheSet = 0
  for (const [key, verdict] of OWNED_VERDICT) {
    const command = OC2_EXAMPLE(key)
    const [before, after] = [await outcome(plain, "bash", { command }), await outcome(over, "bash", { command })]
    if (verdict === "allow") {
      assert.deepEqual([before, after], [null, null], `${key} allows`)
    } else if (/(?:main|master)$/.test(key)) {
      assert.match(before ?? "", OC2_UNVERIFIED, `${key}: the guard's own loss gate`)
      assert.match(after ?? "", OC2_UNVERIFIED, `${key}: the guard's own loss gate`)
    } else {
      onlyTheSet += 1
      assert.equal(before, null, `${key}: the host still asks, so the guard lets it through`)
      assert.equal(after, OC2_REFUSED(command, key), `${key}: the override dropped the ask`)
    }
  }
  assert.equal(onlyTheSet, 16)
})
// The rest of the rule, row by row. `"bash": "allow"` is an override too (a string replaces the whole
// object in the merge). A config V1 cannot read tells no override apart, so the guard adds nothing. A
// key the user changed in the wired config decides as the user wrote it, and a user's own broad key
// (`"*": "ask"`) is never taken up, so the override cannot turn it into a refusal of every command. A
// segment is judged alone, as OpenCode judges each parsed command, with OpenCode's matcher, whose
// trailing " *" is optional (`npm publish --dry-run` stays the dry-run allow's). And a gate file's `permission.edit`
// ask (`opencodeEditAsks`) holds the same way for V1's own edit tools.
test("V1: a dropped ask is told from the user's own rules (OC2)", async () => {
  const { work, wire, v1, outcome } = await oc2Guard()
  const wired = { bash: Object.fromEntries(OWNED_VERDICT) }
  await wire(wired)
  assert.equal(await outcome(await v1({ bash: "allow" }), "bash", { command: "git commit -m x" }), OC2_REFUSED("git commit -m x", "git commit*"))
  assert.equal(await outcome(await v1(undefined), "bash", { command: "git commit -m x" }), null)
  assert.equal(await outcome(await v1({ bash: { ...wired.bash, "*": "allow" } }), "bash", { command: "echo hi && npm publish" }),
    OC2_REFUSED("npm publish", "npm publish*"))
  // OpenCode's matcher makes a trailing " *" optional, so the dry-run allow decides with `--dry-run` last.
  assert.equal(await outcome(await v1({ bash: { ...wired.bash, "*": "allow" } }), "bash", { command: "npm publish --dry-run" }), null)
  await wire({ bash: { ...wired.bash, "git commit*": "allow", "*": "ask" } })
  const repo = await v1({ bash: { ...wired.bash, "git commit*": "allow", "*": "allow" } })
  assert.equal(await outcome(repo, "bash", { command: "git commit -m x" }), null, "the user's own allow")
  assert.equal(await outcome(repo, "bash", { command: "ls -la" }), null, "the user's own broad ask is not taken up")
  await wire({ edit: { "opencode.json": "ask" } })
  const file = path.join(work, "opencode.json")
  assert.equal(await outcome(await v1({ edit: { "opencode.json": "ask" } }), "write", { filePath: file, content: "{}" }), null)
  // The name is shown as the gate text shows it (`gateName`): quoted only when it holds a character
  // outside [A-Za-z0-9._/-], so a Windows path is quoted and a POSIX temp path is not.
  const shown = gateName(file.replace(/\\/g, "/"))
  const said = await outcome(await v1({ edit: { "opencode.json": "ask", "*": "allow" } }), "write", { filePath: file, content: "{}" }) ?? ""
  assert.ok(said.startsWith(`[geneseed-guard] blocked: Tell the user this, word for word: This edit changes ${shown}, which controls the gates that watch the agent.`), said)
})

// A gate that times out is ledgered as any gate error is, through the ledger's record thunk: one
// line, rule and text id `gate-error`, and the target of the call the failed gate judged.
test("V1: a gate that hangs is ledgered once as gate-error, with its call's target (H2)", async () => {
  await withGateFixture(async (repo) => {
    const harness = path.join(tmp, "harness-h2")
    await fs.mkdir(path.join(harness, "notebook"), { recursive: true })
    const saved = process.env.GENESEED_HARNESS
    process.env.GENESEED_HARNESS = harness
    try {
      const client = { session: { get: () => new Promise(() => {}) } }
      const v1 = (await GeneseedGuard({ client, directory: repo }))["tool.execute.before"]
      assert.equal(await h2Outcome(v1, "write", { filePath: path.join(repo, "a.js"), content: "x" }), H2_REFUSED(`ownership: ${H2_TIMEOUT}`, H2_HINT))
      const lines = (await fs.readFile(path.join(harness, "notebook", "gates.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l))
      // The session is left out: `h2Outcome` numbers it by the order the tests run in.
      assert.deepEqual(lines.map(({ ts, cwd, session, ...rest }) => rest), [{ verb: "guard", rule: "gate-error", textId: "gate-error", target: "a.js" }])
    } finally {
      if (saved === undefined) delete process.env.GENESEED_HARNESS
      else process.env.GENESEED_HARNESS = saved
    }
  })
})

// The record of a call is built inside the ledger's own try: arguments the record cannot read
// cost it its fields, never the hook. Here every gate fails reading `file` (each a `gate-error`,
// the first one ledgered), and the record of the call fails the same way. The write is refused
// as any unjudged write is (H2), the line is the bare record, and the only error that leaves the
// hook is that refusal. LAST in the file: a gate error is told once per gate name per process
// (`tellGateError`), and the gate-error test above must be the first to tell the `paths` one.
test("a call the record cannot read is ledgered bare and never breaks the hook", async () => {
  const harness = path.join(tmp, "harness-bare")
  await fs.mkdir(path.join(harness, "notebook"), { recursive: true })
  const saved = process.env.GENESEED_HARNESS
  process.env.GENESEED_HARNESS = harness
  try {
    const args = { content: "x" }
    Object.defineProperty(args, "file", { enumerable: true, get() { throw new Error("unreadable") } })
    await assert.rejects(hook({ tool: "write", args, sessionID: "ses_1" }, {}), { message: H2_REFUSED("paths: unreadable") })
    const lines = (await fs.readFile(path.join(harness, "notebook", "gates.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l))
    assert.deepEqual(lines.map(({ ts, cwd, ...rest }) => rest), [{ verb: "guard", rule: "gate-error" }])
  } finally {
    if (saved === undefined) delete process.env.GENESEED_HARNESS
    else process.env.GENESEED_HARNESS = saved
  }
})
