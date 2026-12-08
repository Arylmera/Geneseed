- **Session start no longer walks `docs/node_modules`.** The hook's doc discovery now skips an
  excluded folder (`node_modules`, `dist`, `vendor` and the rest) on the way down instead of
  filtering it out after the walk, and stats only symlinks. The docs it lists are the same. On a
  2 000-doc tree with a 3 000-file `docs/node_modules`, discovery went from about 850 ms to 25 ms.
