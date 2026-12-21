- **The console warms its slow first reads at start.** Once the first page load is over (or 3 s
  after start when no browser asks), the daemon reads `/api/agent-models`, `/api/setup`,
  `/api/profiles` and the fleet, one install at a time and only while no request is in flight.
  The first Overview or Models visit then no longer pays the cold render. Measured on a real
  machine: `/api/fleet` 2.2 s to ~55 ms, `/api/agent-models` ~135 ms to ~5 ms. `/api/setup` and
  `/api/profiles` lose only their cold premium (~100-150 ms); they still read the carriers on
  every call.
