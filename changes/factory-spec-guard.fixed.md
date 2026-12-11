- **A factory run holds when its approved spec changes.** In `analysis-to-build`, a later stage
  could edit `specs/<slug>/spec.md` after you approved it at its gate, committed or not, and the
  review then judged the work against the edited spec. The engine now stores a digest of the spec
  its gate showed you and compares the file at every later `factory record`. On a change, or a
  deleted spec, the run holds at that stage and names the spec: `ok` accepts it as it is now,
  `amend` runs the stage again, `no` stops.
