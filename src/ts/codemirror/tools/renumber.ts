/**
 * tools/renumber.ts — Renumber a markdown numbered list sequentially.
 *
 * Finds the contiguous run of numbered-list items that contains the
 * cursor (or selection) and renumbers them 1..n, preserving each
 * item's indentation and text.  No-op when the cursor is not on a
 * numbered item.
 */

import type { EditorView } from '@codemirror/view';
import type { ChangeSpec } from '@codemirror/state';

/** Indented or not, `1. `-style markdown numbered list item. */
const LIST_ITEM = /^(\s*)(\d+)(\.\s+)([\s\S]*)$/;

export function renumberList(view: EditorView): boolean {
  const { state } = view;
  const cursorLine = state.doc.lineAt(state.selection.main.from);
  if (!LIST_ITEM.test(cursorLine.text)) return false;

  // Expand upward to the first item of the list.
  let start = cursorLine.number;
  while (start > 1) {
    const prev = state.doc.line(start - 1);
    if (!LIST_ITEM.test(prev.text)) break;
    start--;
  }

  // Expand downward to the last item of the list.
  let end = cursorLine.number;
  while (end < state.doc.lines) {
    const next = state.doc.line(end + 1);
    if (!LIST_ITEM.test(next.text)) break;
    end++;
  }

  const changes: ChangeSpec[] = [];
  for (let n = start; n <= end; n++) {
    const line = state.doc.line(n);
    const match = LIST_ITEM.exec(line.text);
    if (!match) continue;
    const number = n - start + 1;
    const nextText = `${match[1]}${number}${match[3]}${match[4]}`;
    if (nextText !== line.text) changes.push({ from: line.from, to: line.to, insert: nextText });
  }
  if (changes.length === 0) return false;

  const changeSet = state.changes(changes);
  view.dispatch({
    changes,
    selection: state.selection.map(changeSet, 1),
    scrollIntoView: true,
    userEvent: 'input',
  });
  return true;
}
