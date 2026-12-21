// The OpenCode context plugin's [rules-sweep] line, the twin of the hook's (tests/unit/rule_budget.test.mjs):
// the same findings over the install's user-rules.md and the project root's, in the block's head.
//   node --test tests/plugins/rules_nudge.test.mjs
import { test, before, after } from "node:test"
import assert from "node:assert/strict"
import { promises as fs } from "node:fs"
import * as path from "node:path"
import { restoreProcessHome, sandboxProcessHome } from "../helpers/sandbox.mjs"

const PLUGIN = new URL("../../adapters/opencode/plugins/geneseed-context.js", import.meta.url).href
let home
// The visible delivery, so the compaction hook re-pushes the block a test can read.
process.env.GENESEED_CONTEXT_VISIBLE = "1"

before(() => { home = sandboxProcessHome() })
after(() => { delete process.env.GENESEED_HARNESS; delete process.env.GENESEED_CONTEXT_VISIBLE; restoreProcessHome() })

const rule = (id, title, body) => `## R${id} — ${title}\n(scope: global | source: user 2026-12-01 "x")\n${body}\n`

async function block(tag, harnessRules, repoRules) {
  const harness = path.join(home, `harness-${tag}`)
  const repo = path.join(home, `repo-${tag}`)
  await fs.mkdir(harness, { recursive: true })
  await fs.mkdir(repo, { recursive: true })
  await fs.writeFile(path.join(harness, "user-rules.md"), `# User rules\n\n${harnessRules}`)
  if (repoRules) await fs.writeFile(path.join(repo, "user-rules.md"), `# User rules\n\n${repoRules}`)
  process.env.GENESEED_HARNESS = harness
  const mod = await import(`${PLUGIN}?case=rules-${tag}`)
  const plugin = await mod.default.server({ directory: repo, client: {} })
  const output = { context: [] }
  await plugin["experimental.session.compacting"]({}, output)
  return output.context[0] ?? ""
}

test("the plugin's block carries the [rules-sweep] line only when a finding fires", async () => {
  const clean = await block("clean", rule(1, "Never push without green tests", "Never push a branch while the test suite is red."),
    rule(2, "Delete a merged branch", "When a pull request merges, delete its head branch."))
  assert.ok(clean.includes("R1 — Never push"), `the rules did not load — the absence below is vacuous:\n${clean}`)
  assert.equal(clean.includes("[rules-sweep]"), false, clean)
  // A project rule that repeats the install's: the case across layers the line is for.
  const twin = await block("twin", rule(1, "Never push without green tests", "Never push a branch while the test suite is red."),
    rule(1, "Never push with red tests", "Never push a branch while the test suite is red; wait."))
  assert.ok(twin.includes("[rules-sweep] R1 (user-rules.md) and R1 (user-rules.md) look alike: offer the user to "
    + "dispatch the rule-curator agent to sweep the user rules."), twin)
})
