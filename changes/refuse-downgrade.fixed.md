- **An older copy of Geneseed no longer overwrites a newer install.** A global npm copy left behind
  a clone could run `rebuild-all` and put every host back to its own release, losing the kits that
  release did not ship, with only a warning. Every build, rebuild, console job and Restore now
  refuses instead, and names both versions and the folder of the copy you ran. To downgrade on
  purpose, add `--allow-downgrade` to `geneseed build` or `geneseed rebuild-all`. Copies released
  before this version do not have the guard, so update each copy you keep.
