# Change Document Format Specification

**Version:** 1.0
**Applies to:** files matching `requirements/change*.md` (active and `_attic/`)

This document specifies how change documents in `requirements/` are named,
structured, and styled.  A **change document** records one discrete change
to the codebase — the motivation, the design, and the resulting files —
so that any change can be reviewed, implemented, or recreated in isolation.

---

## 1. Naming and Numbering

### 1.1 Filename

```
changeNNN-topic-slug.md
```

- `NNN` — a **three-digit, zero-padded** number (`change005`, `change039`).
- `topic-slug` — short kebab-case topic (`cross-tab-updates`, `fence-hydration`).

### 1.2 Number Assignment

- Numbers are assigned **chronologically** (one per change, in the order the
  changes were made), starting at 001.
- The next number is `(highest number ever used) + 1` — **never reuse** a
  number, even if its document was deleted or archived.  Gaps are expected
  and harmless; each gap has a recorded reason (see below).
- The title's number must match the filename's number.

**Known gaps in this repository:**

| Gap | Fate |
|---|---|
| 001, 004, 011, 026 | Deleted in commit `721a0e7`; content consolidated into `php-backend.md` |
| 006, 007, 009, 010, 012, 013, 017, 020, 024 | Archived to `requirements/_attic/` after the baseline v3.0 rewrite |

### 1.3 Archiving (`_attic/`)

When a change document no longer describes anything in the current codebase,
it is **moved** (renamed, preserving the filename) to `requirements/_attic/`.

Archive when **any** of the following holds:

- The modules or architecture it describes have been replaced
  (e.g. pre-React DOM architecture after the React rewrite).
- The feature it describes has been removed from the codebase.
- Its content has been fully absorbed into `baseline.md` and the document
  only restates it against dead code.

Do **not** archive documents that still describe live features but have
been summarised in `baseline.md` — those remain as the detailed record.

---

## 2. Title

Every change document starts with an H1 title (no YAML frontmatter, no
status metadata — the filename and location *are* the metadata).

The modern form includes the change number:

```markdown
# Change 039 — Graphviz DOT diagram renderer
```

Older documents (≤ 022) predate this convention and use a bare descriptive
title; when reading those, the number is the filename's (`change016` →
"Phase 2 — Lazy Fence Renderers").  New documents must use the numbered form.

Conventions:
- Use an **em-dash (—)** between the number and the name, and in descriptive
  titles ("Trash UI — Implementation Plan").
- Keep the name short (2–6 words), sentence case.

---

## 3. Canonical Section Order

Sections in the modern format, in order of appearance:

### 3.1 Required

| Section | Heading | Content |
|---|---|---|
| **Summary** | `## Summary` | 2–6 sentences. What the change does, in the present tense, from the user's or system's perspective. |
| **Motivation** | `## Motivation` | Why the change is needed: problems with the status quo, user friction, technical debt. May cite rejected alternatives. If a decision reverses an earlier recorded one (e.g. an entry in `markdown.md`), say so explicitly and explain why. |
| **Files changed** | `## Files changed` | A single table of every file the change touches. **Must match the commit's diffstat.** |

The files-changed table uses two columns:

```markdown
| File | Change |
|---|---|
| `src/ts/extensions/graphviz.ts` | New plugin: fence renderer + hydrator + system-note registration |
| `src/ts/markdown.ts` | Added `graphviz` to plugin registry |
| `package.json` | Added `@viz-js/viz` dependency |
```

### 3.2 Strongly Recommended

| Section | Heading | Content |
|---|---|---|
| **Design / Architecture** | `## Design` or `## Architecture` | How the change works. Prefer a `\| Layer \| Mechanism \|` table for pipeline-style features; prose with `###` subsections for state machines, algorithms, or UI behaviour. |
| **Configuration** | `## Configuration` | Any per-instance settings (`$spa_config` keys, env vars, config constants) the change adds, with defaults and a JSON/PHP example. Omit only if genuinely non-configurable. |
| **Edge cases** | `## Edge cases` or `## Caveats` | Failure modes, ordering pitfalls, browser quirks, interaction with other changes. |

### 3.3 Optional

| Section | Heading | When to use |
|---|---|---|
| **Usage** | `## Usage` | User-facing features: fence tags, syntax, shortcuts, UI interactions, with fenced examples. |
| **Requirements** | `## Requirements` + `### R1 — …` | When the change carries normative constraints worth enforcing in review/tests (see §5.3). |
| **Testing** | `## Testing plan` or `## Test changes` | Test cases added or manual scenarios worth verifying. |
| **Implementation order** | `## Implementation order` | Multi-phase changes where sequencing matters. |
| **Future work** | `## Future work` | Deliberately deferred follow-ups, so they are not mistaken for gaps. |

---

## 4. Template (New Documents)

```markdown
# Change NNN — Short Name

## Summary

What the change does, present tense, 2–6 sentences.

## Motivation

Why.  Problems with the status quo, friction, debt.  Mention decision
reversals explicitly.

## Usage

(Optional — user-facing syntax or interactions.)

## Architecture

| Layer | Mechanism |
|---|---|
| … | … |

## Files changed

| File | Change |
|---|---|
| `…` | … |

## Configuration

```json
{ "…": "…" }
```

## Caveats

(Optional — edge cases, gotchas.)
```

---

## 5. Style Conventions

### 5.1 Markdown

- **Inline code (backticks)** for every identifier: filenames (`db.ts`),
  functions (`queueChange()`), config keys (`deleted_notes_ttl_days`),
  CLI flags (`--json`), route names (`/sync`).
- **Fenced code blocks always carry a language tag**:
  `` ```markdown ``, `` ```json ``, `` ```jsonl ``, `` ```ts ``, `` ```php ``,
  `` ```sql ``, `` ```html ``.
- **Tables** for anything enumerable: files, layers, tokens, endpoints,
  options.  Header row + separator, no alignment decorations.
- **Cross-references** use the document's name with its number:
  "the fence-hydration pipeline (change016)", "see `php-backend.md`",
  "specified in `api-protocol.md`".  Refer to `baseline.md` for the
  current-state architecture the change builds on.
- One blank line between sections; horizontal rules (`---`) are not required.

### 5.2 Normative Language

- Use **SHALL** / **MUST** for hard constraints, **should** for guidance.
- Keep normative statements testable: "`dbPurgeDeletedNotes()` SHALL compute
  its cutoff as `nowSec() - ttlDays * 86400`."

### 5.3 Numbered Requirements

Where a change is best expressed as verifiable constraints, use the
`## Requirements` section with one subsection per requirement:

```markdown
## Requirements

### R1 — Single timestamp unit everywhere

All timestamps stored in IndexedDB SHALL be unix seconds.  `Date.now()`
SHALL NOT appear in any data-layer module.
```

Numbering `R1…Rn` restarts per document.  This style is used by change012
and change013 (now in `_attic/`) and is appropriate for data-model and
cross-cutting changes.

### 5.4 Accuracy Rules

- The **Files changed** table must list exactly the files the corresponding
  commit(s) touched — verify against `git show --stat`.
- Version numbers, package names, and defaults must match the code
  (`^3.32.0`, `'CHANGE_ME_TO_A_LONG_RANDOM_STRING'`, 2 s autosave delay).
- When the change reverses an earlier recorded decision (for example an
  entry under "Considered but Not implemented" in `markdown.md`), the
  Motivation section must say so, and the superseded document should be
  updated in the same commit.

---

## 6. Historical Format Eras

Existing documents span three eras.  New documents must use the modern
format (§3–§4); the eras below document how to read older ones.

| Era | Documents | Characteristics |
|---|---|---|
| **A — Implementation plans** | 002–022 (partially archived) | Bare descriptive titles ("Trash UI — Implementation Plan"); `## Goal`/`## Problem`/`## Overview` opener; per-file `###` sections annotated with line-count estimates (`~140 lines`); explicit `## Files to Create` / `## Files to Modify` / `## Files Summary`; `## Rollout`. Verbose, plan-oriented (written before or alongside implementation). |
| **B — Formal requirements** | 012, 013 | `## Motivation` + `## Requirements` with `### R1 — …` and SHALL language; `## Affected modules` / `## Unaffected modules` tables. |
| **C — Change records** | 023, 025, 028–039 (current) | `# Change NNN — Name` numbered title; `## Summary` + `## Motivation` + `## Architecture` (+ `## Usage` for user features); single `## Files changed` table; `## Configuration`; `## Caveats`. Written to record the change as shipped. |

Documents may mix eras (e.g. 027 keeps the plan style despite its late
number; 028–030 add `## Future work`; 031–039 form the most consistent
modern run).

---

## 7. Lifecycle

```
proposed → implemented → current record → absorbed by baseline → archived
```

1. **Written** with the change (ideally in the same commit), numbered and
   titled per §1–§2.
2. **Maintained** — follow-up commits to the same feature may amend the
   document (fixing the files table, extending Caveats) rather than opening
   a new number.
3. **Absorbed** — when `baseline.md` is rewritten to a new codebase state,
   the change's *outcome* becomes baseline fact; the document remains as
   the detailed record.
4. **Archived** to `_attic/` only when it describes dead code or a removed
   feature (§1.3).

---

## 8. Review Checklist

- [ ] Filename `changeNNN-topic-slug.md`; `NNN` is the next unused number.
- [ ] H1 title `# Change NNN — Name`, em-dash, sentence case.
- [ ] `## Summary` (present tense) and `## Motivation` present.
- [ ] `## Files changed` table matches `git show --stat` of the commit.
- [ ] `## Configuration` present if the change adds any setting.
- [ ] Architecture/design explained (table or `###` subsections).
- [ ] Identifiers in backticks; code fences have language tags.
- [ ] SHALL/MUST used only for normative constraints.
- [ ] Decision reversals called out and superseded docs updated.
- [ ] Cross-references use `changeNNN` / document names correctly.
