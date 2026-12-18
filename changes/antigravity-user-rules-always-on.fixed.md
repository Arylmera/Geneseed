- **Antigravity gets your rules whole, and the profile and memory map keep a floor.** The session-start
  hook's 9 000-character budget cut the shared `user-rules.md` on a global Antigravity install and left
  the memory map and the wiki out. A global Antigravity build now copies the user-rules layers into
  `rules/geneseed-user-rules.md` (`trigger: always_on`, split past 22 000 bytes), as Bob's build does,
  and the hook leaves them out while the copy is current. On every host, `PROFILE.md` and the memory
  map keep up to 1 000 characters each against the rules, so the wiki and the notebook index are cut
  first. `geneseed status` warns on a global install whose session start still cuts these files.
