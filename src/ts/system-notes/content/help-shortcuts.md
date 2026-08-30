---
title: Keyboard Shortcuts
---


# Global

| Key | Action |
|-----|--------|
| `Ctrl+S` | Save current note |
| `Ctrl+N` | New note |
| `Ctrl+E` | Toggle edit mode |
| `Backspace` | Go back (when not editing) |

# Search

When the search box is focused, typing filters the note list by **note ID** in real time. Press `Enter` to switch to a **full-text search** — this scans all notes' content and displays matches with context snippets.

| Key | Action |
|-----|--------|
| Type | Filter notes by ID |
| `Enter` | Full-text search (content) |
| `Escape` | Clear search |

# Editor (CodeMirror / Raw)

| Key | Action |
|-----|--------|
| `Tab` | Indent |
| `Shift+Tab` | Outdent |
| `Ctrl+/` | Toggle comment |
| `Ctrl+Z` | Undo |
| `Ctrl+Y` | Redo |

# Editor — Markdown formatting

These work while editing in the Code tab.  They are toggles: with text
selected (or the cursor on a word) the shortcut wraps the text — if it is
already wrapped, the formatting is removed instead.  Line commands
(headings, lists, quotes, checkboxes) apply to all selected lines.

| Key | Action |
|-----|--------|
| `Ctrl+B` | Bold `**text**` |
| `Ctrl+I` | Italic `*text*` |
| `Ctrl+U` | Underline `<u>text</u>` |
| `Ctrl+Shift+S` | Strikethrough `~~text~~` |
| ``Ctrl+` `` | Inline code `` `code` `` |
| ``Ctrl+Shift+` `` | Code block (``` fences) |
| `Ctrl+K` | Insert link |
| `Ctrl+1` … `Ctrl+6` | Heading level 1–6 |
| `Ctrl+Shift+8` | Bullet list |
| `Ctrl+Shift+7` | Numbered list |
| `Ctrl+Shift+.` | Blockquote |
| `Ctrl+L` | Task checkbox (`- [ ]` / `- [x]`) |
| `Ctrl+Shift+-` | Horizontal rule |
| `Ctrl+Shift+T` | Insert table — or add a column when the cursor is inside a table |

Note: `Ctrl+I` and `Ctrl+U` replace CodeMirror's default
syntax-selection and undo-selection bindings, following the standard
conventions of popular markdown editors.

# Editor — Text tools

`Ctrl+P` (or `Ctrl+Shift+P` if your browser reserves `Ctrl+P` for
printing) opens a tools menu above the editor:

| Key | Action |
|-----|--------|
| `↑` / `↓` | Move selection |
| Type | Filter the list |
| `Enter` | Run the selected tool |
| `Escape` | Close the menu |

Available tools:

| Tool | Action |
|------|--------|
| Re-flow paragraph | Wrap the paragraph under the cursor to a given line width (asks for the width, default 78) |
| Sort lines | Sort the selected lines — or the whole document when nothing is selected |
| Reverse lines | Reverse the order of the selected lines — or the whole document |
| Renumber list | Renumber the numbered list under the cursor sequentially (1, 2, 3, …) |
