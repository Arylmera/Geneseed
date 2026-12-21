- **The console preloads its default fonts.** `index.html` now carries a `<link rel=preload>` for
  the default flavour's upright Hanken Grotesk 400-700 and Geist Mono 400/500, so the browser
  fetches them beside the stylesheet instead of after it has parsed. Italics and the other
  flavours' families stay lazy.
