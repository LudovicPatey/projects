<?php
declare(strict_types=1);

namespace App;

/**
 * The version of the web application a browser runs: it changes whenever a deployment uploads a new page or asset. A tab opened
 * before a deployment keeps running the code it loaded; it asks for this now and then and offers to reload when it changed.
 */
final class AppVersion
{
    public static function current(): string
    {
        $root = dirname(__DIR__) . '/public';
        $parts = [];
        $files = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator("$root/assets", \FilesystemIterator::SKIP_DOTS));
        foreach ($files as $f) if ($f->isFile()) $parts[] = substr($f->getPathname(), strlen($root)) . ':' . $f->getSize() . ':' . $f->getMTime();
        sort($parts);
        $parts[] = 'app.html:' . filesize("$root/app.html") . ':' . filemtime("$root/app.html");
        return substr(sha1(implode(';', $parts)), 0, 16);
    }

    public static function show(Request $r): never
    {
        Response::json(['version' => self::current()]);
    }
}
