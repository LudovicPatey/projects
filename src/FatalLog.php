<?php
declare(strict_types=1);

namespace App;

/**
 * Errors PHP cannot catch, such as memory or time exhausted, kept in the journal like the others (public/index.php). On 15 December 2026
 * every answer of a client to the live site ended in an HTTP 500 that left no trace there: its tasks stayed "running" and their work was lost.
 */
final class FatalLog
{
    private const FATAL = [E_ERROR, E_CORE_ERROR, E_COMPILE_ERROR, E_USER_ERROR, E_RECOVERABLE_ERROR, E_PARSE];

    /** Memory set aside for the report: freed when the request dies of exhausted memory, so that the report can be written. */
    private static ?string $reserve = null;

    public static function register(): void
    {
        self::$reserve = str_repeat(' ', 2 * 1024 * 1024);
        register_shutdown_function([self::class, 'shutdown']);
    }

    public static function shutdown(): void
    {
        self::$reserve = null;
        $e = error_get_last();
        if (!$e || !in_array($e['type'], self::FATAL, true)) return;
        try {
            $limit = ini_get('memory_limit');
            @ini_set('memory_limit', '-1'); // enough to write the report, after the request's own limit
            @set_time_limit(20);
            $pdo = Db::pdo();
            if ($pdo->inTransaction()) $pdo->rollBack(); // the request's writes are lost anyway; the report must not be
            Journal::event('error', null, ['method' => $_SERVER['REQUEST_METHOD'] ?? (PHP_SAPI === 'cli' ? 'CLI' : ''), 'path' => parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH) ?: null,
                'error' => 'Fatal: ' . mb_substr((string)$e['message'], 0, 2000), 'at' => basename((string)$e['file']) . ':' . $e['line'],
                'peak_mb' => round(memory_get_peak_usage(true) / 1048576), 'limit' => $limit, 'seconds' => isset($_SERVER['REQUEST_TIME_FLOAT']) ? round(microtime(true) - (float)$_SERVER['REQUEST_TIME_FLOAT'], 2) : null]);
        } catch (\Throwable) {
            // nothing more can be done
        }
    }
}
