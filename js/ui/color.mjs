/**
 * `colorEnabled` — the one colour switch for the whole CLI.
 *
 * Two callers read it: `geneseed status` (whether the panel is coloured) and the setup
 * wizard's animation (`js/ui/anim.mjs`, whether it may write escapes at all). Before this file
 * each spelled its own test, and they disagreed: status read NO_COLOR, the animation did not,
 * and neither read FORCE_COLOR.
 *
 * THE ORDER IS THE CONTRACT, first answer wins:
 *
 *   1. `NO_COLOR` set to a non-empty value → off. The user's own refusal beats a tool's force
 *      (no-color.org: "present and not an empty string").
 *   2. `FORCE_COLOR` set to anything but `''`, `0` or `false` → on, even through a pipe.
 *   3. stdout is not a terminal → off. `isTTY` is `undefined`, not `false`, off a terminal,
 *      hence the Boolean.
 *   4. `TERM=dumb` → off, EXCEPT on Windows. TERM is not what configures a Windows console:
 *      Node enables virtual-terminal processing there whatever TERM says, which is why the
 *      animation already ignored a dumb TERM on win32 (`animOk`'s docblock).
 *   5. Otherwise on.
 *
 * FORCE_COLOR turns on COLOUR, never cursor motion: `animOk` keeps its own TTY test in front of
 * this one, so a forced pipe never fills a log with cursor-up escapes.
 *
 * Every input is a parameter with the live value as its default, so a test can pass a fake
 * stream and environment instead of patching the process. The callers pass nothing.
 */
export function colorEnabled(stream = process.stdout, env = process.env, platform = process.platform) {
  if (env.NO_COLOR) return false;
  const force = env.FORCE_COLOR;
  if (force !== undefined && force !== '' && force !== '0' && force.toLowerCase() !== 'false') return true;
  if (!stream?.isTTY) return false;
  if (env.TERM === 'dumb' && platform !== 'win32') return false;
  return true;
}
