- **A loop keeps a decision log that note pruning never touches.** A choice settled in review
  used to leave with the review's notes once `apply` acted on them, so the next review could raise
  it again. Now a note line that starts `decision:` is copied into `LOOP.md`'s `decisions`, which no
  filter or reset trims, and `geneseed loop next` hands it to every brick beside `rules`. `review`
  and `plan` write their settled choices that way. The log keeps the first 20 decisions; a later
  one is dropped, with one note saying so.
