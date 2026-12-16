<?php
declare(strict_types=1);

namespace App;

final class HttpError extends \RuntimeException
{
    public function __construct(public int $status, string $message)
    {
        parent::__construct($message);
    }
}

final class Request
{
    public string $method;
    public string $path;
    public array $query;
    public array $params = [];
    private ?array $json = null;

    public function __construct()
    {
        $this->method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
        $uri = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
        // Support installation in a sub-directory.
        $base = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'] ?? '/')), '/');
        if ($base && str_starts_with($uri, $base)) $uri = substr($uri, strlen($base)) ?: '/';
        $this->path = '/' . trim($uri, '/');
        $this->query = $_GET;
    }

    /** A request made by the platform itself, to apply an AI answer through the same checks as the API. */
    public static function internal(array $body, array $params = []): self
    {
        $r = new self();
        $r->json = $body;
        $r->params = $params;
        return $r;
    }

    /** JSON body (or form fields for multipart requests). */
    public function input(?string $key = null, mixed $default = null): mixed
    {
        if ($this->json === null) {
            $ct = $_SERVER['CONTENT_TYPE'] ?? '';
            if (str_contains($ct, 'application/json')) {
                $raw = (string)file_get_contents('php://input');
                // A body PHP refused (past post_max_size) arrives empty, and invalid JSON decoded to nothing: both were read as an
                // empty request, and a client's result was answered "This task is no longer assigned" (16 December 2026).
                if ($raw === '' && (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 0) {
                    throw new HttpError(413, 'The request is larger than the server accepts (' . round((int)$_SERVER['CONTENT_LENGTH'] / 1048576, 1) . ' MB).');
                }
                $decoded = $raw === '' ? [] : json_decode($raw, true);
                if (!is_array($decoded)) throw new HttpError(400, 'The request body is not a JSON object: ' . ($decoded === null ? json_last_error_msg() : gettype($decoded)) . '.');
                $this->json = Sanitizer::repairControlsDeep($decoded);
            } else {
                $this->json = $_POST;
            }
        }
        if ($key === null) return $this->json;
        return $this->json[$key] ?? $default;
    }

    /** Whether the body sends this field, even empty. */
    public function has(string $key): bool
    {
        $this->input();
        return array_key_exists($key, $this->json);
    }

    public function str(string $key, string $default = ''): string
    {
        $v = $this->input($key, $default);
        return is_scalar($v) ? trim((string)$v) : $default;
    }

    public function int(string $key): int
    {
        return (int)($this->params[$key] ?? 0);
    }

    /** Normalised list of uploaded files for a field (supports name[]). */
    public function files(string $field): array
    {
        if (empty($_FILES[$field])) return [];
        $f = $_FILES[$field];
        if (!is_array($f['name'])) $f = array_map(fn($v) => [$v], $f);
        $out = [];
        foreach ($f['name'] as $i => $name) {
            if (($f['error'][$i] ?? UPLOAD_ERR_NO_FILE) === UPLOAD_ERR_NO_FILE) continue;
            if ($f['error'][$i] !== UPLOAD_ERR_OK) {
                throw new HttpError(400, "Upload of '$name' failed (error code {$f['error'][$i]}). The file may exceed the server limit.");
            }
            $out[] = ['name' => $name, 'tmp' => $f['tmp_name'][$i], 'size' => (int)$f['size'][$i]];
        }
        return $out;
    }
}

final class Response
{
    public static function json(mixed $data, int $status = 200): never
    {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        self::timing();
        // A list given as a generator is written one item at a time, never held whole: a proof search's facts with their proofs
        // went past the live site's 256 MB on 5,111 facts (15 December 2026). The answer is the same JSON as for an array.
        $streams = [];
        $data = self::markStreams($data, $streams);
        // Text that is not valid UTF-8 (a .tex file in Latin-1) made json_encode fail, and the answer was an empty 200.
        $flags = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE;
        $json = json_encode($data, $flags);
        if ($json === false) {
            http_response_code(500);
            echo json_encode(['error' => 'The answer could not be written as JSON: ' . json_last_error_msg() . '.']);
            exit;
        }
        if (!$streams) { echo $json; exit; }
        foreach ($streams as $i => $items) {
            [$before, $json] = explode(json_encode("\0oq-stream-$i\0"), (string)$json, 2);
            echo $before, '[';
            $first = true;
            foreach ($items as $item) {
                echo $first ? '' : ',', json_encode($item, $flags) ?: 'null';
                $first = false;
            }
            echo ']';
        }
        echo $json;
        exit;
    }

    /** Each generator in the data, replaced by a marker the encoded JSON is cut at. @param list<\Generator> $streams */
    private static function markStreams(mixed $data, array &$streams): mixed
    {
        if ($data instanceof \Generator) { $streams[] = $data; return "\0oq-stream-" . (count($streams) - 1) . "\0"; }
        if (!is_array($data)) return $data;
        foreach ($data as $k => $v) if (is_array($v) || $v instanceof \Generator) $data[$k] = self::markStreams($v, $streams);
        return $data;
    }

    /** In development, how many statements an answer took and how long, and what it computed: tests keep each page's work bounded. */
    public static function timing(): void
    {
        if (!Config::isDev() || headers_sent()) return;
        $total = isset($_SERVER['REQUEST_TIME_FLOAT']) ? (microtime(true) - (float)$_SERVER['REQUEST_TIME_FLOAT']) * 1000 : 0;
        // And what it computed from the whole project rather than read from the cache (ProjectCache), such as "graph rank", with
        // the number of times when more than once ("usable:50").
        $computed = implode(' ', array_map(fn($name, $n) => $n > 1 ? "$name:$n" : $name, array_keys(ProjectCache::$computed), ProjectCache::$computed));
        header(sprintf('Server-Timing: db;desc="%d queries";dur=%.1f, total;dur=%.1f, computed;desc="%s", usable;desc="%d walks", texts;desc="%d facts"', Db::$queries, Db::$queryMs, $total, $computed,
            \App\Controllers\FactController::$usableWalks, \App\Controllers\FactController::$textsRead));
    }

    public static function redirect(string $url): never
    {
        header('Location: ' . $url, true, 302);
        exit;
    }
}
