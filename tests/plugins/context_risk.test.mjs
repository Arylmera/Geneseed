// Direct mode's re-score on OpenCode (`noteRisk`, adapters/opencode/plugins/geneseed-context.js), the
// hand twin of js/hosts/risk-card.mjs's `riskGate`: judged at the turn's end (V1 `session.idle`),
// said once on the next request as the LAST message, and never again for the same card. The verdict
// itself is a byte-identical twin (tests/twins.mjs), tabled in tests/unit/risk_card.test.mjs.
//
// A session is judged on the card it wrote and the files it wrote, through `tool.execute.before`
// (`noteTouch`): other sessions' cards and files in the same tree are not its change.
import { test, before, after } from "node:test"
import assert from "node:assert/strict"
import { promises as fs } from "node:fs"
import { execFileSync } from "node:child_process"
import * as path from "node:path"
import { makeSandbox } from "../helpers/sandbox.mjs"
import { GeneseedContext } from "../../adapters/opencode/plugins/geneseed-context.js"

let tmp
const MARK = "Geneseed (direct mode risk)"

before(async () => {
  tmp = makeSandbox("gsrisk-").path
  await fs.writeFile(path.join(tmp, "geneseed-wiki.jsonc"), `{ "wikis": [] }`)
  process.env.GENESEED_WIKI = path.join(tmp, "geneseed-wiki.jsonc")
})

after(async () => {
  delete process.env.GENESEED_WIKI
  await fs.rm(tmp, { recursive: true, force: true })
})

const client = { session: { get: async () => ({ data: { title: "user session" } }), messages: async () => [] } }
const user = (id, sid) => ({ info: { id, role: "user", sessionID: sid }, parts: [{ type: "text", text: "go" }] })

let n = 0
/** A fresh committed repo with `src/a.js`, and the plugin over it. */
async function setup() {
  n += 1
  const repo = path.join(tmp, `repo${n}`)
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" })
  await fs.mkdir(path.join(repo, "src"), { recursive: true })
  git("init", "-q")
  git("config", "user.email", "t@example.invalid")
  git("config", "user.name", "t")
  await fs.writeFile(path.join(repo, "src", "a.js"), "a\n")
  git("add", ".")
  // A message of its own: two repos built in one second would share a base sha, so a card text, and
  // the plugin's once-per-card memory (module-wide, keyed by session) would take the second as seen.
  git("commit", "-qm", `base ${n}`)
  const base = git("rev-parse", "HEAD").trim()
  const hooks = await GeneseedContext({ client, directory: repo, worktree: repo })
  // A session's write: the tool hook first, as OpenCode runs it, then the file.
  const touch = async (rel, text, sid = "s1") => {
    await hooks["tool.execute.before"]({ tool: "write", sessionID: sid, callID: `c${rel}` },
      { args: { filePath: path.join(repo, rel), content: text } })
    await fs.mkdir(path.dirname(path.join(repo, rel)), { recursive: true })
    await fs.writeFile(path.join(repo, rel), text)
  }
  const writeCard = (card, sid = "s1") => touch(".geneseed/risk-card.json", JSON.stringify({ base, ...card }), sid)
  // Another agent's change: no tool hook of this process saw it.
  const write = (rel, text) => fs.writeFile(path.join(repo, rel), text)
  const request = async (sid = "s1") => {
    const output = { messages: [user("u1", sid)] }
    await hooks["experimental.chat.messages.transform"]({}, output)
    return output.messages
  }
  const idle = (sid = "s1") => hooks.event({ event: { type: "session.idle", properties: { sessionID: sid } } })
  return { repo, hooks, touch, writeCard, write, request, idle }
}
const said = (msgs) => msgs.some((m) => (m.parts ?? []).some((p) => String(p.text ?? "").startsWith(MARK)))

test("OpenCode V1: a diff outside the card's write set is said once, on the next request", async () => {
  const r = await setup()
  await r.writeCard({ actions: ["logic"], writeSet: ["src/a.js"] })
  await r.touch("src/a.js", "b\n")
  await r.idle()
  assert.equal(said(await r.request()), false, "a change inside what it declared says nothing")

  await r.touch("src/new.js", "x\n")
  await r.idle()
  const msgs = await r.request()
  assert.equal(said(msgs), true)
  assert.match(msgs.at(-1).parts[0].text, /outside the write set: src\/new\.js/, "the reminder is the last message")
  assert.equal(said(await r.request()), false, "said once")
  await r.idle()
  assert.equal(said(await r.request()), false, "the same card never again")
})

test("OpenCode V1: another session's card and other agents' files are not this session's change", async () => {
  const r = await setup()
  await r.writeCard({ actions: ["logic"], writeSet: ["src/a.js"] }, "s2")
  await r.touch("src/new.js", "x\n", "s2")
  await r.idle("s1")
  assert.equal(said(await r.request("s1")), false, "s1 wrote nothing: s2's card is not its own")
  // Control: the card's writer is judged by it.
  await r.idle("s2")
  assert.equal(said(await r.request("s2")), true)

  const q = await setup()
  await q.writeCard({ actions: ["logic"], writeSet: ["src/a.js"] })
  await q.touch("src/a.js", "b\n")
  await q.write("src/other.js", "o\n")
  await q.idle()
  assert.equal(said(await q.request()), false, "another agent's new file is not this change")
  // A later card by s2 makes it no longer s1's, even one that would block s1's change.
  await q.touch("src/new.js", "x\n")
  await q.writeCard({ actions: ["logic"], writeSet: ["src/a.js"], preset: "balanced" }, "s2")
  await q.idle()
  assert.equal(said(await q.request()), false, "the card on disk is s2's now")
})

test("OpenCode V1: a file another agent had changed before this session wrote it is said", async () => {
  const r = await setup()
  await r.writeCard({ actions: ["logic"], writeSet: ["src/a.js"] })
  await r.write("src/a.js", "other agent\n")
  await r.touch("src/a.js", "mine\n")
  await r.idle()
  const msgs = await r.request()
  assert.match(msgs.at(-1).parts[0].text, /another agent had changed before this session wrote it: src\/a\.js/)
  const g = await fs.readFile(path.join(r.repo, ".geneseed", ".gitignore"), "utf8")
  assert.ok(g.startsWith("/*\n"), "the card's .geneseed/ got its personal .gitignore")
})

// The session's start (review 2026-12, C1/Q20), the twin of the Claude hook's transcript read: the
// `time.created` of `session.created`. A changed file is shared only when its content dates from
// before that start; one changed after it is the session's own shell work. A session already
// running when the plugin loaded has no start here: the content alone decides, as before.
// Each case pins the mtime by hand, and each uses its own session id (the plugin's maps are
// module-wide).
const START = Date.parse("2026-12-08T10:00:00.000Z")
const created = (r, sid, info = { id: sid, time: { created: START } }) =>
  r.hooks.event({ event: { type: "session.created", properties: { info } } })
const mtime = (r, rel, ms) => fs.utimes(path.join(r.repo, rel), ms / 1000, ms / 1000)

test("OpenCode V1: a file the session changed after it started is not shared; one changed before is", async () => {
  // Each row: what it shows, the session id, whether session.created was seen, the file's mtime, said?
  const rows = [
    ["changed after the start: the session's own shell", "zs-after", true, START + 1000, false],
    ["changed before the start: another agent's", "zs-before", true, START - 1000, true],
    ["no session.created in this process: no start, the content decides", "zs-none", false, START + 1000, true],
  ]
  for (const [what, sid, seen, at, want] of rows) {
    const r = await setup()
    if (seen) await created(r, sid)
    await r.writeCard({ actions: ["logic"], writeSet: ["src/a.js"] }, sid)
    await r.write("src/a.js", "changed\n")
    await mtime(r, "src/a.js", at)
    await r.touch("src/a.js", "mine\n", sid)
    await r.idle(sid)
    const msgs = await r.request(sid)
    assert.equal(said(msgs), want, what)
    if (want) assert.match(msgs.at(-1).parts[0].text, /another agent had changed before this session wrote it: src\/a\.js/, what)
  }
})

test("OpenCode V1: an apply_patch write is this session's too", async () => {
  const r = await setup()
  await r.writeCard({ actions: ["logic"], writeSet: ["src/a.js"] })
  // gpt-5 models edit through `apply_patch`, whose only argument is the patch text.
  await r.hooks["tool.execute.before"]({ tool: "apply_patch", sessionID: "s1", callID: "p1" },
    { args: { patchText: "*** Begin Patch\n*** Add File: src/new.js\n+x\n*** End Patch\n" } })
  await r.write("src/new.js", "x\n")
  await r.idle()
  assert.match((await r.request()).at(-1).parts[0].text, /outside the write set: src\/new\.js/)
})

// A repo's own `core.fsmonitor` names a program that `git diff` and `git ls-files` run; the re-score
// reads a repo it does not trust, so it switches fsmonitor off, as js/hosts/loss.mjs does (review
// 2026-12, S10). The control proves the fixture fires: plain git runs the script.
test("OpenCode V1: a repo-configured fsmonitor program never runs", async () => {
  const r = await setup()
  const marker = path.join(tmp, `fsmonitor-ran-${n}`)
  const script = path.join(tmp, `fsmonitor-${n}.sh`)
  await fs.writeFile(script, `#!/bin/sh\necho ran >> "${marker.replaceAll("\\", "/")}"\n`, { mode: 0o755 })
  execFileSync("git", ["-C", r.repo, "config", "core.fsmonitor", script.replaceAll("\\", "/")])
  await r.writeCard({ actions: ["logic"], writeSet: ["src/a.js"] })
  await r.touch("src/new.js", "x\n")
  execFileSync("git", ["-C", r.repo, "diff", "--numstat", "HEAD", "--"], { stdio: "ignore" })
  assert.equal(await fs.stat(marker).then(() => true, () => false), true, "control: plain git runs the repo's fsmonitor")
  await fs.rm(marker)
  await r.idle()
  assert.match((await r.request()).at(-1).parts[0].text, /outside the write set: src\/new\.js/, "the re-score reached its diff")
  assert.equal(await fs.stat(marker).then(() => true, () => false), false, "the plugin ran the repo's fsmonitor program")
})

// With no card (review 2026-12, C1), the turn's end scores the files this session wrote against
// HEAD, as js/hosts/risk-card.mjs's `diffGate` does: only more than 20 deleted lines, or a file
// another agent changed first, speaks. Once per base and kind of reason; Direct mode only.
const lines = (k) => Array.from({ length: k }, (_, i) => `l${i}`).join("\n") + "\n"
async function bigRepo() {
  const r = await setup()
  await r.write("src/big.js", lines(40))
  execFileSync("git", ["-C", r.repo, "add", "-A"])
  execFileSync("git", ["-C", r.repo, "-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "-qm", `big ${n}`])
  return r
}

test("OpenCode V1, no card: this session's deletions are said once per base and kind", async () => {
  const r = await bigRepo()
  await r.touch("src/a.js", "b\n")
  await r.idle()
  assert.equal(said(await r.request()), false, "a one-line change says nothing")
  await r.touch("src/big.js", lines(10))
  await r.idle()
  assert.match((await r.request()).at(-1).parts[0].text,
    /^Geneseed \(direct mode risk\) — this session's uncommitted change since [0-9a-f]{40} scores 0\.8, blocking under the balanced preset: 31 lines deleted\. Stop and get the user's approval before you go on\.$/)
  await r.touch("src/big.js", lines(3))
  await r.idle()
  assert.equal(said(await r.request()), false, "more deleted lines is the same ask")

  const q = await bigRepo()
  await q.write("src/big.js", "")
  await q.touch("src/a.js", "b\n")
  await q.idle()
  assert.equal(said(await q.request()), false, "another agent's deletions are not this change")
})

test("OpenCode V1, no card: a Foreman install is not judged", async () => {
  const harness = path.join(tmp, `harness-${n}`)
  await fs.mkdir(harness, { recursive: true })
  await fs.writeFile(path.join(harness, "AGENT.md"), "## Mode\n\n**Foreman** — the mode.\n")
  process.env.GENESEED_HARNESS = harness
  try {
    const r = await bigRepo()
    await r.touch("src/big.js", "")
    await r.idle()
    assert.equal(said(await r.request()), false)
    // Control: the same change under a Direct install is said.
    await fs.writeFile(path.join(harness, "AGENT.md"), "## Mode\n\n**Direct** — the mode.\n")
    const q = await bigRepo()
    await q.touch("src/big.js", "")
    await q.idle()
    assert.match((await q.request()).at(-1).parts[0].text, /40 lines deleted/)
  } finally { delete process.env.GENESEED_HARNESS }
})

// `riskModeAndPreset` is a hand copy of js/hosts/installs.mjs's `modeOfDir` and `trustOfDir`, as
// they read an OpenCode install. Each row is a harness layout. The original, read at test time,
// decides what the turn's end must say about a 40-line deletion (0.8): nothing under Foreman or
// under aggressive (blocking only above 0.8), otherwise a block under the preset read, else balanced.
test("OpenCode, no card: the mode and preset are read as modeOfDir and trustOfDir read them", async () => {
  const { modeOfDir, trustOfDir } = await import("../../js/hosts/installs.mjs")
  const lead = (l) => `## Mode\n\n**${l}** — the mode.\n`
  const trust = (l) => `# loop\n\nDefault trust preset: **${l}**\n`
  const LAYOUTS = [
    {},
    { "AGENT.md": lead("Foreman") },
    { "AGENT.md": `${lead("Foreman")}${lead("Direct")}` },
    { "AGENT.md": "# no mode here\n", "CLAUDE.md": lead("Foreman") },
    { "AGENT.md": lead("Direct"), "skills/loop/SKILL.md": trust("Aggressive") },
    { "AGENT.md": lead("Direct"), "skills/loop/SKILL.md": "# loop\n", "skills/loop.md": trust("Prudent") },
    { "AGENT.md": lead("Direct"), ".opencode/skills/loop.md": trust("Prudent") },
    { "AGENT.md": lead("Direct"), ".claude/skills/loop.md": trust("Prudent") },
    { "AGENT.md": `${lead("Direct")}Trust preset: prudent\n` },
    { "AGENT.md": `${lead("Direct")}Trust preset: prudent\n`, "skills/loop.md": trust("Aggressive") },
  ]
  const seen = new Set()
  try {
    for (const [i, files] of LAYOUTS.entries()) {
      const harness = path.join(tmp, `parity-${n}-${i}`)
      await fs.mkdir(harness, { recursive: true })
      for (const [rel, text] of Object.entries(files)) {
        await fs.mkdir(path.dirname(path.join(harness, rel)), { recursive: true })
        await fs.writeFile(path.join(harness, rel), text)
      }
      process.env.GENESEED_HARNESS = harness
      const mode = modeOfDir(harness, "opencode")
      const preset = trustOfDir(harness, "opencode") ?? "balanced"
      const want = mode === "foreman" || preset === "aggressive" ? null : `blocking under the ${preset} preset: 40 lines deleted`
      seen.add(want === null ? `${mode}/${preset}` : preset)
      const r = await bigRepo()
      await r.touch("src/big.js", "")
      await r.idle()
      const last = (await r.request()).at(-1).parts[0].text
      const what = JSON.stringify(Object.keys(files))
      if (want === null) assert.ok(!last.startsWith(MARK), `${what}: nothing said, got ${last}`)
      else assert.ok(last.startsWith(MARK) && last.includes(want), `${what}: ${want}, got ${last}`)
    }
  } finally { delete process.env.GENESEED_HARNESS }
  // The table reaches every outcome, so no row agrees vacuously.
  assert.deepEqual([...seen].sort(), ["balanced", "direct/aggressive", "foreman/balanced", "prudent"])
})
