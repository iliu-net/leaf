<?php
/**
 * spacfg_impl.php — print the SPA config as JSON
 *
 * Usage:
 *   php api/index.php spacfg            Print $spa_config as pretty JSON
 *
 * Examples:
 *   php api/index.php spacfg
 */

$arg = $argv[2] ?? '';

if ($arg !== '' && $arg !== '--help' && $arg !== '-h') {
    fwrite(STDERR, "Unknown option: {$arg}\n");
    fwrite(STDERR, "Usage: php api/index.php spacfg\n");
    exit(1);
}

header('Content-Type: application/json');
echo json_encode($GLOBALS['spa_config'], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . "\n";
