- **The root-scan refusal now names a way forward.** A recursive scan rooted at a whole filesystem
  still asks (or is refused where the host cannot ask), and its reason now gives a named-directory
  example (`find ./src -name x`, `Get-ChildItem ./src -Recurse`) on every host.
