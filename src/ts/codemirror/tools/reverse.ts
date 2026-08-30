/**
 * tools/reverse.ts — Reverse the order of lines.
 *
 * Reverses the lines covered by the selection — or the whole
 * document when nothing is selected.  A no-op with fewer than two
 * lines.
 */

import type { EditorView } from '@codemirror/view';
import { lineRange, replaceLines } from './range.js';

export function reverseLines(view: EditorView): boolean {
  const range = lineRange(view);
  if (!range || range.lines.length < 2) return false;

  const reversed = [...range.lines].reverse();
  if (reversed.every((line, i) => line === range.lines[i])) return false;

  replaceLines(view, range, reversed);
  return true;
}
