/**
 * The scorecard's two number rules that both its reporters and its SVG card read: the grade
 * thresholds (`computeGrade`) and Python's `round(x, 1)` (`round1`).
 *
 * WHY ITS OWN MODULE. `scorecard-svg.mjs` draws its bar colours from the overall grade's own
 * thresholds, never a copy, and rounds as the text report does. Imported from `scorecard.mjs`,
 * that made an import cycle, since `scorecard.mjs` imports the card's renderer. Both now import
 * this leaf, and `scorecard.mjs` re-exports the two functions, so its surface is unchanged.
 */

/** @type {[string, number][]} */
const GRADES = [['A', 85], ['B', 70], ['C', 55], ['D', 40]];

export function computeGrade(score) {
  return GRADES.find(([, t]) => score >= t)?.[0] ?? 'F';
}

/**
 * Python's `round(x, 1)`: the nearest double's decimal value decides, and an exact tie goes to
 * the even digit. `toFixed` already rounds the exact binary value, which settles every case
 * but the exact tie (x.x5 representable exactly, e.g. 0.25), where it rounds away from zero.
 */
export function round1(x) {
  // `toFixed(30)` spells the double's exact decimal expansion, so an exact tie shows as one.
  if (/\.\d50*$/.test(Math.abs(x).toFixed(30))) {
    const down = Math.trunc(Math.abs(x) * 10);
    return (Math.sign(x) * (down % 2 === 0 ? down : down + 1)) / 10;
  }
  return Number(x.toFixed(1));
}
