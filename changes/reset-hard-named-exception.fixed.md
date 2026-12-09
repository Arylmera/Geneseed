- **Deletion Is Deliberate no longer says git restores a `reset --hard` over a dirty tree.** It
  does not: git keeps no copy of uncommitted changes. The law listed that reset among what git
  restores, which taught the agent a false fact. Both the full and the lean text now name it as
  what it is, a decision of the user: `reset --hard` over a dirty tree does not ask. The gate
  behaves as before.
