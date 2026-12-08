- **Direct mode's re-score now runs on OpenCode 2.** The context plugin recorded a session's writes
  only through the OpenCode 1 tool hook, and it listened for a turn's end only when context
  delivery was visible. So no OpenCode 2 turn was ever scored, with or without a risk card. Both
  now run on OpenCode 2 as well, and the reminder comes on the next request, as on OpenCode 1.
