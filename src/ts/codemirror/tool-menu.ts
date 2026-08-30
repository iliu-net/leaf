/**
 * tool-menu.ts — Ctrl+P command palette for text tools.
 *
 * Opens a panel docked at the top of the editor listing the tools
 * registered in ./tools/.  The palette is fully keyboard driven:
 *
 *   Ctrl+P / Ctrl+Shift+P  open (Ctrl+P also closes when open)
 *   ↑ ↓                    move selection
 *   Enter                  run the selected tool
 *   Escape                 close
 *   typing                 filter by label / description
 *   Backspace              edit the filter
 *
 * While the menu is open a capture-phase keydown listener on the
 * editor root runs a dedicated keymap scope (leaf-tool-menu), so
 * the editor's own keybindings never fire underneath the menu.
 */

import {
  EditorView, keymap, runScopeHandlers, showPanel,
  type KeyBinding, type Panel,
} from '@codemirror/view';
import { StateEffect, StateField } from '@codemirror/state';
import { tools, type Tool } from './tools/index.js';

/** Keymap scope used while the menu is open. */
const SCOPE = 'leaf-tool-menu';

interface MenuState {
  open: boolean;
  query: string;
  selected: number;
}

const openMenuEffect = StateEffect.define<null>();
const closeMenuEffect = StateEffect.define<null>();
const setMenuQueryEffect = StateEffect.define<string>();
const setMenuSelectionEffect = StateEffect.define<number>();
const moveMenuSelectionEffect = StateEffect.define<number>();

/** Tools matching the current filter query (case-insensitive). */
function filterTools(query: string): readonly Tool[] {
  const q = query.trim().toLowerCase();
  if (!q) return tools;
  return tools.filter(tool =>
    tool.label.toLowerCase().includes(q) ||
    tool.description.toLowerCase().includes(q),
  );
}

/* ── Menu state ──────────────────────────────────────────────────────────── */

const menuField = StateField.define<MenuState>({
  create: () => ({ open: false, query: '', selected: 0 }),
  update(value, tr) {
    let next = value;
    for (const effect of tr.effects) {
      if (effect.is(openMenuEffect)) {
        next = { open: true, query: '', selected: 0 };
      } else if (effect.is(closeMenuEffect)) {
        next = { open: false, query: '', selected: 0 };
      } else if (effect.is(setMenuQueryEffect)) {
        const count = filterTools(effect.value).length;
        next = {
          open: next.open,
          query: effect.value,
          selected: Math.min(next.selected, Math.max(0, count - 1)),
        };
      } else if (effect.is(setMenuSelectionEffect)) {
        const count = filterTools(next.query).length;
        next = { open: next.open, query: next.query, selected: count ? Math.min(effect.value, count - 1) : 0 };
      } else if (effect.is(moveMenuSelectionEffect)) {
        const count = filterTools(next.query).length;
        next = {
          open: next.open,
          query: next.query,
          selected: count === 0 ? 0 : (next.selected + effect.value + count) % count,
        };
      }
    }
    return next;
  },
  // The panel exists exactly while the menu is open — closing the
  // menu tears it (and its capture-phase listeners) back down.
  provide: (field) => showPanel.from(field, (menu) => (menu.open ? toolMenuPanel : null)),
});

/* ── Menu commands ───────────────────────────────────────────────────────── */

function toggleMenu(view: EditorView): boolean {
  const menu = view.state.field(menuField);
  view.dispatch({ effects: (menu.open ? closeMenuEffect : openMenuEffect).of(null) });
  return true;
}

function closeMenu(view: EditorView): boolean {
  view.dispatch({ effects: closeMenuEffect.of(null) });
  return true;
}

/** Close the menu and run the tool at `index` in the filtered list. */
function runToolAt(view: EditorView, index: number): void {
  const menu = view.state.field(menuField);
  const tool = filterTools(menu.query)[index];
  view.dispatch({ effects: closeMenuEffect.of(null) });
  if (tool) tool.run(view);
}

/** Run the tool currently highlighted, then close the menu. */
function runSelected(view: EditorView): boolean {
  const menu = view.state.field(menuField);
  const index = Math.min(menu.selected, Math.max(0, filterTools(menu.query).length - 1));
  runToolAt(view, index);
  return true;
}

function moveSelection(view: EditorView, delta: number): boolean {
  view.dispatch({ effects: moveMenuSelectionEffect.of(delta) });
  return true;
}

/** Filter handler — consumes printable characters into the query. */
function typeQuery(view: EditorView, event: KeyboardEvent): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  if (event.key.length !== 1) return false;
  const menu = view.state.field(menuField);
  view.dispatch({ effects: setMenuQueryEffect.of(menu.query + event.key) });
  return true;
}

function backspaceQuery(view: EditorView): boolean {
  const menu = view.state.field(menuField);
  if (!menu.query) return true;
  view.dispatch({ effects: setMenuQueryEffect.of(menu.query.slice(0, -1)) });
  return true;
}

/* ── Scoped keymap (active only while the menu is open) ─────────────────── */

const menuKeymap: readonly KeyBinding[] = [
  { key: 'ArrowDown', scope: SCOPE, run: (view) => moveSelection(view, 1) },
  { key: 'ArrowUp', scope: SCOPE, run: (view) => moveSelection(view, -1) },
  { key: 'Enter', scope: SCOPE, run: runSelected },
  { key: 'Escape', scope: SCOPE, run: closeMenu },
  { key: 'Mod-p', scope: SCOPE, run: closeMenu },
  { key: 'Mod-Shift-p', scope: SCOPE, run: closeMenu },
  { key: 'Backspace', scope: SCOPE, run: backspaceQuery },
  // Fallback for every key not bound above — filtering characters.
  { any: typeQuery, scope: SCOPE },
];

/* ── Panel ───────────────────────────────────────────────────────────────── */

function toolMenuPanel(view: EditorView): Panel {
  const dom = document.createElement('div');
  dom.className = 'cm-leaf-tool-menu';
  dom.setAttribute('role', 'menu');

  // Filter display — read-only, with a fake blinking caret.
  const queryRow = document.createElement('div');
  queryRow.className = 'cm-leaf-tool-menu-query';
  dom.appendChild(queryRow);

  const list = document.createElement('ul');
  list.className = 'cm-leaf-tool-menu-list';
  dom.appendChild(list);

  const hint = document.createElement('div');
  hint.className = 'cm-leaf-tool-menu-hint';
  hint.textContent = '↑↓ navigate · Enter run · type to filter · Esc close';
  dom.appendChild(hint);

  function render(): void {
    const menu = view.state.field(menuField);
    const items = filterTools(menu.query);
    const selected = Math.max(0, Math.min(menu.selected, items.length - 1));

    // Query bar
    queryRow.textContent = '';
    const text = document.createElement('span');
    text.textContent = menu.query;
    const caret = document.createElement('span');
    caret.className = 'cm-leaf-tool-menu-caret';
    queryRow.append(text, caret);

    // Item list
    list.textContent = '';
    if (items.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'cm-leaf-tool-menu-empty';
      empty.textContent = 'No matching tools';
      list.appendChild(empty);
      return;
    }

    items.forEach((tool, i) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'menuitem');
      if (i === selected) li.setAttribute('aria-selected', 'true');

      const label = document.createElement('span');
      label.className = 'cm-leaf-tool-menu-label';
      label.textContent = tool.label;
      const description = document.createElement('span');
      description.className = 'cm-leaf-tool-menu-desc';
      description.textContent = tool.description;
      li.append(label, description);

      // Hover tracks the highlight; mousedown runs (preventDefault
      // keeps focus in the editor content).
      li.addEventListener('mousemove', () => {
        if (view.state.field(menuField).selected !== i) {
          view.dispatch({ effects: setMenuSelectionEffect.of(i) });
        }
      });
      li.addEventListener('mousedown', (event) => {
        event.preventDefault();
        runToolAt(view, i);
      });

      list.appendChild(li);
    });
  }

  // Capture-phase handlers on the editor root: they run before the
  // editor content's own keymap, so keys are consumed while the menu
  // is open and never reach the document.
  function onKeyDown(event: KeyboardEvent): void {
    if (event.isComposing) return; // let IME composition reach the editor
    if (runScopeHandlers(view, event, SCOPE)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function onMouseDown(event: MouseEvent): void {
    // Clicking back into the editor closes the menu.
    if (!dom.contains(event.target as Node)) {
      view.dispatch({ effects: closeMenuEffect.of(null) });
    }
  }

  view.dom.addEventListener('keydown', onKeyDown, true);
  view.dom.addEventListener('mousedown', onMouseDown, true);

  render();

  return {
    dom,
    top: true,
    update(update) {
      if (update.state.field(menuField) !== update.startState.field(menuField)) render();
    },
    destroy() {
      view.dom.removeEventListener('keydown', onKeyDown, true);
      view.dom.removeEventListener('mousedown', onMouseDown, true);
    },
  };
}

/* ── Extension ───────────────────────────────────────────────────────────── */

/**
 * Extension wiring the tool menu into an editor: the Ctrl+P keymap,
 * the scoped menu keymap, and the panel facet driven by menu state.
 */
export const toolMenu = [
  keymap.of([
    // Mod-p is free inside CodeMirror; preventDefault stops the
    // browser print dialog (Ctrl+P) from stealing the shortcut.
    // Mod-Shift-p is provided as an alternative for browsers that
    // refuse to hand Ctrl+P over to the page.
    { key: 'Mod-p', run: toggleMenu, preventDefault: true },
    { key: 'Mod-Shift-p', run: toggleMenu, preventDefault: true },
  ]),
  keymap.of(menuKeymap),
  menuField,
];
