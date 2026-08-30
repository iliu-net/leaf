/**
 * Tests for src/ts/codemirror/markdown-commands.ts — pure state
 * transforms, no DOM needed (commands only touch state/dispatch).
 */

import { describe, it, expect } from 'vitest';
import { EditorState, EditorSelection } from '@codemirror/state';
import {
  toggleBold, toggleItalic, toggleUnderline, toggleStrikethrough,
  toggleCode, toggleCodeBlock, insertLink, toggleHeading, toggleCheckbox,
  toggleBulletList, toggleNumberedList, toggleBlockquote,
  insertHorizontalRule, insertTable, addTableColumn, markdownKeybindings,
} from '../../src/ts/codemirror/markdown-commands.ts';

/** Run a command against a state; returns the resulting state or null. */
function apply(command, doc, anchor, head = anchor, ...args) {
  const state = EditorState.create({
    doc,
    selection: EditorSelection.range(anchor, head),
  });
  let result = null;
  const view = {
    state,
    dispatch(spec) { result = state.update(spec).state; },
  };
  const ok = command(view, ...args);
  return ok ? result : null;
}

describe('toggleBold', () => {
  it('wraps the selection', () => {
    const s = apply(toggleBold, 'hello world', 6, 11);
    expect(s.doc.toString()).toBe('hello **world**');
    expect(s.selection.main.anchor).toBe(8);
    expect(s.selection.main.head).toBe(13);
  });

  it('unwraps an already-bold selection', () => {
    const s = apply(toggleBold, 'hello **world**', 6, 15);
    expect(s.doc.toString()).toBe('hello world');
  });

  it('wraps the word under the cursor when nothing is selected', () => {
    const s = apply(toggleBold, 'hello world', 7);
    expect(s.doc.toString()).toBe('hello **world**');
  });

  it('unwraps when only the inner word is selected (state left by a previous wrap)', () => {
    // After wrapping, the command selects the text without the markers —
    // pressing the shortcut again must unwrap.
    const s = apply(toggleBold, 'hello **world**', 8, 13);
    expect(s.doc.toString()).toBe('hello world');
    expect(s.selection.main.anchor).toBe(6);
    expect(s.selection.main.head).toBe(11);
  });

  it('unwraps when the cursor sits inside a wrapped word', () => {
    const s = apply(toggleBold, 'hello **world**', 10);
    expect(s.doc.toString()).toBe('hello world');
  });

  it('italic inside bold removes one asterisk pair (bold → italic)', () => {
    const s = apply(toggleItalic, 'hello **world**', 8, 13);
    expect(s.doc.toString()).toBe('hello *world*');
  });

  it('inserts markers with cursor between them when no word is available', () => {
    const s = apply(toggleBold, 'hello  world', 6);
    expect(s.doc.toString()).toBe('hello **** world');
    expect(s.selection.main.anchor).toBe(8);
  });
});

describe('toggleItalic / toggleStrikethrough / toggleUnderline', () => {
  it('toggles italic', () => {
    expect(apply(toggleItalic, 'hello world', 6, 11).doc.toString()).toBe('hello *world*');
    expect(apply(toggleItalic, 'hello *world*', 6, 13).doc.toString()).toBe('hello world');
  });

  it('toggles strikethrough', () => {
    expect(apply(toggleStrikethrough, 'hello world', 6, 11).doc.toString()).toBe('hello ~~world~~');
    expect(apply(toggleStrikethrough, 'hello ~~world~~', 6, 15).doc.toString()).toBe('hello world');
  });

  it('toggles underline with <u> tags', () => {
    expect(apply(toggleUnderline, 'hello world', 6, 11).doc.toString()).toBe('hello <u>world</u>');
    expect(apply(toggleUnderline, 'hello <u>world</u>', 6, 18).doc.toString()).toBe('hello world');
  });
});

describe('toggleCode / toggleCodeBlock', () => {
  it('toggles inline code for single-line selections', () => {
    expect(apply(toggleCode, 'say world now', 4, 9).doc.toString()).toBe('say `world` now');
    expect(apply(toggleCode, 'say `world` now', 4, 11).doc.toString()).toBe('say world now');
  });

  it('fences multi-line selections as a code block', () => {
    const s = apply(toggleCode, 'a\nb\nc', 2, 4);
    expect(s.doc.toString()).toBe('a\n```\nb\nc\n```');
  });

  it('toggles code block fences off when the whole block is selected', () => {
    expect(apply(toggleCodeBlock, '```\na\nb\n```', 1, 8).doc.toString()).toBe('a\nb');
  });
});

describe('insertLink', () => {
  it('wraps selection as label and selects the url placeholder', () => {
    const s = apply(insertLink, 'see hello here', 4, 9);
    expect(s.doc.toString()).toBe('see [hello](url) here');
    expect(s.selection.main.anchor).toBe(11);
    expect(s.selection.main.head).toBe(14);
  });

  it('uses a URL selection as the target', () => {
    const s = apply(insertLink, 'https://example.com', 0, 19);
    expect(s.doc.toString()).toBe('[](https://example.com)');
    expect(s.selection.main.anchor).toBe(1);
  });
});

describe('toggleHeading', () => {
  it('adds the heading prefix', () => {
    expect(apply(toggleHeading, 'some line', 0, 0, 2).doc.toString()).toBe('## some line');
  });

  it('replaces an existing heading level', () => {
    expect(apply(toggleHeading, '# some line', 0, 0, 3).doc.toString()).toBe('### some line');
  });

  it('removes the prefix when the level already matches', () => {
    expect(apply(toggleHeading, '## some line', 0, 0, 2).doc.toString()).toBe('some line');
  });

  it('applies to every selected line', () => {
    const s = apply(toggleHeading, 'one\ntwo', 0, 6, 1);
    expect(s.doc.toString()).toBe('# one\n# two');
  });
});

describe('line-prefix toggles', () => {
  it('toggles blockquote', () => {
    expect(apply(toggleBlockquote, 'a line', 0, 0).doc.toString()).toBe('> a line');
    expect(apply(toggleBlockquote, '> a line', 0, 0).doc.toString()).toBe('a line');
  });

  it('toggles bullet list', () => {
    expect(apply(toggleBulletList, 'a\nb', 0, 2).doc.toString()).toBe('- a\n- b');
    expect(apply(toggleBulletList, '- a\n- b', 0, 7).doc.toString()).toBe('a\nb');
  });

  it('numbers a numbered list sequentially', () => {
    expect(apply(toggleNumberedList, 'a\nb\nc', 0, 4).doc.toString()).toBe('1. a\n2. b\n3. c');
    expect(apply(toggleNumberedList, '1. a\n2. b', 0, 9).doc.toString()).toBe('a\nb');
  });

  it('cycles checkboxes plain → [ ] → [x] → plain', () => {
    expect(apply(toggleCheckbox, 'task', 0, 0).doc.toString()).toBe('- [ ] task');
    expect(apply(toggleCheckbox, '- [ ] task', 0, 0).doc.toString()).toBe('- [x] task');
    expect(apply(toggleCheckbox, '- [x] task', 0, 0).doc.toString()).toBe('task');
  });
});

describe('insertHorizontalRule / insertTable', () => {
  it('inserts a horizontal rule on an empty line', () => {
    const s = apply(insertHorizontalRule, 'before\n\nafter', 7);
    expect(s.doc.toString()).toBe('before\n---\n\nafter');
  });

  it('inserts a table with the cursor in the first header cell', () => {
    const s = apply(insertTable, 'text', 0);
    expect(s.doc.toString()).toBe('|  |  |\n|---|---|\n|  |  |\ntext');
    expect(s.selection.main.anchor).toBe(2);
  });
});

describe('addTableColumn', () => {
  const table = '| A | B |\n|---|---|\n| 1 | 2 |';

  it('appends an empty column to header, separator, and body rows', () => {
    // Cursor in the body row (position 23 = inside "| 1 | 2 |").
    const s = apply(addTableColumn, table, 23);
    expect(s.doc.toString()).toBe('| A | B |  |\n|---|---|---|\n| 1 | 2 |  |');
    // Cursor inside the new body cell (insert at 29 + 2).
    expect(s.selection.main.anchor).toBe(31);
  });

  it('places the cursor in the new header cell when on the header row', () => {
    const s = apply(addTableColumn, table, 2);
    expect(s.doc.toString()).toBe('| A | B |  |\n|---|---|---|\n| 1 | 2 |  |');
    // Header line ends at 9; cursor = 9 + 2.
    expect(s.selection.main.anchor).toBe(11);
  });

  it('keeps the cursor in the separator row (shifted by the header insert)', () => {
    const s = apply(addTableColumn, table, 12);
    expect(s.doc.toString()).toBe('| A | B |  |\n|---|---|---|\n| 1 | 2 |  |');
    // Cursor 12 maps through the 3-char insertion on line 1 → 15.
    expect(s.selection.main.anchor).toBe(15);
  });

  it('handles aligned separators', () => {
    const s = apply(addTableColumn, '| A | B |\n|:--|--:|\n| 1 | 2 |', 20);
    expect(s.doc.toString()).toBe('| A | B |  |\n|:--|--:|---|\n| 1 | 2 |  |');
  });

  it('does not treat a pipe line without a separator row as a table', () => {
    // insertTable falls back to inserting a new table at the cursor.
    const s = apply(insertTable, '| a | b |', 9);
    expect(s.doc.toString()).toBe('| a | b ||  |  |\n|---|---|\n|  |  |\n');
  });
});

describe('markdownKeybindings', () => {
  it('declares the expected chords', () => {
    const keys = markdownKeybindings.map(b => b.key);
    expect(keys).toEqual(expect.arrayContaining([
      'Mod-b', 'Mod-i', 'Mod-u', 'Mod-Shift-s',
      'Mod-`', 'Mod-Shift-`', 'Mod-k',
      'Mod-1', 'Mod-2', 'Mod-3', 'Mod-4', 'Mod-5', 'Mod-6',
      'Ctrl-l', 'Ctrl-Shift-t',
      'Mod-Shift-8', 'Mod-Shift-7', 'Mod-Shift-.', 'Mod-Shift--',
    ]));
  });
});
