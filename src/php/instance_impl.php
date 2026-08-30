<?php
/**
 * instance_impl.php — inspect a Leaf SPA instance, print its metadata,
 * or clone it to a new instance.
 *
 * Usage:
 *   php api/index.php instance [SPA_DIR] [--json] [--data]
 *   php api/index.php instance --clone DEST [--name NAME] [--api-base URL]
 *
 * If no SPA_DIR is given, derives ../spa from where api/index.php lives,
 * then falls back to ./spa and ./demo/spa.
 * Pass --json for machine-readable JSON output.
 * Pass --data to print DATA_ROOT as a plain string and exit.
 * Pass --clone to duplicate the instance (spa + api + data) to DEST.
 *
 * Examples:
 *   php api/index.php instance
 *   php api/index.php instance ./demo/spa
 *   php api/index.php instance --data
 *   php api/index.php instance --clone ./work --name "Work Notes"
 *   php api/index.php instance ./demo/spa --clone ./cookbook --name Cookbook
 */

// ── Usage ───────────────────────────────────────────────────────────────────

function instance_usage(): never {
    fwrite(STDERR, "Usage: php api/index.php instance [SPA_DIR] [--json] [--data]\n");
    fwrite(STDERR, "       php api/index.php instance --clone DEST --name NAME [--api-base URL]\n");
    fwrite(STDERR, "\n");
    fwrite(STDERR, "Options:\n");
    fwrite(STDERR, "  SPA_DIR       Path to the SPA directory (default: auto-detect)\n");
    fwrite(STDERR, "  --json        Output as JSON instead of human-readable text\n");
    fwrite(STDERR, "  --data        Print DATA_ROOT path and exit\n");
    fwrite(STDERR, "  --clone DEST  Clone this instance to DEST (spa + api + data)\n");
    fwrite(STDERR, "  --name NAME   App name for the clone (defaults to basename of DEST)\n");
    fwrite(STDERR, "  --api-base URL  API endpoint for the clone (default: ../api/)\n");
    fwrite(STDERR, "  --help        Show this help\n");
    exit(1);
}

// ═══════════════════════════════════════════════════════════════════════════════
// ── Helpers ────────────────────────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Extract a value from the window.LEAF_CONFIG block inside an HTML file.
 */
function extractLeafConfig(string $html, string $key): ?string {
    if (!preg_match('/window\.LEAF_CONFIG\s*=\s*\{([^}]+)\}/s', $html, $block)) {
        return null;
    }
    $body = $block[1];
    if (preg_match('/' . preg_quote($key, '/') . '\s*:\s*["\']([^"\']*)["\']/', $body, $m)) {
        return $m[1];
    }
    if (preg_match('/' . preg_quote($key, '/') . '\s*:\s*(true|false|null)\b/', $body, $m)) {
        return $m[1];
    }
    return null;
}

function extractTitle(string $html): ?string {
    if (preg_match('/<title>([^<]*)<\/title>/', $html, $m)) {
        return trim($m[1]);
    }
    return null;
}

function extractAppleTitle(string $html): ?string {
    if (preg_match('/<meta\s+name="apple-mobile-web-app-title"\s+content="([^"]*)"/i', $html, $m)) {
        return $m[1];
    }
    return null;
}

function extractThemeColor(string $html): ?string {
    if (preg_match('/<meta\s+name="theme-color"\s+content="([^"]*)"/i', $html, $m)) {
        return $m[1];
    }
    return null;
}

function extractMetaDescription(string $html): ?string {
    if (preg_match('/<meta\s+name="description"\s+content="([^"]*)"/i', $html, $m)) {
        return $m[1];
    }
    return null;
}

/**
 * Resolve a relative apiBase against the SPA directory to a filesystem path.
 */
function resolveApiPath(string $spaDir, string $apiBase): ?string {
    if (preg_match('#^(?:https?:)?//#', $apiBase) || $apiBase[0] === '/') {
        return null;
    }
    $spaAbs = realpath($spaDir);
    if ($spaAbs === false) {
        return null;
    }
    $relPath = rtrim($apiBase, '/');
    $resolved = realpath($spaAbs . '/' . $relPath);
    return $resolved !== false ? $resolved : null;
}

function readApiVersion(string $apiDir): ?string {
    $versionFile = $apiDir . '/version.txt';
    if (is_file($versionFile)) {
        return trim(file_get_contents($versionFile));
    }
    return null;
}

/**
 * Compute a relative path from $from to $to (both absolute directories or files).
 */
function relpath(string $from, string $to): string {
    $from = rtrim($from, '/');
    $to   = rtrim($to, '/');
    $fromParts = explode('/', $from);
    $toParts   = explode('/', $to);

    $common = 0;
    $max = min(count($fromParts), count($toParts));
    while ($common < $max && $fromParts[$common] === $toParts[$common]) {
        $common++;
    }

    $up  = str_repeat('../', count($fromParts) - $common);
    $down = implode('/', array_slice($toParts, $common));
    return ($up . $down) ?: '.';
}

function array_filter_recursive(array $array, callable $callback): array {
    foreach ($array as $key => &$value) {
        if (is_array($value)) {
            $value = array_filter_recursive($value, $callback);
        }
    }
    return array_filter($array, $callback);
}

// ═══════════════════════════════════════════════════════════════════════════════
// ── Clone helpers ──────────────────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Recursively copy a directory, skipping *-sample* files.
 * Returns the number of files copied.
 */
function copyApiDir(string $src, string $dst): int {
    $count = 0;
    if (!is_dir($dst)) {
        mkdir($dst, 0755, true);
    }
    $dh = opendir($src);
    while (($entry = readdir($dh)) !== false) {
        if ($entry === '.' || $entry === '..') continue;
        if (str_contains($entry, '-sample')) continue;
        $srcPath = $src . '/' . $entry;
        $dstPath = $dst . '/' . $entry;
        if (is_dir($srcPath)) {
            $count += copyApiDir($srcPath, $dstPath);
        } else {
            copy($srcPath, $dstPath);
            $count++;
        }
    }
    closedir($dh);
    return $count;
}

/**
 * Read the DATA_ROOT value from a config.php file.
 *
 * Handles both static strings and the standard dynamic pattern:
 *   define('DATA_ROOT', dirname(dirname(__DIR__)) . '/relative/path/');
 *
 * For the dynamic case, resolves __DIR__ relative to the config file's
 * location (which is always in the api/ directory).
 */
function extractDataRoot(string $configFile, string $apiDir): ?string {
    $content = file_get_contents($configFile);

    // Static string: define('DATA_ROOT', '/some/path/');
    if (preg_match("/define\s*\(\s*'DATA_ROOT'\s*,\s*'([^']+)'/", $content, $m)) {
        return $m[1];
    }

    // Dynamic: dirname(dirname(__DIR__)) . '/relative/...'
    if (preg_match("/define\s*\(\s*'DATA_ROOT'\s*,\s*dirname\(dirname\(__DIR__\)\)\s*\.\s*'([^']+)'/", $content, $m)) {
        $apiAbs = realpath($apiDir) ?: $apiDir;
        $grandparent = dirname(dirname($apiAbs));
        return $grandparent . $m[1];
    }

    // Dynamic: dirname(__DIR__) . '/relative/...'
    if (preg_match("/define\s*\(\s*'DATA_ROOT'\s*,\s*dirname\(__DIR__\)\s*\.\s*'([^']+)'/", $content, $m)) {
        $apiAbs = realpath($apiDir) ?: $apiDir;
        $parent = dirname($apiAbs);
        return $parent . $m[1];
    }

    return null;
}

/**
 * Rewrite config.php in the clone: replace DATA_ROOT and JWT_SECRET.
 */
function rewriteConfig(string $configFile, string $newDataRoot): void {
    $content = file_get_contents($configFile);

    // Replace DATA_ROOT definition
    $content = preg_replace(
        "/define\s*\(\s*'DATA_ROOT'\s*,\s*[^;]+;/",
        "define('DATA_ROOT', '" . addslashes($newDataRoot) . "');",
        $content
    );

    // Replace JWT_SECRET definition with a fresh random secret
    $newSecret = bin2hex(random_bytes(32));
    $content = preg_replace(
        "/define\s*\(\s*'JWT_SECRET'\s*,\s*'[^']*'/",
        "define('JWT_SECRET', '" . $newSecret . "'",
        $content
    );

    file_put_contents($configFile, $content);
}

/**
 * Determine the data directory for the clone.
 *
 * If the source DATA_ROOT lives inside the source instance root, it's
 * demo-style → data goes at $dest/data/.
 *
 * Otherwise (prod-style), data goes alongside the parent of DATA_ROOT.
 * If basename(DATA_ROOT) ends with "-data", the clone uses "<name>-data";
 * otherwise it uses "<name>".
 */
function determineCloneDataDir(string $sourceInstanceRoot, string $sourceDataRoot, string $dest, string $name): string {
    $srcRoot = rtrim(realpath($sourceInstanceRoot) ?: $sourceInstanceRoot, '/');
    $srcData = rtrim(realpath($sourceDataRoot) ?: $sourceDataRoot, '/');

    // Demo-style: DATA_ROOT is inside the instance root
    if (str_starts_with($srcData, $srcRoot . '/')) {
        return rtrim($dest, '/') . '/data';
    }

    // Prod-style: data lives alongside data parent
    $dataParent = dirname($srcData);
    $dataBase   = basename($srcData);

    if (str_ends_with($dataBase, '-data')) {
        return $dataParent . '/' . $name . '-data';
    }
    return $dataParent . '/' . $name;
}

/**
 * Mutate index.html with new branding values.
 */
function mutateIndexHtml(string $html, string $name, string $apiBase): string {
    $shortName = mb_substr($name, 0, 12);

    // apiBase in LEAF_CONFIG
    $html = preg_replace(
        "/apiBase:\s*'[^']*'/",
        "apiBase: '$apiBase'",
        $html
    );

    // <title>
    $html = preg_replace(
        '/<title>[^<]*<\/title>/',
        "<title>$name</title>",
        $html
    );

    // apple-mobile-web-app-title
    $html = preg_replace(
        '/<meta\s+name="apple-mobile-web-app-title"\s+content="[^"]*"/i',
        '<meta name="apple-mobile-web-app-title" content="' . htmlspecialchars($name, ENT_QUOTES) . '"',
        $html
    );

    // description meta
    $html = preg_replace(
        '/<meta\s+name="description"\s+content="[^"]*"/i',
        '<meta name="description" content="' . htmlspecialchars("$name — a Leaf notes instance", ENT_QUOTES) . '"',
        $html
    );

    return $html;
}

/**
 * Mutate manifest.json with new name/short_name/description.
 */
function mutateManifest(array $manifest, string $name): array {
    $shortName = mb_substr($name, 0, 12);
    $manifest['name']        = $name;
    $manifest['short_name']  = $shortName;
    $manifest['description'] = "$name — a Leaf notes instance";
    return $manifest;
}

/**
 * Create symlinks in the clone SPA dir, recomputing relative paths.
 */
function recreateSymlinks(string $dstSpaDir, array $sourceSymlinks, string $sourceSpaDir): void {
    $dstSpaAbs = realpath($dstSpaDir);
    if ($dstSpaAbs === false) {
        fwrite(STDERR, "Warning: cannot resolve clone SPA path for symlinks\n");
        return;
    }

    foreach ($sourceSymlinks as $name => $target) {
        // Resolve the absolute target from the source
        $srcParent = $sourceSpaDir . '/' . dirname($name);
        $absTarget = realpath($srcParent . '/' . $target);

        if ($absTarget === false) {
            // Target doesn't resolve — copy the raw target and hope
            symlink($target, $dstSpaDir . '/' . $name);
            continue;
        }

        $newTarget = relpath($dstSpaAbs, $absTarget);
        symlink($newTarget, $dstSpaDir . '/' . $name);
    }
}

/**
 * Check and warn about data directory permissions.
 */
function checkDataPerms(string $dataDir): void {
    $webUser = 'www-data';
    $stat = stat($dataDir);
    if ($stat === false) return;

    $owner = posix_getpwuid($stat['uid']) ?: null;
    $group = posix_getgrgid($stat['gid']) ?: null;

    $ownerName = $owner['name'] ?? '(unknown)';
    $groupName = $group['name'] ?? '(unknown)';
    $currentUser = posix_getpwuid(posix_geteuid());
    $currentUserName = $currentUser['name'] ?? '(unknown)';

    // Check if web user or current user can write
    $writableByOwner  = ($stat['mode'] & 0200) !== 0;
    $writableByGroup  = ($stat['mode'] & 0020) !== 0;
    $writableByOther  = ($stat['mode'] & 0002) !== 0;

    $ok = false;
    if ($ownerName === $webUser && $writableByOwner) $ok = true;
    if ($ownerName === $currentUserName && $writableByOwner) $ok = true;
    if ($groupName === $webUser && $writableByGroup) $ok = true;
    if ($writableByOther) $ok = true;

    if (!$ok) {
        fwrite(STDERR, "Warning: $dataDir may not be writable by web server.\n");
        fwrite(STDERR, "  Owner: $ownerName  Group: $groupName  Perms: " . substr(sprintf('%o', $stat['mode']), -3) . "\n");
        fwrite(STDERR, "  Consider: chown $webUser:$webUser $dataDir\n");
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
// ── Argument parsing ───────────────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════════════════════

$args = array_slice($argv, 2);
$jsonOutput = false;
$dataOnly   = false;
$spaDir     = null;
$cloneDest  = null;
$cloneName  = null;
$cloneApiBase = null;

for ($i = 0; $i < count($args); $i++) {
    $a = $args[$i];
    if ($a === '--json') {
        $jsonOutput = true;
    } elseif ($a === '--data') {
        $dataOnly = true;
    } elseif ($a === '--help' || $a === '-h') {
        instance_usage();
    } elseif ($a === '--clone') {
        $cloneDest = $args[++$i] ?? '';
        if ($cloneDest === '' || str_starts_with($cloneDest, '--')) {
            fwrite(STDERR, "Error: --clone requires a destination path\n");
            instance_usage();
        }
    } elseif ($a === '--name') {
        $cloneName = $args[++$i] ?? '';
        if ($cloneName === '' || str_starts_with($cloneName, '--')) {
            fwrite(STDERR, "Error: --name requires a value\n");
            instance_usage();
        }
    } elseif ($a === '--api-base') {
        $cloneApiBase = $args[++$i] ?? '';
        if ($cloneApiBase === '' || str_starts_with($cloneApiBase, '--')) {
            fwrite(STDERR, "Error: --api-base requires a URL\n");
            instance_usage();
        }
    } elseif (!str_starts_with($a, '--')) {
        $spaDir = $a;
    } else {
        fwrite(STDERR, "Unknown option: {$a}\n");
        instance_usage();
    }
}

// ── --data: print DATA_ROOT and exit (no SPA required) ──────────────────────

if ($dataOnly) {
    if (defined('DATA_ROOT')) {
        echo DATA_ROOT . "\n";
    } else {
        fwrite(STDERR, "Error: DATA_ROOT is not defined\n");
        exit(1);
    }
    exit(0);
}

// ── Locate SPA directory ────────────────────────────────────────────────────

if ($spaDir === null) {
    if (defined('INDEX_PHP_DIR')) {
        $candidate = dirname(INDEX_PHP_DIR) . '/spa';
        if (is_dir($candidate) && is_file($candidate . '/index.html')) {
            $spaDir = $candidate;
        }
    }
    if ($spaDir === null) {
        foreach (['./spa', './demo/spa'] as $c) {
            if (is_dir($c) && is_file($c . '/index.html')) {
                $spaDir = $c;
                break;
            }
        }
    }
}

if ($spaDir === null) {
    if ($cloneDest !== null) {
        fwrite(STDERR, "Error: no SPA directory found. Specify one as an argument before --clone.\n");
        fwrite(STDERR, "Usage: php api/index.php instance <SPA_DIR> --clone DEST --name NAME\n");
    } else {
        fwrite(STDERR, "Error: no SPA directory found. Specify one as an argument.\n");
        fwrite(STDERR, "Usage: php api/index.php instance <SPA_DIR>\n");
    }
    exit(1);
}

$spaDir = rtrim($spaDir, '/');

if (!is_dir($spaDir)) {
    fwrite(STDERR, "Error: SPA directory not found: {$spaDir}\n");
    exit(1);
}

$indexFile = $spaDir . '/index.html';
if (!is_file($indexFile)) {
    fwrite(STDERR, "Error: index.html not found in {$spaDir}\n");
    exit(1);
}

$manifestFile = $spaDir . '/manifest.json';

// ── Read source index.html ──────────────────────────────────────────────────

$html = file_get_contents($indexFile);

$apiBase   = extractLeafConfig($html, 'apiBase');
$namespace = extractLeafConfig($html, 'namespace');
$title     = extractTitle($html);
$appleTitle = extractAppleTitle($html);
$themeColor = extractThemeColor($html);
$description = extractMetaDescription($html);

// ── Read source manifest.json ───────────────────────────────────────────────

$manifestName        = null;
$manifestShortName   = null;
$manifestDescription = null;
$manifestStartUrl    = null;
$manifestDisplay     = null;

if (is_file($manifestFile)) {
    $manifest = json_decode(file_get_contents($manifestFile), true);
    if (is_array($manifest)) {
        $manifestName        = $manifest['name'] ?? null;
        $manifestShortName   = $manifest['short_name'] ?? null;
        $manifestDescription = $manifest['description'] ?? null;
        $manifestStartUrl    = $manifest['start_url'] ?? null;
        $manifestDisplay     = $manifest['display'] ?? null;
    }
}

// ── Resolve source API path ─────────────────────────────────────────────────

$apiPath    = null;
$apiVersion = null;
$apiExists  = false;

if ($apiBase !== null) {
    $apiPath = resolveApiPath($spaDir, $apiBase);
    if ($apiPath !== null && is_dir($apiPath)) {
        $apiExists  = is_file($apiPath . '/index.php');
        $apiVersion = readApiVersion($apiPath);
    }
}

// ── List symlinks ───────────────────────────────────────────────────────────

$symlinks = [];
if (is_dir($spaDir)) {
    $dh = opendir($spaDir);
    while (($entry = readdir($dh)) !== false) {
        if ($entry === '.' || $entry === '..' || $entry === 'index.html' || $entry === 'manifest.json') {
            continue;
        }
        $fullPath = $spaDir . '/' . $entry;
        if (is_link($fullPath)) {
            $target = readlink($fullPath);
            $symlinks[$entry] = $target;
        }
    }
    closedir($dh);
}
ksort($symlinks);

// ═══════════════════════════════════════════════════════════════════════════════
// ── Clone mode ────────────────────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════════════════════

if ($cloneDest !== null) {
    $cloneDest = rtrim($cloneDest, '/');

    if (file_exists($cloneDest)) {
        fwrite(STDERR, "Error: destination already exists: {$cloneDest}\n");
        exit(1);
    }

    // Defaults
    if ($cloneName === null) {
        $cloneName = basename($cloneDest);
    }
    $cloneApiBase = $cloneApiBase ?? '../api/';

    // Validate source API
    if ($apiPath === null || !$apiExists) {
        fwrite(STDERR, "Error: cannot resolve source API from apiBase '$apiBase'\n");
        fwrite(STDERR, "  The source SPA must have a relative apiBase pointing to an existing api/ directory.\n");
        exit(1);
    }

    $sourceApiDir = $apiPath;
    $sourceInstanceRoot = dirname($sourceApiDir);
    $sourceConfigFile = $sourceApiDir . '/config.php';

    if (!is_file($sourceConfigFile)) {
        fwrite(STDERR, "Error: source config.php not found at {$sourceConfigFile}\n");
        exit(1);
    }

    // Determine source DATA_ROOT
    $sourceDataRoot = extractDataRoot($sourceConfigFile, $sourceApiDir);
    if ($sourceDataRoot === null) {
        fwrite(STDERR, "Error: could not determine DATA_ROOT from source config.php\n");
        exit(1);
    }

    // Determine clone data directory
    $cloneDataDir = determineCloneDataDir($sourceInstanceRoot, $sourceDataRoot, $cloneDest, $cloneName);

    echo "Cloning instance to {$cloneDest}\n";
    echo "  Name:      {$cloneName}\n";
    echo "  apiBase:   {$cloneApiBase}\n";
    echo "  Data dir:  {$cloneDataDir}\n";
    echo "\n";

    // ── Create destination directories ──

    $destApiDir = $cloneDest . '/api';
    $destSpaDir = $cloneDest . '/spa';

    mkdir($cloneDest, 0755, true);

    // ── Copy api/ ──

    echo "  Copying api/...\n";
    $apiCount = copyApiDir($sourceApiDir, $destApiDir);
    echo "    {$apiCount} files copied\n";

    // ── Rewrite config.php ──

    $destConfigFile = $destApiDir . '/config.php';
    if (is_file($destConfigFile)) {
        rewriteConfig($destConfigFile, $cloneDataDir);
        echo "    config.php: DATA_ROOT + JWT_SECRET updated\n";
    }

    // ── Build spa/ with mutations ──

    echo "  Creating spa/...\n";

    mkdir($destSpaDir, 0755, true);

    // index.html
    $mutatedHtml = mutateIndexHtml($html, $cloneName, $cloneApiBase);
    file_put_contents($destSpaDir . '/index.html', $mutatedHtml);
    echo "    index.html: branded\n";

    // manifest.json
    if (is_file($manifestFile)) {
        $mutatedManifest = mutateManifest(
            json_decode(file_get_contents($manifestFile), true) ?: [],
            $cloneName
        );
        file_put_contents(
            $destSpaDir . '/manifest.json',
            json_encode($mutatedManifest, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . "\n"
        );
        echo "    manifest.json: branded\n";
    }

    // Symlinks
    if (!empty($symlinks)) {
        recreateSymlinks($destSpaDir, $symlinks, $spaDir);
        foreach ($symlinks as $entry => $target) {
            echo "    {$entry} → " . readlink($destSpaDir . '/' . $entry) . "\n";
        }
    }

    // ── Create data directory ──

    echo "  Creating data directory...\n";
    if (!is_dir($cloneDataDir)) {
        mkdir($cloneDataDir, 0755, true);
        echo "    {$cloneDataDir}\n";
        checkDataPerms($cloneDataDir);
    }

    echo "\nDone. Instance created at {$cloneDest}\n";
    echo "  Review {$destApiDir}/config.php to verify settings.\n";
    echo "  Create a user: php {$destApiDir}/index.php adduser add <user> <pass>\n";

    exit(0);
}

// ═══════════════════════════════════════════════════════════════════════════════
// ── Inspect output ─────────────────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════════════════════

if ($jsonOutput) {
    $result = [
        'spa_dir'     => realpath($spaDir) ?: $spaDir,
        'spa'         => [
            'exists'      => true,
            'index_file'  => basename($indexFile),
            'manifest_file' => is_file($manifestFile) ? basename($manifestFile) : null,
        ],
        'config' => [
            'title'                  => $title,
            'apple_mobile_web_title' => $appleTitle,
            'theme_color'            => $themeColor,
            'html_description'       => $description,
        ],
        'leaf_config' => [
            'api_base'  => $apiBase,
            'namespace' => $namespace,
        ],
        'manifest' => [
            'name'        => $manifestName,
            'short_name'  => $manifestShortName,
            'description' => $manifestDescription,
            'start_url'   => $manifestStartUrl,
            'display'     => $manifestDisplay,
        ],
        'api' => [
            'api_base'       => $apiBase,
            'resolved_path'  => $apiPath,
            'exists'         => $apiExists,
            'version'        => $apiVersion,
            'data_root'      => defined('DATA_ROOT') ? DATA_ROOT : null,
        ],
        'symlinks' => $symlinks,
    ];
    $result = array_filter_recursive($result, fn($v) => $v !== null);
    echo json_encode($result, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . "\n";
} else {
    $spaAbs = realpath($spaDir) ?: $spaDir;
    $pad = 20;

    echo "╔══════════════════════════════════════════════════════════════╗\n";
    echo "║  Leaf SPA Instance                                         ║\n";
    echo "╠══════════════════════════════════════════════════════════════╣\n";

    printf("  %-{$pad}s %s\n", 'SPA directory:', $spaAbs);
    echo "\n";

    echo "  ── Branding ──────────────────────────────────────────────\n";
    printf("  %-{$pad}s %s\n", 'Title:', $title ?? '(not set)');
    printf("  %-{$pad}s %s\n", 'iOS title:', $appleTitle ?? '(not set)');
    printf("  %-{$pad}s %s\n", 'Theme color:', $themeColor ?? '(not set)');
    printf("  %-{$pad}s %s\n", 'Description:', $description ?? '(not set)');
    echo "\n";

    echo "  ── LEAF_CONFIG ───────────────────────────────────────────\n";
    printf("  %-{$pad}s %s\n", 'apiBase:', $apiBase ?? '(not set)');
    printf("  %-{$pad}s %s\n", 'namespace:', $namespace ?? '(default / auto)');
    echo "\n";

    if (is_file($manifestFile)) {
        echo "  ── PWA Manifest ──────────────────────────────────────────\n";
        printf("  %-{$pad}s %s\n", 'Name:', $manifestName ?? '(not set)');
        printf("  %-{$pad}s %s\n", 'Short name:', $manifestShortName ?? '(not set)');
        printf("  %-{$pad}s %s\n", 'Description:', $manifestDescription ?? '(not set)');
        printf("  %-{$pad}s %s\n", 'Start URL:', $manifestStartUrl ?? '(not set)');
        printf("  %-{$pad}s %s\n", 'Display:', $manifestDisplay ?? '(not set)');
        echo "\n";
    } else {
        echo "  ── PWA Manifest ──────────────────────────────────────────\n";
        printf("  %-{$pad}s %s\n", 'Manifest:', 'NOT FOUND');
        echo "\n";
    }

    echo "  ── API Endpoint ──────────────────────────────────────────\n";
    if ($apiBase === null) {
        printf("  %-{$pad}s %s\n", 'apiBase:', '(not configured)');
    } else {
        printf("  %-{$pad}s %s\n", 'apiBase:', $apiBase);

        if ($apiPath !== null) {
            $status = $apiExists ? '✓ found' : '✗ index.php missing';
            printf("  %-{$pad}s %s  (%s)\n", 'Resolved path:', $apiPath, $status);
        } else {
            echo "  ";
            printf("%-{$pad}s %s\n", '', '(absolute URL — not on this filesystem)');
        }

        printf("  %-{$pad}s %s\n", 'API version:', $apiVersion ?? '(unknown)');
    }
    $dataRoot = defined('DATA_ROOT') ? DATA_ROOT : null;
    printf("  %-{$pad}s %s\n", 'DATA_ROOT:', $dataRoot ?? '(not defined)');
    echo "\n";

    if (!empty($symlinks)) {
        echo "  ── Shared-dist symlinks ──────────────────────────────────\n";
        foreach ($symlinks as $name => $target) {
            printf("  %-{$pad}s → %s\n", $name . ':', $target);
        }
        echo "\n";
    } else {
        echo "  ── Shared-dist symlinks ──────────────────────────────────\n";
        printf("  %-{$pad}s %s\n", '', '(none — standalone SPA)');
        echo "\n";
    }

    echo "╚══════════════════════════════════════════════════════════════╝\n";
}

exit(0);
