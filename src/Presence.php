<?php
declare(strict_types=1);

namespace App;

/**
 * Who is online: a researcher whose browser showed the site in the last two minutes. The interface reports every 15 seconds while
 * its tab is in front (`GET /api/counters`), never an AI client or an agent. A researcher who turns "show_online" off on their
 * profile is never shown, and the time of their last visit is no longer recorded.
 */
final class Presence
{
    public const WINDOW = 120; // seconds since the last report
    private const EVERY = 30;  // at most one write per user in this many seconds

    /** Records that this person has the site in front of them, unless they hide it. */
    public static function seen(int $uid): void
    {
        $u = Db::one('SELECT show_online, last_seen_at FROM users WHERE id = ? AND kind = ?', [$uid, 'human']);
        if (!$u || !(int)$u['show_online']) return;
        if ($u['last_seen_at'] && strtotime($u['last_seen_at'] . ' UTC') > time() - self::EVERY) return;
        Db::update('users', ['last_seen_at' => Db::now()], 'id = :id', ['id' => $uid]);
    }

    /** @return list<int> the members of the project online now, who let it be seen */
    public static function online(int $pid): array
    {
        return array_map('intval', array_column(Db::all(
            "SELECT u.id FROM project_members m JOIN users u ON u.id = m.user_id
             WHERE m.project_id = ? AND u.kind = 'human' AND u.show_online = 1 AND u.last_seen_at >= ?", [$pid, self::since()]), 'id'));
    }

    public static function since(): string
    {
        return gmdate('Y-m-d H:i:s', time() - self::WINDOW);
    }
}
