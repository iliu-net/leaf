/**
 * tools/reflow.ts — Re-flow (fill) the paragraph under the cursor.
 *
 * "Paragraph" means a run of non-blank lines.  Three shapes are
 * understood:
 *
 *   • plain text — lines are joined and wrapped at the target width
 *   • blockquote — `>` lines are kept together and re-wrapped with
 *     their `> ` prefix
 *   • list item — a marker line plus its continuation lines are
 *     re-wrapped with the marker on the first line and matching
 *     indentation on the rest
 *
 * List-marker lines act as paragraph boundaries so distinct list
 * items are never merged into one.
 *
 * The tool first prompts for the target line width (default 78)
 * through a CodeMirror dialog.
 */

import { showDialog, type EditorView } from '@codemirror/view';
import type { EditorState } from '@codemirror/state';

/** List item marker: indentation, `- `/`* `/`+ `/`1. `, rest of line. */
const LIST_MARKER = /^(\s*)([-*+]|\d+\.)(\s+)([\s\S]*)$/;
/** Blockquote line: optional indentation, `>` with optional space. */
const QUOTE_LINE = /^\s*>\s?/;

/** Default fill column — the classic 80-column text width. */
export const DEFAULT_WIDTH = 78;

/**
 * Prompt for a line width (default 78) and re-flow the paragraph
 * under the cursor.  Escape / close cancels without changes.
 */
export function reflow(view: EditorView): void {
  const { result } = showDialog(view, {
    label: 'Line width',
    input: { type: 'number', value: String(DEFAULT_WIDTH), min: '1', max: '999' },
    submitLabel: 'Re-flow',
    focus: true,
    top: true,
  });

  result.then((form) => {
    if (!form) return; // cancelled with Escape / close button
    const input = form.querySelector('input');
    const width = Number(input?.value);
    if (!Number.isInteger(width) || width < 1) return;
    reflowParagraph(view, width);
  });
}

/** Greedy word-wrap of `text` at `width` columns — words are never split. */
export function wrap(text: string, width: number): string[] {
  const words = text.split(/\s+/).filter(w => w.length > 0);
  if (words.length === 0) return [''];

  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (current === '') current = word;
    else if (current.length + 1 + word.length <= width) current += ' ' + word;
    else { lines.push(current); current = word; }
  }
  lines.push(current);
  return lines;
}

/**
 * Re-flow the paragraph under the cursor to the given width.
 * Returns false when there is no paragraph to fill or the text is
 * already at the target shape.
 */
export function reflowParagraph(view: EditorView, width: number): boolean {
  const { state } = view;
  const paragraph = paragraphAt(state, state.selection.main.from);
  if (!paragraph) return false;

  const first = paragraph.lines[0];
  let replacement: string[];

  if (QUOTE_LINE.test(first)) {
    // ── Blockquote paragraph ──
    const text = paragraph.lines
      .map(line => line.replace(QUOTE_LINE, '').trim())
      .filter(t => t.length > 0)
      .join(' ');
    replacement = wrap(text, Math.max(1, width - 2)).map(line => '> ' + line);
  } else if (LIST_MARKER.test(first)) {
    // ── List item (marker + continuation lines) ──
    const match = LIST_MARKER.exec(first)!;
    const indent = match[1];
    const marker = match[2] + match[3];
    const text = [match[4].trim(), ...paragraph.lines.slice(1).map(line => line.trim())]
      .filter(t => t.length > 0)
      .join(' ');
    const continuation = indent + ' '.repeat(marker.length);
    const wrapped = wrap(text, Math.max(1, width - (indent + marker).length));
    replacement = [indent + marker + wrapped[0], ...wrapped.slice(1).map(line => continuation + line)];
  } else {
    // ── Plain paragraph ──
    const text = paragraph.lines
      .map(line => line.trim())
      .filter(t => t.length > 0)
      .join(' ');
    replacement = wrap(text, width);
  }

  const next = replacement.join('\n');
  if (next === state.doc.sliceString(paragraph.from, paragraph.to)) return false;

  view.dispatch({
    changes: { from: paragraph.from, to: paragraph.to, insert: next },
    selection: { anchor: paragraph.from, head: paragraph.from + next.length },
    scrollIntoView: true,
    userEvent: 'input',
  });
  return true;
}

interface Paragraph {
  from: number;
  to: number;
  lines: string[];
}

function paragraphOf(state: EditorState, start: number, end: number): Paragraph {
  const lines: string[] = [];
  for (let n = start; n <= end; n++) lines.push(state.doc.line(n).text);
  return { from: state.doc.line(start).from, to: state.doc.line(end).to, lines };
}

/**
 * The paragraph (contiguous non-blank run) that contains `pos`.
 * Returns null when `pos` sits on a blank line.
 */
function paragraphAt(state: EditorState, pos: number): Paragraph | null {
  const line = state.doc.lineAt(pos);
  if (line.text.trim() === '') return null;

  // ── Blockquote: contiguous ">" lines form one paragraph ──
  if (QUOTE_LINE.test(line.text)) {
    let start = line.number;
    while (start > 1 && QUOTE_LINE.test(state.doc.line(start - 1).text)) start--;
    let end = line.number;
    while (end < state.doc.lines && QUOTE_LINE.test(state.doc.line(end + 1).text)) end++;
    return paragraphOf(state, start, end);
  }

  // ── List item: a marker line or one of its continuation lines ──
  const marker = LIST_MARKER.test(line.text);
  const continuation = !marker && /^\s/.test(line.text);
  if (marker || continuation) {
    let start = line.number;
    if (continuation) {
      // Walk up through indented continuation lines to the item's marker.
      while (start > 1) {
        const prev = state.doc.line(start - 1);
        if (prev.text.trim() === '') break;
        if (LIST_MARKER.test(prev.text)) { start--; break; }
        if (!/^\s/.test(prev.text)) break;
        start--;
      }
    }
    let end = line.number;
    while (end < state.doc.lines) {
      const next = state.doc.line(end + 1);
      if (next.text.trim() === '' || LIST_MARKER.test(next.text)) break;
      end++;
    }
    return paragraphOf(state, start, end);
  }

  // ── Plain paragraph: stops at blank, list-marker and quote lines ──
  let start = line.number;
  while (start > 1) {
    const prev = state.doc.line(start - 1);
    if (prev.text.trim() === '' || LIST_MARKER.test(prev.text) || QUOTE_LINE.test(prev.text)) break;
    start--;
  }
  let end = line.number;
  while (end < state.doc.lines) {
    const next = state.doc.line(end + 1);
    if (next.text.trim() === '' || LIST_MARKER.test(next.text) || QUOTE_LINE.test(next.text)) break;
    end++;
  }
  return paragraphOf(state, start, end);
}
