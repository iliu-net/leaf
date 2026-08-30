<?php
/**
 * storage.php — storage accessor
 *
 * Provides a single access point to the storage backend.  The actual
 * implementation is set once during bootstrap (in config.php).
 *
 * Consumers (sync.php, trash.php, history.php) call storage()->method()
 * instead of the old storage_*() global functions.
 *
 * To swap backends, change the one line in config.php that calls
 * storage_set() — no other file needs to change.
 */

require_once __DIR__ . '/storage/StorageInterface.php';

/** @var StorageInterface|null */
$_storage = null;

/**
 * Set the storage backend instance or a factory callable.  Called once from
 * config.php during bootstrap, before any endpoint handlers run.
 *
 * Pass a callable (e.g. Closure) for lazy initialisation — the factory is
 * only invoked on the first call to storage(), avoiding side effects
 * (directory creation, file I/O) on readonly CLI commands like
 * `instance --data`.
 *
 * @param StorageInterface|callable $s  Instance or factory that returns one
 */
function storage_set(StorageInterface|callable $s): void
{
    global $_storage;
    $_storage = $s;
}

/**
 * Get the storage backend instance.
 *
 * @throws \RuntimeException if storage_set() has not been called,
 *         or if a lazy factory failed to return a StorageInterface
 */
function storage(): StorageInterface
{
    global $_storage;
    if ($_storage === null) {
        throw new \RuntimeException(
            'Storage backend not initialised — call storage_set() during bootstrap'
        );
    }
    if (!($_storage instanceof StorageInterface)) {
        // Lazy factory — invoke once and cache the result
        $_storage = ($_storage)();
    }
    if (!($_storage instanceof StorageInterface)) {
        throw new \RuntimeException(
            'Storage backend not initialised — factory did not return a StorageInterface'
        );
    }
    return $_storage;
}
