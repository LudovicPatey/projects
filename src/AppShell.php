<?php
declare(strict_types=1);

namespace App;

/**
 * The page that starts the application. Its modules import one another five levels deep: a browser discovers each level only once it
 * has the one above, a round trip each, also when every file is only checked for a change. The page names every module that main.js
 * needs at once (modulepreload), so that the browser asks for all of them together. Pages opened later load their own modules.
 */
final class AppShell
{
    public static function html(string $root): string
    {
        $html = (string)file_get_contents("$root/app.html");
        $links = implode('', array_map(fn($p) => "\n  <link rel=\"modulepreload\" href=\"assets/js/" . htmlspecialchars($p) . '">', self::modules("$root/assets/js", 'main.js')));
        return preg_replace('#(<link rel="modulepreload" href="assets/js/main\.js">)#', '$1' . str_replace('$', '\$', $links), $html, 1) ?? $html;
    }

    /**
     * The modules an entry imports, directly or not, by their static imports, as paths under the scripts folder. The entry itself and
     * the modules app.html already names (api.js, start.js) are left out. @return list<string>
     */
    public static function modules(string $dir, string $entry): array
    {
        $dir = rtrim($dir, '/');
        $seen = [$entry => true];
        $queue = [$entry];
        while ($queue) {
            $file = array_shift($queue);
            $source = @file_get_contents("$dir/$file");
            if ($source === false) continue;
            preg_match_all('/^(?:import|export)\s[^;]*?\sfrom\s*[\'"](\.{1,2}\/[^\'"]+)[\'"]/ms', $source, $m);
            foreach ($m[1] as $rel) {
                $path = self::resolve(dirname($file), $rel);
                if ($path === null || isset($seen[$path])) continue;
                $seen[$path] = true;
                $queue[] = $path;
            }
        }
        unset($seen[$entry], $seen['api.js'], $seen['start.js']);
        return array_keys($seen);
    }

    private static function resolve(string $base, string $rel): ?string
    {
        $parts = $base === '.' ? [] : explode('/', $base);
        foreach (explode('/', $rel) as $p) {
            if ($p === '.' || $p === '') continue;
            if ($p === '..') { if (!$parts) return null; array_pop($parts); continue; }
            $parts[] = $p;
        }
        return implode('/', $parts);
    }
}
