- **`geneseed diff` no longer reports a Bob install's rules copy as behind source forever.** The
  expected render of `rules/geneseed-user-rules.md` used the seeded stub instead of your
  `~/.bob/user-rules.md`, so once you had edited that file no rebuild could clear the drift. The
  diff and the web console's drift figure now render the copy from the deployed file, as a rebuild
  does.
