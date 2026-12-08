- **Learn keeps only the frontmatter a fact may carry.** A fact the model wrote kept every key it
  emitted, so text injected into a transcript could plant a `force: constraint` that learn and
  consolidate would then never touch. On a create and on an update, a fact now keeps `name`,
  `description`, `type`, `topic`, and `metadata:` with only its indented `type:` (Claude Code's
  memory shape). Every `force:` at any depth, `action:` and every other key are dropped. The
  OpenCode learn plugin applies the same rule, from one copy.
