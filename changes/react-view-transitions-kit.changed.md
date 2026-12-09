- **`react-view-transitions` moved into the react kit.** It no longer ships in every install
  (~148 KB). An install that holds it gets one line at its next rebuild, `update` or `migrate`
  naming `--kits react`; the kit is not turned on for it.
