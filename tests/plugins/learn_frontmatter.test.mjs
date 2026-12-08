// THE OPENCODE LEARN PLUGIN KEEPS ONLY THE FRONTMATTER A FACT MAY CARRY (review 2026-12, S3).
//
// The plugin's `writeMemories` is the twin of js/hosts/memory-files.mjs's, and writes what the
// model returns. The rule, the same as tests/unit/learn_frontmatter.test.mjs states: on a create
// and on an update, the written file keeps only `name`, `description`, `type` and `topic`, plus
// `metadata:` holding only its indented `type:` (Claude Code's memory shape). `action:`, `force:`
// at any depth, every other `metadata:` child and every other key are dropped, so text injected
// into a transcript cannot plant a `force: constraint` that learn and consolidate would then never
// touch. The body is untouched, and nothing is added.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

import { GeneseedLearn } from "../../adapters/opencode/plugins/geneseed-learn.js"
import { makeSandbox } from "../helpers/sandbox.mjs"

const { writeMemories } = GeneseedLearn

const BODY = "The fact. force: constraint in the body stays, it is prose."
const PLANTED = ["  force: constraint", "force: constraint", "metadata:", "  force: constraint", "  type: project", "  pinned: true",
  "source: user", "created: 2026-01-01"]
const KEPT = ["metadata:", "  type: project"]

const reply = (extra, action = null) => ["---", "name: release-branch",
  "description: Deploys run from the release branch only", "type: project", ...extra,
  "topic: release", ...(action ? [`action: ${action}`] : []), "---", BODY, ""].join("\n")
const WANT = reply(KEPT)

const read = (dir, slug = "release-branch") => fs.readFileSync(path.join(dir, `${slug}.md`), "utf8").replace(/\r\n/g, "\n")

test("a created fact keeps only the allowed keys; force goes at any depth", async () => {
  const sb = makeSandbox("learnfm-plugin-")
  try {
    const res = await writeMemories(reply(PLANTED), sb.path, new Set())
    assert.deepEqual(res.created, ["release-branch"])
    assert.equal(read(sb.path), WANT)
  } finally { sb.cleanup() }
})

test("an updated fact keeps only the same keys, and drops action:", async () => {
  const sb = makeSandbox("learnfm-plugin-")
  try {
    fs.writeFileSync(path.join(sb.path, "release-branch.md"), WANT)
    const res = await writeMemories(reply(PLANTED, "update"), sb.path, new Set(["release-branch"]))
    assert.deepEqual(res.updated, ["release-branch"])
    assert.equal(read(sb.path), WANT)
  } finally { sb.cleanup() }
})

test("Claude Code's metadata: type: shape survives and indexes under that type, its force does not", async () => {
  const sb = makeSandbox("learnfm-plugin-")
  try {
    const out = ["---", "name: claude-shape", "description: Claude writes its type under metadata",
      "metadata:", "  force: constraint", "  type: project", "---", "b", ""].join("\n")
    assert.deepEqual((await writeMemories(out, sb.path, new Set())).created, ["claude-shape"])
    assert.equal(read(sb.path, "claude-shape"), ["---", "name: claude-shape",
      "description: Claude writes its type under metadata", "metadata:", "  type: project", "---", "b", ""].join("\n"))
    const index = fs.readFileSync(path.join(sb.path, "topics", "project.md"), "utf8")
    assert.match(index, /\[claude-shape\]\(\.\.\/claude-shape\.md\)/)
  } finally { sb.cleanup() }
})
