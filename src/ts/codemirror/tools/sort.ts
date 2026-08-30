/**
 * tools/sort.ts — Sort lines alphabetically.
 *
 * Sorts the lines covered by the selection — or the whole document
 * when nothing is selected.  A no-op when there are fewer than two
 * lines or the lines are already sorted.
 */

import type { EditorView } from '@codemirror/view';
import { lineRange, replaceLines } from './range.js';

export function sortLines(view: EditorView): boolean {
  const range = lineRange(view);
  if (!range || range.lines.length < 2) return false;

  const sorted = [...range.lines].sort();
  if (sorted.every((line, i) => line === range.lines[i])) return false;

  replaceLines(view, range, sorted);
  return true;
}
