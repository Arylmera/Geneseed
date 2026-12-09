- **Agents that run commands now probe in a throwaway root and home.** Fourteen agent specs say
  that a probe of a hook, a CLI or an install uses a throwaway `--root`, `HOME` and
  `GENESEED_HOME`, never the real config: one such probe once wrote to a real machine tier and
  lost its history. The research seats (researcher, explorer, empiricist, historian) also rank a
  primary source (the doc, the code, the spec) above a search snippet or a summary.
