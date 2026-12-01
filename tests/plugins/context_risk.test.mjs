// Direct mode's re-score on OpenCode (`noteRisk`, adapters/opencode/plugins/geneseed-context.js), the
// hand twin of js/hosts/risk-card.mjs's `riskGate`: judged at the turn's end (V1 `session.idle`),
// said once on the next request as the LAST message, and never again for the same card. The verdict
// itself is a byte-identical twin (tests/twins.mjs), tabled in tests/unit/risk_card.test.mjs.
import { test, before, after } from "node:test"
import assert from "node:assert/strict"
import { promises as fs } from "node:fs"
import { execFileSync } from "node:child_process"
import * as path from "node:path"
import { makeSandbox } from "../helpers/sandbox.mjs"
import { GeneseedContext } from "../../adapters/opencode/plugins/geneseed-context.js"

let tmp, repo, base
const MARK = "Geneseed (direct mode risk)"
const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" })

before(async () => {
  tmp = makeSandbox("gsrisk-").path
  repo = path.join(tmp, "repo")
  await fs.mkdir(path.join(repo, "src"), { recursive: true })
  git("init", "-q")
  git("config", "user.email", "t@example.invalid")
  git("config", "user.name", "t")
  await fs.writeFile(path.join(repo, "src", "a.js"), "a\n")
  git("add", ".")
  git("commit", "-qm", "base")
  base = git("rev-parse", "HEAD").trim()
  await fs.writeFile(path.join(tmp, "geneseed-wiki.jsonc"), `{ "wikis": [] }`)
  process.env.GENESEED_WIKI = path.join(tmp, "geneseed-wiki.jsonc")
})

after(async () => {
  delete process.env.GENESEED_WIKI
  await fs.rm(tmp, { recursive: true, force: true })
})

const client = { session: { get: async () => ({ data: { title: "user session" } }), messages: async () => [] } }
const user = (id) => ({ info: { id, role: "user", sessionID: "s1" }, parts: [{ type: "text", text: "go" }] })

test("OpenCode V1: a diff outside the card's write set is said once, on the next request", async () => {
  await fs.mkdir(path.join(repo, ".geneseed"), { recursive: true })
  await fs.writeFile(path.join(repo, ".geneseed", "risk-card.json"),
    JSON.stringify({ actions: ["logic"], writeSet: ["src/a.js"], base }))
  await fs.writeFile(path.join(repo, "src", "a.js"), "b\n")
  const hooks = await GeneseedContext({ client, directory: repo, worktree: repo })
  const request = async () => {
    const output = { messages: [user("u1")] }
    await hooks["experimental.chat.messages.transform"]({}, output)
    return output.messages
  }
  const idle = () => hooks.event({ event: { type: "session.idle", properties: { sessionID: "s1" } } })
  const said = (msgs) => msgs.some((m) => (m.parts ?? []).some((p) => String(p.text ?? "").startsWith(MARK)))

  await idle()
  assert.equal(said(await request()), false, "a change inside what it declared says nothing")

  await fs.writeFile(path.join(repo, "src", "new.js"), "x\n")
  await idle()
  const msgs = await request()
  assert.equal(said(msgs), true)
  assert.match(msgs.at(-1).parts[0].text, /outside the write set: src\/new\.js/, "the reminder is the last message")
  assert.equal(said(await request()), false, "said once")
  await idle()
  assert.equal(said(await request()), false, "the same card never again")
})
