/**
 * The per-theme install animation the LINE wizard plays.
 *
 * It draws on the ORDINARY terminal, with cursor-up escapes and a sleep, and its only
 * caller is a function that already crossed. There is no full-screen panel
 * (`tests/unit/no_panel.test.mjs` asserts it stays gone).
 *
 * IT IS NOT IN `js/ui/tui.mjs`, DELIBERATELY. That module carries a structural assertion that
 * it contains no escape sequence at all — the thing that makes "the panel is declared" a
 * measurement instead of a promise. This file necessarily contains `\x1b[{n}A`, so putting it
 * there would have turned that assertion red and invited someone to weaken it.
 *
 * NO VT/ANSI ENABLING CALL. Node's console writer already enables virtual-terminal
 * processing on Windows when stdout is a TTY (libuv does it when the stream is opened), so
 * nothing needs to spawn a process to switch it on — and this module is barred from
 * `child_process`.
 *
 * WHAT GATES IT. Little:
 * `tests/unit/wizard.test.mjs` asserts the wizard still plays the animation, and in the right
 * place; `tests/unit/no_panel.test.mjs` that this file is the one allowed its cursor escapes.
 */
import { printOut } from '../lib/fs.mjs';
import { colorEnabled } from './color.mjs';
import { parseIntStrict, codePointLength, padEndToWidth } from '../lib/text.mjs';

const ART = {
  imperial: {
    title: '+ ADEPTUS ASTARTES +',
    sprite: [
      ['   .---.   ', '  |[o o]|  ', '<#|=====|#====-', '  | ### |  ', '  /     \\  '],
      ['   .---.   ', '  |[o o]|  ', '<#|=====|#====-', '  | ### |  ', '  \\     /  '],
    ],
    ground: '_',
    card: [
      '        |>>|        ',
      "     .--'=='--.     ",
      '    |[ O    O ]|    ',
      '  <#|==========|#===---',
      '    |  ::##::  |    ',
      '    /          \\    ',
      '   THE EMPEROR PROTECTS',
    ],
  },
  pirate: {
    title: '~ HOIST THE COLOURS ~',
    sprite: [
      ['    |    ', '   /|\\   ', '  /_|_\\  ', ' \\=====/ '],
      ['    |    ', '   /|\\   ', '  /_|_\\  ', ' \\=====/ '],
    ],
    ground: '~^~ ',
    card: [
      '         |    |         ',
      '        /|\\  /|         ',
      '       /_|_\\/_|         ',
      '   __|~~~~~~~~~~|__      ',
      '   \\===== JOLLY ====/    ',
      ' ~^~~^~~^~~^~~^~~^~~^~~  ',
      '      DEAD MEN TELL NO TALES',
    ],
  },
  cyberpunk: {
    title: '>_ JACK IN',
    sprite: [
      ['1 0  01  1 0', ' 0 11 0  1 0', '0  1  10 0 1', ' 11 0  1  10'],
      ['0 1  10  0 1', ' 1 00 1  0 1', '1  0  01 1 0', ' 00 1  0  01'],
    ],
    ground: '=-',
    card: [
      ' 010  1  0 11  0 1  010 ',
      '1  01 0 11  0  1 00  1 0',
      ' 11  0  WAKE UP  1  0 1 ',
      '0  1 01  0 11  0 1  00 1',
      ' 1 0  THE NET IS YOURS 0',
      '=-=-=-=-=-=-=-=-=-=-=-=-',
    ],
  },
  gamer: {
    title: '* PRESS START *',
    sprite: [
      ['  ___        ', ' /C  o  o  o ', ' \\___        '],
      ['  ___        ', ' (c   o  o  o', ' \\___        '],
    ],
    ground: '.',
    card: [
      '   ___                  .oOo.   ',
      '  /C   o  o  o  o  o    | x x |  ',
      '  \\___                 |__o__|  ',
      '  HI-SCORE  999999    1UP  x3   ',
      '  >>> LEVEL CLEARED <<<         ',
    ],
  },
  military: {
    title: '[ ADVANCE - MOVE OUT ]',
    sprite: [
      ['    ____      ', ' __/    \\__==-', '|  o  o  o |  ', "'-O-O-O-O-'  "],
      ['    ____      ', ' __/    \\__==-', '|  o  o  o |  ', "'O-O-O-O-O'  "],
    ],
    ground: '^',
    card: [
      '        ____            ',
      '     __/    \\_____===-   ',
      '    | o   o   o   |      ',
      "    '-O-O-O-O-O-O-'      ",
      '  ^^^^^^^^^^^^^^^^^^^^   ',
      '    MISSION  GO  GO  GO  ',
    ],
  },
  sports: {
    title: '<< GAME ON >>',
    sprite: [
      ['   (o)      |‾|', '           | |', '  _________|_|'],
      ['      (o)   |‾|', '           | |', '  _________|_|'],
    ],
    ground: '_',
    card: [
      '                    .---.   ',
      '      (o)           |   |   ',
      '     /              | G |   ',
      '  ________________  |_O_|   ',
      '   >>>  GOOOAAL !!!  <<<    ',
    ],
  },
  wizard: {
    title: '~* CAST THE RITE *~',
    sprite: [
      ['    ,*  .   ', '   /|   *   ', '  (o o)  .  ', '  /|*|\\ *   ', '   | |     '],
      ['    .  *,   ', '   /|  .    ', '  (o o) *   ', '  /|*|\\  .  ', '   | |     '],
    ],
    ground: '.',
    card: [
      '         ,*.    *  .        ',
      '        /|   *   .   *      ',
      '       (o  o)  .  *   .     ',
      '       /|**|\\   *    *      ',
      '        |  |   .  THE       ',
      '      ARCANE IS BOUND       ',
    ],
  },
  neutral: {
    title: 'Geneseed',
    sprite: [
      ['>>>        '],
      ['   >>>     '],
      ['      >>>  '],
    ],
    ground: '',
    card: [
      '  [############------]  ',
      '  harness ready.        ',
    ],
  },
};

export const DEFAULT = 'neutral';

/**
 * `theme_anim.art_for` — `ART.get(theme, ART[DEFAULT])`.
 *
 * `Object.hasOwn`, not `ART[theme] ?? ART[DEFAULT]`. `ART['constructor']` is a function on
 * the prototype chain and therefore not nullish, so the `??` spelling would hand a Function
 * back to `playLine` where the neutral theme is wanted. `_icon` and `_mark` carry the same
 * trap.
 */
function artFor(theme) {
  return Object.hasOwn(ART, theme) ? ART[theme] : ART[DEFAULT];
}

/** A code-point slice — Python's `s[a:b]`, which does not count UTF-16 units. */
const cut = (s, a, b) => Array.from(s).slice(a, b).join('');

/**
 * `shutil.get_terminal_size((80, 24)).columns`.
 *
 * `parseIntStrict` and not `parseInt`: a strict parse refuses `'80x'` outright and the
 * fallback applies, where `parseInt('80x')` is a cheerful 80. A width one column off is
 * invisible in a terminal and loud in a byte comparison. `<= 0` is the guard, which is why `'0'` and
 * `'-5'` fall through to the fallback rather than producing a zero-width canvas.
 */
function terminalColumns() {
  const env = parseIntStrict(process.env.COLUMNS);
  if (env !== null && env > 0) return env;
  // `sys.__stdout__` over there, `process.stdout` here. Both are undefined-ish off a
  // terminal, and both then take the (80, 24) fallback.
  const real = process.stdout.columns;
  return typeof real === 'number' && real > 0 ? real : 80;
}

/**
 * `theme_anim._anim_ok` — whether an in-place ANSI animation is safe here.
 *
 * ⚠ TERM=dumb AND TERM UNSET ARE NOT REFUSALS ON WINDOWS. The reference guards that branch
 * with `if os.name != "nt"`, so on Windows a dumb TERM still animates — which is right,
 * because TERM is not what a Windows console is configured by. Reading the branch as an
 * unconditional refusal would disable the animation on the only platform whose users get the
 * line wizard by default.
 */
function animOk() {
  if (process.env.GENESEED_NO_ANIM || process.env.GENESEED_TUI_PLAIN) return false;
  // The TTY test stays first and stays here: FORCE_COLOR can turn `colorEnabled` on through a
  // pipe, and cursor-up escapes in a log are garbage, not colour.
  if (!process.stdout.isTTY) return false;
  // NO_COLOR refuses the animation too: it is the user asking for a terminal without escapes.
  if (!colorEnabled()) return false;
  const term = (process.env.TERM || '').toLowerCase();
  if (term === 'dumb' || term === '') {
    if (process.platform !== 'win32') return false;
  }
  // No VT-enabling call is needed; see the module header.
  return true;
}

/** `theme_anim._place` — a sprite row drawn at column `x`, clipped to `width`. */
export function place(row, x, width) {
  const s = x >= 0 ? ' '.repeat(x) + row : cut(row, -x);
  return cut(s, 0, width);
}

/**
 * `theme_anim._tile` — the ground line, scrolled by `phase`.
 *
 * Two Python arithmetic rules, both of which JavaScript spells differently. `width //
 * len(tile)` is FLOOR division, so a negative width gives a negative repeat count — which
 * Python turns into an empty string and `String.repeat` turns into a RangeError, hence the
 * clamp. And `phase % len(tile)` is non-negative in Python for a positive divisor while
 * JavaScript keeps the sign of the dividend, so a negative phase indexes off the front of the
 * string instead of wrapping to the end.
 */
export function tile(tileStr, width, phase = 0) {
  if (!tileStr) return '';
  const n = codePointLength(tileStr);
  const base = tileStr.repeat(Math.max(0, Math.floor(width / n) + 2));
  const off = ((phase % n) + n) % n;
  return cut(base, off, off + width);
}

/** `theme_anim._height` — `max((len(p) for p in poses), default=0)`. */
export function height(poses) {
  return Math.max(0, ...poses.map((p) => p.length));
}

/**
 * `str.center(width)`, which is not `padStart`+`padEnd` and not symmetric.
 *
 * CPython's `stringlib` computes `left = marg // 2 + (marg & width & 1)`, and that last term
 * is a genuine oddity rather than a rounding convention: when the margin AND the width are
 * both odd the extra column goes on the LEFT, and otherwise on the right. Nothing about
 * "centre this" implies it. The title line of every animation is the only caller.
 */
function centerText(s, width) {
  const marg = width - codePointLength(s);
  if (marg <= 0) return s;
   
  const left = Math.floor(marg / 2) + (marg & width & 1);
  return ' '.repeat(left) + s + ' '.repeat(marg - left);
}

/**
 * `time.sleep(seconds)`, as a timer the caller awaits.
 *
 * It was `Atomics.wait`, a synchronous sleep, and that made Ctrl+C unreachable: Node runs a
 * SIGINT listener only from the event loop, and a blocked loop never ran it. An awaited timer
 * lets the loop turn between frames, so the listener below sees Ctrl+C mid-animation.
 */
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const showCursor = () => {
  try { printOut('\x1b[?25h'); } catch { /* a closed terminal has no cursor to restore */ }
};

/**
 * `theme_anim.play_line` — scroll the themed sprite, then settle on the static card.
 *
 * Never raises: the animation degrades to the static card, and the caller wraps the whole
 * call again ("cosmetic only — never block a successful install"). Both layers are kept. A
 * failed animation must not be able to fail an install that already succeeded.
 *
 * CTRL+C. The cursor is hidden for the animation, so an interrupt must not leave it hidden.
 * A SIGINT listener is added for the animation only. It records the interrupt, and the loop
 * stops at the next frame. `finally` then removes the listener and shows the cursor, on every
 * path. Only after that, if a SIGINT was seen, is it RE-RAISED (`process.kill(process.pid,
 * 'SIGINT')`): with the listener gone, the signal takes its default action and ends the
 * wizard, as Ctrl+C would have without the animation. The listener must not outlive the
 * animation: the wizard's next step is a synchronous prompt (`readLine`, `js/lib/prompt.mjs`)
 * that never turns the event loop, so a listener left behind would make Ctrl+C there do
 * nothing. `tests/unit/color_stream.test.mjs` holds both: the listener count returns to its
 * start value, and a SIGINT seen mid-animation is re-raised once, after the cursor is shown.
 *
 * Only the animated branch hides the cursor, so a static card (a pipe, a dumb terminal,
 * NO_COLOR) writes no escape at all.
 */
export async function playLine(theme, ok = true) {
  const art = artFor(theme);
  const width = Math.min(terminalColumns() - 1, 56);
  printOut('\n');
  printOut(`${centerText(art.title, width)}\n`);
  if (!ok) return;
  if (!animOk()) {
    for (const r of art.card) printOut(`${cut(r, 0, width)}\n`);
    printOut('\n');
    return;
  }
  const poses = art.sprite;
  const ground = art.ground || '';
  const h = height(poses);
  const canvasH = h + (ground ? 1 : 0);
  const spriteW = Math.max(0, ...poses.flatMap((p) => p.map((r) => codePointLength(r))));
  let interrupted = false;
  const onSigint = () => { interrupted = true; };
  process.on('SIGINT', onSigint);
  try {
    printOut('\x1b[?25l');
    printOut('\n'.repeat(canvasH));
    const steps = Math.min(width + spriteW, 64);      // cap to ~1.6s of motion
    for (let i = 0; i <= steps && !interrupted; i += 1) {
      const pose = poses[Math.floor(i / 3) % poses.length];
      const x = width - i;                            // enter from the right, travel left
      const lines = [];
      for (let r = 0; r < h; r += 1) lines.push(place(r < pose.length ? pose[r] : '', x, width));
      if (ground) lines.push(tile(ground, width, i));
      printOut(`\x1b[${canvasH}A`);
      for (const ln of lines) printOut(`\r${cut(padEndToWidth(ln, width), 0, width)}\n`);
      await sleep(25);
    }
    // settle on the card
    printOut(`\x1b[${canvasH}A`);
    const card = art.card;
    for (let r = 0; r < canvasH; r += 1) {
      const row = r < card.length ? cut(card[r], 0, width) : '';
      printOut(`\r${cut(padEndToWidth(row, width), 0, width)}\n`);
    }
    // any extra card rows beyond the canvas
    for (let r = canvasH; r < card.length; r += 1) printOut(`${cut(card[r], 0, width)}\n`);
    printOut('\n');
  } catch {
    // Terminal didn't cooperate — leave a clean static card.
    try {
      for (const r of art.card) printOut(`${cut(r, 0, width)}\n`);
      printOut('\n');
    } catch { /* nothing left to try */ }
  } finally {
    process.removeListener('SIGINT', onSigint);
    showCursor();
  }
  if (interrupted) process.kill(process.pid, 'SIGINT');
}
