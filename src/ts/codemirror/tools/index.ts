/**
 * tools/index.ts — Registry of text tools for the Ctrl+P tool menu.
 *
 * Each tool lives in its own module in this directory and applies
 * its change to the given EditorView with a single dispatch, so one
 * Ctrl+Z undoes the whole operation.
 */

import type { EditorView } from '@codemirror/view';
import { reflow } from './reflow.js';
import { sortLines } from './sort.js';
import { reverseLines } from './reverse.js';
import { renumberList } from './renumber.js';

export interface Tool {
  /** Stable identifier, used for docs and testing. */
  readonly id: string;
  /** Label shown in the tool menu. */
  readonly label: string;
  /** One-line description shown next to the label. */
  readonly description: string;
  /** Apply the tool to the current editor state. */
  run(view: EditorView): void;
}

/** All registered tools, in the order they appear in the menu. */
export const tools: readonly Tool[] = [
  {
    id: 'reflow',
    label: 'Re-flow paragraph',
    description: 'Wrap the paragraph under the cursor to a given line width',
    run: reflow,
  },
  {
    id: 'sort',
    label: 'Sort lines',
    description: 'Sort the selected lines (or the whole document) alphabetically',
    run: sortLines,
  },
  {
    id: 'reverse',
    label: 'Reverse lines',
    description: 'Reverse the order of the selected lines (or the whole document)',
    run: reverseLines,
  },
  {
    id: 'renumber',
    label: 'Renumber list',
    description: 'Renumber the numbered list under the cursor sequentially',
    run: renumberList,
  },
];
