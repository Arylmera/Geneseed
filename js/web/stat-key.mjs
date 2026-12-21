/**
 * The web modules' door to the stat line every file-keyed memo uses. Its home is
 * `js/lib/stat-key.mjs`, which `installProfile`'s memo (`js/build/profile.mjs`) reads too; the
 * format lives there only.
 */
export { lineOf, statLine } from '../lib/stat-key.mjs';
