// SOURCE ONLY — never loaded, never installed. An OpenCode plugin is one self-contained file (V2
// loads every `.js` in `plugins/` as a plugin, which is why this folder is not under it), so each
// declaration below is COPIED, byte for byte with its `export ` dropped, into every plugin that
// needs it: `node tests/twins.mjs --write` writes the copies, `--check` and
// tests/plugins/helper_parity.test.mjs fail on one that drifted. Edit here, never in a plugin.
// The imports exist for the linter: a copy uses its plugin's own.
//
// Parsers of text a plugin reads: a JSONC manifest, an `apply_patch` call's markers.

// The wiki manifest is JSONC (the seeded stub carries a commented example): strip // and
// /* */ comments plus trailing commas before parsing — string-aware, so quoted
// "https://…" or "C:/…" values are untouched. Kept in sync with the context plugin's
// copy (plugins stay self-contained, like the other shared helpers).
export function stripJsonc(text) {
  let out = "", inStr = false, esc = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inStr) {
      out += c
      if (esc) esc = false
      else if (c === "\\") esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') { inStr = true; out += c; continue }
    if (c === "/" && text[i + 1] === "/") { while (i < text.length && text[i] !== "\n") i++; out += "\n"; continue }
    if (c === "/" && text[i + 1] === "*") { i += 2; while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++; i++; continue }
    out += c
  }
  let res = ""
  inStr = false; esc = false
  for (let i = 0; i < out.length; i++) {
    const c = out[i]
    if (inStr) {
      res += c
      if (esc) esc = false
      else if (c === "\\") esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') { inStr = true; res += c; continue }
    if (c === ",") {
      let j = i + 1
      while (j < out.length && /\s/.test(out[j])) j++
      if (out[j] === "]" || out[j] === "}") continue
    }
    res += c
  }
  return res
}

// The one marker parser both lists derive from. `from` is the pre-move path of an
// `Update File` followed by `Move to` (empty otherwise); `path` is where the file lands.
// Unfiltered: an empty marker path is dropped by each caller on its own terms.
export function patchSections(patchText) {
  const out = []
  let current = null
  const flush = () => { if (current) out.push(current) }
  const lines = String(patchText).split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    let m = /^\*\*\* (?:Add|Delete) File:\s*(.+)$/.exec(line)
    if (m) { flush(); current = { from: "", path: m[1].trim(), added: [] }; continue }
    m = /^\*\*\* Update File:\s*(.+)$/.exec(line)
    if (m) {
      flush()
      let from = "", p = m[1].trim()
      const mv = /^\*\*\* Move to:\s*(.+)$/.exec(lines[i + 1] || "")
      if (mv) { from = p; p = mv[1].trim(); i++ }
      current = { from, path: p, added: [] }
      continue
    }
    if (current && line.startsWith("+") && !line.startsWith("+++")) current.added.push(line.slice(1))
  }
  flush()
  return out
}
