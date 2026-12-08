// LAW I'S CREDENTIAL PATTERN, WRITTEN OUT (review 2026-12, S4).
//
// `SECRET_RE` (js/hosts/hooks-prims.mjs) is the one pattern behind rule-gate's credential scan,
// the activity and learn redaction, and — through tests/twins.mjs — the OpenCode guard, learn and
// activity plugins. The rule these rows hold:
//   * it matches a credential by its vendor shape: a known prefix with a key-length tail (AWS,
//     GitHub `ghp_`/`gho_`/`ghs_`/`ghu_`/`github_pat_`, GitLab `glpat-`, Hugging Face `hf_`,
//     Anthropic, OpenAI, a short `sk-` key with a digit in it (LiteLLM virtual keys), Google,
//     npm, Stripe live and test, Slack tokens and webhook URLs, Azure `AccountKey=`), a JWT
//     (two `eyJ` segments), a `Bearer` token, a URL that carries a password, a private-key block;
//   * it never matches a placeholder (`<token>`, `${TOKEN}`, `user:pass@`), a short or all-letter
//     tail, a word that merely shares a prefix (`hf_hub_download`), or a URL with no password —
//     a gate that cries wolf gets allow-listed.
// The second half: rule-gate exempts only `.env`, `.env.local` and `.env.<mode>.local`, the files
// a secret may live in untracked. `.env.example` and `.env.production` are often committed, so they
// are scanned.
//
// Every sample is assembled from parts, so no file in the repository carries a whole token.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';

import { SECRET_RE } from '../../js/hosts/hooks-prims.mjs';
import { spawnHook } from '../helpers/hook_run.mjs';

const rep = (s, n) => s.repeat(n);
const ALNUM = 'a1B2c3D4e5F6g7H8i9J0';

// [label, text, matches]
const ROWS = [
  // ---- credentials: must match
  ['AWS access key', 'key=' + 'AKIA' + 'IOSFODNN7EXAMPLE', true],
  ['GitHub classic token', 'gh' + 'p_' + ALNUM + ALNUM, true],
  ['GitHub OAuth token', 'gh' + 'o_' + ALNUM + ALNUM, true],
  ['GitHub server token', 'gh' + 's_' + ALNUM + ALNUM, true],
  ['GitHub user token', 'gh' + 'u_' + ALNUM + ALNUM, true],
  ['GitLab personal token', 'gl' + 'pat-' + ALNUM + 'xy', true],
  ['Hugging Face token', 'h' + 'f_' + ALNUM + ALNUM, true],
  ['Stripe live key', 's' + 'k_live_' + ALNUM + 'abcd', true],
  ['Stripe test key', 's' + 'k_test_' + ALNUM + 'abcd', true],
  ['LiteLLM virtual key (22 url-safe characters)', 's' + 'k-' + 'Ab3dEfGhIjKlMnOp_rStUv', true],
  ['OpenAI project key', 's' + 'k-proj-' + ALNUM + ALNUM, true],
  ['JWT', 'ey' + 'JhbGciOiJIUzI1NiJ9' + '.ey' + 'JzdWIiOiIxMjM0NTYifQ' + '.c2lnbmF0dXJl', true],
  ['Bearer token in a header', 'Authorization: Bear' + 'er ' + ALNUM + 'Zz', true],
  ['Azure storage account key', 'DefaultEndpointsProtocol=https;Account' + 'Key=' + ALNUM + ALNUM + '+/==', true],
  ['Slack webhook URL', 'https://hooks.sl' + 'ack.com/services/T0' + '0000000/B00000000/' + rep('X', 24), true],
  ['URL carrying a password', 'postgres://app:' + 'Zq8vT1xRm' + '@db.example.com/main', true],
  ['private key block', '-----BEGIN ' + 'RSA PRIVATE KEY-----', true],
  // ---- look-alikes: must not match
  ['a GitHub prefix with a short tail', 'gh' + 'o_short', false],
  ['a Python API name', 'from huggingface_hub import h' + 'f_hub_download', false],
  ['a short sk- word', 'the s' + 'k-learn-intelex package', false],
  ['an all-letter sk- run', 's' + 'k-' + 'abcdefghijklmnopqrstuv', false],
  ['a hyphenated name', 'task-runner-configuration-value-x', false],
  ['a JWT header alone', 'ey' + 'JhbGciOiJIUzI1NiJ9', false],
  ['a Bearer placeholder', 'Authorization: Bear' + 'er <token>', false],
  ['a Bearer variable', 'Authorization: Bear' + 'er ${TOKEN}', false],
  ['Bearer in prose', 'Bear' + 'er tokens expire after an hour', false],
  ['an AccountKey placeholder', 'Account' + 'Key=<your-key>', false],
  ['a placeholder password in a URL', 'postgres://user:' + 'pass@localhost/db', false],
  ['a templated password in a URL', 'redis://app:' + '${REDIS_PASSWORD}@cache:6379', false],
  ['a URL with a user and no password', 'https://git' + '@github.com/org/repo', false],
  ['a URL with a port', 'http://localhost:8080/path', false],
  ['a Slack page that is not a webhook', 'https://api.sl' + 'ack.com/methods/chat.postMessage', false],
];

test('SECRET_RE matches each credential shape and none of its look-alikes', () => {
  assert.ok(ROWS.filter((r) => r[2]).length >= 17 && ROWS.filter((r) => !r[2]).length >= 15, 'the table lost rows');
  for (const [label, text, want] of ROWS) assert.equal(SECRET_RE.test(text), want, `${label}: ${text}`);
});

// [file name, scanned]: rule-gate asks on a credential written into a scanned file.
const DOTENV_ROWS = [
  ['.env', false],
  ['.env.local', false],
  ['.env.development.local', false],
  [path.join('app', '.env'), false],
  [path.join('app', '.env.test.local'), false],
  ['.env.example', true],
  ['.env.production', true],
  ['.env.local.example', true],
  ['.envrc', true],
  ['env.local', true],
];

test('rule-gate exempts only .env, .env.local and .env.<mode>.local', () => {
  const content = 'TOKEN=' + 'gh' + 'p_' + ALNUM + ALNUM + '\n';
  for (const [name, scanned] of DOTENV_ROWS) {
    const file = path.join(os.tmpdir(), 'geneseed-secret-pattern', name);
    const r = spawnHook(['rule-gate'], JSON.stringify({ tool_name: 'Write', tool_input: { file_path: file, content } }),
      { cwd: os.tmpdir() });
    assert.equal(r.status, 0, r.stderr);
    const asked = r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput?.permissionDecision === 'ask' : false;
    assert.equal(asked, scanned, `${name}: ${r.stdout}`);
  }
});
