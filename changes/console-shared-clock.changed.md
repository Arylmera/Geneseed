- **Activity's running-turn counters share one clock.** Each running session card used to start
  its own one-second timer. One shared clock now ticks every counter on the page, and it stops
  while the tab is hidden, so a background console does no per-second work.
