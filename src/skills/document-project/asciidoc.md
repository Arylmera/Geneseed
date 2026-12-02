# {{SKILL}}: document-project — AsciiDoc mode

When step 2 picks AsciiDoc, every doc page this skill writes is AsciiDoc; `AGENTS.md` and
the other agent-runtime files stay Markdown.
- **Page names:** `.adoc` for every page — `PRD.adoc`, `DESIGN.adoc`, `architecture.adoc`,
  `index.adoc`. A `README.adoc` is fine: GitHub shows it as the repo homepage.
- **Typed header, not frontmatter:** the page title (`= Title`) followed by attributes —
  `:geneseed-type: prd`, `:geneseed-mirrors-commit: <sha>`, `:geneseed-generated: <date>`.
  `index.adoc` carries none.
- **Fences:** `// geneseed:doc:start` and `// geneseed:doc:end` comment lines, one pair per
  section, with the same rewrite-only-inside rule.
- **Diagrams:** Mermaid in a `[source,mermaid]` listing block delimited by `----` — GitHub
  renders it like a Markdown `mermaid` fence; the C4 notation is unchanged. Not `[mermaid]` blocks (asciidoctor-diagram)
  and no STEM: GitHub renders neither.
- **No `include::`** in a generated page — GitHub does not resolve it, and an agent reading
  the raw file would see the directive instead of the content. Each page reads whole on its
  own, and no Markdown copy is kept beside it: two sources drift.
- **Tables** use `|===` blocks; the FR/NFR columns are unchanged.
