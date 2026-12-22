# CodeMirror Editor — Interface & Customizations

This document describes the **Editor interface** exposed by the SPA's
CodeMirror 6 integration and the **customizations** composed into it.
All code lives in `src/ts/codemirror/`; the single React consumer is
`src/ts/components/CodeTab.tsx`.

---

## 1. The Editor Interface

Defined in `src/ts/codemirror/setup.ts`:

```ts
export interface CMView {
  readonly state: EditorState;
  dispatch(spec: TransactionSpec): void;
  destroy(): void;
  readonly dom: HTMLElement;
  focus(): void;
}

export type CMFactory = (parent: Element, initialDoc: string, onChange: () => void) => CMView;
```

### `CMView` — the editor instance handed to the React layer

CodeMirror's `EditorView` structurally satisfies `CMView`; the interface is
a deliberate **narrowing** of the CodeMirror surface so the React layer only
sees what it needs and never imports `@codemirror/*` directly (keeping that
heavy code in a lazily-loaded chunk).

| Member | Type | Semantics |
| --- | --- | --- |
| `state` | `EditorState` (readonly) | Current editor state. Consumers read `state.doc` and `state.selection` only. |
| `dispatch(spec)` | `(TransactionSpec) => void` | Applies a transaction. Used by `CodeTab` for external content sync and by `openSearchPanelWithQuery`. |
| `destroy()` | `() => void` | Tears the view down. Called by React on unmount (and re-called safely — `cmRef` is nulled after). |
| `dom` | `HTMLElement` (readonly) | The editor root element. |
| `focus()` | `() => void` | Returns keyboard focus to the editor. |

**Consumption contract (CodeTab.tsx):**

- **Lazy creation** — `createEditor` is reached via `import('../codemirror/setup.js')`
  inside a mount `useEffect`, so the CodeMirror chunk never blocks initial
  paint. If the import fails (e.g. chunk missing from the Service Worker
  cache offline), the component renders a fallback error message
  ("CodeMirror failed to load. Please reload the page.") — elsewhere the app
  falls back to a raw `<textarea>`.
- **Initial content** — the editor is initialized with the note *body only*;
  frontmatter is stripped by `parseFrontmatter` before passing `initialDoc`.
  The title input above the editor edits frontmatter separately.
- **`onChange` (dirty tracking)** — the callback is wired to
  `EditorView.updateListener` and fires on every `docChanged` update. CodeTab's
  handler reads `cmView.state.doc.toString()`, merges it with the current
  frontmatter via `replaceBody`, and pushes the result to React state
  (`setContent`).
- **Echo suppression** — CodeTab tracks `lastPushedRef` (the last content it
  pushed) and `displayedNoteRef` (which note CM is displaying). An incoming
  `activeNoteContent` equal to `lastPushed` for the same note is treated as
  the component's own change echoing back and is skipped.
- **External sync** — if content changed from outside (autosave revert,
  server sync, note switch), CodeTab dispatches a full-document replace and
  restores the cursor position, clamped to the new doc length, so the caret
  does not jump.
- **Lifecycle** — `destroy()` on unmount, guarded by a `cancelled` flag for
  the async load.

### `CMFactory` — the factory type

`(parent, initialDoc, onChange) => CMView`:

| Parameter | Type | Notes |
| --- | --- | --- |
| `parent` | `Element` | Mount point. CodeTab passes a `<div>` flex container. |
| `initialDoc` | `string` | Markdown body **without frontmatter**. |
| `onChange` | `() => void` | Invoked after every document change (see above). |

The concrete factory is `createEditor(parent, initialDoc, onChange)`.

**Module-level state:** `_activeCMView` remembers the most recently created
editor (the app has one at a time). `setCMTheme(theme)` reconfigures the
syntax compartment of that view and is exposed as
`window.__leafSetCMTheme` so `themes.ts` can retheme CodeMirror without
importing the heavy chunk. It is a safe no-op before the editor exists.

---

## 2. Extension Composition (`createEditor`)

No `basicSetup` is used — every extension is picked manually to keep the
bundle lean. The full composition, in array order:

### 2.1 Editing
`lineNumbers()`, `highlightActiveLine()`, `highlightActiveLineGutter()`,
`drawSelection()`, `dropCursor()`, `highlightSpecialChars()`,
`rectangularSelection()`, `crosshairCursor()`, `indentOnInput()`.

### 2.2 History & built-in keymaps
`history()` plus one merged `keymap.of([...])` containing, in order:

1. `defaultKeymap` **minus `Mod-i`**
2. `historyKeymap` **minus `Mod-u`**
3. `searchKeymap`
4. `foldKeymap`
5. `markdownKeymap` (from `@codemirror/lang-markdown`)
6. `indentWithTab`

`Mod-i` and `Mod-u` are filtered out so the custom `markdownKeybindings`
(below) can claim them for *italic* / *underline*.

### 2.3 Custom markdown formatting keybindings
`Prec.high(keymap.of(markdownKeybindings))` — high precedence so
bold/italic/underline etc. always win over other bindings of the same
chords. Implemented in `markdown-commands.ts` with toggle semantics:

| Shortcut | Command | Notes |
| --- | --- | --- |
| `Mod-b` | Bold `**…**` | Wraps selection, or word under cursor when nothing is selected. |
| `Mod-i` | Italic `*…*` | Reclaims the chord filtered from `defaultKeymap`. |
| `Mod-u` | Underline `<u>…</u>` | Not standard Markdown — HTML tag. Reclaims `Mod-u`. |
| `Mod-Shift-s` | Strikethrough `~~…~~` | |
| `` Mod-` `` | Inline code `` `…` `` | Multi-line selection is fenced as a code block instead. |
| `` Mod-Shift-` `` | Fenced code block | Toggles ``` fences, strips adjacent blank lines on unwrap. |
| `Mod-k` | Link `[label](url)` | A URL-looking selection becomes the target with the cursor in the label; otherwise `url` is pre-selected for typing. |
| `Mod-1` … `Mod-6` | Headings H1–H6 | Line-prefix toggle across all selected lines. |
| `Ctrl-l` | Checkbox | Per-line cycle: plain → `- [ ]` → `- [x]` → plain. Deliberately `Ctrl-`, not `Mod-`. |
| `Ctrl-Shift-t` | Table | Inserts a 2-column GFM pipe table, or appends a column when already inside one. `Ctrl+T` is browser-reserved. |
| `Mod-Shift-8` | Bullet list | Line-prefix toggle. |
| `Mod-Shift-7` | Numbered list | Renumbers `1. 2. 3.` over the selection. |
| `Mod-Shift-.` | Blockquote `> ` | Line-prefix toggle. |
| `Mod-Shift--` | Horizontal rule `---` | Blank-line aware insertion. |

*Toggle rules:* with a selection (or the word under the cursor) inline
markup wraps — or unwraps if already wrapped, including markers sitting
immediately outside the selection (so pressing the shortcut twice always
returns to plain text). Line-prefix commands operate on every covered line
and strip when all lines already have the prefix.

### 2.4 Tool menu — Ctrl+P command palette
`toolMenu` (`tool-menu.ts`): a `StateField` + `showPanel` command palette
docked at the top of the editor, listing the text tools registered in
`codemirror/tools/`.

- **Open/close:** `Mod-p` and `Mod-Shift-p` toggle (with `preventDefault` to
  keep the browser print dialog away); both close when open.
- **While open,** a capture-phase `keydown` listener on the editor root runs
  a dedicated keymap scope (`leaf-tool-menu`) so editor keybindings never
  fire underneath: `↑`/`↓` move selection, `Enter` runs the selected tool,
  `Escape`/`Mod-p`/`Mod-Shift-p` close, `Backspace` edits the filter, and an
  `any`-key fallback feeds printable characters into the filter (matched
  case-insensitively against label + description).
- Clicking back into the editor closes the menu; hover tracks the highlight;
  `mousedown` on an item runs it.

**Registered tools** (`tools/index.ts`, each applies its change with a
single dispatch so one Ctrl+Z undoes the whole operation):

| id | Label | Description |
| --- | --- | --- |
| `reflow` | Re-flow paragraph | Wrap the paragraph under the cursor to a given width (default 78, prompted via `showDialog`). Understands plain text, `>` blockquotes, and list items with continuation indentation. |
| `sort` | Sort lines | Sort the selected lines (or whole document) alphabetically. |
| `reverse` | Reverse lines | Reverse the order of the selected lines (or whole document). |
| `renumber` | Renumber list | Renumber the numbered list under the cursor sequentially. |

### 2.5 Folding, brackets, search highlight
`foldGutter()`, `bracketMatching()`, `highlightSelectionMatches()`.

### 2.6 Syntax highlighting — theme-switchable via `Compartment`

`syntaxCompartment.of(syntaxHighlighting(resolveHighlight(theme)))`, where
the initial theme is read from `<html data-theme>` (default `'dark'`).
`highlight-themes.ts` defines two hand-tuned `HighlightStyle` palettes:

- `highlightDark` — GitHub-dark-style palette; used by `dark` and
  `paired-12` themes.
- `highlightLight` — GitHub-light-style palette; used by `light` and
  `magenta` themes.
- `resolveHighlight(theme)` selects between them.

Both palettes style markdown structure (headings with **size-emphasis**
via `fontSize: 1.5em … 1.15em`, bold, italic, strikethrough, links, URLs,
inline code with background, quotes, lists, content separators), meta/
hidden tokens, nested-code tokens (keywords, literals, names, operators,
punctuation, comments) and diff markers. At runtime `themes.ts` calls
`window.__leafSetCMTheme(themeName)`, which dispatches a
`syntaxCompartment.reconfigure(...)` on the active view — no editor rebuild.

### 2.7 Markdown language with nested code-fence highlighting
`markdown({ codeLanguages })` — fenced blocks get real syntax highlighting
by mapping fence info strings to language objects:

| Fence info | Language |
| --- | --- |
| `html` | `@codemirror/lang-html` |
| `css` | `@codemirror/lang-css` |
| `js`, `javascript` | `@codemirror/lang-javascript` |
| `xml`, `svg` | `@codemirror/lang-xml` |
| `json` | `@codemirror/lang-json` |
| `python`, `py` | `@codemirror/lang-python` |
| `java` | `@codemirror/lang-java` |
| `cpp`, `c++`, `c` | `@codemirror/lang-cpp` |
| `php` | `@codemirror/lang-php` |
| `bash`, `sh`, `shell` | legacy CM5 `shell` mode via `StreamLanguage` |
| `yaml`, `yml` | legacy CM5 `yaml` mode |
| `ini`, `properties` | legacy CM5 `properties` mode |
| `tcl` | legacy CM5 `tcl` mode |
| `vb`, `vbs` | legacy CM5 `vb` mode |
| `hcl`, `tf`, `terraform` | aliased to `javascriptLanguage` (no extra bundle cost) |
| `text`, `plaintext`, `txt` | explicit plain text (`null`) |

Anything unknown returns `null` → no nested highlighting.

### 2.8 Custom ViewPlugins & services

**Spellcheck** (`spellcheck.ts`) — browser-native spellcheck. A ViewPlugin
re-applies `spellcheck="true"` to `view.contentDOM` and every `.cm-line`
element after each update (cheap no-op when unchanged; guarantees language
changes are picked up). No external dictionary.

**Paste handler** (`paste-handler.ts`) — a `ViewPlugin.fromClass` paste
interceptor with priority order:

1. **Images** (checked first — screenshots supply both image and HTML): each
   image blob opens the React `ImageEditor` modal via a `CustomEvent`
   bridge (`leaf:open-image-editor`, UUID-keyed resolves in
   `window.__imgEditorCalls`); the confirmed result is inserted as
   `![image](dataUrl)`. Focus is restored afterwards.
2. **HTML**: converted to Markdown with turndown (lazily imported),
   configured `headingStyle: 'atx'`, `hr: '---'`,
   `bulletListMarker: '-'`, `codeBlockStyle: 'fenced'`. Fallback to plain
   `textContent` if turndown fails to load.
3. **Plain text**: returns `false` so CodeMirror's default paste runs.

**WikiLink autocomplete** (`wikilink-autocomplete.ts`) — `autocompletion`
with an override source active only inside `[[…`:

- Trigger regex `^\[\[([^\]|#]*)$` — fires in the target part of a link,
  **not** after `|` (label part) and not past `]]`.
- Candidates come from IndexedDB (`dbListNotes`) plus the system-note
  registry (`listSystemNotes`), cached with a 1-second refresh throttle.
- System notes (`@`-prefixed) only appear after typing `[[@`; other notes
  are filtered case-insensitively as the user types; all user notes are
  shown on a bare `[[`.
- Completion applies the full `[[id]]`, cursor after `]]`.
- `activateOnTyping: true` (plus manual `Ctrl-Space`), at most 20 rendered
  options.

### 2.9 Change notification
`EditorView.updateListener.of(update => { if (update.docChanged) onChange(); })`
— the only bridge from the editor to the app's dirty-tracking.

### 2.10 Theme (`EditorView.theme`)

The DOM theme matches the app's design tokens — every colour comes from a
CSS variable so the editor follows the app theme automatically:

- `&`: mono font size/line-height (`--fs-mono`, `1.8`), 100% size, **max
  width 800px** centered, `--bg` / `--text-1` colours.
- `.cm-scroller` / `.cm-content`: `--font-mono`, 28px vertical padding,
  36px horizontal padding, `--accent` caret.
- `.cm-cursor`, `.cm-dropCursor`: 3px `--accent` border.
- `.cm-gutters`: `--border-mid` divider, `--bg`, `--text-3` line numbers.
- `.cm-activeLineGutter` / `.cm-activeLine`: `--bg-active`; the active-line
  indicator is a **2px inset left border** instead of a background so the
  selection layer (z-index −1) shows through.
- Selection: `.cm-selectionLayer .cm-selectionBackground` uses
  `--cm-selection` (unfocused) and `--cm-selection-focus` (focused); native
  `::selection` on `.cm-line` is overridden to match (CodeMirror's
  `hideNativeSelection` uses system Highlight — overridden here).
- `.cm-foldPlaceholder`: pill with `--bg-2` / `--border-mid`.
- `.cm-selectionMatch` / `.cm-searchMatch`: `--accent-glow` (search matches
  get a `--accent-dim` outline).
- Autocomplete tooltip: `--bg-2` card, `--font-ui`, `--fs-sm`, 300px max
  height with scroll, `--accent-dim` selected row, 📄 completion icon.
- Tool-menu panel (`.cm-leaf-tool-menu*`): `--bg-2` header bar, query field,
  blinking caret keyframe animation, filtered list with `--accent-dim`
  selection, hint footer.
- CM `showDialog` (`.cm-dialog`, used by the reflow tool): input/buttons/
  close-button styled to match the app.

---

## 3. Search integration

`openSearchPanelWithQuery(view, query)` (`setup.ts`) opens CodeMirror's
search panel pre-filled with a query — case-insensitive, no regex, no
whole-word (a plain `SearchQuery`), applied via `setSearchQuery` effect.

---

## 4. File map

| File | Role |
| --- | --- |
| `codemirror/setup.ts` | `CMView`/`CMFactory` types, `createEditor` factory, extension composition, theme, global theme hook, search helper. The heavy chunk — lazily imported. |
| `codemirror/highlight-themes.ts` | `highlightDark` / `highlightLight` palettes + `resolveHighlight`. |
| `codemirror/markdown-commands.ts` | Formatting commands (toggle semantics) + `markdownKeybindings`. |
| `codemirror/tool-menu.ts` | Ctrl+P command palette (`StateField` + `showPanel` + scoped keymap). |
| `codemirror/tools/*.ts` | Text tools: reflow, sort, reverse, renumber. |
| `codemirror/wikilink-autocomplete.ts` | `[[…` autocomplete over note IDs. |
| `codemirror/paste-handler.ts` | Paste interceptor: images → ImageEditor, HTML → turndown. |
| `codemirror/spellcheck.ts` | Browser-native spellcheck ViewPlugin. |
| `components/CodeTab.tsx` | React integration: lazy load, lifecycle, title/frontmatter, echo suppression, external sync. |
