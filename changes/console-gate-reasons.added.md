- **The console's Activity feed says why the done gate did not count the checks.** On a day the
  done gate stopped, the feed's gate row now names each reason with its count, for example `done
  gate 3: ran before the last edit 2, never ran 1`. The reasons are the `why` classes the gate
  ledger records since 6.9.0, so an older ledger line shows no reason.
- **The console's Overview shows the change report.** When a rule or memory file changed outside a
  session's approved writes in the last seven days, *Needs you* shows the row `geneseed status`
  shows as `changes`: the count, the day of the last report, a link to Rules or Memory, and every
  file in its tooltip.
- **The Installs panel shows the Models line on Antigravity.** The panel now reads from the server
  which hosts take a model and a context-window pick, in place of its own host lists, which left
  out Antigravity.
