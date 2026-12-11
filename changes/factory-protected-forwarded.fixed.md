- **A factory's `protected` paths now reach `checks`.** `geneseed factory next` always handed a
  brick stage the factory's `protected` list, but the `factory` skill never passed it to the
  agent that runs `checks`, so a custom list was never enforced. The skill now passes it, with
  `maxDiffLines`: a run whose branch changes a path in a custom `protected` list now holds at
  `checks` for you.
