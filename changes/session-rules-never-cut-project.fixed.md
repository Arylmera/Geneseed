- **The project's rules are no longer the first thing the session budget cuts.** The user-rules
  layers are now kept from the project layer back: the project's `user-rules.md` whole first, then
  the host's, and the shared layer's tail is cut first, with a line naming the file to read on
  demand. Before, the project layer, the one that wins on conflict, was cut first, and a sub-agent
  got only its title. On SessionStart the project's `user-rules.md` is now one of the rules layers
  rather than an eager doc listed lazy once the session files filled the budget. The lazy listing
  holds back only the room it really needs instead of a fixed 1 500 characters, and the session
  files get the rest. On OpenCode a session file over its 16 KB cap keeps its head, with a line
  counting the lines cut, instead of being demoted whole, and the same project-first order applies.
