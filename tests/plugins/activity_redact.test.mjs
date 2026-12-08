// THE ACTIVITY PLUGIN REDACTS WHAT IT WRITES (review 2026-12, OC1).
//
// `geneseed-activity.js` writes prompt, reply and step snippets to disk through `snip`. The hook
// writer (js/hosts/activity.mjs) replaces every match of Law I's credential pattern with
// `[redacted]` before it cuts a snippet to length; the plugin did not redact at all. The rule these
// rows hold: a credential never reaches a snippet, whole or cut, and text without one is only
// folded to one line and cut. The pattern itself is the hook's, copied by tests/twins.mjs, so
// this file proves the plugin USES it; tests/unit/secret_pattern.test.mjs proves what it matches.
import { test } from "node:test"
import assert from "node:assert/strict"

import { GeneseedActivity } from "../../adapters/opencode/plugins/geneseed-activity.js"

const { snip } = GeneseedActivity

test("a credential in a snippet becomes [redacted]; plain text is only folded and cut", () => {
  // [input, cap, expected snippet]
  const rows = [
    ["key AKIAIOSFODNN7EXAMPLE here", 160, "key [redacted] here"],
    ["token\n  ghp_" + "a".repeat(36) + "\nend", 160, "token [redacted] end"],
    ["-----BEGIN RSA PRIVATE KEY-----\nMIIE", 160, "[redacted] MIIE"],
    ["no secret,\n\tjust   words", 160, "no secret, just words"],
    ["x".repeat(200), 10, "x".repeat(10)],
  ]
  for (const [input, cap, want] of rows) assert.equal(snip(input, cap), want, JSON.stringify(input))
})

test("a credential the cut lands in is redacted whole, not cut to a fragment", () => {
  // The key starts 5 characters before the cap: cut first, `sk-ant-xxxx…` would survive in part.
  const key = "sk-ant-" + "b".repeat(30)
  const got = snip("y".repeat(154) + " " + key, 160)
  assert.equal(got, "y".repeat(154) + " [reda")
  assert.ok(!got.includes("sk-ant"), got)
})
