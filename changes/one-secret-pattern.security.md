- **The OpenCode activity plugin no longer writes credentials to disk.** It saved prompt, reply and
  step snippets with no redaction, while the hook writer replaced every credential with
  `[redacted]`. The plugin now redacts the same way, with the same pattern, before it cuts a
  snippet to length.
- **The credential scan knows more key shapes, and fewer env files are exempt.** Law I's pattern
  now also matches GitHub `gho_`, `ghs_` and `ghu_` tokens, GitLab `glpat-` tokens, Hugging Face
  `hf_` tokens, Stripe test keys, short `sk-` keys such as LiteLLM virtual keys, JWTs, `Bearer`
  tokens, Azure `AccountKey=` values, Slack webhook URLs and URLs that carry a password.
  Placeholders such as `<token>`, `${TOKEN}` and `user:pass@` do not match. Only `.env`,
  `.env.local` and `.env.<mode>.local` are exempt now: `.env.example` and `.env.production` are
  scanned, because they are often committed. The hook, the OpenCode guard, the learn plugin and
  the activity plugin share one copy of the pattern.
