/**
 * THE ONE HOME OF EACH HOST'S NPM PACKAGE NAME, keyed by the host canary's `--only` id.
 *
 * `tests/host_canary.mjs` installs from it and derives every install path from it, and
 * `tests/unit/host_packages.test.mjs` requires every `@<scope>/openclaude` named in the docs,
 * the adapters and `js/` to be the name written here. The drift this ends: OpenClaude moved from
 * `@gitlawb/openclaude` (deprecated at 0.32.0) to `@twigpine/openclaude`, and the canary went on
 * installing the frozen package while four pages sent users to it (seen 2026-12-18).
 *
 * Its own module, free of side effects, because the canary runs on import and the unit suite must
 * read these names without starting it.
 */
export const HOST_PACKAGES = Object.freeze({
  'opencode-v1': 'opencode-ai',
  'opencode-v2': '@opencode/cli',
  'claude-code': '@anthropic-ai/claude-code',
  openclaude: '@twigpine/openclaude',
});

/**
 * A package a host left, mapped to the one it moved to. A page may name a retired package only on a
 * line that also names its successor (the "move with npm uninstall … && npm install …" sentence);
 * anywhere else it sends a user to a frozen release.
 */
export const RETIRED_HOST_PACKAGES = Object.freeze({
  '@gitlawb/openclaude': '@twigpine/openclaude',
});
