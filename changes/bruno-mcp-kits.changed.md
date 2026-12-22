- **`bruno` and `forge-mcp` are two opt-in kits.** Each skill moved into a kit of its own name, off
  by default. An install that already has one keeps it: its next rebuild turns that kit on and says
  so in one line. A new install names `--kits bruno,forge-mcp`, or only the one it needs. The
  `api-endpoint` loop writes Bruno requests: with the `bruno` kit off, the `loop` skill now says so
  and asks whether to turn it on, before the loop starts. A brick of your own gets the same check
  with `needsSkill: true`.
