- CI builds an API reference of `js/` from its JSDoc with typedoc (`npm run docs:api`, config in
  `typedoc.json`). Any warning fails the step, for example a `{@link}` to a symbol that is gone.
  The reference is uploaded as the `api-docs` artifact and not committed. typedoc is a
  devDependency only, so the package still has zero runtime dependencies.
