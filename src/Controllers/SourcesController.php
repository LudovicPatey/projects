<?php
declare(strict_types=1);

namespace App\Controllers;

use App\Access;
use App\Activity;
use App\Auth;
use App\Db;
use App\FactBasis;
use App\HttpError;
use App\Request;
use App\Response;
use App\Sanitizer;

/**
 * The PDFs people can add so that AIs check the cited results: a cited result whose source check could not read its source, or did
 * not find it there, waits for the PDF of the work it comes from. A paper often quotes a result of another work: people say which
 * entry of the bibliography that work is (suggested from its authors' names), and upload its PDF; the check runs again with it.
 */
final class SourcesController
{
    /**
     * {works: entries without PDF that cited results wait for, with those results; unassigned: cited results that wait for a PDF and
     * whose work nobody named yet, each with its last check and suggested entries}
     */
    public static function missing(Request $r): never
    {
        $pid = $r->int('id');
        Access::member($pid);
        Response::json(self::list($pid));
    }

    /** {bib_id}: the entry of the work this cited result comes from, or null to forget it. */
    public static function setWork(Request $r): never
    {
        $fid = $r->int('id');
        $f = Db::one('SELECT id, project_id FROM facts WHERE id = ? AND deleted_at IS NULL', [$fid]) ?: throw new HttpError(404, 'No such fact.');
        Access::member((int)$f['project_id']);
        if (Auth::isAi()) throw new HttpError(403, 'People say which work a cited result comes from.');
        $bib = $r->input('bib_id');
        $bib = $bib === null || $bib === '' ? null : (int)$bib;
        // Checked before anything changes: a refused choice used to erase the one made before.
        if ($bib !== null && !Db::value('SELECT 1 FROM bib_entries WHERE id = ? AND project_id = ?', [$bib, $f['project_id']])) throw new HttpError(422, 'Choose an entry of this project’s bibliography.');
        Db::tx(function () use ($fid, $bib) {
            Db::run('DELETE FROM fact_cited_works WHERE fact_id = ?', [$fid]);
            if ($bib !== null) Db::insert('fact_cited_works', ['fact_id' => $fid, 'bib_id' => $bib, 'set_by' => Auth::id(), 'created_at' => Db::now()]);
        });
        Activity::touch((int)$f['project_id'], 'fact', $fid, 'updated');
        Response::json(self::list((int)$f['project_id']), 200);
    }

    /** @return array{works: list<array>, unassigned: list<array>, count: int} */
    public static function list(int $pid, ?array $facts = null): array
    {
        $facts ??= FactController::graph($pid)['facts'];
        $checksByFact = []; $sources = [];
        foreach (Db::run('SELECT c.fact_id, c.verdict, c.ai_model, c.body_html, c.read_source FROM fact_source_checks c
            JOIN facts f ON f.id = c.fact_id AND f.current_revision = c.revision_no WHERE f.project_id = ? ORDER BY c.id DESC', [$pid]) as $row) {
            $checksByFact[$row['fact_id']][] = $row;
        }
        foreach (Db::run("SELECT s.fact_id, s.source_id FROM fact_sources s JOIN facts f ON f.id = s.fact_id
            WHERE f.project_id = ? AND s.source_type = 'bib'", [$pid]) as $row) $sources[$row['fact_id']][] = $row['source_id'];
        $bibs = array_column(Db::all('SELECT id, cite_key, title, authors, year, doi, url, pdf_blob_id FROM bib_entries WHERE project_id = ? ORDER BY authors, year', [$pid]), null, 'id');
        $works = array_column(Db::all('SELECT c.fact_id, c.bib_id FROM fact_cited_works c JOIN facts f ON f.id = c.fact_id WHERE f.project_id = ?', [$pid]), 'bib_id', 'fact_id');
        $byWork = []; $unassigned = [];
        foreach ($facts as $f) {
            if ($f['basis'] !== 'cited' || $f['status'] !== 'unchecked' || $f['retracted_at'] !== null) continue;
            $checks = $checksByFact[$f['id']] ?? [];
            $verdict = FactBasis::sourceVerdict($checks, $f['ai_model']);
            if (!in_array($verdict, ['unreadable', 'not_found', 'secondhand'], true)) continue; // nothing a PDF would settle
            $last = array_values(array_filter($checks, fn($c) => $c['verdict'] === $verdict))[0] ?? [];
            $item = ['id' => (int)$f['id'], 'label' => $f['label'], 'title' => $f['title'], 'verdict' => $verdict, 'check' => mb_substr(Sanitizer::toText((string)($last['body_html'] ?? '')), 0, 600)];
            $work = $works[(int)$f['id']] ?? null;
            if ($work !== null && isset($bibs[$work])) {
                // Its PDF is there and a new check is due: nothing for people to do but wait for it.
                if ($bibs[$work]['pdf_blob_id']) continue;
                $byWork[$work][] = $item;
            } else {
                $unassigned[] = $item + ['suggested' => self::suggest($pid, (int)$f['id'], $f['title'] . ' ' . $f['statement_text'] . ' ' . $item['check'], $bibs, $sources[$f['id']] ?? [])];
            }
        }
        $list = [];
        foreach ($byWork as $bid => $facts) {
            $b = $bibs[$bid];
            $list[] = ['bib' => ['id' => (int)$b['id'], 'cite_key' => $b['cite_key'], 'title' => $b['title'], 'authors' => $b['authors'], 'year' => $b['year'], 'doi' => $b['doi'], 'url' => $b['url']], 'facts' => $facts];
        }
        usort($list, fn($a, $b) => count($b['facts']) <=> count($a['facts']));
        return ['works' => $list, 'unassigned' => $unassigned, 'count' => count($list) + count($unassigned)];
    }

    /**
     * Entries whose authors' surnames the cited result or its check names, the work it was found in left out: "Hindman 2.9" suggests
     * Hindman's paper. Those without a PDF first. @return list<int> at most 3 entry ids
     */
    public static function suggest(int $pid, int $fid, string $text, array $bibs, ?array $found = null): array
    {
        $found ??= array_column(Db::all("SELECT source_id FROM fact_sources WHERE fact_id = ? AND source_type = 'bib'", [$fid]), 'source_id');
        $score = [];
        foreach ($bibs as $id => $b) {
            if (in_array($id, $found)) continue;
            $n = 0;
            foreach (preg_split('/\s*(?:,| and |;)\s*/u', (string)$b['authors']) as $author) {
                $parts = preg_split('/\s+/u', trim($author));
                $surname = (string)end($parts);
                if (mb_strlen($surname) >= 3 && preg_match('/\b' . preg_quote($surname, '/') . '\b/iu', $text)) $n++;
            }
            if ($b['year'] && str_contains($text, (string)$b['year'])) $n += $n ? 1 : 0; // the year confirms an author, alone it says nothing
            if ($n) $score[$id] = [$n, $b['pdf_blob_id'] ? 0 : 1];
        }
        uasort($score, fn($a, $b) => $b <=> $a);
        return array_map('intval', array_slice(array_keys($score), 0, 3));
    }
}
