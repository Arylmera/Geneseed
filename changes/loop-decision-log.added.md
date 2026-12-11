- **A loop keeps a decision log that note pruning never touches.** A choice settled in review
  used to leave with the review's notes once `apply` acted on them, so the next review could raise
  it again. Now a `decision:` line in a `review` or `plan` note, or in your `loop decide --note`, is
  copied into `LOOP.md`'s `decisions`, which no filter or reset trims, and `geneseed loop next`
  hands it to every brick beside `rules`. Other bricks' notes, `test`'s included, are never read
  for it, and a brick opts in with `decides: true`. The log keeps the first 20 decisions of up to
  300 characters each; a later one is dropped, with one note saying so.
