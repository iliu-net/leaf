/**
 * Tests for src/ts/codemirror/tools/*.ts — pure state transforms,
 * no DOM needed (tools only touch state/dispatch).
 */

import { describe, it, expect } from 'vitest';
import { EditorState, EditorSelection } from '@codemirror/state';
import { sortLines } from '../../src/ts/codemirror/tools/sort.ts';
import { reverseLines } from '../../src/ts/codemirror/tools/reverse.ts';
import { renumberList } from '../../src/ts/codemirror/tools/renumber.ts';
import { reflowParagraph, wrap, DEFAULT_WIDTH } from '../../src/ts/codemirror/tools/reflow.ts';
import { tools } from '../../src/ts/codemirror/tools/index.ts';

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

describe('tool registry', () => {
  it('registers reflow, sort, reverse and renumber in order', () => {
    expect(tools.map(t => t.id)).toEqual(['reflow', 'sort', 'reverse', 'renumber']);
    expect(tools.every(t => typeof t.run === 'function')).toBe(true);
  });

  it('reflow default width is 78', () => {
    expect(DEFAULT_WIDTH).toBe(78);
  });
});

describe('sortLines', () => {
  it('sorts the selected lines', () => {
    const s = apply(sortLines, 'pear\napple\nbanana', 0, 5);
    expect(s.doc.toString()).toBe('apple\npear\nbanana');
  });

  it('sorts the whole document when nothing is selected', () => {
    const s = apply(sortLines, 'c\nb\na', 1);
    expect(s.doc.toString()).toBe('a\nb\nc');
  });

  it('does not touch lines outside the selection', () => {
    const s = apply(sortLines, 'z\nc\nb\na\ny', 2, 9);
    expect(s.doc.toString()).toBe('z\na\nb\nc\ny');
  });

  it('is a no-op for a single line', () => {
    expect(apply(sortLines, 'only', 0)).toBeNull();
  });

  it('is a no-op when already sorted', () => {
    expect(apply(sortLines, 'a\nb\nc', 0)).toBeNull();
  });

  it('selects the sorted range afterwards', () => {
    const s = apply(sortLines, 'b\na', 0);
    expect(s.selection.main.from).toBe(0);
    expect(s.selection.main.to).toBe(3);
  });
});

describe('reverseLines', () => {
  it('reverses the selected lines', () => {
    const s = apply(reverseLines, 'a\nb\nc\nd', 2, 5);
    expect(s.doc.toString()).toBe('a\nc\nb\nd');
  });

  it('reverses the whole document when nothing is selected', () => {
    const s = apply(reverseLines, 'a\nb\nc', 1);
    expect(s.doc.toString()).toBe('c\nb\na');
  });

  it('is a no-op for a single line', () => {
    expect(apply(reverseLines, 'only', 0)).toBeNull();
  });

  it('is a no-op when all lines are identical', () => {
    expect(apply(reverseLines, 'x\nx\nx', 0)).toBeNull();
  });
});

describe('renumberList', () => {
  it('renumbers the contiguous list under the cursor sequentially', () => {
    const s = apply(renumberList, '3. three\n4. four\n5. five', 2);
    expect(s.doc.toString()).toBe('1. three\n2. four\n3. five');
  });

  it('leaves an already-sequential list alone', () => {
    expect(apply(renumberList, '1. one\n2. two', 2)).toBeNull();
  });

  it('only touches the list the cursor is on, not the one above', () => {
    const s = apply(renumberList, '9. a\n10. b\n\n9. c\n9. d', 14);
    expect(s.doc.toString()).toBe('9. a\n10. b\n\n1. c\n2. d');
  });

  it('preserves indentation and text after the number', () => {
    const s = apply(renumberList, '  7. deep\n  3. deeper', 8);
    // leading indentation kept, numbers renumbered from 1
    expect(s.doc.toString()).toBe('  1. deep\n  2. deeper');
  });

  it('is a no-op when the cursor is not on a numbered item', () => {
    expect(apply(renumberList, 'plain text\n1. one', 2)).toBeNull();
  });

  it('keeps the selection mapped through the change', () => {
    const s = apply(renumberList, '5. five\n6. six\n7. seven', 0, 8);
    expect(s.doc.toString()).toBe('1. five\n2. six\n3. seven');
    expect(s.selection.main.from).toBe(0);
    expect(s.selection.main.to).toBe(8);
  });
});

describe('wrap', () => {
  it('wraps words at the given width', () => {
    expect(wrap('one two three four', 8)).toEqual(['one two', 'three', 'four']);
  });

  it('keeps words longer than the width unbroken', () => {
    expect(wrap('abcdefgh', 4)).toEqual(['abcdefgh']);
  });

  it('collapses runs of whitespace', () => {
    expect(wrap('a   b\n\tc', 10)).toEqual(['a b c']);
  });

  it('returns a single empty line for empty input', () => {
    expect(wrap('   ', 10)).toEqual(['']);
  });
});

describe('reflowParagraph', () => {
  it('re-flows a plain paragraph to the given width', () => {
    const s = apply(
      reflowParagraph,
      'The quick brown fox\njumps over the lazy dog', 4, 4, 20,
    );
    expect(s.doc.toString()).toBe('The quick brown fox\njumps over the lazy\ndog');
  });

  it('is a no-op when the paragraph is already at the target width', () => {
    expect(apply(reflowParagraph, 'a b c', 1, 1, 5)).toBeNull();
  });

  it('preserves the blockquote prefix', () => {
    const s = apply(
      reflowParagraph,
      '> the quick brown fox\n> jumps over the lazy', 3, 3, 20,
    );
    expect(s.doc.toString()).toBe('> the quick brown\n> fox jumps over the\n> lazy');
  });

  it('preserves the list marker and indents continuation lines', () => {
    const s = apply(reflowParagraph, '- the quick brown fox\n  jumps over the lazy dog', 4, 4, 20);
    expect(s.doc.toString()).toBe('- the quick brown\n  fox jumps over the\n  lazy dog');
  });

  it('does not merge distinct list items', () => {
    const s = apply(reflowParagraph, '- the quick brown fox jumps\n- over the lazy dog', 4, 4, 12);
    expect(s.doc.toString()).toBe('- the quick\n  brown fox\n  jumps\n- over the lazy dog');
  });

  it('stops at blank lines', () => {
    const s = apply(reflowParagraph, 'short words here\n\nsecond paragraph', 4, 4, 8);
    expect(s.doc.toString()).toBe('short\nwords\nhere\n\nsecond paragraph');
  });

  it('is a no-op on a blank line', () => {
    expect(apply(reflowParagraph, 'a\n\nb', 2, 2, 10)).toBeNull();
  });
});
