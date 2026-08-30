/**
 * markdown-commands.ts — Markdown formatting commands and keybindings.
 *
 * Shortcuts follow popular markdown-editor conventions (Obsidian, Typora,
 * Google Docs):
 *
 *   Ctrl+B bold · Ctrl+I italic · Ctrl+U underline (<u>) ·
 *   Ctrl+Shift+S strikethrough · Ctrl+` inline code ·
 *   Ctrl+Shift+` code block · Ctrl+K link · Ctrl+1..6 headings ·
 *   Ctrl+Shift+8 bullet list · Ctrl+Shift+7 numbered list ·
 *   Ctrl+Shift+. blockquote · Ctrl+L checkbox · Ctrl+T table ·
 *   Ctrl+Shift+- horizontal rule
 *
 * Toggle semantics: with a selection (or the word under the cursor when
 * nothing is selected) the command wraps the text — or unwraps it if it
 * is already wrapped.  Line-prefix commands (headings, lists, quotes,
 * checkboxes) operate on every line covered by the selection.
 */

import {
  EditorSelection,
  type ChangeSpec,
  type EditorState,
  type TransactionSpec,
} from '@codemirror/state';
import type { EditorView, KeyBinding } from '@codemirror/view';

/* ── Helpers ──────────────────────────────────────────────────────────────── */

/** Lines covered by the main selection, in ascending order. */
function selectedLines(state: EditorState): { from: number; to: number }[] {
  const lines: { from: number; to: number }[] = [];
  const { from, to } = state.selection.main;
  for (let pos = from; pos <= to;) {
    const line = state.doc.lineAt(pos);
    lines.push({ from: line.from, to: line.to });
    pos = line.to + 1;
  }
  return lines;
}

/**
 * Toggle a line prefix across the selected lines.  If every line already
 * has the prefix it is stripped; otherwise it is applied (for numbered
 * lists, `add` receives the 0-based index within the selection).
 */
function toggleLinePrefixes(
  view: EditorView,
  hasPrefix: (text: string) => boolean,
  strip: (text: string) => string,
  add: (text: string, index: number) => string,
): boolean {
  const { state } = view;
  const lines = selectedLines(state);
  if (lines.length === 0) return false;

  const allHave = lines.every(l => hasPrefix(state.doc.sliceString(l.from, l.to)));

  const changes: ChangeSpec[] = [];
  lines.forEach((l, i) => {
    const text = state.doc.sliceString(l.from, l.to);
    const next = allHave ? strip(text) : add(text, i);
    if (next !== text) changes.push({ from: l.from, to: l.to, insert: next });
  });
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

/**
 * Toggle inline markup (**, *, ~~, `<u>`, `…) around the selection, or
 * around the word under the cursor when nothing is selected.
 *
 * Unwraps when the selection includes the markers, OR when the markers
 * sit immediately outside the selection (the state left by a previous
 * wrap) — so pressing the shortcut twice always returns to plain text.
 * With no word available the markers are inserted with the cursor
 * placed between them.
 */
function toggleMarkup(view: EditorView, open: string, close: string = open): boolean {
  const { state } = view;
  let from = state.selection.main.from;
  let to = state.selection.main.to;
  let text = state.doc.sliceString(from, to);

  if (from === to) {
    const word = state.wordAt(from);
    if (word) {
      from = word.from;
      to = word.to;
      text = state.doc.sliceString(from, to);
    }
  }

  const empty = from === to;

  // Markers included in the selection — unwrap.
  if (!empty && text.length >= open.length + close.length &&
      text.startsWith(open) && text.endsWith(close)) {
    const inner = text.slice(open.length, text.length - close.length);
    view.dispatch({
      changes: { from, to, insert: inner },
      selection: { anchor: from, head: from + inner.length },
      userEvent: 'input',
    });
    return true;
  }

  // Markers sitting immediately outside the selection — unwrap them.
  // (Bold **word** → italic *word* also falls out of this naturally.)
  if (!empty) {
    const before = state.doc.sliceString(Math.max(0, from - open.length), from);
    const after = state.doc.sliceString(to, Math.min(state.doc.length, to + close.length));
    if (before === open && after === close) {
      view.dispatch({
        changes: [
          { from: from - open.length, to: from },
          { from: to, to: to + close.length },
        ],
        selection: { anchor: from - open.length, head: to - open.length },
        userEvent: 'input',
      });
      return true;
    }
  }

  if (empty) {
    view.dispatch({
      changes: { from, insert: open + close },
      selection: { anchor: from + open.length },
      userEvent: 'input',
    });
    return true;
  }

  view.dispatch({
    changes: { from, to, insert: open + text + close },
    selection: { anchor: from + open.length, head: from + open.length + text.length },
    userEvent: 'input',
  });
  return true;
}

/* ── Inline formatting ────────────────────────────────────────────────────── */

export function toggleBold(view: EditorView): boolean {
  return toggleMarkup(view, '**');
}

export function toggleItalic(view: EditorView): boolean {
  return toggleMarkup(view, '*');
}

export function toggleStrikethrough(view: EditorView): boolean {
  return toggleMarkup(view, '~~');
}

/** Underline is not standard markdown — implemented with HTML `<u>…</u>`. */
export function toggleUnderline(view: EditorView): boolean {
  return toggleMarkup(view, '<u>', '</u>');
}

/**
 * Inline code for single-line selections; multi-line selections are
 * fenced as a code block instead.
 */
export function toggleCode(view: EditorView): boolean {
  const text = view.state.doc.sliceString(
    view.state.selection.main.from,
    view.state.selection.main.to,
  );
  if (text.includes('\n')) return toggleCodeBlock(view);
  return toggleMarkup(view, '`');
}

export function toggleCodeBlock(view: EditorView): boolean {
  const { state } = view;
  const { from, to } = state.selection.main;
  const startLine = state.doc.lineAt(from);
  const endLine = state.doc.lineAt(to);
  const text = state.doc.sliceString(startLine.from, endLine.to);

  if (text.startsWith('```') && text.endsWith('```')) {
    // Strip the fences plus the adjacent blank lines.
    let inner = text.slice(3, text.length - 3);
    const lead = inner.startsWith('\n') ? 1 : 0;
    const trail = inner.endsWith('\n') ? 1 : 0;
    inner = inner.slice(lead, inner.length - trail);
    const shift = 3 + lead;
    const anchor = Math.max(0, Math.min(from - shift, inner.length));
    const head = Math.max(0, Math.min(to - shift, inner.length));
    view.dispatch({
      changes: { from: startLine.from, to: endLine.to, insert: inner },
      selection: { anchor, head },
      userEvent: 'input',
    });
    return true;
  }

  const wrapped = '```\n' + text + '\n```';
  view.dispatch({
    changes: { from: startLine.from, to: endLine.to, insert: wrapped },
    selection: { anchor: from + 4, head: to + 4 },
    userEvent: 'input',
  });
  return true;
}

/* ── Links ────────────────────────────────────────────────────────────────── */

export function insertLink(view: EditorView): boolean {
  const { state } = view;
  let from = state.selection.main.from;
  let to = state.selection.main.to;
  let text = state.doc.sliceString(from, to);

  if (from === to) {
    const word = state.wordAt(from);
    if (word) {
      from = word.from;
      to = word.to;
      text = state.doc.sliceString(from, to);
    }
  }

  // A selection that looks like a URL becomes the target: [](url),
  // with the cursor inside the brackets to type the label.
  if (/^(?:https?:\/\/|mailto:|file:)/i.test(text.trim())) {
    view.dispatch({
      changes: { from, to, insert: `[](${text})` },
      selection: { anchor: from + 1 },
      userEvent: 'input',
    });
    return true;
  }

  // [label](url) with "url" selected so typing replaces it.
  const open = from + 1 + text.length + 1;
  view.dispatch({
    changes: { from, to, insert: `[${text}](url)` },
    selection: { anchor: open, head: open + 3 },
    userEvent: 'input',
  });
  return true;
}

/* ── Structural (line-prefix) commands ────────────────────────────────────── */

function headingLevel(text: string): number | null {
  const m = /^(#{1,6})\s/.exec(text);
  return m ? m[1].length : null;
}

export function toggleHeading(view: EditorView, level: number): boolean {
  const target = '#'.repeat(level) + ' ';
  return toggleLinePrefixes(
    view,
    (text) => headingLevel(text) === level,
    (text) => text.replace(/^#{1,6}\s+/, ''),
    (text) => {
      const current = headingLevel(text);
      if (current !== null) return text.replace(/^#{1,6}\s+/, target);
      return target + text;
    },
  );
}

export function toggleBlockquote(view: EditorView): boolean {
  return toggleLinePrefixes(
    view,
    (text) => /^> /.test(text),
    (text) => text.replace(/^(?:> )+/, ''),
    (text) => '> ' + text,
  );
}

export function toggleBulletList(view: EditorView): boolean {
  return toggleLinePrefixes(
    view,
    (text) => /^- /.test(text),
    (text) => text.replace(/^- /, ''),
    (text) => '- ' + text,
  );
}

export function toggleNumberedList(view: EditorView): boolean {
  return toggleLinePrefixes(
    view,
    (text) => /^\d+\. /.test(text),
    (text) => text.replace(/^\d+\. /, ''),
    (text, index) => `${index + 1}. ${text}`,
  );
}

/** Per-line transition: plain → `- [ ]` → `- [x]` → plain. */
export function toggleCheckbox(view: EditorView): boolean {
  const { state } = view;
  const lines = selectedLines(state);
  if (lines.length === 0) return false;

  const changes: ChangeSpec[] = [];
  lines.forEach((l) => {
    const text = state.doc.sliceString(l.from, l.to);
    let next: string | null = null;
    if (/^- \[ \]/.test(text)) next = text.replace(/^- \[ \]/, '- [x]');
    else if (/^- \[x\]/.test(text)) next = text.replace(/^- \[[ x]\] ?/, '');
    else next = '- [ ] ' + text;
    if (next !== text) changes.push({ from: l.from, to: l.to, insert: next });
  });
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

/* ── Insertions ───────────────────────────────────────────────────────────── */

export function insertHorizontalRule(view: EditorView): boolean {
  const { state } = view;
  const { from, to } = state.selection.main;
  const line = state.doc.lineAt(from);
  const atStart = state.doc.sliceString(line.from, from).trim() === '';
  const atEnd = state.doc.sliceString(from, line.to).trim() === '';
  const insert = (atStart && atEnd) ? '---\n' : atStart ? '---\n\n' : '\n\n---\n\n';
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    userEvent: 'input',
  });
  return true;
}

const TABLE_ROW = /^\s*\|.*\|\s*$/;
/** Separator rows: only |, -, : and whitespace, with at least one dash. */
const TABLE_SEPARATOR = /^\s*\|?[\s:\-|]+\|?\s*$/;

/**
 * When the cursor is inside a pipe table (a contiguous run of table rows
 * containing a separator row), append an empty column to it.  Returns
 * false when the cursor is not in a table.
 */
export function addTableColumn(view: EditorView): boolean {
  const { state } = view;
  const cursorLine = state.doc.lineAt(state.selection.main.from);
  if (!TABLE_ROW.test(cursorLine.text)) return false;

  // Expand to the contiguous run of table lines around the cursor.
  let startLine = cursorLine;
  while (startLine.number > 1) {
    const prev = state.doc.line(startLine.number - 1);
    if (!TABLE_ROW.test(prev.text)) break;
    startLine = prev;
  }
  let endLine = cursorLine;
  while (endLine.number < state.doc.lines) {
    const next = state.doc.line(endLine.number + 1);
    if (!TABLE_ROW.test(next.text)) break;
    endLine = next;
  }

  // A real (GFM) table has a separator row — without one, this is not a
  // table and the caller should fall back to inserting a new table.
  let hasSeparator = false;
  for (let n = startLine.number; n <= endLine.number; n++) {
    const text = state.doc.line(n).text;
    if (TABLE_SEPARATOR.test(text) && text.includes('-')) {
      hasSeparator = true;
      break;
    }
  }
  if (!hasSeparator) return false;

  const changes: ChangeSpec[] = [];
  let cursor: number | null = null;
  for (let n = startLine.number; n <= endLine.number; n++) {
    const line = state.doc.line(n);
    const isSeparator = TABLE_SEPARATOR.test(line.text) && line.text.includes('-');
    // Append after the final pipe (before any trailing whitespace).
    const at = line.from + line.text.lastIndexOf('|') + 1;
    changes.push({ from: at, to: at, insert: isSeparator ? '---|' : '  |' });
    if (n === cursorLine.number && !isSeparator) {
      cursor = at + 2; // inside the new empty cell
    }
  }

  view.dispatch({
    changes,
    selection: cursor !== null ? { anchor: cursor } : undefined,
    scrollIntoView: true,
    userEvent: 'input',
  });
  return true;
}

/**
 * Insert a 2-column pipe table (header + separator + body row) with the
 * cursor in the first header cell — or, when the cursor is already inside
 * a table, add a column to it.
 */
export function insertTable(view: EditorView): boolean {
  if (addTableColumn(view)) return true;

  const { state } = view;
  const { from, to } = state.selection.main;
  const table = '|  |  |\n|---|---|\n|  |  |\n';
  view.dispatch({
    changes: { from, to, insert: table },
    selection: { anchor: from + 2 },
    userEvent: 'input',
  });
  return true;
}

/* ── Keybindings ──────────────────────────────────────────────────────────── */

export const markdownKeybindings: readonly KeyBinding[] = [
  { key: 'Mod-b', run: toggleBold },
  { key: 'Mod-i', run: toggleItalic },
  { key: 'Mod-u', run: toggleUnderline },
  { key: 'Mod-Shift-s', run: toggleStrikethrough },
  { key: 'Mod-`', run: toggleCode },
  { key: 'Mod-Shift-`', run: toggleCodeBlock },
  { key: 'Mod-k', run: insertLink },
  { key: 'Mod-1', run: (v) => toggleHeading(v, 1) },
  { key: 'Mod-2', run: (v) => toggleHeading(v, 2) },
  { key: 'Mod-3', run: (v) => toggleHeading(v, 3) },
  { key: 'Mod-4', run: (v) => toggleHeading(v, 4) },
  { key: 'Mod-5', run: (v) => toggleHeading(v, 5) },
  { key: 'Mod-6', run: (v) => toggleHeading(v, 6) },
  { key: 'Ctrl-l', run: toggleCheckbox },
  // Ctrl+T is browser-reserved (new tab); Ctrl+Shift+T was verified in
  // the browser to reach the page and is overridable.
  { key: 'Ctrl-Shift-t', run: insertTable },
  { key: 'Mod-Shift-8', run: toggleBulletList },
  { key: 'Mod-Shift-7', run: toggleNumberedList },
  { key: 'Mod-Shift-.', run: toggleBlockquote },
  { key: 'Mod-Shift--', run: insertHorizontalRule },
];
