<?php
declare(strict_types=1);

namespace App\Controllers;

use App\Access;
use App\Activity;
use App\Auth;
use App\Db;
use App\HttpError;
use App\Notify;
use App\Presence;
use App\Request;
use App\Response;
use App\Sanitizer;

/**
 * The live chat of a project: one room for every member ("project"), and one direct chat for each pair of members ("dm:3:8", the smaller
 * id first). The interface asks for new messages every few seconds while the chat is open. It is for people: an AI agent or an AI
 * client cannot read it, and "@AI" in the room queues an answer from the next AI client, posted in the room by the AI assistant.
 * Direct chats stay between their two members: no AI reads them. A part of a chat can be copied to Mail, where it becomes a
 * conversation that AIs may read and extract facts from.
 */
final class ChatController
{
    public const ROOM = 'project';
    private const PAGE = 60;      // messages per request
    private const MAX_TEXT = 4000;
    private const CHANGE_OVERLAP = 5; // seconds of changes a poll asks for again

    /** Messages of a room after "after", or the last ones; with "read", they count as read. Also every room with its unread count. */
    public static function show(Request $r): never
    {
        $pid = self::access($r);
        $room = self::room($pid, (string)($r->query['room'] ?? self::ROOM));
        $now = Db::now(); // before reading: what changes from now on comes in the next poll
        $after = (int)($r->query['after'] ?? 0);
        $before = (int)($r->query['before'] ?? 0);
        $rows = $after
            ? Db::all('SELECT * FROM chat_messages WHERE project_id = ? AND room = ? AND id > ? ORDER BY id LIMIT ' . self::PAGE, [$pid, $room, $after])
            : array_reverse(Db::all('SELECT * FROM chat_messages WHERE project_id = ? AND room = ?' . ($before ? ' AND id < ' . $before : '') . ' ORDER BY id DESC LIMIT ' . self::PAGE, [$pid, $room]));
        // An edit or a removal changes a message already shown: the interface reloads those it has, by the time of their change. Times
        // have one-second steps, and a change can be written a moment after its time was taken: the window reaches CHANGE_OVERLAP
        // seconds before the previous poll, so a change may come twice (the interface merges it by id) but is never missed.
        // Audit of 3 December: changes strictly after the previous poll's second were asked for, and one made in that second was lost.
        $since = (string)($r->query['since'] ?? '');
        $from = preg_match('/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/', $since) ? gmdate('Y-m-d H:i:s', (int)strtotime($since . ' UTC') - self::CHANGE_OVERLAP) : null;
        $changed = $from !== null ? Db::all('SELECT * FROM chat_messages WHERE project_id = ? AND room = ? AND ((deleted_at IS NOT NULL AND deleted_at >= ?) OR (edited_at IS NOT NULL AND edited_at >= ?))', [$pid, $room, $from, $from]) : [];
        $last = $rows ? (int)end($rows)['id'] : 0;
        if (($r->query['read'] ?? '') === '1' && $last) self::markRead($pid, $room, $last);
        Response::json(['room' => $room, 'messages' => array_map([self::class, 'present'], $rows), 'changed' => array_map([self::class, 'present'], $changed),
            'more' => !$after && count($rows) === self::PAGE, 'rooms' => self::rooms($pid), 'now' => $now, 'readers' => self::readers($pid, $room),
            'ai_pending' => $room === self::ROOM ? self::aiPending($pid) : 0]);
    }

    /** Sends a message: {room, text}. "@AI" in the project room asks the next AI client for an answer. */
    public static function post(Request $r): never
    {
        $pid = self::access($r);
        $room = self::room($pid, $r->str('room') ?: self::ROOM);
        $text = trim((string)$r->input('text', ''));
        if ($text === '') throw new HttpError(422, 'Write a message.');
        if (mb_strlen($text) > self::MAX_TEXT) throw new HttpError(422, 'A chat message has at most ' . self::MAX_TEXT . ' characters: write longer texts in Mail.');
        $body = Sanitizer::clean(Sanitizer::textToHtml($text, $pid));
        // Sending reads nothing: a message another member sent since the sender's last poll stays unread until it is fetched.
        // Audit of 3 December: the room was marked read up to the new message, so such a message never counted as unread.
        $id = Db::insert('chat_messages', ['project_id' => $pid, 'room' => $room, 'author_id' => Auth::id(), 'body_html' => $body['html'], 'created_at' => Db::now()]);
        $audience = $room === self::ROOM ? null : self::pair($room);
        if ($body['mentions']) Notify::mentions($pid, 'chat', $id, $body['mentions'], ['view' => 'chat', 'query' => ['room' => $room]], $body['text'], $audience);
        if ($room === self::ROOM) AiTaskController::queueMention($pid, 'chat', $id, $body['html'], null);
        Response::json(['message' => self::present(Db::one('SELECT * FROM chat_messages WHERE id = ?', [$id])), 'ai' => $room === self::ROOM && AiTaskController::mentionsAi($body['html'])], 201);
    }

    /** Changes one's own message: {text}. The chat shows that it was edited; the journal keeps the earlier text. */
    public static function edit(Request $r): never
    {
        if (Auth::isAi()) throw new HttpError(403, 'The live chat is for people.');
        $m = Db::one('SELECT * FROM chat_messages WHERE id = ? AND deleted_at IS NULL', [$r->int('id')]) ?: throw new HttpError(404, 'No such message.');
        $pid = (int)$m['project_id'];
        Access::member($pid);
        if ((int)$m['author_id'] !== Auth::id()) throw new HttpError(403, 'You can edit only your own messages.');
        $text = trim((string)$r->input('text', ''));
        if ($text === '') throw new HttpError(422, 'Write a message, or remove it.');
        if (mb_strlen($text) > self::MAX_TEXT) throw new HttpError(422, 'A chat message has at most ' . self::MAX_TEXT . ' characters: write longer texts in Mail.');
        $body = Sanitizer::clean(Sanitizer::textToHtml($text, $pid));
        if ($body['html'] !== $m['body_html']) {
            Db::update('chat_messages', ['body_html' => $body['html'], 'edited_at' => Db::now()], 'id = :id', ['id' => $m['id']]);
            // Only someone named for the first time is told: an edit does not notify again those the message already named.
            $before = array_map(fn($x) => $x['type'] . ':' . $x['id'], Sanitizer::clean($m['body_html'])['mentions']);
            $new = array_values(array_filter($body['mentions'], fn($x) => !in_array($x['type'] . ':' . $x['id'], $before, true)));
            if ($new) Notify::mentions($pid, 'chat', (int)$m['id'], $new, ['view' => 'chat', 'query' => ['room' => $m['room']]], $body['text'], $m['room'] === self::ROOM ? null : self::pair($m['room']));
        }
        Response::json(['message' => self::present(Db::one('SELECT * FROM chat_messages WHERE id = ?', [$m['id']]))]);
    }

    /**
     * How far each other person of the room has read: the last message id they saw, for "Seen" under one's messages. The project room
     * lists every other researcher who opened it; a direct chat, the other member. AIs are not readers.
     */
    private static function readers(int $pid, string $room): array
    {
        $rows = Db::all("SELECT r.user_id, u.name, r.last_read_id FROM chat_reads r JOIN users u ON u.id = r.user_id
                         JOIN project_members pm ON pm.project_id = r.project_id AND pm.user_id = r.user_id
                         WHERE r.project_id = ? AND r.room = ? AND r.user_id <> ? AND u.kind = 'human' ORDER BY u.name", [$pid, $room, Auth::id()]);
        return array_map(fn($x) => ['user_id' => (int)$x['user_id'], 'name' => $x['name'], 'last_read_id' => (int)$x['last_read_id']], $rows);
    }

    /** Removes one's own message: it stays in the journal, and the chat shows that it was removed. */
    public static function delete(Request $r): never
    {
        if (Auth::isAi()) throw new HttpError(403, 'The live chat is for people.');
        $m = Db::one('SELECT * FROM chat_messages WHERE id = ? AND deleted_at IS NULL', [$r->int('id')]) ?: throw new HttpError(404, 'No such message.');
        Access::member((int)$m['project_id']);
        if ((int)$m['author_id'] !== Auth::id()) throw new HttpError(403, 'You can remove only your own messages.');
        Db::update('chat_messages', ['deleted_at' => Db::now()], 'id = :id', ['id' => $m['id']]);
        Response::json(['ok' => true]);
    }

    /**
     * Copies the last "count" messages of a room to Mail, as a new conversation with "subject": each message keeps its author and time.
     * The room's copy goes to the whole project; a direct chat's, to its two members. The chat itself is not changed.
     */
    public static function toConversation(Request $r): never
    {
        $pid = self::access($r);
        $room = self::room($pid, $r->str('room') ?: self::ROOM);
        $subject = trim($r->str('subject'));
        if ($subject === '') throw new HttpError(422, 'A subject is required.');
        $count = max(1, min(200, (int)$r->input('count') ?: 30));
        $rows = array_reverse(Db::all('SELECT * FROM chat_messages WHERE project_id = ? AND room = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT ' . $count, [$pid, $room]));
        if (!$rows) throw new HttpError(422, 'This chat has no message to copy.');
        $members = $room === self::ROOM ? array_map('intval', array_column(Db::all('SELECT user_id FROM project_members WHERE project_id = ?', [$pid]), 'user_id')) : self::pair($room);
        $cid = Db::tx(function () use ($pid, $room, $subject, $rows, $members) {
            $now = Db::now();
            $cid = Db::insert('conversations', ['project_id' => $pid, 'subject' => mb_substr($subject, 0, 255), 'visibility' => $room === self::ROOM ? 'project' : 'chosen',
                'created_by' => Auth::id(), 'created_at' => $now, 'last_message_at' => $now]);
            foreach (array_unique([...$members, Auth::id()]) as $uid) Db::insert('conversation_participants', ['conversation_id' => $cid, 'user_id' => $uid, 'last_read_at' => $uid === Auth::id() ? $now : null]);
            foreach ($rows as $m) {
                $mid = Db::insert('messages', ['conversation_id' => $cid, 'author_id' => $m['author_id'], 'ai_model' => $m['ai_model'], 'ai_user_id' => $m['ai_user_id'],
                    'ai_generation_ms' => $m['ai_generation_ms'], 'body_html' => $m['body_html'], 'created_at' => $m['created_at']]);
            }
            Activity::touch($pid, 'conversation', $cid, 'message', $mid);
            return $cid;
        });
        Response::json(['conversation_id' => $cid, 'copied' => count($rows)], 201);
    }

    /** How many chat messages wait for this person in the project, for the badge of the chat button. */
    public static function unread(int $pid, int $uid): int
    {
        $n = 0;
        foreach (self::rooms($pid, $uid) as $x) $n += $x['unread'];
        return $n;
    }

    /** Where an @AI of the room stands: answers still waiting for an AI client. */
    private static function aiPending(int $pid): int
    {
        return (int)Db::value("SELECT COUNT(*) FROM ai_tasks WHERE project_id = ? AND kind = 'ask' AND source_type = 'chat' AND status IN ('pending', 'running')", [$pid]);
    }

    /**
     * The rooms of this person: the project room, then a direct chat with each other researcher of the project, the most recent first,
     * each with its last message, unread count and whether the other is online.
     */
    private static function rooms(int $pid, ?int $uid = null): array
    {
        $me = $uid ?? Auth::id();
        $read = array_column(Db::all('SELECT room, last_read_id FROM chat_reads WHERE project_id = ? AND user_id = ?', [$pid, $me]), 'last_read_id', 'room');
        $stats = [];
        foreach (Db::all("SELECT room, MAX(id) AS last_id, MAX(created_at) AS last_at FROM chat_messages WHERE project_id = ? AND (room = 'project' OR room LIKE ? OR room LIKE ?) GROUP BY room",
            [$pid, "dm:$me:%", "dm:%:$me"]) as $s) $stats[$s['room']] = $s;
        $unread = function (string $room) use ($pid, $me, $read, $stats) {
            if (!isset($stats[$room])) return 0;
            return (int)Db::value('SELECT COUNT(*) FROM chat_messages WHERE project_id = ? AND room = ? AND id > ? AND author_id <> ? AND deleted_at IS NULL', [$pid, $room, (int)($read[$room] ?? 0), $me]);
        };
        $online = array_flip(Presence::online($pid));
        $out = [['room' => self::ROOM, 'kind' => 'project', 'title' => 'Whole project', 'unread' => $unread(self::ROOM), 'last_at' => $stats[self::ROOM]['last_at'] ?? null]];
        $people = [];
        foreach (Db::all("SELECT u.id, u.name FROM project_members m JOIN users u ON u.id = m.user_id WHERE m.project_id = ? AND u.kind = 'human' AND u.id <> ? ORDER BY u.name", [$pid, $me]) as $u) {
            $room = self::dm($me, (int)$u['id']);
            $people[] = ['room' => $room, 'kind' => 'direct', 'title' => $u['name'], 'user_id' => (int)$u['id'], 'online' => isset($online[(int)$u['id']]),
                'unread' => $unread($room), 'last_at' => $stats[$room]['last_at'] ?? null];
        }
        usort($people, fn($a, $b) => [$b['last_at'] ?? '', $b['online']] <=> [$a['last_at'] ?? '', $a['online']]);
        return [...$out, ...$people];
    }

    /** Read up to message $id: never back, even when two reads of one person cross (the update itself compares). */
    private static function markRead(int $pid, string $room, int $id): void
    {
        $me = Auth::id();
        $raise = fn() => Db::run('UPDATE chat_reads SET last_read_id = ? WHERE project_id = ? AND user_id = ? AND room = ? AND last_read_id < ?', [$id, $pid, $me, $room, $id]);
        if (Db::value('SELECT 1 FROM chat_reads WHERE project_id = ? AND user_id = ? AND room = ?', [$pid, $me, $room])) { $raise(); return; }
        try {
            Db::insert('chat_reads', ['project_id' => $pid, 'user_id' => $me, 'room' => $room, 'last_read_id' => $id]);
        } catch (\PDOException) {
            $raise(); // another read inserted it first
        }
    }

    public static function present(array $m): array
    {
        $u = Db::one('SELECT id, name, kind FROM users WHERE id = ?', [$m['author_id']]);
        $gone = $m['deleted_at'] !== null;
        return ['id' => (int)$m['id'], 'room' => $m['room'], 'author' => ['id' => (int)$u['id'], 'name' => $u['name'], 'kind' => $u['kind']], 'ai_model' => $m['ai_model'],
            'body_html' => $gone ? '' : $m['body_html'], 'deleted' => $gone, 'created_at' => $m['created_at'], 'edited_at' => $gone ? null : ($m['edited_at'] ?? null),
            'mine' => (int)$m['author_id'] === Auth::id(), 'text' => !$gone && (int)$m['author_id'] === Auth::id() ? Sanitizer::toText($m['body_html']) : null];
    }

    /** A member of the project, never an AI agent or an AI client. @return int the project */
    private static function access(Request $r): int
    {
        if (Auth::isAi()) throw new HttpError(403, 'The live chat is for people. AIs answer "@AI" in the project room.');
        $pid = $r->int('id');
        Access::member($pid);
        return $pid;
    }

    /** "project", or a direct chat of this person with another researcher of the project. */
    private static function room(int $pid, string $room): string
    {
        if ($room === self::ROOM) return $room;
        if (!preg_match('/^dm:(\d+):(\d+)$/', $room, $m) || (int)$m[1] >= (int)$m[2]) throw new HttpError(422, 'No such chat.');
        if (!in_array(Auth::id(), [(int)$m[1], (int)$m[2]], true)) throw new HttpError(403, 'A direct chat is open only to its two members.');
        $other = Auth::id() === (int)$m[1] ? (int)$m[2] : (int)$m[1];
        if (!Db::value("SELECT 1 FROM project_members m JOIN users u ON u.id = m.user_id WHERE m.project_id = ? AND m.user_id = ? AND u.kind = 'human'", [$pid, $other])) {
            throw new HttpError(404, 'This researcher is not a member of the project.');
        }
        return $room;
    }

    public static function dm(int $a, int $b): string
    {
        return 'dm:' . min($a, $b) . ':' . max($a, $b);
    }

    /** @return list<int> the two members of a direct chat */
    private static function pair(string $room): array
    {
        return array_map('intval', array_slice(explode(':', $room), 1));
    }
}
