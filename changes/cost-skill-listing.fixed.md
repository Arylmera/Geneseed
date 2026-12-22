- **`geneseed cost` measures the skills Claude Code really lists.** It now applies the description cap
  (`skillListingMaxDescChars`, 1 536 by default) and `skillOverrides`, so a skill you turned off
  counts 0. On one machine the skills Geneseed did not install went from 11 496 characters to
  about 2 350. A description written over several lines now counts whole. The console's cost figures change the same way.
