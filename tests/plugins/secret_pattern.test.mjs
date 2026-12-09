// THE GUARD'S CREDENTIAL SCAN, BY FILE NAME AND BY SHAPE (review 2026-12, S4).
//
// The OpenCode guard blocks a write whose content matches Law I's pattern, except into the env
// files a secret may live in untracked: `.env`, `.env.local` and `.env.<mode>.local`, the names
// js/hosts/hooks-rule.mjs's DOTENV_RE exempts. `.env.example` and `.env.production` are often committed,
// so they are scanned. The pattern is the hook's (tests/twins.mjs copies it), so a shape the hook
// matches — here a GitLab token, new in S4 — is blocked by the guard too.
//
// Each token is assembled from parts, so no file in the repository carries a whole one.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import * as path from "node:path"

import { GeneseedGuard } from "../../adapters/opencode/plugins/geneseed-guard.js"
import { makeSandbox } from "../helpers/sandbox.mjs"

const sb = makeSandbox("gssecret-")
after(() => sb.cleanup())
const hook = (await GeneseedGuard())["tool.execute.before"]

async function blocked(tool, args) {
  try {
    await hook({ tool, args }, {})
    return false
  } catch (err) {
    if (String(err?.message || "").startsWith("[geneseed-guard]")) return true
    throw err
  }
}

const TOKEN = "gl" + "pat-" + "a1B2c3D4e5F6g7H8i9J0xy"

// [file name, blocked]
const ROWS = [
  [".env", false],
  [".env.local", false],
  [".env.development.local", false],
  [path.join("app", ".env"), false],
  [".env.example", true],
  [".env.production", true],
  [".env.local.example", true],
  ["config.js", true],
]

test("a credential is blocked everywhere but .env, .env.local and .env.<mode>.local", async () => {
  for (const [name, want] of ROWS) {
    const filePath = path.join(sb.path, name)
    assert.equal(await blocked("write", { filePath, content: `TOKEN=${TOKEN}\n` }), want, name)
  }
  // Control: the same files with no credential in them are never blocked.
  for (const [name] of ROWS) {
    assert.equal(await blocked("write", { filePath: path.join(sb.path, name), content: "TOKEN=\n" }), false, name)
  }
})
