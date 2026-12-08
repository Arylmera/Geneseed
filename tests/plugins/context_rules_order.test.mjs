// The context plugin's session files under its byte caps (review B1), the hand twin of
// tests/unit/session_rules_order.test.mjs. Run from the Geneseed root:
//   node --test tests/plugins/context_rules_order.test.mjs
//
// WHY. A session file over GENESEED_EAGER_FILE_KB was demoted WHOLE to a "read on demand" line,
// and the repo root's user-rules.md, an eager doc, spent after every session file, so it was the
// first layer the 48 KB total demoted although it wins on conflict. Now a file over its room keeps
// its head, cut at a line break, with a line counting the lines cut and naming the file; and the
// rules layers spend from the project layer back, so the SHARED layer's tail is cut first.
//
// Each row writes a global install (`.geneseed-emit` says `opencode-global`, so the tier is read),
// the tier's rules, the install's rules and the repo root's rules, sets the two caps (read at
// import, so each row imports the plugin afresh), and renders the block. In words:
//   - the layers print in the order shared, host, project;
//   - `whole` names the layers printed in full;
//   - `cutAt` names the one layer whose tail is cut: it keeps its first line, loses its last, and
//     ends on `[context] truncated (session budget) — <n> more lines — read <file> on demand`,
//     where n is the count of lines that file lost;
//   - `left` names the layers printed not at all, each named by a `not injected` line.
import { test, before, after } from "node:test"
import assert from "node:assert/strict"
import { promises as fs } from "node:fs"
import * as path from "node:path"
import { makeSandbox } from "../helpers/sandbox.mjs"

const PLUGIN = new URL("../../adapters/opencode/plugins/geneseed-context.js", import.meta.url).href

let tmp
before(() => { tmp = makeSandbox("gsrules-").path })
after(async () => { await fs.rm(tmp, { recursive: true, force: true }) })

/** `n` distinct lines of 64 bytes, tagged so a line names its layer and position. */
const body = (tag, n) => Array.from({ length: n }, (_, i) => `- ${tag} rule ${String(i + 1).padStart(3, "0")}: keep this line, it is a standing rule.`.padEnd(64, ".")).join("\n")
const lines = (text) => text.split("\n")

const ROWS = [
  { name: "three layers over a 4 KB total: project and host whole, the shared tail cut",
    caps: { file: 16, total: 4 }, shared: body("SHARED", 200), host: body("HOST", 20), project: body("PROJECT", 30),
    whole: ["host", "project"], cutAt: "shared", left: [] },
  { name: "the project layer alone over a 2 KB total keeps its head, the others are left out",
    caps: { file: 16, total: 2 }, shared: body("SHARED", 5), host: body("HOST", 5), project: body("PROJECT", 60),
    whole: [], cutAt: "project", left: ["shared", "host"] },
  { name: "a layer over the 1 KB per-file cap keeps its head instead of being demoted whole",
    caps: { file: 1, total: 48 }, shared: body("SHARED", 5), host: body("HOST", 40), project: body("PROJECT", 5),
    whole: ["shared", "project"], cutAt: "host", left: [] },
  // No cap variable set (`caps: null`): the plugin's own defaults, 16 KB a file and 48 KB in all.
  // A 300-line host layer is 19.5 KB, over the 16 KB a file, and was demoted whole before #738.
  { name: "at the default caps, a 19.5 KB layer keeps its head instead of being demoted whole",
    caps: null, shared: body("SHARED", 5), host: body("HOST", 300), project: body("PROJECT", 5),
    whole: ["shared", "project"], cutAt: "host", left: [] },
]

async function block(name, row) {
  const dir = path.join(tmp, name)
  const h = path.join(dir, "harness")
  const xdg = path.join(dir, "xdg")
  const repo = path.join(dir, "repo")
  const put = async (file, text) => {
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, text)
  }
  await put(path.join(h, "AGENT.md"), "# harness\n")
  await put(path.join(h, ".geneseed-emit"), "opencode-global\n")
  await put(path.join(xdg, "geneseed", "user-rules.md"), `${row.shared}\n`)
  await put(path.join(h, "user-rules.md"), `${row.host}\n`)
  await put(path.join(repo, "user-rules.md"), `${row.project}\n`)
  await put(path.join(repo, "docs", "guide.md"), "# Guide\n")
  const env = {
    GENESEED_HARNESS: h, XDG_CONFIG_HOME: xdg, GENESEED_WIKI: undefined,
    GENESEED_EAGER_FILE_KB: row.caps ? String(row.caps.file) : undefined,
    GENESEED_EAGER_TOTAL_KB: row.caps ? String(row.caps.total) : undefined,
  }
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]))
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  try {
    const mod = await import(`${PLUGIN}?case=rules-${name}`)
    const plugin = await mod.default.server({
      directory: repo,
      client: { session: { get: async () => ({ data: { title: "s" } }), messages: async () => [], prompt: async () => {} } },
    })
    const output = { messages: [{ info: { id: "u1", role: "user", sessionID: "s1", time: { created: 2 } }, parts: [{ id: "p1", type: "text", text: "hi" }] }] }
    await plugin["experimental.chat.messages.transform"]({}, output)
    return { text: output.messages[0].parts[0].text, files: {
      shared: path.join(xdg, "geneseed", "user-rules.md"), host: path.join(h, "user-rules.md"), project: path.join(repo, "user-rules.md") } }
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  }
}

for (const [i, row] of ROWS.entries()) {
  test(`session rules, byte caps: ${row.name}`, async () => {
    const { text, files } = await block(`row${i}`, row)
    const layers = {
      shared: { head: "----- user-rules.md (shared) -----", text: row.shared },
      host: { head: "----- user-rules.md (host: opencode) -----", text: row.host },
      project: { head: "----- user-rules.md -----", text: row.project },
    }
    for (const name of row.whole) {
      assert.ok(text.includes(`${layers[name].head}\n${layers[name].text}\n\n`), `${name} is not whole:\n${text}`)
    }
    const cut = layers[row.cutAt]
    const start = text.indexOf(`${cut.head}\n`)
    assert.ok(start >= 0, `${row.cutAt} is not printed:\n${text}`)
    const printed = lines(text.slice(start + cut.head.length + 1).split("\n\n")[0])
    const kept = printed.slice(0, -1)
    assert.deepEqual(kept, lines(cut.text).slice(0, kept.length), `${row.cutAt} did not keep its head`)
    assert.ok(kept.length >= 1 && kept.length < lines(cut.text).length, `${row.cutAt} kept ${kept.length} lines`)
    const n = lines(cut.text).length - kept.length
    assert.equal(printed.at(-1), `[context] truncated (session budget) — ${n} more lines — read ${files[row.cutAt]} on demand`)
    for (const name of row.left) {
      assert.ok(!text.includes(layers[name].head + "\n- "), `${name} was printed`)
      assert.ok(text.includes(`[context] user-rules.md not injected (session budget) — read ${files[name]} on demand`), `${name} is not named:\n${text}`)
    }
    const order = ["shared", "host", "project"].map((name) => text.indexOf(`${layers[name].head}\n`))
    assert.deepEqual(order, [...order].sort((a, b) => a - b), "the layers print out of order")
    // The project file is a rules layer now, never an eager doc or a demoted line as well.
    assert.ok(!/demoted: user-rules\.md/.test(text), text)
  })
}
