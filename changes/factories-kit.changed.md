- **Loops and factories are an opt-in kit.** `loop`, `factory`, `brick-forge` and `factory-forge`
  moved into the new `factories` kit, off by default. An install that already has them keeps them:
  its next rebuild turns the kit on and says so in one line. A new install names
  `--kits factories` to get them. The `geneseed loop` and `geneseed factory` commands stay.
