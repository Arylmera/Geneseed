// The done gate's OpenCode twin (#289): the context plugin's V1 transform reminds, on the next
// request, that a turn edited files without the project's declared checks passing. Asserted in
// both directions through the real transform, plus a parity run of the hand-mirrored
// `runsUnpiped` against the Node hook's on one table. Run from the Geneseed root:
//   node --test tests/plugins/context_done.test.mjs
import { test, before, after } from "node:test"
import assert from "node:assert/strict"
import { promises as fs } from "node:fs"
import { execFileSync } from "node:child_process"
import * as path from "node:path"
import { makeSandbox } from "../helpers/sandbox.mjs"
import { groupPasses as nodeGroupPasses, runsUnpiped as nodeRunsUnpiped } from "../../js/hosts/hooks-done.mjs"
import { doneLine as nodeDoneLine, inferDoneChecks as nodeInfer } from "../../js/hosts/done-checks.mjs"
import { gitRootOf as nodeGitRootOf } from "../../js/core/gitref.mjs"
import contextPlugin, { GeneseedContext } from "../../adapters/opencode/plugins/geneseed-context.js"

let tmp, repo
const MARK = "Geneseed (Verify Before Asserting)"

before(async () => {
  tmp = makeSandbox("gsdone-").path
  repo = path.join(tmp, "repo")
  await fs.mkdir(path.join(repo, ".geneseed"), { recursive: true })
  // A git root: the gate judges the repo `gitRootOf` finds, on both hosts.
  await fs.mkdir(path.join(repo, ".git"), { recursive: true })
  await fs.writeFile(path.join(repo, ".geneseed", "done-checks.txt"), "# proof\nnpm run lint\n")
  await fs.writeFile(path.join(tmp, "geneseed-wiki.jsonc"), `{ "wikis": [] }`)
  process.env.GENESEED_WIKI = path.join(tmp, "geneseed-wiki.jsonc")
})

after(async () => {
  delete process.env.GENESEED_WIKI
  await fs.rm(tmp, { recursive: true, force: true })
})

const client = { session: { get: async () => ({ data: { title: "user session" } }), messages: async () => [] } }
const user = (id) => ({ info: { id, role: "user", sessionID: "s1" }, parts: [{ type: "text", text: "go" }] })
const tool = (name, input, status = "completed", metadata = {}) =>
  ({ info: { id: `a${Math.random()}`, role: "assistant", sessionID: "s1" },
    parts: [{ type: "tool", tool: name, state: { status, input, metadata } }] })

async function reminded(messages) {
  const hooks = await GeneseedContext({ client, directory: repo, worktree: repo })
  const output = { messages: [...messages] }
  await hooks["experimental.chat.messages.transform"]({}, output)
  return output.messages.some((m) => (m.parts ?? []).some((p) => String(p.text ?? "").includes(MARK)))
}

test("the V1 transform reminds after an unproven edit, and only then", async () => {
  const edit = tool("edit", { filePath: path.join(repo, "a.js") })
  const rows = [
    ["an edit, then a new prompt, no proof", [user("u1"), edit, user("u2")], true],
    ["the proof passed after the edit", [user("u1"), edit, tool("bash", { command: "npm run lint" }, "completed", { exit: 0 }), user("u2")], false],
    ["the proof exited non-zero", [user("u1"), edit, tool("bash", { command: "npm run lint" }, "completed", { exit: 1 }), user("u2")], true],
    ["the proof was piped", [user("u1"), edit, tool("bash", { command: "npm run lint | tail" }), user("u2")], true],
    ["no edit at all", [user("u1"), tool("bash", { command: "ls" }), user("u2")], false],
    ["a failed edit changed nothing", [user("u1"), tool("edit", { filePath: path.join(repo, "a.js") }, "error"), user("u2")], false],
    ["an edit outside the project", [user("u1"), tool("write", { filePath: path.join(tmp, "x.js") }), user("u2")], false],
    ["the edit is two turns old: the reminder lasts one turn", [user("u0"), edit, user("u1"), user("u2")], false],
    // `..cache` is a name inside the root, not a step out of it: the Node hook's `within()` rule.
    ["an edit of <root>/..cache/x.js is inside the project", [user("u1"), tool("edit", { filePath: path.join(repo, "..cache", "x.js") }), user("u2")], true],
    ["a relative edit climbing out of the root", [user("u1"), tool("edit", { filePath: "../x.js" }), user("u2")], false],
    // apply_patch carries only `patchText`: its marker paths (root-relative) decide.
    ["an apply_patch entirely outside the project", [user("u1"), tool("apply_patch", { patchText: "*** Begin Patch\n*** Add File: ../out.js\n+x\n*** Update File: ../a.js\n*** Move to: ../b.js\n*** End Patch" }), user("u2")], false],
    ["an apply_patch touching one project file", [user("u1"), tool("apply_patch", { patchText: "*** Begin Patch\n*** Add File: ../out.js\n+x\n*** Delete File: a.js\n*** End Patch" }), user("u2")], true],
    ["an apply_patch moving a file into the project", [user("u1"), tool("apply_patch", { patchText: "*** Begin Patch\n*** Update File: ../a.js\n*** Move to: a.js\n*** End Patch" }), user("u2")], true],
    // No path derivable: counted, because a missed reminder is the worse error (fail-open gate).
    ["an edit whose target cannot be derived", [user("u1"), tool("patch", { patchText: "garbage" }), user("u2")], true],
    // `--prefix` naming the project's own root is normalized away (`normalizeRun`); another dir is not.
    ["the proof ran with --prefix <the project root>", [user("u1"), edit, tool("bash", { command: `npm --prefix "${repo}" run lint` }, "completed", { exit: 0 }), user("u2")], false],
    ["the proof ran with --prefix <another dir>", [user("u1"), edit, tool("bash", { command: `npm --prefix "${tmp}" run lint` }, "completed", { exit: 0 }), user("u2")], true],
  ]
  for (const [what, messages, want] of rows) assert.equal(await reminded(messages), want, what)
})

// `projectDirs`, the plugin's hand twin of `projectDir`: only the judged root itself counts (user
// ruling 2026-11-14). A LINKED worktree of the repo (a `.git` FILE naming
// `<repo>/.git/worktrees/wt`, whose `commondir` is `../..`) never saw the root's edits, so it does
// not clear the reminder; nor does a repository of its own; a junction to the root does. Built
// here, with plain files, so `repo/.git` stays as the other tests left it until the end.
test("the V1 transform: --prefix clears only for the root itself, not a sibling worktree or another repo", async () => {
  const priv = path.join(repo, ".git", "worktrees", "wt")
  const wt = path.join(tmp, "wt-linked")
  await fs.mkdir(priv, { recursive: true })
  await fs.writeFile(path.join(priv, "commondir"), "../..\n")
  await fs.mkdir(wt, { recursive: true })
  await fs.writeFile(path.join(wt, ".git"), `gitdir: ${priv}\n`)
  const other = await gitRepo("other-repo", {})
  try {
    const edit = tool("edit", { filePath: path.join(repo, "a.js") })
    const ran = (dir) => [user("u1"), edit, tool("bash", { command: `npm --prefix "${dir}" run lint` }, "completed", { exit: 0 }), user("u2")]
    const link = path.join(tmp, "repo-link")
    await fs.symlink(repo, link, "junction")
    assert.equal(await reminded(ran(wt)), true, "a linked worktree of the repo never saw its edits")
    assert.equal(await reminded(ran(other)), true, "a repository of its own is not the root")
    assert.equal(await reminded(ran(link)), false, "a junction to the root is the root")
    // A second `git -C` is probed too: both name the root, spelled differently (the second via the
    // junction), so only a probe that reaches the second dir can clear it.
    const checks = path.join(repo, ".geneseed", "done-checks.txt")
    const before = await fs.readFile(checks, "utf8")
    await fs.writeFile(checks, "git status\n")
    try {
      const git = (cmd) => [user("u1"), edit, tool("bash", { command: cmd }, "completed", { exit: 0 }), user("u2")]
      assert.equal(await reminded(git(`git -C "${repo}" -C "${link}" status`)), false, "both -C name the root")
    } finally {
      await fs.writeFile(checks, before)
    }
  } finally {
    await fs.rm(path.join(repo, ".git", "worktrees"), { recursive: true, force: true })
    await fs.rm(path.join(tmp, "repo-link"), { force: true, recursive: true }).catch(() => {})
  }
})

// THE PROMPT PREFIX IS STABLE: message 0 is the context block, byte for byte the same on every
// request of a session, and a reminder is the LAST message. The provider's prompt cache matches
// on the prefix, so anything that toggles must sit behind everything that does not. Three
// requests of one turn, as the tool loop sends them:
//   1. the prompt alone                       → [block, u1]                  no reminder
//   2. after the edit                         → [block, u1, edit, reminder]  reminder last
//   3. after the check passed                 → [block, u1, edit, lint]      no reminder
// Two sessions, because the model line is the other thing that used to rewrite the block:
//   "plain"  — request 1 names no model; the assistant messages of requests 2 and 3 do. The
//              decision is pinned at request 1, so the block has NO model line in all three.
//   "named"  — request 1's user message carries info.model, so the line is there from the
//              start; a later assistant message naming another model does not change it.
test("message 0 is identical across three requests while the reminder toggles, and the reminder is last", async () => {
  const hooks = await GeneseedContext({ client, directory: repo, worktree: repo })
  const textOf = (m) => (m.parts ?? []).map((p) => String(p.text ?? "")).join("\n")
  for (const [sid, userModel, wantLine] of [
    ["plain", undefined, null],
    ["named", { providerID: "anthropic", modelID: "m1" }, "current model: anthropic/m1"],
  ]) {
    const u1 = { info: { id: "u1", role: "user", sessionID: sid, ...(userModel ? { model: userModel } : {}) },
      parts: [{ type: "text", text: "go" }] }
    const asst = (name, input, metadata = {}) => ({
      info: { id: `a-${name}`, role: "assistant", sessionID: sid, providerID: "openai", modelID: "m2" },
      parts: [{ type: "tool", tool: name, state: { status: "completed", input, metadata } }] })
    const edit = asst("edit", { filePath: path.join(repo, "a.js") })
    const lint = asst("bash", { command: "npm run lint" }, { exit: 0 })
    const requests = [[u1], [u1, edit], [u1, edit, lint]]
    const sent = []
    for (const messages of requests) {
      const output = { messages: [...messages] }
      await hooks["experimental.chat.messages.transform"]({}, output)
      sent.push(output.messages)
    }
    assert.deepEqual(sent.map((m) => m.length), [2, 4, 4], sid)
    const head = sent.map((m) => textOf(m[0]))
    assert.ok(head[0].startsWith("<!-- geneseed-context:"), `${sid}: message 0 is not the context block`)
    assert.equal(head[1], head[0], `${sid}: the block changed on request 2`)
    assert.equal(head[2], head[0], `${sid}: the block changed on request 3`)
    assert.equal(head[0].includes("current model:"), Boolean(wantLine), sid)
    if (wantLine) assert.ok(head[0].includes(wantLine), head[0].slice(0, 200))
    assert.ok(textOf(sent[1].at(-1)).startsWith(MARK), `${sid}: the reminder is not the last message`)
    assert.equal(sent[1].at(-1).info.role, "user")
    for (const i of [0, 2]) {
      assert.equal(sent[i].some((m) => textOf(m).includes(MARK)), false, `${sid}: request ${i + 1} reminded`)
    }
    // Everything between the block and the reminder is the request as it came, in order.
    assert.deepEqual(sent[1].slice(1, -1), requests[1], sid)
  }
})

test("no done list: the transform adds nothing for the done gate", async () => {
  const bare = path.join(tmp, "bare")
  await fs.mkdir(bare, { recursive: true })
  const hooks = await GeneseedContext({ client, directory: bare, worktree: bare })
  const output = { messages: [user("u1"), tool("edit", { filePath: path.join(bare, "a.js") }), user("u2")] }
  await hooks["experimental.chat.messages.transform"]({}, output)
  assert.equal(output.messages.some((m) => (m.parts ?? []).some((p) => String(p.text ?? "").includes(MARK))), false)
})

test("runsUnpiped stays in parity with js/hosts/hooks-done.mjs (twin)", async () => {
  const src = await fs.readFile(path.join(process.cwd(), "adapters/opencode/plugins/geneseed-context.js"), "utf8")
  const m = src.match(/function runsUnpiped\(command, line\) \{[\s\S]*?\n\}\n/)
  const f = src.match(/function runForm\(command, line\) \{[\s\S]*?\n\}\n/)
  assert.ok(m && f, "runsUnpiped or runForm not found in geneseed-context.js")
  const twin = new Function(`${m[0]}${f[0]}; return runsUnpiped`)()
  // Written out, so the twins are held to the rule and not merely to each other.
  const rows = [
    ["npm test", "npm test", true], ["npm test 2>&1", "npm test", true], ["npm test | tail", "npm test", false],
    ["npm test |tail", "npm test", false], ["npm test && echo ok | cat", "npm test", true],
    ["npm test || exit 1", "npm test", false], ["npm test | tail; npm test", "npm test", true],
    ["npm test || true", "npm test", false], ["npm test; true", "npm test", false],
    ["npm test; exit 0", "npm test", false], ["npm test && echo ok", "npm test", true],
    ["npm test; npm run lint", "npm test", true],
    ["cd web &&  npm   test", "npm test", true], ["npm run build", "npm test", false],
    ["a\tnpm test\n| x", "npm test", false], // `a npm test`: an argument of `a`, not a command
    ["npm run lint:fix", "npm run lint", false], ['git commit -m "ran npm test"', "npm test", false],
    ['git commit -m "x; npm test"', "npm test", false], ["echo npm test", "npm test", false],
    ["npm test -- --watch=false", "npm test", true], ["cd x && npm test", "npm test", true],
    // The masks added with the hook's: an always-succeeding echo, a background run, a check behind `||`.
    ['npm test; echo "exit: $?"', "npm test", false], ["npm test &", "npm test", false],
    ["true || npm test", "npm test", false], ["npm test; npm run lint", "npm test", true],
  ]
  for (const [cmd, line, want] of rows) {
    assert.equal(nodeRunsUnpiped(cmd, line), want, `node: ${cmd}`)
    assert.equal(twin(cmd, line), want, `twin: ${cmd}`)
  }
})

// Inference (user decision 2026-10-29): with no done list, the root manifests imply the checks.
// The plugin carries its own copy of js/hosts/done-checks.mjs, so both copies run over the same
// fixtures, each against the line written out here. Explicit lists differ on one word only:
// the Node hook BLOCKS, the plugin can only remind.
async function gitRepo(name, files) {
  const dir = path.join(tmp, name)
  await fs.mkdir(path.join(dir, ".git"), { recursive: true })
  for (const [rel, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true })
    await fs.writeFile(path.join(dir, rel), text)
  }
  return dir
}
async function injected(dir, messages = [user("u1")]) {
  const hooks = await GeneseedContext({ client, directory: dir, worktree: dir })
  const output = { messages: [...messages] }
  await hooks["experimental.chat.messages.transform"]({}, output)
  return output.messages.flatMap((m) => (m.parts ?? []).map((p) => String(p.text ?? ""))).join("\n")
}
const scripts = (s) => JSON.stringify({ scripts: s })

test("the done gate line: both copies of the inference agree, row by row", async () => {
  const rows = [
    ["npm", { "package.json": scripts({ test: "node --test", lint: "eslint ." }) },
      "Done gate: inferred from package.json — npm test, npm run lint (advisory)"],
    ["npm-default", { "package.json": scripts({ test: 'echo "Error: no test specified" && exit 1' }) },
      "Done gate: no checks could be inferred"],
    ["pnpm", { "package.json": scripts({ typecheck: "tsc" }), "pnpm-lock.yaml": "" },
      "Done gate: inferred from package.json — pnpm typecheck (advisory)"],
    ["bun", { "package.json": scripts({ test: "x" }), "bun.lockb": "" },
      "Done gate: inferred from package.json — bun run test (advisory)"],
    ["jvm", { "pom.xml": "", "build.gradle.kts": "" },
      "Done gate: inferred from pom.xml, build.gradle.kts — mvn test, gradle test (advisory)"],
    // A bare pyproject.toml implies no pytest: a unittest-only repo could never clear it.
    ["poly", { "pyproject.toml": "", "Cargo.toml": "", "go.mod": "" },
      "Done gate: inferred from Cargo.toml, go.mod — cargo test, go test (advisory)"],
    ["pytest-section", { "pyproject.toml": "[tool.pytest.ini_options]\n" },
      "Done gate: inferred from pyproject.toml — pytest (advisory)"],
    ["pytest-conftest", { "pyproject.toml": "", "conftest.py": "" },
      "Done gate: inferred from pyproject.toml — pytest (advisory)"],
    ["pytest-tests-dir", { "pyproject.toml": "", "tests/test_a.py": "" },
      "Done gate: inferred from pyproject.toml — pytest (advisory)"],
    ["none", { "README.md": "# x\n" }, "Done gate: no checks could be inferred"],
  ]
  for (const [name, files, line] of rows) {
    const dir = await gitRepo(`infer-${name}`, files)
    assert.equal(nodeDoneLine(dir), line, `node: ${name}`)
    assert.ok((await injected(dir)).split("\n").includes(line), `plugin: ${name}`)
  }
  // OpenCode started in a SUBDIRECTORY: both sides judge the git root above it (the Node
  // `context` hook calls `gitRootOf` before `doneLine`).
  const mono = await gitRepo("infer-sub", { "package.json": scripts({ lint: "eslint" }), "packages/a/index.js": "" })
  const sub = path.join(mono, "packages", "a")
  const subLine = "Done gate: inferred from package.json — npm run lint (advisory)"
  assert.equal(nodeDoneLine(nodeGitRootOf(sub)), subLine, "node: subdirectory")
  assert.ok((await injected(sub)).split("\n").includes(subLine), "plugin: subdirectory")
  const listed = await gitRepo("infer-listed", { "package.json": scripts({ test: "x" }), ".geneseed/done-checks.txt": "make check\n" })
  assert.equal(nodeDoneLine(listed), "Done gate: from .geneseed/done-checks.txt — make check (blocking)")
  assert.ok((await injected(listed)).includes("Done gate: from .geneseed/done-checks.txt — make check (reminder)"))
  // Sections: both sides name them after the defaults, the same words (hook: blocking, V1: reminder).
  const scoped = await gitRepo("infer-sections", { ".geneseed/done-checks.txt": "make check\n[docs/** *.md]\nmake docs\n[notebook/**]\n" })
  const tail = "; docs/** *.md owes: make docs; notebook/** owes nothing"
  assert.equal(nodeDoneLine(scoped), `Done gate: from .geneseed/done-checks.txt — make check (blocking)${tail}`)
  assert.ok((await injected(scoped)).includes(`Done gate: from .geneseed/done-checks.txt — make check (reminder)${tail}`))
})

// Sections in the V1 reminder, the rows of hook_done.test.mjs's "a section scopes what an edit
// owes" through the real transform: an edit owes its section's checks, else the defaults, each
// after the last edit that owes it, and an edit in an empty section owes nothing.
test("the V1 transform: a section scopes what an edit owes", async () => {
  const dir = await gitRepo("sections-v1", { ".geneseed/done-checks.txt": "npm run lint\n[docs/**]\nmake docs\n[notebook/**]\n" })
  const ask = async (messages) => {
    const hooks = await GeneseedContext({ client, directory: dir, worktree: dir })
    const output = { messages: [...messages] }
    await hooks["experimental.chat.messages.transform"]({}, output)
    const text = output.messages.flatMap((m) => m.parts ?? []).map((p) => String(p.text ?? "")).find((t) => t.includes(MARK))
    // The labels alone: each reason (F6, " (never ran)") is held by the reasons test below.
    return text ? text.split("since the last edit: ")[1].split(". Run")[0].replace(/ \([^)]*\)/g, "") : ""
  }
  const at = (rel) => tool("edit", { filePath: path.join(dir, ...rel.split("/")) })
  const ok = (command) => tool("bash", { command }, "completed", { exit: 0 })
  const rows = [
    ["an edit in an empty section owes nothing", [user("u1"), at("notebook/n.md"), user("u2")], ""],
    ["an edit in a section owes its checks, not the defaults", [user("u1"), at("docs/a.md"), user("u2")], "make docs"],
    ["an edit in no section owes the defaults", [user("u1"), at("js/a.js"), user("u2")], "npm run lint"],
    ["a check is owed only after the last edit that owes it",
      [user("u1"), at("js/a.js"), ok("npm run lint"), at("docs/a.md"), user("u2")], "make docs"],
    ["an edit in an empty section re-arms nothing",
      [user("u1"), at("js/a.js"), ok("npm run lint"), at("notebook/n.md"), user("u2")], ""],
    ["edits on both sides owe both, defaults first", [user("u1"), at("docs/a.md"), at("js/a.js"), user("u2")], "npm run lint; make docs"],
  ]
  for (const [what, messages, want] of rows) assert.equal(await ask(messages), want, what)
})

// F6 (review 2026-12-18): the V1 reminder names why each owed check did not count, in the hook's
// words (`NOT_COUNTED`, a twin): the last attempt after the edit decides, else a run before it is
// stale, else it never ran. V1 knows no background run, so nothing reads as pending here.
test("the V1 reminder names why each owed check did not count (F6)", async () => {
  const dir = await gitRepo("reasons-v1", { ".geneseed/done-checks.txt": "npm run lint\nnode --test\n" })
  const ask = async (messages) => {
    const hooks = await GeneseedContext({ client, directory: dir, worktree: dir })
    const output = { messages: [...messages] }
    await hooks["experimental.chat.messages.transform"]({}, output)
    const text = output.messages.flatMap((m) => m.parts ?? []).map((p) => String(p.text ?? "")).find((t) => t.includes(MARK))
    return text ? text.split("since the last edit: ")[1].split(". Run them")[0] : ""
  }
  const edit = tool("edit", { filePath: path.join(dir, "a.js") })
  const run = (command, exit = 0) => tool("bash", { command }, "completed", { exit })
  const rows = [
    ["nothing ran", [user("u1"), edit, user("u2")], "npm run lint (never ran); node --test (never ran)"],
    ["a run before the edit is stale", [user("u1"), run("npm run lint && node --test"), edit, user("u2")],
      "npm run lint (ran before the last edit); node --test (ran before the last edit)"],
    ["`; echo` masks, a pipe pipes", [user("u1"), edit, run("npm run lint; echo EXIT=$?"), run("node --test 2>&1 | tail -5"), user("u2")],
      "npm run lint (its exit code was masked: `; echo`, `; true`, `|| …` or a trailing `&` after it exits 0 on a red run); "
      + "node --test (piped: a pipe exits with its last stage)"],
    ["a non-zero exit failed", [user("u1"), edit, run("npm run lint", 1), run("node --test"), user("u2")], "npm run lint (ran and failed)"],
    ["an error status failed", [user("u1"), edit, tool("bash", { command: "npm run lint" }, "error"), run("node --test"), user("u2")],
      "npm run lint (ran and failed)"],
  ]
  for (const [what, messages, want] of rows) assert.equal(await ask(messages), want, what)
})

// OpenCode 2 never judges a turn (no reminder there), so its done line claims no verdict.
test("the done gate line on OpenCode 2: named, and not judged", async () => {
  const v2Line = async (dir) => {
    const hooks = {}
    const ctx = {
      location: { directory: dir, project: { directory: dir } },
      session: { hook: async (name, cb) => { hooks[name] = cb }, get: async () => ({ title: "work" }) },
    }
    const err = console.error
    console.error = () => {}                 // the listed gate's one-time "not judged" notice
    try { await contextPlugin.setup(ctx) } finally { console.error = err }
    const ev = { sessionID: "s1", system: [], messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] }
    await hooks.context(ev)
    return ev.messages[0].content[0].text.split("\n").find((l) => l.startsWith("Done gate:"))
  }
  const inferred = await gitRepo("v2-inferred", { "package.json": scripts({ test: "x" }) })
  assert.equal(await v2Line(inferred), "Done gate: inferred from package.json — npm test (not judged on this host)")
  const listed = await gitRepo("v2-listed", { ".geneseed/done-checks.txt": "make check\n" })
  assert.equal(await v2Line(listed), "Done gate: from .geneseed/done-checks.txt — make check (not judged on this host)")
})

// The runtime floor: one line when the git root's package.json is a JSON object with no `engines`
// field, and nothing otherwise. `engines` present counts even empty; a file that is no manifest
// (invalid JSON, a JSON array) says nothing about the runtime. Each row runs through the real hook
// binary, OpenCode 1's transform and OpenCode 2's context hook, against the line written out here.
test("the runtime floor line: hook, OpenCode 1 and OpenCode 2 agree, row by row", async () => {
  const LINE = "Runtime floor: package.json declares no engines — name the supported runtime before you "
    + "add a dependency or a language feature."
  const hook = (dir) => execFileSync(process.execPath, [path.resolve("bin/geneseed-hook.mjs"), "context"],
    { env: { ...process.env, GENESEED_ROOT: dir }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
  const v2 = async (dir) => {
    const hooks = {}
    await contextPlugin.setup({
      location: { directory: dir, project: { directory: dir } },
      session: { hook: async (name, cb) => { hooks[name] = cb }, get: async () => ({ title: "work" }) },
    })
    const ev = { sessionID: "s1", system: [], messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] }
    await hooks.context(ev)
    return ev.messages[0].content[0].text
  }
  const rows = [
    ["without engines", { "package.json": "{}" }, true],
    ["with engines", { "package.json": JSON.stringify({ engines: { node: ">=20" } }) }, false],
    ["with empty engines", { "package.json": JSON.stringify({ engines: {} }) }, false],
    ["no manifest", { "README.md": "# x\n" }, false],
    ["invalid JSON", { "package.json": "{ nope" }, false],
    ["a JSON array", { "package.json": "[]" }, false],
    ["JSON null", { "package.json": "null" }, false],
    ["a JSON number", { "package.json": "5" }, false],
  ]
  for (const [name, files, fires] of rows) {
    const dir = await gitRepo(`floor-${name.replaceAll(" ", "-")}`, files)
    for (const [host, text] of [["hook", hook(dir)], ["V1", await injected(dir)], ["V2", await v2(dir)]]) {
      assert.equal(text.split(/\r?\n/).includes(LINE), fires, `${host}: ${name}`)
    }
  }
})

test("inferred checks: the V1 reminder says advisory, and any accepted form clears it", async () => {
  const dir = await gitRepo("infer-remind", { "package.json": scripts({ test: "node --test" }) })
  const edit = tool("edit", { filePath: path.join(dir, "a.js") })
  const owed = await injected(dir, [user("u1"), edit, user("u2")])
  assert.match(owed, /Geneseed \(Verify Before Asserting\) — files were edited, and these checks \(advisory\) inferred from package\.json have not passed since the last edit: npm test \(never ran\)\./)
  for (const command of ["npm test", "npm run test", "npm t -- --watch=false"]) {
    const ran = await injected(dir, [user("u1"), edit, tool("bash", { command }, "completed", { exit: 0 }), user("u2")])
    assert.equal(ran.includes(MARK), false, command)
  }
})

test("groupPasses stays in parity with js/hosts/hooks-done.mjs (twin), refusals included", async () => {
  const src = await fs.readFile(path.join(process.cwd(), "adapters/opencode/plugins/geneseed-context.js"), "utf8")
  const fn = (name) => src.match(new RegExp(`function ${name}\\(command, [^\\n]*\\) \\{[\\s\\S]*?\\n\\}\\n`))?.[0]
  assert.ok(fn("runsUnpiped") && fn("runForm") && fn("normalizeRun") && fn("groupPasses"),
    "runsUnpiped, runForm, normalizeRun or groupPasses not found in geneseed-context.js")
  const twin = new Function(`${fn("runsUnpiped")}${fn("runForm")}${fn("normalizeRun")}${fn("groupPasses")}; return groupPasses`)()
  const dir = await gitRepo("infer-refuse", { "pom.xml": "", "build.gradle": "", "Cargo.toml": "" })
  const [mvn, gradle, cargo] = nodeInfer(dir).checks
  const rows = [
    [mvn, "mvn clean install", true], [mvn, "mvn clean install -DskipTests", false],
    [mvn, "./mvnw verify -Dmaven.test.skip=true", false], [mvn, "mvn install -DskipTests; mvn test", true],
    [gradle, "./gradlew build", true], [gradle, "./gradlew build -x test", false], [gradle, "gradle check -x=test", false],
    [cargo, "cargo test", true], [cargo, "cargo test --no-run", false],
  ]
  for (const [g, command, want] of rows) {
    assert.equal(nodeGroupPasses(command, g), want, `node: ${command}`)
    assert.equal(twin(command, g), want, `twin: ${command}`)
  }
  // The normalization (`normalizeRun`), one predicate for both: `/wt` is the project, `/other` is not.
  const SUITE = { label: "s", forms: ['node --test --test-concurrency=8 --test-reporter=tap "t/**"'] }
  const LINT = { label: "l", forms: ["npm run lint"] }
  const same = (d) => d === "/wt"
  const norm = [
    [LINT, "npm --prefix /wt run lint", true], [LINT, "npm --prefix=/wt run lint", true],
    [LINT, "npm --prefix /other run lint", false], [LINT, "npm --prefix /wt run lint:fix", false],
    [SUITE, 'node --test --test-reporter=tap "t/**"', true], [SUITE, 'node --test --test-concurrency=1 --test-reporter=tap "t/**"', true],
    [SUITE, 'node --test --test-reporter=tap "t/a"', false], [SUITE, 'node --test "t/**"', false],
  ]
  for (const [g, command, want] of norm) {
    assert.equal(nodeGroupPasses(command, g, same), want, `node: ${command}`)
    assert.equal(twin(command, g, same), want, `twin: ${command}`)
  }
  // And through the real transform: a skipped-tests run leaves the reminder standing.
  const edit = tool("edit", { filePath: path.join(dir, "a.java") })
  const skipped = await injected(dir, [user("u1"), edit, tool("bash", { command: "mvn install -DskipTests" }, "completed", { exit: 0 }), user("u2")])
  assert.match(skipped, /have not passed since the last edit: mvn test \(run with a flag that skips the tests\); gradle test \(never ran\); cargo test \(never ran\)\./)
})

// C3 on OpenCode: no turn end to report at, so a write is read before it runs and the next request
// carries one reminder. Rules and labels are the hook's: the block is a byte twin.
test("the test-weakening twin block is byte-identical to js/hosts/hooks-prims.mjs", async () => {
  const cut = (s) => {
    const b = s.indexOf("// ---- test-weakening twin: BEGIN"), e = s.indexOf("// ---- test-weakening twin: END")
    assert.ok(b >= 0 && e > b, "twin markers missing")
    return s.slice(b, e).replace(/^export /gm, "")
  }
  const hookSrc = await fs.readFile(path.join(process.cwd(), "js/hosts/hooks-prims.mjs"), "utf8")
  const src = await fs.readFile(path.join(process.cwd(), "adapters/opencode/plugins/geneseed-context.js"), "utf8")
  assert.equal(cut(src), cut(hookSrc), "the plugin's test-weakening block drifted from js/hosts/hooks-prims.mjs")
})

const WEAK = "Geneseed (Cure the Cause)"
const said = (messages) => messages.filter((m) => (m.parts ?? m.content ?? []).some((p) => String(p.text ?? "").includes(WEAK)))
  .map((m) => (m.parts ?? m.content)[0].text)

test("OpenCode 1: a weakened test is one reminder on the next request, in a repo with no checks", async () => {
  const dir = await gitRepo("weak-v1", { "tests/old.test.js": "it.skip('a')\n" })
  const hooks = await GeneseedContext({ client, directory: dir, worktree: dir })
  // The reminder is the last message of its request (the prefix rule, stated above
  // "message 0 is identical…"); `lastText` is what the latest request ended on.
  let lastText = ""
  const next = async () => {
    const output = { messages: [user("u1")] }
    await hooks["experimental.chat.messages.transform"]({}, output)
    lastText = String(output.messages.at(-1).parts[0].text)
    return said(output.messages)
  }
  const call = (tool, args) => hooks["tool.execute.before"]({ tool, sessionID: "s1" }, { args })
  // Each row: the tool call, then the file and labels the reminder names ("" when it stays silent).
  const rows = [
    ["edit", { filePath: path.join(dir, "tests", "a.test.js"), oldString: "it('a'", newString: "it.skip('a'" }, "tests/a.test.js (.skip added)"],
    ["edit", { filePath: path.join(dir, "src", "a.js"), oldString: "it('a'", newString: "it.skip('a'" }, ""],
    ["edit", { filePath: "tests/a.test.js", oldString: "expect(a).toBe(1)\n", newString: "" }, "tests/a.test.js (assertion removed)"],
    ["edit", { filePath: "tests/a.test.js", oldString: "expect(a).toBe(1)", newString: "expect(a).toBe(2)" }, ""],
    ["write", { filePath: path.join(dir, "tests", "old.test.js"), content: "it.skip('a')\nit('b')\n" }, ""],
    ["write", { filePath: path.join(dir, "tests", "old.test.js"), content: "it.skip('a')\nit.skip('b')\n" }, "tests/old.test.js (.skip added)"],
    ["apply_patch", { patchText: "*** Begin Patch\n*** Update File: tests/p.test.js\n-it('a')\n+xit('a')\n*** End Patch" }, "tests/p.test.js (xit added)"],
    ["apply_patch", { patchText: "*** Begin Patch\n*** Update File: src/p.js\n-it('a')\n+xit('a')\n*** End Patch" }, ""],
  ]
  for (const [tool, args, want] of rows) {
    await call(tool, args)
    const got = await next()
    assert.equal(got.length, want ? 1 : 0, `${tool} ${JSON.stringify(args)}`)
    if (want) assert.ok(lastText.includes(WEAK), "the reminder is not the last message")
    if (want) assert.ok(got[0].includes(want), got[0])
    assert.deepEqual(await next(), [], "said once")
  }
})

test("OpenCode 2: the same reminder through tool.hook and session.hook", async () => {
  const dir = await gitRepo("weak-v2", {})
  const hooks = { session: {}, tool: {} }
  const ctx = {
    location: { directory: dir, project: { directory: dir } },
    session: { hook: async (name, cb) => { hooks.session[name] = cb }, get: async () => ({ title: "work" }) },
    tool: { hook: async (name, cb) => { hooks.tool[name] = cb } },
  }
  await contextPlugin.setup(ctx)
  await hooks.tool["execute.before"]({ tool: "edit", sessionID: "s1", input: { filePath: "tests/a.test.js", oldString: "it(", newString: "it.skip(" } })
  const ev = () => ({ sessionID: "s1", system: [], messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] })
  const first = ev()
  await hooks.session.context(first)
  assert.equal(said(first.messages).length, 1)
  assert.ok(said(first.messages)[0].includes("tests/a.test.js (.skip added)"))
  // The same prefix rule on OpenCode 2: the block first, the reminder last.
  assert.equal(first.messages.length, 3)
  assert.ok(first.messages[0].content[0].text.startsWith("<!-- geneseed-context:"))
  assert.ok(first.messages[2].content[0].text.includes(WEAK), "the reminder is not the last message")
  const second = ev()
  await hooks.session.context(second)
  assert.deepEqual(said(second.messages), [], "said once")
  // A V2 callback that throws fails the agent step: a mangled event must pass in silence.
  await hooks.tool["execute.before"]({ tool: "write", sessionID: "s1", input: { filePath: 7, content: 7 } })
  await hooks.tool["execute.before"](null)
})

// Once per turn (review 2026-12, C2): the first request that owes the reminder carries it, as one
// `&&` command line; no later request of the same turn does, even with the proof still owed; a new
// prompt re-arms it.
test("the V1 transform reminds once per turn, with one command line", async () => {
  const hooks = await GeneseedContext({ client, directory: repo, worktree: repo })
  const send = async (messages) => {
    const output = { messages: [...messages] }
    await hooks["experimental.chat.messages.transform"]({}, output)
    return output.messages.map((m) => (m.parts ?? []).map((p) => String(p.text ?? "")).join("\n")).filter((t) => t.startsWith(MARK))
  }
  const edit = tool("edit", { filePath: path.join(repo, "a.js") })
  const ls = tool("bash", { command: "ls" }, "completed", { exit: 0 })
  const first = await send([user("u1"), edit])
  assert.deepEqual(first, [`${MARK} — files were edited, and these checks from .geneseed/done-checks.txt have not passed since `
    + "the last edit: npm run lint (never ran). Run them in one call, unpiped: `npm run lint`, before reporting the work done, or say "
    + "plainly that they were not run and why. This is the turn's one reminder."])
  assert.deepEqual(await send([user("u1"), edit, ls]), [], "a later request of the same turn")
  assert.deepEqual(await send([user("u1"), edit, ls, ls]), [], "and the next")
  assert.equal((await send([user("u1"), edit, ls, user("u2")])).length, 1, "a new prompt re-arms it")
  assert.deepEqual(await send([user("u1"), edit, ls, user("u2"), ls]), [], "once in that turn too")
})
