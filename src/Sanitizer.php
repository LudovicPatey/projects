<?php
declare(strict_types=1);

namespace App;

/**
 * Allow-list HTML sanitizer for rich text (Quill output).
 * Keeps basic formatting, links and @mention chips; strips everything else.
 */
final class Sanitizer
{
    private const TAGS = [
        'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'a', 'ul', 'ol', 'li', 'blockquote',
        'pre', 'code', 'h1', 'h2', 'h3', 'span', 'sub', 'sup',
    ];

    /** @return array{html:string, mentions:list<array{type:string,id:int}>, text:string} */
    public static function clean(string $html): array
    {
        $html = trim($html);
        if ($html === '') return ['html' => '', 'mentions' => [], 'text' => ''];

        $doc = new \DOMDocument();
        libxml_use_internal_errors(true);
        $doc->loadHTML('<?xml encoding="utf-8"?><div id="__root">' . $html . '</div>', LIBXML_HTML_NOIMPLIED | LIBXML_HTML_NODEFDTD | LIBXML_NONET);
        libxml_clear_errors();
        $root = $doc->getElementById('__root') ?? $doc->documentElement;

        $mentions = [];
        self::walk($root, $doc, $mentions);

        $out = '';
        foreach ($root->childNodes as $child) $out .= $doc->saveHTML($child);
        $out = str_replace("\u{00A0}", ' ', $out);
        $out = str_replace('&nbsp;', ' ', $out);
        $text = trim(preg_replace('/\s+/u', ' ', html_entity_decode(strip_tags(str_replace(['</p>', '<br>'], [' </p>', ' <br>'], $out)), ENT_QUOTES | ENT_HTML5, 'UTF-8')));
        // Drop empty paragraphs at the end (Quill adds <p><br></p>).
        $out = preg_replace('#(<p><br></p>\s*)+$#', '', $out);
        return ['html' => $out, 'mentions' => array_values(array_unique($mentions, SORT_REGULAR)), 'text' => $text];
    }

    /**
     * Rich text from a request: either `body_html` (web UI) or `body_text` (agents).
     * Returns null when neither field was sent.
     */
    /**
     * Control characters have no place in text. An AI's JSON once turned the backslash of a formula into one ("$\x05emptyset'$",
     * shown as a box and a red error): one followed by a letter stands for that backslash; any other goes. Tabs and line breaks stay.
     */
    public static function repairControls(string $s): string
    {
        if (!preg_match('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/', $s)) return $s;
        $s = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F](?=[A-Za-z])/', '\\\\', $s) ?? $s;
        return preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/', '', $s) ?? $s;
    }

    /** Reasons already stored with a control character (fact_suggestions 72 on the live project): repaired once. Idempotent. */
    public static function repairStoredControls(): int
    {
        $codes = array_merge(range(1, 8), [11, 12], range(14, 31), [127]);
        $n = 0;
        foreach (['fact_suggestions' => ['reason_text', 'second_reason'], 'facts' => ['highlight_reason']] as $table => $cols) {
            foreach ($cols as $col) {
                $where = implode(' OR ', array_map(fn($c) => "$col LIKE ?", $codes));
                foreach (Db::all("SELECT id, $col AS v FROM $table WHERE $where", array_map(fn($c) => '%' . chr($c) . '%', $codes)) as $row) {
                    $fixed = self::repairControls((string)$row['v']);
                    if ($fixed !== $row['v']) { Db::update($table, [$col => $fixed], 'id = :id', ['id' => $row['id']]); $n++; }
                }
            }
        }
        return $n;
    }

    /** Every string of a decoded request, repaired. */
    public static function repairControlsDeep(mixed $x): mixed
    {
        if (is_string($x)) return self::repairControls($x);
        if (is_array($x)) { foreach ($x as $k => $v) $x[$k] = self::repairControlsDeep($v); }
        return $x;
    }

    public static function fromRequest(Request $r, int $projectId): ?array
    {
        if ($r->input('body_html') !== null) return self::clean($r->str('body_html'));
        if ($r->input('body_text') !== null) return self::clean(self::textToHtml((string)$r->input('body_text'), $projectId));
        return null;
    }

    /**
     * Converts plain text to HTML. Supports blank-line paragraphs, line breaks,
     * **bold**, *italic*, `code`, and mentions written @{user:3}, @{document:5}, @{bib:2}
     * (or @{bib:citekey}), @{fact:4} (or @{fact:label}), and @{type:id} for every type of References::TYPES. LaTeX ($...$) is left untouched
     * and rendered by the browser.
     */
    public static function textToHtml(string $text, int $projectId): string
    {
        $text = str_replace(["\r\n", "\r"], "\n", trim($text));
        // A displayed formula is one piece of text, however many lines it is written on: a blank line in it does not start a
        // paragraph, and a line break in it is not a <br>, which KaTeX could not read across (fact 1993).
        $display = [];
        $text = preg_replace_callback(self::DISPLAY, function ($m) use (&$display) {
            $display[] = htmlspecialchars(preg_replace('/\n\s*\n/', "\n", $m[0]), ENT_QUOTES | ENT_HTML5, 'UTF-8');
            return "\x01" . (count($display) - 1) . "\x01";
        }, $text) ?? $text;
        $html = '';
        foreach (preg_split('/\n\s*\n/', $text) as $para) {
            $p = htmlspecialchars($para, ENT_QUOTES | ENT_HTML5, 'UTF-8');
            // A formula is LaTeX, not markup: x^* or a_{**} must reach KaTeX as written.
            $math = [];
            $p = preg_replace_callback(self::MATH, function ($m) use (&$math) { $math[] = $m[0]; return "\x00" . (count($math) - 1) . "\x00"; }, $p) ?? $p;
            $p = preg_replace('/`([^`\n]+)`/', '<code>$1</code>', $p);
            $p = self::emphasis($p);
            $p = preg_replace_callback('/\x00(\d+)\x00/', fn($m) => $math[(int)$m[1]], $p) ?? $p;
            $p = preg_replace_callback('/@\{(' . implode('|', References::TYPES) . '):([^}\s]+)\}/', fn($m) => self::mentionSpan($m[1], $m[2], $projectId), $p);
            $p = preg_replace_callback('/\x01(\d+)\x01/', fn($m) => $display[(int)$m[1]], nl2br($p, false)) ?? $p;
            $html .= '<p>' . $p . '</p>';
        }
        return $html;
    }

    /**
     * **bold** and *italic*, in escaped text without its formulas. The marks touch what they emphasize, so the labels (*) and (**) of a
     * proof are not marks: two of them on one line once put the text between them in bold and were lost (facts 12384 and 12391).
     */
    private static function emphasis(string $p): string
    {
        $p = preg_replace('/\*\*(?![\s)])([^*\n]+)(?<![\s(])\*\*/', '<strong>$1</strong>', $p) ?? $p;
        return preg_replace('/(?<![*\w$\\\\])\*(?![\s)])([^*\n$]+)(?<![\s(])\*(?![*\w])/', '<em>$1</em>', $p) ?? $p;
    }

    /** Gives back the labels (*), (**) and (***) that emphasis() once read as marks, in stored HTML. */
    public static function unmarkLabels(string $html): string
    {
        $math = [];
        $p = preg_replace_callback(self::MATH, function ($m) use (&$math) { $math[] = $m[0]; return "\x00" . (count($math) - 1) . "\x00"; }, $html) ?? $html;
        $old = $p;
        foreach (['strong' => '**', 'em' => '*'] as $tag => $mark) {
            $in = "((?:(?!</?(?:$tag|p)>).)*)";
            $p = preg_replace(["#(\(\*?)<$tag>(?=\))$in</$tag>#s", "#<$tag>$in(?<=\()</$tag>(?=\*?\))#s"], ["$1$mark$2$mark", "$mark$1$mark"], $p) ?? $p;
        }
        if ($p === $old) return $html;
        // Marks that were paired with a label find their own pair again, in their own paragraph.
        $p = implode('</p>', array_map([self::class, 'emphasis'], explode('</p>', $p)));
        return preg_replace_callback('/\x00(\d+)\x00/', fn($m) => $math[(int)$m[1]], $p) ?? $html;
    }

    /** Repairs the rich text stored before labels were told from marks. Idempotent. @return int texts changed */
    public static function repairLabels(): int
    {
        $n = 0;
        $cols = ['fact_revisions' => ['statement_html', 'proof_html', 'intuition_html'], 'fact_proofs' => ['body_html'], 'fact_reviews' => ['body_html'],
                 'comments' => ['body_html'], 'messages' => ['body_html'], 'question_answers' => ['rationale_html'], 'chat_messages' => ['body_html'], 'fact_rephrasings' => ['intuition_html', 'statement_html', 'proof_html'],
                 'fact_proof_reviews' => ['body_html'], 'fact_source_checks' => ['body_html'], 'strategy_revisions' => ['body_html'],
                 'notations' => ['meaning_html', 'note_html'], 'open_questions' => ['statement_html']];
        foreach ($cols as $table => $list) foreach ($list as $c) {
            foreach (Db::all("SELECT id, $c AS h FROM $table WHERE $c LIKE '%<strong>)%' OR $c LIKE '%(</strong>%' OR $c LIKE '%<em>)%' OR $c LIKE '%(</em>%'") as $r) {
                $fixed = self::unmarkLabels((string)$r['h']);
                if ($fixed !== $r['h']) { Db::update($table, [$c => $fixed], 'id = :id', ['id' => $r['id']]); $n++; }
            }
        }
        return $n;
    }

    /** Displayed formulas: $$...$$ and \[...\]. */
    private const DISPLAY = '/\$\$.+?\$\$|\\\\\[.+?\\\\\]/s';

    /**
     * Stored rich text whose displayed formulas were cut by line breaks, before textToHtml kept them whole: the <br> inside each
     * display goes, its line break stays. Idempotent.
     * @return int texts changed
     */
    public static function repairDisplayMath(): int
    {
        $n = 0;
        $cols = ['fact_revisions' => ['statement_html', 'proof_html', 'intuition_html'], 'fact_proofs' => ['body_html'], 'fact_reviews' => ['body_html'],
                 'comments' => ['body_html'], 'messages' => ['body_html'], 'question_answers' => ['rationale_html']];
        foreach ($cols as $table => $list) foreach ($list as $c) {
            foreach (Db::all("SELECT id, $c AS h FROM $table WHERE $c LIKE '%<br>%'") as $r) {
                $fixed = preg_replace_callback(self::DISPLAY, fn($m) => preg_replace('#<br\s*/?>#i', '', $m[0]), (string)$r['h']) ?? $r['h'];
                if ($fixed !== $r['h']) { Db::update($table, [$c => $fixed], 'id = :id', ['id' => $r['id']]); $n++; }
            }
        }
        return $n;
    }

    /** Formulas in text: $$...$$, \[...\], \(...\) and $...$, where \$ is a dollar sign, not a delimiter. */
    private const MATH = '/\$\$.+?\$\$|\\\\\[.+?\\\\\]|\\\\\(.+?\\\\\)|(?<!\\\\)\$(?:\\\\.|[^$\\\\])+\$/s';

    /**
     * Undoes the markup that older conversions put inside formulas (x^<em>...</em> for x^*...*), in stored HTML.
     * Emphasis never crossed a dollar, so each tag pair lies in one formula.
     */
    public static function unmarkMath(string $html): string
    {
        return preg_replace_callback(self::MATH, fn($m) => strtr($m[0], ['<em>' => '*', '</em>' => '*', '<strong>' => '**', '</strong>' => '**', '<code>' => '`', '</code>' => '`']), $html) ?? $html;
    }

    /** Repairs stored rich text written by agents before formulas were protected. Idempotent. */
    public static function repairMathMarkup(): void
    {
        $cols = ['fact_revisions' => ['statement_html', 'proof_html', 'intuition_html'], 'fact_proofs' => ['body_html'], 'fact_reviews' => ['body_html'],
                 'comments' => ['body_html'], 'messages' => ['body_html'], 'question_answers' => ['rationale_html']];
        foreach ($cols as $table => $list) foreach ($list as $c) {
            foreach (Db::all("SELECT id, $c AS h FROM $table WHERE $c LIKE '%$%' AND ($c LIKE '%<em>%' OR $c LIKE '%<strong>%' OR $c LIKE '%<code>%')") as $r) {
                $fixed = self::unmarkMath((string)$r['h']);
                if ($fixed !== $r['h']) Db::run("UPDATE $table SET $c = ? WHERE id = ?", [$fixed, $r['id']]);
            }
        }
    }

    /** The link to a fact of the project, as a mention written @{fact:ID} becomes. */
    public static function factMention(int $id, int $projectId): string
    {
        return self::mentionSpan('fact', (string)$id, $projectId);
    }

    private static function mentionSpan(string $type, string $ref, int $projectId): string
    {
        if (in_array($type, References::PRIVATE, true)) {
            // Never reveals whether it exists: what a reader sees is decided when it is displayed.
            if (!ctype_digit($ref)) return '@{' . $type . ':' . htmlspecialchars($ref) . '}';
            $label = References::safeLabel($type, (int)$ref, '');
            return '<span class="mention" data-type="' . $type . '" data-id="' . (int)$ref . '" data-label="' . $label . '">@' . $label . '</span>';
        }
        $row = match ($type) {
            'project' => (int)$ref === $projectId ? Db::one('SELECT id, title AS label FROM projects WHERE id = ?', [$projectId]) : null,
            'revision', 'answer', 'review', 'lean', 'version' => self::referenceRow($projectId, $type, $ref),
            'question' => Db::one('SELECT id, title AS label FROM open_questions WHERE project_id = ? AND id = ? AND deleted_at IS NULL', [$projectId, (int)$ref]),
            'strategy' => Db::one('SELECT s.id, s.title AS label FROM proof_strategies s JOIN open_questions q ON q.id = s.question_id
                                   WHERE s.project_id = ? AND s.id = ? AND s.deleted_at IS NULL AND q.deleted_at IS NULL', [$projectId, (int)$ref]),
            'user' => Db::one('SELECT u.id, u.name AS label FROM users u JOIN project_members pm ON pm.user_id = u.id AND pm.project_id = ? WHERE u.id = ?', [$projectId, (int)$ref]),
            'document' => Db::one('SELECT id, title AS label FROM documents WHERE project_id = ? AND id = ? AND deleted_at IS NULL', [$projectId, (int)$ref]),
            'bib' => ctype_digit($ref)
                ? Db::one("SELECT id, COALESCE(NULLIF(title, ''), cite_key) AS label FROM bib_entries WHERE project_id = ? AND id = ?", [$projectId, (int)$ref])
                : Db::one("SELECT id, COALESCE(NULLIF(title, ''), cite_key) AS label FROM bib_entries WHERE project_id = ? AND cite_key = ?", [$projectId, $ref]),
            'fact' => ctype_digit($ref)
                ? Db::one('SELECT id, label FROM facts WHERE project_id = ? AND id = ? AND deleted_at IS NULL', [$projectId, (int)$ref])
                : Db::one('SELECT id, label FROM facts WHERE project_id = ? AND label = ? AND deleted_at IS NULL', [$projectId, html_entity_decode($ref, ENT_QUOTES | ENT_HTML5, 'UTF-8')]),
        };
        // Danus names a fact by its own id, @{fact:449240a6fa714e5c} or @{fact:danus:449240a6fa714e5c} (fact 1993).
        if (!$row && $type === 'fact' && preg_match('/^(?:danus:)?([0-9a-f]{16})$/', $ref, $hex)
            && ($id = \App\Controllers\FactController::externalFact($projectId, $hex[1]))) {
            $row = Db::one('SELECT id, label FROM facts WHERE id = ?', [$id]);
        }
        if (!$row) return '@{' . $type . ':' . htmlspecialchars($ref) . '}';
        $label = htmlspecialchars($row['label'], ENT_QUOTES | ENT_HTML5, 'UTF-8');
        return '<span class="mention" data-type="' . $type . '" data-id="' . (int)$row['id'] . '" data-label="' . $label . '">@' . $label . '</span>';
    }

    private static function referenceRow(int $projectId, string $type, string $ref): ?array
    {
        if (!ctype_digit($ref)) return null;
        $item = References::resolve($projectId, Auth::id(), ["$type:$ref"])["$type:$ref"] ?? null;
        return $item && $item['state'] === 'ok' ? ['id' => $item['id'], 'label' => $item['label']] : null;
    }

    /** Plain-text rendering of stored rich text (for agents); mentions become @{type:id}. */
    public static function toText(string $html): string
    {
        $html = preg_replace('#<span class="mention" data-type="(bib|fact)" data-id="\d+" data-label="([^"]*)">[^<]*</span>#', '@{$1:$2}', $html);
        $html = preg_replace('#<span class="mention" data-type="(\w+)" data-id="(\d+)"[^>]*>[^<]*</span>#', '@{$1:$2}', $html);
        $html = preg_replace('#<br\s*/?>\n?#i', "\n", $html); // textToHtml writes "<br>\n" for one line break
        $html = preg_replace('#</(p|li|h\d|blockquote|pre)>#i', "\n", $html);
        $html = preg_replace('#<li[^>]*>#i', '- ', $html);
        return trim(preg_replace("/\n{3,}/", "\n\n", html_entity_decode(strip_tags($html), ENT_QUOTES | ENT_HTML5, 'UTF-8')));
    }

    private static function walk(\DOMNode $node, \DOMDocument $doc, array &$mentions): void
    {
        for ($i = $node->childNodes->length - 1; $i >= 0; $i--) {
            $child = $node->childNodes->item($i);
            if ($child instanceof \DOMText) continue;
            if (!$child instanceof \DOMElement) { $node->removeChild($child); continue; }
            $tag = strtolower($child->tagName);

            if (!in_array($tag, self::TAGS, true)) {
                if (in_array($tag, ['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'template'], true)) {
                    $node->removeChild($child);
                    continue;
                }
                // Unwrap unknown element (e.g. div) but keep its content.
                self::walk($child, $doc, $mentions);
                while ($child->firstChild) $node->insertBefore($child->firstChild, $child);
                $node->removeChild($child);
                continue;
            }

            // Mention chip: rebuild it entirely from trusted data.
            if ($tag === 'span' && preg_match('/\bmention\b/', $child->getAttribute('class'))) {
                $type = $child->getAttribute('data-type');
                $id = (int)$child->getAttribute('data-id');
                $label = $child->getAttribute('data-label') ?: ltrim($child->textContent, '@');
                if (in_array($type, References::TYPES, true) && $id > 0) {
                    $span = $doc->createElement('span');
                    $span->setAttribute('class', 'mention');
                    $span->setAttribute('data-type', $type);
                    $span->setAttribute('data-id', (string)$id);
                    $label = References::safeLabel($type, $id, $label);
                    $span->setAttribute('data-label', $label);
                    $span->appendChild($doc->createTextNode('@' . $label));
                    $node->replaceChild($span, $child);
                    $mentions[] = ['type' => $type, 'id' => $id];
                } else {
                    $node->replaceChild($doc->createTextNode($child->textContent), $child);
                }
                continue;
            }

            // Strip attributes except a small allow-list.
            $keep = [];
            if ($tag === 'a') {
                $href = trim($child->getAttribute('href'));
                if (preg_match('#^(https?://|mailto:)#i', $href)) $keep['href'] = $href;
            }
            $class = $child->getAttribute('class');
            if ($class && preg_match_all('/\bql-(indent-[1-8]|align-(center|right|justify))\b/', $class, $m)) {
                $keep['class'] = implode(' ', $m[0]);
            }
            if ($tag === 'li' && in_array($child->getAttribute('data-list'), ['bullet', 'ordered', 'checked', 'unchecked'], true)) {
                $keep['data-list'] = $child->getAttribute('data-list');
            }
            while ($child->attributes->length) $child->removeAttribute($child->attributes->item(0)->name);
            foreach ($keep as $k => $v) $child->setAttribute($k, $v);
            if ($tag === 'a') { $child->setAttribute('target', '_blank'); $child->setAttribute('rel', 'noopener noreferrer'); }

            self::walk($child, $doc, $mentions);
        }
    }
}
