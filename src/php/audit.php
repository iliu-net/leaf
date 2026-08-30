<?php

/**
 * audit.php — audit log wiring
 *
 * This file provides the global accessor for the audit backend.  The actual
 * implementation is selected in each instance's api/config.php via audit_set().
 *
 * Usage:
 *   audit()->log('AUTH_LOGIN', ['user' => $username]);
 *   audit()->purge('sync');
 */

require_once __DIR__ . '/audit/AuditInterface.php';

$_audit = null;

/**
 * Set the global audit backend instance or a factory callable.
 *
 * Called once during bootstrap (api/config.php).
 * Must be called before any audit()->log() or audit()->purge() call.
 *
 * Pass a callable (e.g. Closure) for lazy initialisation — the factory is
 * only invoked on the first call to audit(), avoiding side effects on
 * readonly CLI commands.
 *
 * @param AuditInterface|callable $a  Instance or factory that returns one
 */
function audit_set(AuditInterface|callable $a): void
{
    global $_audit;
    $_audit = $a;
}

/**
 * Get the global audit backend instance.
 *
 * @throws \RuntimeException if audit_set() was not called during bootstrap,
 *         or if a lazy factory failed to return an AuditInterface
 */
function audit(): AuditInterface
{
    global $_audit;
    if ($_audit === null) {
        throw new \RuntimeException(
            'Audit backend not initialised — call audit_set() during bootstrap'
        );
    }
    if (!($_audit instanceof AuditInterface)) {
        // Lazy factory — invoke once and cache the result
        $_audit = ($_audit)();
    }
    if (!($_audit instanceof AuditInterface)) {
        throw new \RuntimeException(
            'Audit backend not initialised — factory did not return an AuditInterface'
        );
    }
    return $_audit;
}
