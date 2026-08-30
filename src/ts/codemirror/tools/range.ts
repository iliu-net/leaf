/**
 * range.ts — Shared helpers for line-oriented tools.
 *
 * "Line range" semantics: when the user has a selection, the tool
 * operates on every line the selection touches.  With no selection
 * (a plain cursor), it operates on the whole document — matching
 * how sort/reverse behave in most editors.
 */

import type { EditorView } from '@codemirror/view';

export interface LineRange {
  /** Document position of the first line's start. */
  from: number;
  /** Document position of the last line's end (no trailing newline). */
  to: number;
  /** The covered lines, in document order, without line breaks. */
  lines: string[];
}

/**
 * Lines covered by the main selection — or the whole document when
 * nothing is selected.  Returns null for an empty document.
 */
export function lineRange(view: EditorView): LineRange | null {
  const { state } = view;
  const sel = state.selection.main;
  const from = sel.empty ? 0 : sel.from;
  const to = sel.empty ? state.doc.length : sel.to;

  const lines: string[] = [];
  let start: number | null = null;
  let end: number | null = null;

  for (let pos = from; pos <= to;) {
    const line = state.doc.lineAt(pos);
    if (start === null) start = line.from;
    lines.push(line.text);
    end = line.to;
    pos = line.to + 1;
  }

  if (start === null) return null;
  return { from: start, to: end as number, lines };
}

/**
 * Replace the given range with new lines and select the replacement.
 * No-op when the new text is identical to the old text.
 */
export function replaceLines(view: EditorView, range: LineRange, lines: string[]): void {
  const text = lines.join('\n');
  if (text === view.state.doc.sliceString(range.from, range.to)) return;
  view.dispatch({
    changes: { from: range.from, to: range.to, insert: text },
    selection: { anchor: range.from, head: range.from + text.length },
    scrollIntoView: true,
    userEvent: 'input',
  });
}
