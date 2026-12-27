# Backend Concurrency Review

**Date:** 2026-12-22
**Scope:** `src/php/` — storage backends, sync/auth/trash/history endpoints,
audit log, CLI tools.
**Context:** Companion to the changelog review and the `flushPendingStages`
change (see `docs/TODO/git-storage.md` § "Changelog-Read Trigger").

---

## Concurrency Model

The backend has three concurrent actors:

- **PHP requests** — parallel under php-fpm; the built-in `php -S` is
  single-threaded unless `PHP_CLI_SERVER_WORKERS` is set.
- **The cron process** (`cron_impl.php`).
- **CLI tools** (`adduser`, `rotatejwt`, `instance`).

All shared mutable state is filesystem-based. The only synchronization
primitives in use are `flock` (changelog append, git lock) and atomic
`tmp + rename` writes. Every read-modify-write sequence that lacks those
primitives is a race.

---

## High Severity

### 1. Refresh-token store: unlocked read-modify-write

`auth.php:45-66, 150-156, 168-186, 199-206`

`load_refresh_tokens()` + `save_refresh_tokens()` has no lock.
`save_refresh_tokens`'s `tmp + rename` makes each *write* atomic, but the
*load → modify → save* cycle isn't. Concrete failures:

- **Two tabs, same cookie, concurrent `refresh`:** both load the same map,
  both unset the old token and add their own. Last save wins → the other
  tab now holds a cookie for a token that's not in the store. Its next
  refresh 401s and the user is silently logged out of one tab.
- **Login racing a refresh/logout:** the login's loaded map predates the
  other write and clobbers it on save → tokens created in between vanish
  (or the login's own refresh token gets wiped, breaking the new session).

`getmypid()`-based tmp names are safe here (one request per process), but
the lost update isn't.

**Fix:** hold a lock across the whole cycle, e.g.
`flock(fopen(REFRESH_TOKENS_FILE . '.lock', 'c'), LOCK_EX)` around
load→modify→save in all three actions.

**Status:** open.

### 2. Changelog rev allocation is a two-step race

`FlatFileStorage:363-393`, `GitStorage:1147-1193`, `trash.php:73-81`

`changelogNextRev()` (read tail) and `changelogAppend()` (flock) are
separate operations; the flock isn't held across the pair. Two concurrent
requests can both allocate rev *N*. If a client syncs between the two
appends, it records `syncedRevision = N` and the second rev-*N* entry is
filtered out by `rev > $since` **forever** — a silently missed change.
The append's `flock` only prevents interleaved/torn lines.

**Fix:** take the changelog `flock` in `changelogNextRev()` and hold it
through the append (e.g. a `changelogAppendWithRev()` doing tail-read +
append under one `LOCK_EX`), or cache `maxRev` in memory after first read.

**Status:** open.

---

## Medium Severity

### 3. FlatFileStorage logged operations are lock-free check-then-act

`putNoteLogged:214-244`, `deleteNoteLogged:246-267`, `deleteNote:490-505`,
`reviveNote:187-202`, `markVersionSeen:295-310`

The git backend has the git lock; the flat-file backend has *nothing*
protecting its CRUD sequences:

- **PUT vs DELETE interleave:** PUT checks `noteDeleted()` (false), applies
  the write; DELETE concurrently writes `.deleted.json` from the pre-PUT
  data and unlinks `.json`. Result: PUT "succeeds," a changelog UPDATE is
  appended, but the note is tombstoned with the *old* content.
- **Two concurrent PUTs to the same note:** both `getNote()` the same
  state and each does a full `putNote()` of the whole versions map — last
  `rename` wins, and the loser's version vanishes from `versions` entirely
  (not preserved in history, despite the doc's "both survive in the
  version chain" claim for competing writes).
- **`deleteNote` / `reviveNote` are two-step non-atomic** (write one file,
  then unlink the other): concurrent readers can observe inconsistent
  intermediate states; interleavings with PUT can drop writes as above.
- **`markVersionSeen`:** read-modify-write of the note with no lock — a
  concurrent PUT can clobber the `exclusive` flip. Low impact (debounce
  semantics only) but the same pattern.

**Fix:** a per-note or global `flock` (e.g. on `data/.notes-lock`, or on
the note path itself) around each logged operation. The flat-file backend
does several filesystem ops per operation, so one coarse lock is the
pragmatic choice.

**Status:** open.

### 4. GitStorage staging writes run outside the git lock

`storageApplyWrite:631-708`

The git lock now covers commits and the whole flush sequence, but the
staging writes themselves (`.md` + `.meta` via `file_put_contents`,
~700-707) are unlocked. Interleaving scenario with two devices:

1. A stages: writes `.md` = A, writes `.meta` = A.
2. B sees A's meta → flushes it under the lock (commits `.md` = A ✓),
   unlinks meta.
3. B writes `.md` = B, `.meta` = B.
4. A's `.meta` write lands *after* B's → final state: `.md` = B,
   `.meta` = {client A}.

Next flush commits **B's content attributed to A**, and B's meta is gone.
Content survives but authorship is wrong; B's client is told its save
succeeded with content now attributed elsewhere. Also, `.md` reads
(`getNote`, `listNotes`, `getNoteFull`) can catch a torn
`file_put_contents` — no tmp+rename.

**Fix:** stage under the git lock too (cheap, and makes the whole write
path serialized), or write `.md` via tmp+rename.

**Status:** open.

### 5. FlatFileAudit purge vs append

`FlatFileAudit.php:58-64, 70-93`

Appends are `flock`-guarded; purge `unlink`s whole monthly files with no
lock. With the 90-day retention the current month's file can never be
eligible, so the append race is theoretical — but `AUDIT_RETENTION_DAYS`
is configurable and could be set below ~30, at which point a purge at a
month boundary can unlink a file a concurrent `log()` is appending to
(fd writes to a dead inode → lost entries). Two concurrent purges
(sync.php's daily trigger + cron) also both `unlink` the same file →
PHP warnings and double-counted removals.

**Fix:** `@unlink` + `is_file` check, or take the file's flock in purge
before unlinking.

**Status:** open.

---

## Low Severity

- **`last_purge.txt` check-then-write** (`sync.php:66-73`,
  `cron_impl.php:44-47`): two concurrent requests can both see the stale
  timestamp and both run housekeeping. Mostly idempotent now (git flushes
  are lock-guarded; `commitChangelog` is dirty-checked), except
  flat-file's `purgeDeletedNotes` double-`unlink` warnings and
  double-counted removals. Tolerable; a lock or `is_file` guard would
  silence it. **Status:** open.
- **`adduser_impl.php` htpasswd load→modify→save** (31-60, 108-137):
  CLI-only, but two concurrent admin invocations lose updates (one user
  add clobbers another). Same lost-update pattern as #1; low because it's
  a rare, manual, single-admin operation. The `rename` is atomic; the
  cycle isn't. **Status:** open.
- **`rotatejwt_impl.php:26-41` and `instance_impl.php` config writes:**
  read-modify-write without locks; CLI-only and last-write-wins is
  acceptable there. Note only.
- **No `fflush`/`fsync` on append-only files** (changelog, audit):
  entries can be lost on OS crash despite the locks. Durability, not
  concurrency.
- **GitStorage's single global git lock serializes all mutations:**
  correct, but every flush/commit/delete queues behind it — under many
  concurrent syncs this becomes a throughput bottleneck (each flush is
  already one commit per note). Correctness-first is fine at this scale;
  worth knowing before scaling out.
- **Snapshot reads** (bootstrap `listNotes()` + `getNoteFull()`,
  incremental changelog scan): can observe a mix of pre/post-concurrent-
  write states. Inherent to lock-free reads and acceptable for a
  poll-based sync that converges on the next tick.

---

## Already Handled Correctly

- `changelogAppend` flock in both backends (torn lines prevented).
- Audit append flock.
- Git backend: all commit paths under the git lock; the flush sequence
  (check → commit → changelog → unlink) is atomic under one lock
  acquisition (`flushPendingStages` change), so concurrent syncs can no
  longer double-flush a stage.
- Atomic `tmp + rename` for note files (FlatFile `putNote`), refresh
  tokens, and htpasswd.
- Lock-free git reads are safe (git handles its own index locking).

---

## Suggested Fix Order

1. **Refresh-token lock** (#1) — small, user-visible (logouts), no design
   impact.
2. **Atomic rev allocation** (#2) — sync integrity; the root cause of the
   client-cursor skip.
3. **FlatFileStorage write lock** (#3) — makes the default backend's
   last-write-wins actually hold up.
4. **Stage under the git lock** (#4) — closes the one remaining gap in the
   git backend's write path.

Items 5-9 are hardening; they can ride along whenever those files are
next touched.
