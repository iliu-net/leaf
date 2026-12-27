# DocDB Module — Interface Specification & Module Architecture

## Motivation

The data layer is the main obstacle to generalizing the SPA.  Today
`src/ts/db.ts` conflates three separable concerns:

1. **Connection & schema** — a Dexie subclass with a hardcoded `'notes-app'`
   database name and `notes` + `queue` tables.
2. **Document CRUD** — generic record operations (get/save/soft-delete/
   rename/purge/search) that happen to be note-specific only in naming.
3. **Outbound sync queue** — change enqueue/collapse/mark-sent/prune, which
   is already document-generic.

On top of this conflation, the interaction audit found six modules that
bypass the domain layer and import Dexie helpers directly:

| Bypass | Current call | True need |
|---|---|---|
| `components/Header.tsx` | `db.delete()` (reset menu item) | one sanctioned admin operation |
| `components/TagView.tsx` | `dbGetNote(meta.id)` | content of one doc |
| `markdown-view.ts` | `dbGetNote(id)` in wikilink post-process | "does this doc exist?" |
| `codemirror/wikilink-autocomplete.ts` | `dbListNotes()` | list of doc ids |
| `template.ts` | `dbGetNote()` | content of one doc |
| `autotag.ts` | `dbGetNote()` (inside `saveNote`) | existing content read, hoistable to the domain layer |

### Offline-first is currently a caller responsibility

The second structural problem is that **offline-first semantics leak into
every caller**.  Writing a document today is a three-step protocol the
domain layer must know about:

```
notes.saveNote()                    caller must orchestrate:
  1. dbSaveNote()                   → local IndexedDB write
  2. publish({type:'saved', id})    → change-bus event
  3. (sync.ts listens, enqueues)    → outbound queue row
  4. (sync.ts triggers syncNow())   → push attempt
```

- `notes.ts` and `trash.ts` import `publish` and `queueChange` directly.
- `trash.ts` reaches into the queue to enqueue restore changes.
- `syncStart()` / `stopSync()` / `clearRevision()` are called from
  `useAuth` and `Header`.
- `QueueRecord` (`pending`/`sent` statuses) and the `'local'` sentinel in
  the `current` version field are visible to the domain.

**Every caller must know that there is a queue, a revision watermark, a
poll loop, and a local-first write path.**  That knowledge SHALL be an
internal detail of DocDB.  Callers should only say "save this document" —
never "write locally, then publish, then queue, then sync".

---

## Goals

- G1: One generic document store with explicit, typed interfaces for
  mutations, read-only queries, and change notifications.
- G2: `docdb` contains **zero note semantics** — no `safeName`, no system
  notes, no auto-tags, no frontmatter, no colon-path knowledge, no TTL
  config, no auth import.
- G3: The six bypass modules consume only the read-only **query facade**.
- G4: **Offline-first is invisible to callers.**  A store mutation
  atomically performs: local write → outbound enqueue → change emission →
  sync trigger.  No caller writes, reads, or reasons about the queue, the
  revision watermark, or the poll loop.  The only observable surface is
  (a) read-only sync *status* for the status bar, and (b) `forceSync()`.
- G5: The existing wire protocol, PHP backend, IndexedDB database name,
  table names, and schema version are untouched — no data loss, no
  server-side change.
- G6: The public API of `notes.ts` / `trash.ts` and every hook stays
  source-compatible (existing tests keep passing with import-path updates
  only; internal event wiring is updated).

## Non-Goals (explicitly out of scope)

- Changing the sync wire protocol or the PHP changelog format (future v2).
- Multiple IndexedDB collections/tables for different document types —
  the type discriminator remains a domain-layer concern.
- Replacing Dexie, the sync protocol, or the BroadcastChannel-based
  change-bus with third-party libraries.
- Physically renaming the IndexedDB database or tables (deferred to a
  future schema bump with an explicit migration).
- Pluggable storage backends on the client (IndexedDB is the backend).

---

## R1 — Module layout

The DocDB module SHALL live in `src/ts/docdb/`:

```
src/ts/docdb/
├── index.ts          # public barrel — the ONLY module others may import
├── schema.ts         # stored row types + wire change codes (internal)
├── database.ts       # Dexie subclass, DB name, version, connection health (internal)
├── doc-store.ts      # mutations + reads — the caller-facing surface
├── query.ts          # read-only query facade for UI/support modules
├── queue.ts          # outbound queue (internal — never exported publicly)
├── sync.ts           # sync engine, poll loop, pull/apply (internal)
├── change-bus.ts     # BroadcastChannel + in-tab pub/sub (internal)
├── events.ts         # the public change-notification stream (onDocChange)
└── session.ts        # session-context injection point (see R7)
```

`change-bus.ts` and `sync.ts` SHALL move into the module as **internal**
plumbing.  Their public surface is replaced by `events.ts` (R11) and the
sync observation API (R6).  `local-store.ts` and `utils.ts` move to
`core/`; docdb may use them internally.

## R2 — Data model (schema.ts, internal)

`schema.ts` SHALL define the canonical stored row types.  Field names
SHALL NOT change (they are serialized to IndexedDB):

```ts
/** One stored document.  `content` is opaque to docdb. */
export interface DocRecord {
  id: string;
  content: string;
  created_at: number;      // unix seconds, set once
  updated_at: number;      // unix seconds, every write
  deleted: 0 | 1;          // soft-delete flag — internal, see R3
  current: string;         // opaque server revision key; "local" until synced.
                           // READ-ONLY for callers: displayed as metadata,
                           // never written or interpreted by them.
  updated_by: string;
  created_by: string;
}

/** Slim list row (no content). */
export type DocMeta = Pick<DocRecord,
  'id' | 'created_at' | 'updated_at' | 'current'>;
```

Internal-only types (SHALL NOT appear in the public barrel):

```ts
export interface QueueRecord {           // outbound queue row
  seq?: number;
  type: string;                          // 'CREATE' | 'UPDATE' | 'DELETE' | 'RENAME'
  id: string;
  content: string | null;
  status: 'pending' | 'sent';
  renamed_to?: string;
  version: string;
}

export const DOC_CHANGE = { create: 1, update: 2, delete: 3, rename: 4 } as const;
```

`deleted`, `QueueRecord`, `DOC_CHANGE`, and the queue statuses are
implementation details.  The domain layer no longer needs them: the store
translates soft-delete/restore/purge semantics into the right internal
queue + wire forms (R3).

## R3 — Store interface (doc-store.ts)

`doc-store.ts` SHALL export a `DocStore` implementation with this surface.
All methods SHALL call `ensureDbOpen()` internally — callers NEVER import
`db` or `ensureDbOpen` directly.

```ts
export interface DocStore {
  /** Live document or null (deleted/missing treated as null). */
  getDoc(id: string): Promise<DocRecord | null>;
  /** Document regardless of deleted flag (for trash preview). */
  getDocAny(id: string): Promise<DocRecord | null>;

  /**
   * Upsert content.  Atomically: local write → outbound enqueue → emit
   * 'updated' → trigger sync.  Preserves created_at, stamps timestamps
   * and session user.
   */
  saveDoc(id: string, content: string): Promise<void>;
  /**
   * Create empty document; no-op if it exists.  Enqueues a CREATE with
   * empty content, emits 'created', triggers sync.
   */
  createDoc(id: string): Promise<void>;
  /**
   * Soft-delete (tombstone).  Enqueues DELETE, emits 'deleted', triggers
   * sync.  The `deleted` flag is invisible to callers — they only see
   * the document disappear from getDoc/listDocs and appear in
   * listDeletedDocs.
   */
  softDeleteDoc(id: string): Promise<void>;
  /**
   * Undo soft-delete.  Enqueues CREATE with the restored content,
   * emits 'restored', triggers sync.
   */
  restoreDoc(id: string): Promise<void>;
  /**
   * Rename; rewrites pending queue rows and enqueues RENAME with
   * renamedTo, emits 'renamed', triggers sync.
   */
  renameDoc(oldId: string, newId: string): Promise<void>;
  /** Hard delete one tombstone.  Local only (server purge is a separate API). */
  purgeDoc(id: string): Promise<void>;
  /** Hard delete ALL tombstones; emits 'trash-emptied' once. */
  purgeAllDeleted(): Promise<void>;

  /** All live documents, metadata only, sorted by id. */
  listDocs(): Promise<DocMeta[]>;
  /** All tombstones, metadata only. */
  listDeletedDocs(): Promise<DocMeta[]>;
  /** Case-insensitive full-content search, live docs only. */
  searchDocs(query: string): Promise<DocRecord[]>;
  /**
   * Purge tombstones older than ttlDays.
   * ttlDays is a PARAMETER — docdb does not read config (see R8).
   */
  purgeDeletedDocs(ttlDays: number): Promise<void>;
}
```

**The offline-first contract (normative).**  Every mutating method SHALL
behave as if the server does not exist: it completes synchronously against
IndexedDB and never awaits, fails, or reports on network I/O.  Enqueue and
sync trigger are best-effort internal side effects.  A caller can neither
observe the queue nor influence it — two calls to `saveDoc` behave the
same whether the app is online, offline, or mid-retry.  Behavior
invariants (carried over from today's `db.ts`, covered by ported tests):

- Queue collapse for update/create/rename (one pending row per id) is
  internal to `doc-store.ts` / `queue.ts`.
- All idempotent helpers remain idempotent (no-op on missing rows).
- `saveDoc` stamps `current: 'local'` for previously-unknown ids; it
  never lets a caller set `current`, `deleted`, or the by/timestamp fields.

### R3.1 — Error contract

The error behavior below is part of the **caller contract** and is
written in implementation-neutral terms.  It exists so future
implementations (see "Future implementations") can report failures to
callers without changing the contract.

All mutating methods SHALL be atomic from the caller's view: on
rejection, no document state has changed.  Mutations MAY reject with a
typed error:

```ts
export type DocDbError =
  | { kind: 'network' }     // source of truth unreachable (online implementations)
  | { kind: 'read-only' }   // mutations unsupported (static/file implementations)
  | { kind: 'storage' };    // local persistence failure (e.g. quota)
```

The offline-first implementation specified in this change NEVER rejects
with kind `'network'` — network failures are absorbed by the queue — but
it MAY reject with kind `'storage'`.  Callers SHALL handle rejection:
`useAutoSave` keeps the note dirty and surfaces a toast;
`useNotes.saveNote` SHALL NOT dispatch `NOTE_SAVED` on rejection.

## R4 — Outbound queue (queue.ts, internal)

`queue.ts` implements the same semantics as today's queue helpers and
SHALL NOT be exported from `index.ts`:

```ts
export interface OutboundQueue {   // internal only
  enqueue(change: DocChange): Promise<void>;   // collapse-pending semantics
  pending(): Promise<QueueRecord[]>;
  markSent(seq: number): Promise<void>;
  pruneSent(): Promise<void>;
  rewriteId(oldId: string, newId: string): Promise<void>;
}
```

The store (R3) is its only producer.  `sync.ts` is its only consumer.
This replaces today's design where `sync.ts` subscribed to the change-bus
at module load to enqueue — that subscription is deleted.

## R5 — Read-only query facade (query.ts)

This is the **only** docdb API available to UI, editor, and rendering
modules.  It SHALL be read-only (no writes, no queue, no Dexie exports):

```ts
export interface DocQuery {
  /** True if a live document with this id exists. */
  exists(id: string): Promise<boolean>;
  /** All live document ids, sorted. */
  listIds(): Promise<string[]>;
  /** All live documents, metadata only, sorted. */
  listMeta(): Promise<DocMeta[]>;
  /** Content of a live document, or null. */
  getContent(id: string): Promise<string | null>;
  /** Metadata of a live document, or null. */
  getMeta(id: string): Promise<DocMeta | null>;
}

export const query: DocQuery;   // singleton; all methods ensureDbOpen()
```

The six bypass modules SHALL be migrated as follows:

| Module | New call |
|---|---|
| `Header.tsx` (reset) | `docdb.resetDatabase()` (admin export, see R9) — no Dexie import |
| `TagView.tsx` | `query.getContent(meta.id)` |
| `markdown-view.ts` | `query.exists(id)` |
| `wikilink-autocomplete.ts` | `query.listIds()` |
| `template.ts` | `query.getContent(id)` |
| `autotag.ts` | nothing — becomes a pure function; the read moves to `notes.ts` (see R12) |

## R6 — Sync engine (sync.ts, internal)

The existing `src/ts/sync.ts` SHALL move into the module as an internal
engine.  The poll loop, retry state machine, revision watermark,
bootstrap-vs-incremental negotiation, stale-409 re-bootstrap, and
server-change application are all internal.

The **only** public surface is read-only observation plus a manual
trigger:

```ts
export type SyncStatus = 'OFFLINE' | 'IDLE' | 'SYNCING' | 'ERROR';

/** Observe sync state (StatusBar).  Replays current status immediately. */
export function onSyncStatus(cb: (status: SyncStatus, isOnline: boolean) => void): () => void;

/**
 * Ask the backend to reconcile with its source of truth.
 * Offline-first implementation: a push+pull cycle (concurrent calls
 * coalesce).  Used by callers that want to nudge a sync (e.g. after
 * login).
 */
export function forceSync(): Promise<void>;
```

There is NO public `start` / `stop` / `clearRevision` / `now`.  Sync
activity is gated internally by the session context (R7): the poll loop
and the mutation-triggered pushes simply no-op while the session is not
authenticated.  `useAuth` SHALL stop calling `syncStart`/`stopSync`; it
only informs docdb of session state (R7).  `Header` SHALL stop calling
`stopSync`/`clearRevision`; reset is `resetDatabase()` (R9).

**Contract-level semantics (normative).**  These two functions are part
of the caller contract and SHALL be defined in implementation-neutral
terms:

- `onSyncStatus` SHALL invoke its callback at least once with a
  terminal status (`IDLE` or `OFFLINE`).  Implementations without a sync
  engine (fully online, static files) SHALL still fire once with a
  terminal status — the UI never needs to know whether a queue exists.
- `forceSync()` SHALL mean "ask the backend to reconcile with its
  source": push+pull for the offline-first implementation, a pull-only
  refresh for online implementations, a no-op for read-only ones.

## R7 — Session context via injection (session.ts)

`docdb` SHALL NOT import `auth.ts` or `config.ts`.  Session state is
injected once at boot:

```ts
// session.ts
export interface SessionContext {
  /** Current username or null (anonymous / logged out). */
  username(): string | null;
  /**
   * Whether the sync engine may run.  The auth module implements this
   * policy: true after login/restore, false after logout, true with a
   * synthetic "local" user when auth is disabled on the instance.
   */
  isAuthenticated(): boolean;
}

/** Configure once at boot, before any write. Default: () => 'unknown', () => true. */
export function configureSession(ctx: SessionContext): void;
```

- `doc-store.ts` SHALL call `username()` when stamping `created_by` /
  `updated_by`.
- `sync.ts` SHALL gate every poll and every mutation-triggered push on
  `isAuthenticated()`.  Logging out therefore stops sync without any
  explicit stop call.  This supersedes change013 R1.

The auth module registers itself in the boot sequence:
`configureSession({ username: getUsername, isAuthenticated: isLoggedIn })`
(with the auth-disabled policy folded into `isLoggedIn`).

## R8 — No config imports in docdb

`docdb` SHALL NOT import `config.ts` (not even for types it does not need).
Today `dbPurgeDeletedNotes()` reads `deleted_notes_ttl_days` from
`getSpaConfig()`; instead, the **domain layer** reads the config and passes
the TTL: `store.purgeDeletedDocs(getSpaConfig().deleted_notes_ttl_days)`.
The boot-time purge call moves to the notes domain (alongside the existing
boot sequence in `App.tsx` / `useNotes`).

## R9 — Admin operations (reset)

`index.ts` SHALL export exactly one destructive admin operation:

```ts
/** Delete the entire local database, reset sync state (revision
 *  watermark), and stop the engine.  Used only by the reset menu item. */
export function resetDatabase(): Promise<void>;
```

`Header.tsx` SHALL import `resetDatabase` from the docdb barrel and stop
importing `db` / `stopSync` / `clearRevision` directly.

## R10 — Compatibility constraints (no data loss)

- The Dexie database name (`'notes-app'` or `'notes-app-{ns}'`), table
  names (`notes`, `queue`), and `version(1)` schema SHALL NOT change.
  This is a code-level rename only; the physical rename to `docdb` is a
  separate future change with an explicit migration.
- The BroadcastChannel name (`leaf-notes-change{:{ns}}`) SHALL NOT change,
  so mixed-version tabs keep receiving each other's events during a
  rolling upgrade.
- `local-store` keys SHALL keep their current physical names.  The
  `notes_sync_revision` key moves into docdb/sync ownership (name kept);
  `leaf:last-note` moves into the notes domain (name kept).

## R11 — Change notification stream (events.ts)

Change-bus publishing becomes internal (R1/R3).  The public replacement is
a typed subscription stream with a document-level vocabulary:

```ts
export type DocEvent =
  | { type: 'created'; id: string }
  | { type: 'updated'; id: string }
  | { type: 'deleted'; id: string }
  | { type: 'renamed'; id: string; newId: string }
  | { type: 'restored'; id: string }
  | { type: 'trash-emptied' }
  | { type: 'server-synced' };        // server pull applied; no ids (UI reloads)

export function onDocChange(cb: (event: DocEvent) => void): () => void;
```

- Events are emitted by docdb internals only (store mutations, server
  pulls, `purgeAllDeleted`).  Domain and UI modules **subscribe**; they
  never publish.
- `server-synced` replaces today's `server-sync`; `updated` replaces
  today's `saved`.  `useChangeBus` SHALL be updated to switch on the new
  vocabulary (its public hook API is unchanged).
- Cross-tab delivery (BroadcastChannel) and in-tab fan-out remain internal
  and invisible.

## R12 — Domain layer responsibilities (notes/)

The notes domain keeps its **public API identical** (`listNotes`,
`loadNote`, `saveNote`, `createNote`, `deleteNote`, `renameNote`,
`fullTextSearch`, `isSystemNote`), now implemented on top of docdb:

- `safeName()` (colon-path convention) — notes domain.
- System-note guard in `saveNote` — notes domain.
- Auto-tag application — `notes.ts` reads the existing doc via
  `store.getDoc(id)`, passes content into `applyAutotags(id, content)`,
  which becomes a **pure function** (no imports of db/notes/change-bus).
- The unchanged-content short-circuit (skip write, return `{ok:false}`)
  stays in `notes.saveNote` (domain policy for autosave); the read uses
  `store.getDoc`.
- **No** `publish`, `queueChange`, or sync calls remain in `notes.ts` or
  `trash.ts` — persistence, queueing, emission, and sync triggering are
  all inside `store.*` (R3).
- Boot-time tombstone purge (R8) — notes domain.

`trash.ts` re-implements on `store.listDeletedDocs` / `store.restoreDoc` /
`store.purgeDoc` / `store.purgeAllDeleted` / `store.getDocAny`; server
merge logic unchanged.  The local-vs-server dispatch for preview stays in
the domain (that split is a server-API concern, not an offline concern).

## R13 — Dependency rules

```
                       ┌───────────────────────┐
                       │  core/                │  utils, local-store
                       └───────────┬───────────┘
              ┌────────────────────┼──────────────────────┐
              ▼                    ▼                      ▼
        ┌──────────┐        ┌──────────────┐      ┌─────────────────────┐
        │ config/  │        │  auth/       │      │  docdb/             │
        └──────────┘        └──────┬───────┘      │  index (public):    │
                                   │ configureSession()  │    store, query,    │
                                   └──────► session.ts   │    onDocChange,     │
                                            │            │    onSyncStatus,    │
                                            │            │    forceSync,       │
                                            │            │    resetDatabase    │
                                            │            │  internal:          │
                                            │            │    database, queue, │
                                            │            │    sync, change-bus │
                                            └────────────┴─────┬───────────────┘
                                                               │ api.ts (sync only)
                           ┌───────────────────────────────────┘
                           ▼
                     ┌───────────┐        ┌──────────────────────┐
                     │  notes/   │        │  rendering/  editor/ │
                     │ (domain)  │        │  ui/                 │
                     └─────┬─────┘        │  query facade +      │
                           ▼              │  onDocChange only    │
                     ┌────────────────────┴──────────────────────┘
                     │  hooks (useNotes / useTrash / useChangeBus)
                     └────────────────────────────────────────────
```

Allowed-import rules SHALL be:

| Module | May import |
|---|---|
| `docdb/*` | `core/*`, `../api.js` (sync.ts only), Dexie.  NOT auth, config, notes, rendering, editor, ui. |
| `notes/`, `trash.ts` | `docdb` public barrel (`store`, `query`), `core/*`, `config.js` |
| `rendering/`, `editor/` | `docdb/query` (read-only) only — no doc-store, no database, no queue, no sync |
| `components/`, `hooks/` | domain modules + docdb public barrel (query, onDocChange, onSyncStatus, forceSync, resetDatabase) |

Enforcement: a CI grep/typecheck gate SHALL fail if
(a) any file under `docdb/` imports `notes`, `frontmatter`, `autotag`,
`system-notes`, `template`, `trash`, or `auth`; or
(b) any file outside `docdb/` imports `queue.ts`, `sync.ts`,
`change-bus.ts`, `database.ts`, `db`, or `ensureDbOpen`.

## R14 — useTrash and legacy cleanup

`useTrash` SHALL stop importing `ensureDbOpen`, `db`, and `change-bus`
directly: store methods self-open (R3), the reset path moves to
`resetDatabase` (R9), and trash change emission is internal to
`store.restoreDoc` / `store.purgeAllDeleted` (R3).  After this change
`useTrash` imports only `trash.ts`, `api.ts`, `auth.ts`, `notes.ts`, and
`utils`.

The legacy `change-handler.ts` (half-wired no-op stubs: `refreshTrash`,
`setActiveNote`, `updateTrashCount`, `setTrashCount`) SHALL be deleted;
`useChangeBus` keeps its own inline refresh logic, which already covers
every case the stubs pretended to.

---

## Future implementations (contract reuse, not pluggability)

The interfaces in R2–R7 and R11 are the **contract**; the IndexedDB
offline-first engine specified in this change is **one implementation**.
Two other implementations are anticipated.  Each is provided by
substituting a different set of modules that export the same names and
shapes — checked at compile time by TypeScript, not selected at runtime.
There is exactly one implementation per build: no adapter registry, no
runtime backend selection, no capability flags.  This section records how
each future implementation satisfies the contract.

### Fully online (server-side)

The offline engine minus the local queue:

- Mutations SHALL await the server (HTTP 2xx) and MAY reject with
  `DocDbError` kind `'network'` (R3.1).  `saveDoc` resolves only after
  the server has accepted the write.
- No queue, no revision watermark, no push poll.  The `current` version
  key is always server-assigned; the `'local'` sentinel never appears
  (R2's opaque, read-only wording covers this).
- **Cross-device change detection reuses the existing wire protocol.**
  The implementation polls the changelog (`sync.php` pull with
  `syncedRevision`) on a regular interval — the same mechanism the
  offline engine uses — applies server changes, and emits
  `server-synced` (R11).  Events therefore cover changes observed by
  this instance; staleness is bounded by the poll interval, the same
  cadence as offline-first.
- Per-document CRUD endpoints (get/save/delete/rename) are a latency
  and bookkeeping optimization — the existing sync push/pull already
  covers mutations and change detection end to end.  Not a blocker.
- `forceSync()` is a pull-only refresh; `onSyncStatus` fires once with
  a terminal status (R6).
- Session context (R7) attaches auth to every request via the existing
  `authFetch`.  `purgeDeletedDocs(ttlDays)` maps to the server-side TTL
  purge or no-ops.  `resetDatabase()` clears local caches only — the
  R9 wording is already local-only.
- Trash operations map to the existing server trash endpoints
  (`list` / `preview` / `restore` / `purge` / `empty`); the domain's
  `source: 'local' | 'server'` model already accommodates a
  server-only split.
- `searchDocs` requires a server-side search endpoint (today search is
  a client-side IndexedDB scan).

### Direct file access (static site generation)

A read-only implementation for build-time / static consumers:

- Primary consumers are the rendering pipeline (`query.exists`,
  `query.getContent`, `query.listMeta`, `store.getDoc`) — not the
  editor UI.
- Mutations SHALL reject with `DocDbError` kind `'read-only'` (R3.1).
  The rejection IS the read-only declaration — no capability flag.
- `onDocChange` never fires; `onSyncStatus` fires once with a terminal
  status; `forceSync()` is a no-op (R6).
- `current` may be empty — R2's opaque wording covers it.
- `listDocs` / `searchDocs` need a precomputed manifest or search index
  shipped in the static bundle.

### What carries over, what does not

| Carries over (the contract) | This implementation's design (not part of the contract) |
|---|---|
| R2 record field semantics; R3 method signatures, idempotency, atomicity, error contract; R5 query facade; R6 observation semantics; R7 session injection; R9 reset wording; R11 event vocabulary | R1 file layout; R4 queue internals; R6 sync engine mechanics; R10 physical names |

The check for a second implementation is running the same test suite
against it (`tests/spa/docdb/` and the SPA component tests) — a
verification step, not runtime machinery.

---

## API mapping (implementation reference)

Old export → new home:

| Today | DocDB | Caller-visible? |
|---|---|---|
| `NoteRecord` | `schema.DocRecord` | via `DocMeta` / `getDoc` |
| `QueueRecord`, `DOC_CHANGE` | `schema.ts` | **no — internal** |
| `db`, `ensureDbOpen` | `database.ts` | **no — internal** |
| `dbListNotes` | `store.listDocs` / `query.listMeta` | yes |
| `dbGetNote` | `store.getDoc` | yes |
| `dbSaveNote` | `store.saveDoc` (write+queue+emit+sync) | yes |
| `dbDeleteNote` | `store.softDeleteDoc` | yes |
| `dbCreateNote` | `store.createDoc` | yes |
| `dbRenameNote` | `store.renameDoc` | yes |
| `dbRewriteQueueEntries` | `queue.rewriteId` | **no — internal** |
| `queueChange` / `queueGetPending` / `queueMarkSent` / `queuePruneSent` | `queue.ts` | **no — internal** |
| `dbListDeletedNotes` | `store.listDeletedDocs` | yes |
| `dbRestoreNote` | `store.restoreDoc` | yes |
| `dbFullTextSearch` | `store.searchDocs` | yes |
| `dbPermanentDelete` | `store.purgeDoc` | yes |
| `dbGetNoteAny` | `store.getDocAny` | yes |
| `dbPurgeDeletedNotes` | `store.purgeDeletedDocs(ttl)` | yes |
| `syncStart` / `syncNow` / `stopSync` / `clearRevision` | internal engine + `forceSync()` | status observation only |
| `onSyncStatus` | `onSyncStatus` (moved, same shape) | yes |
| `publish` / `subscribe` (change-bus) | internal + `onDocChange` | subscribe only |
| — (new) | `query.exists` / `listIds` / `getContent` / `getMeta` | 4 bypass modules |
| — (new) | `configureSession` / `resetDatabase` / `purgeAllDeleted` | boot / Header / trash |

---

## Rollout phases

Each phase SHALL leave `pnpm test`, `make typecheck`, and `pnpm run build`
green.  Phases 1–4 are refactors with no behavior change; phase 5 is the
bypass migration.

1. **Core extraction** — move `utils.ts`, `local-store.ts` to `core/`;
   update imports mechanically.
2. **Scaffold docdb** — create `docdb/` with `schema.ts`, `database.ts`,
   `doc-store.ts`, `queue.ts` extracted from `db.ts`; move `sync.ts` and
   `change-bus.ts` into `docdb/` as internal modules; keep `db.ts` as a
   thin re-export shim so the rest of the code compiles unchanged.
3. **Hide offline semantics** — store methods take over enqueue + emit +
   sync trigger; delete sync.ts's module-level change-bus subscription;
   add `events.ts` (`onDocChange`), `session.ts` (`configureSession`),
   `forceSync`, and gate the engine on `isAuthenticated()`.
4. **Domain re-target** — `notes.ts`, `trash.ts`, `autotag.ts` (pure),
   boot purge, `local-store` key ownership updates; delete the `db.ts`
   shim; port `tests/spa/db.test.js` to `tests/spa/docdb/doc-store.test.js`
   and add queue + query + events tests.
5. **UI migration** — R5 table: `TagView`, `markdown-view`,
   `wikilink-autocomplete`, `template`, `Header` reset; `useChangeBus` →
   `onDocChange` (new vocabulary); `useAuth` → `configureSession` +
   `forceSync`; `StatusBar` → `onSyncStatus`; `useTrash` cleanup; delete
   `change-handler.ts`; enforce the R13 import gate in CI.
6. **Docs** — update `docs/ARCHITECTURE.md` diagrams and the data-layer
   dependency graph to reflect the new boundaries.

---

## Acceptance criteria

- AC1: `tests/spa/db.test.js`, `notes.test.js`, `sync.test.js`,
  `system-notes.test.js`, `AppContext.test.tsx` and all component tests
  pass with **only import-path updates** (no test-logic changes) —
  proving G6.
- AC2: New `tests/spa/docdb/` suite covers DocStore CRUD, soft-delete
  round-trip, rename queue rewrite, queue collapse, TTL purge, the query
  facade, and the event stream against `fake-indexeddb`.
- AC3: **Offline invisibility** — a test proves that `store.saveDoc`
  with the sync engine stopped leaves a pending queue row and emits
  `updated`; after `forceSync()` against a mock server the queue is
  pruned.  No caller-visible API distinguishes online from offline.
- AC4: The R13 gate passes: (a) nothing under `docdb/` imports the notes
  domain, auth, or config; (b) nothing outside `docdb/` imports
  `queue.ts`, `sync.ts`, `change-bus.ts`, `database.ts`, `db`, or
  `ensureDbOpen`; (c) `notes.ts` and `trash.ts` contain no `publish` or
  `queueChange` calls.
- AC5: The six bypass modules import only `docdb/query` (plus
  `resetDatabase` in Header) — verified by grep.
- AC6: DevTools shows the IndexedDB database name, table names, and
  version unchanged after a build from this change; a browser that used
  the previous build loads its existing data.
- AC7: `resetDatabase` clears local data and resets sync state (revision
  watermark) without a page-reload error.
- AC8: `useAuth` no longer calls `syncStart`/`stopSync`; `Header` no
  longer imports `db`, `stopSync`, or `clearRevision`.
- AC9: `DocDbError` is exported from the docdb barrel; store mutation
  signatures are typed as MAY-reject; a test proves the offline
  implementation never rejects with kind `'network'` while offline, and
  `useAutoSave` keeps the note dirty and toasts on rejection.
