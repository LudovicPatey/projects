<?php
declare(strict_types=1);

require __DIR__ . '/../src/bootstrap.php';
App\FatalLog::register(); // errors PHP cannot catch reach the journal too

use App\{Auth, Config, HttpError, Request, Response};
use App\Controllers\{AgentController, AiTaskController, AuthController, BibController, ChatController, CommentController, SourcesController, ConsolidationController, ConversationController, DashboardController,
    DocumentController, ExportController, FactController, FeedbackController, HelpController, KeyController, AdminController, AuditController, JoinController, NotationController, NotificationController, ProjectController, ProverController, QuestionController, ReferenceController, SearchController};

$routes = [
    // auth
    ['GET',    '/auth/login',                             [AuthController::class, 'login'], false],
    ['GET',    '/auth/callback',                          [AuthController::class, 'callback'], false],
    ['GET',    '/auth/dev-login',                         [AuthController::class, 'devLogin'], false],
    ['GET',    '/api/me',                                 [AuthController::class, 'me'], false],
    ['GET',    '/api/app-version',                        [App\AppVersion::class, 'show'], false],
    ['POST',   '/api/logout',                             [AuthController::class, 'logout']],
    ['PATCH',  '/api/me',                                 [AuthController::class, 'updateProfile']],
    ['GET',    '/api/me/keys',                            [KeyController::class, 'list']],
    ['GET',    '/api/me/ai-usage',                        [AiTaskController::class, 'myUsage']],
    ['POST',   '/api/me/keys',                            [KeyController::class, 'create']],
    ['DELETE', '/api/me/keys/{id}',                       [KeyController::class, 'revoke']],
    // projects & members
    ['GET',    '/api/projects',                           [ProjectController::class, 'list']],
    ['POST',   '/api/projects',                           [ProjectController::class, 'create']],
    ['GET',    '/api/projects/public',                    [JoinController::class, 'publicList']],
    ['GET',    '/api/projects/{id}',                      [ProjectController::class, 'show']],
    ['PATCH',  '/api/projects/{id}',                      [ProjectController::class, 'update']],
    ['POST',   '/api/projects/{id}/members',              [ProjectController::class, 'addMember']],
    ['PATCH',  '/api/projects/{id}/members/{uid}',        [ProjectController::class, 'updateMember']],
    ['DELETE', '/api/projects/{id}/members/{uid}',        [ProjectController::class, 'removeMember']],
    ['POST',   '/api/projects/{id}/join-requests',        [JoinController::class, 'ask']],
    ['GET',    '/api/projects/{id}/join-requests',        [JoinController::class, 'list']],
    ['POST',   '/api/join-requests/{id}/accept',          [JoinController::class, 'accept']],
    ['POST',   '/api/join-requests/{id}/decline',         [JoinController::class, 'decline']],
    ['DELETE', '/api/join-requests/{id}',                 [JoinController::class, 'withdraw']],
    ['GET',    '/api/projects/{id}/mentionables',         [ProjectController::class, 'mentionables']],
    ['GET',    '/api/projects/{id}/help-context',         [HelpController::class, 'context']],
    ['GET',    '/api/projects/{id}/export',               [ExportController::class, 'project']],
    ['GET',    '/api/projects/{id}/context',              [AgentController::class, 'projectContext']],
    ['GET',    '/api/projects/{id}/dashboard',            [DashboardController::class, 'project']],
    ['GET',    '/api/projects/{id}/activity',             [DashboardController::class, 'activityFeed']],
    ['GET',    '/api/projects/{id}/refs',                 [ReferenceController::class, 'search']],
    ['GET',    '/api/projects/{id}/refs/resolve',         [ReferenceController::class, 'resolve']],
    ['GET',    '/api/projects/{id}/backlinks',            [ProjectController::class, 'backlinks']],
    // AI agents
    ['GET',    '/api/projects/{id}/agents',               [AgentController::class, 'list']],
    ['POST',   '/api/projects/{id}/agents',               [AgentController::class, 'create']],
    ['PATCH',  '/api/projects/{id}/agents/{uid}',         [AgentController::class, 'update']],
    ['POST',   '/api/projects/{id}/agents/{uid}/token',   [AgentController::class, 'rotate']],
    ['DELETE', '/api/projects/{id}/agents/{uid}',         [AgentController::class, 'remove']],
    ['GET',    '/api/agent/context',                      [AgentController::class, 'context']],
    // AI work queue, processed by the users' own AI clients
    ['GET',    '/api/client/oq.py',                       [AiTaskController::class, 'download'], false],
    ['GET',    '/api/client/info',                        [AiTaskController::class, 'clientInfo'], false],
    ['GET',    '/api/client/download',                    [AiTaskController::class, 'clientDownload'], false],
    ['GET',    '/api/projects/{id}/ai',                   [AiTaskController::class, 'overview']],
    ['POST',   '/api/projects/{id}/ai/tasks',             [AiTaskController::class, 'request']],
    ['POST',   '/api/projects/{id}/ai/suggestions',       [AiTaskController::class, 'suggest']],
    ['POST',   '/api/ai/tasks/claim',                     [AiTaskController::class, 'claim']],
    ['GET',    '/api/ai/procedures',                      [AiTaskController::class, 'procedures']],
    ['POST',   '/api/ai/tasks/{id}/answer',               [AiTaskController::class, 'answer']],
    ['POST',   '/api/ai/tasks/{id}/heartbeat',            [AiTaskController::class, 'heartbeat']],
    ['POST',   '/api/ai/tasks/{id}/complete',             [AiTaskController::class, 'complete']],
    ['POST',   '/api/ai/tasks/{id}/document',             [AiTaskController::class, 'document']],
    ['POST',   '/api/ai/clients/state',                   [AiTaskController::class, 'clientState']],
    ['POST',   '/api/ai/clients/trace',                   [AiTaskController::class, 'trace']],
    ['POST',   '/api/ai/tasks/{id}/fail',                 [AiTaskController::class, 'fail']],
    ['POST',   '/api/ai/tasks/{id}/release',              [AiTaskController::class, 'release']],
    ['POST',   '/api/ai/tasks/{id}/cancel',               [AiTaskController::class, 'cancel']],
    ['POST',   '/api/ai/tasks/{id}/retry',                [AiTaskController::class, 'retry']],
    ['POST',   '/api/bib-suggestions/{id}/accept',        [AiTaskController::class, 'acceptSuggestion']],
    ['POST',   '/api/bib-suggestions/{id}/reject',        [AiTaskController::class, 'rejectSuggestion']],
    ['POST',   '/api/bib-suggestions/{id}/undo',          [AiTaskController::class, 'undoSuggestion']],
    // bibliography
    ['GET',    '/api/projects/{pid}/bib',                 [BibController::class, 'list']],
    ['POST',   '/api/projects/{pid}/bib',                 [BibController::class, 'create']],
    ['POST',   '/api/projects/{id}/bib/extract-all',      [AiTaskController::class, 'extractAll']],
    ['GET',    '/api/projects/{pid}/bib/export',          [BibController::class, 'export']],
    ['GET',    '/api/bib/{id}',                           [BibController::class, 'show']],
    ['GET',    '/api/bib/{id}/facts',                     [BibController::class, 'facts']],
    ['PATCH',  '/api/bib/{id}',                           [BibController::class, 'update']],
    ['DELETE', '/api/bib/{id}',                           [BibController::class, 'delete']],
    ['POST',   '/api/bib/{id}/pdf',                       [BibController::class, 'uploadPdf']],
    ['GET',    '/api/projects/{id}/missing-sources',      [SourcesController::class, 'missing']],
    ['POST',   '/api/facts/{id}/cited-work',              [SourcesController::class, 'setWork']],
    ['DELETE', '/api/bib/{id}/pdf',                       [BibController::class, 'removePdf']],
    ['GET',    '/api/bib/{id}/pdf',                       [BibController::class, 'pdf']],
    // documents (files)
    ['GET',    '/api/projects/{pid}/documents',           [DocumentController::class, 'list']],
    ['POST',   '/api/projects/{pid}/documents',           [DocumentController::class, 'create']],
    ['GET',    '/api/documents/{id}',                     [DocumentController::class, 'show']],
    ['GET',    '/api/documents/{id}/facts',               [DocumentController::class, 'facts']],
    ['PATCH',  '/api/documents/{id}',                     [DocumentController::class, 'update']],
    ['DELETE', '/api/documents/{id}',                     [DocumentController::class, 'delete']],
    ['POST',   '/api/documents/{id}/versions',            [DocumentController::class, 'addVersion']],
    ['POST',   '/api/documents/{id}/versions/{vid}/restore', [DocumentController::class, 'restore']],
    ['GET',    '/api/files/{fid}',                        [DocumentController::class, 'file']],
    // The PDF of a reference, given to AI clients as the file of a document ("bib/{id}"), so that a source check can read it.
    ['GET',    '/api/files/bib/{id}',                     [BibController::class, 'pdf']],
    ['GET',    '/api/versions/{vid}/zip',                 [DocumentController::class, 'zip']],
    // bug reports and feature requests
    ['GET',    '/api/feedback',                           [FeedbackController::class, 'list']],
    ['POST',   '/api/feedback',                           [FeedbackController::class, 'create']],
    ['PATCH',  '/api/feedback/{id}',                      [FeedbackController::class, 'update']],
    ['DELETE', '/api/feedback/{id}',                      [FeedbackController::class, 'delete']],
    ['POST',   '/api/feedback/{id}/seen',                 [FeedbackController::class, 'seen']],
    // open questions and proof strategies
    ['GET',    '/api/projects/{pid}/questions',           [QuestionController::class, 'list']],
    ['POST',   '/api/projects/{pid}/questions',           [QuestionController::class, 'create']],
    ['GET',    '/api/projects/{pid}/questions/proof-searches', [QuestionController::class, 'projectProofSearches']],
    ['GET',    '/api/questions/{id}',                     [QuestionController::class, 'show']],
    ['PATCH',  '/api/questions/{id}',                     [QuestionController::class, 'update']],
    ['DELETE', '/api/questions/{id}',                     [QuestionController::class, 'delete']],
    ['POST',   '/api/questions/{id}/strategies',          [QuestionController::class, 'createStrategy']],
    ['POST',   '/api/questions/{id}/links',               [QuestionController::class, 'addLink']],
    ['DELETE', '/api/question-links/{id}',                [QuestionController::class, 'deleteLink']],
    ['POST',   '/api/questions/{id}/answers',             [QuestionController::class, 'proposeAnswer']],
    ['POST',   '/api/answers/{id}/ratify',                [QuestionController::class, 'ratifyAnswer']],
    ['POST',   '/api/answers/{id}/reject',                [QuestionController::class, 'rejectAnswer']],
    ['POST',   '/api/answers/{id}/revoke',                [QuestionController::class, 'revokeAnswer']],
    ['POST',   '/api/answers/{id}/withdraw',              [QuestionController::class, 'withdrawAnswer']],
    ['GET',    '/api/strategies/{id}',                    [QuestionController::class, 'showStrategy']],
    ['PATCH',  '/api/strategies/{id}',                    [QuestionController::class, 'updateStrategy']],
    ['DELETE', '/api/strategies/{id}',                    [QuestionController::class, 'deleteStrategy']],
    ['POST',   '/api/strategies/{id}/restore',            [QuestionController::class, 'restoreStrategy']],
    // fact database
    ['GET',    '/api/projects/{pid}/facts',               [FactController::class, 'list']],
    ['GET',    '/api/projects/{pid}/proving-context',     [FactController::class, 'provingContext']],
    // the native prover (docs/PROVER.md)
    ['POST',   '/api/projects/{pid}/prover/campaigns',    [ProverController::class, 'start']],
    ['GET',    '/api/projects/{pid}/prover/campaigns',    [ProverController::class, 'list']],
    ['GET',    '/api/projects/{pid}/prover/stats',        [ProverController::class, 'stats']],
    ['GET',    '/api/prover/runs/{id}/chat',             [ProverController::class, 'chat']],
    ['POST',   '/api/prover/runs/{id}/chat',             [ProverController::class, 'writeChat']],
    ['GET',    '/api/prover/campaigns/{id}',              [ProverController::class, 'show']],
    ['POST',   '/api/prover/campaigns/{id}/status',       [ProverController::class, 'setStatus']],
    ['POST',   '/api/prover/campaigns/{id}/rounds',       [ProverController::class, 'claim']],
    ['POST',   '/api/prover/campaigns/{id}/instructions', [ProverController::class, 'instruct']],
    ['POST',   '/api/prover/campaigns/{id}/stop',         [ProverController::class, 'stopRun']],
    ['GET',    '/api/prover/campaigns/{id}/stops',        [ProverController::class, 'stops']],
    ['POST',   '/api/prover/campaigns/{id}/checks',       [ProverController::class, 'nextCheck']],
    ['GET',    '/api/prover/campaigns/{id}/notes',        [ProverController::class, 'notes']],
    ['POST',   '/api/prover/rounds/{id}/finish',          [ProverController::class, 'finish']],
    ['POST',   '/api/prover/rounds/{id}/lead',            [ProverController::class, 'lead']],
    ['POST',   '/api/prover/rounds/{id}/lane-done',       [ProverController::class, 'laneDone']],
    ['POST',   '/api/prover/rounds/{id}/notes',           [ProverController::class, 'addNote']],
    ['POST',   '/api/prover/rounds/{id}/facts',           [ProverController::class, 'addFact']],
    ['POST',   '/api/prover/rounds/{id}/rejected',        [ProverController::class, 'rejected']],
    ['POST',   '/api/prover/rounds/{id}/cited',           [ProverController::class, 'addCited']],
    ['POST',   '/api/prover/rounds/{id}/consulted',       [ProverController::class, 'consulted']],
    ['GET',    '/api/prover/campaigns/{id}/consulted',    [ProverController::class, 'consultedList']],
    ['POST',   '/api/projects/{pid}/facts',               [FactController::class, 'create']],
    ['POST',   '/api/projects/{pid}/facts/batch',         [FactController::class, 'batch']],
    ['GET',    '/api/projects/{pid}/facts/match',         [FactController::class, 'match']],
    ['GET',    '/api/fact-format',                        [FactController::class, 'format']],
    ['GET',    '/api/facts/{id}/trace',                   [FactController::class, 'trace']],
    ['GET',    '/api/facts/{id}',                         [FactController::class, 'show']],
    ['PATCH',  '/api/facts/{id}',                         [FactController::class, 'update']],
    ['DELETE', '/api/facts/{id}',                         [FactController::class, 'delete']],
    ['POST',   '/api/facts/{id}/retract',                 [FactController::class, 'retract']],
    ['POST',   '/api/facts/{id}/reinstate',               [FactController::class, 'reinstate']],
    ['POST',   '/api/facts/{id}/reviews',                 [FactController::class, 'review']],
    ['POST',   '/api/facts/{id}/refs',                    [FactController::class, 'linkRef']],
    ['POST',   '/api/facts/{id}/star',                    [FactController::class, 'star']],
    ['DELETE', '/api/facts/{id}/star',                    [FactController::class, 'star']],
    ['POST',   '/api/facts/{id}/comment-links',           [FactController::class, 'linkComment']],
    ['DELETE', '/api/facts/{id}/reviews/{rid}',           [FactController::class, 'deleteReview']],
    ['POST',   '/api/facts/{id}/proofs',                  [FactController::class, 'proposeProof']],
    ['POST',   '/api/facts/{id}/repair',                  [FactController::class, 'askRepair']],
    ['POST',   '/api/facts/{id}/correction',              [FactController::class, 'askCorrection']],
    ['POST',   '/api/corrections/{cid}/apply',            [FactController::class, 'applyCorrection']],
    ['POST',   '/api/corrections/{cid}/undo',             [FactController::class, 'undoCorrection']],
    ['POST',   '/api/corrections/{cid}/as-proof',         [FactController::class, 'correctionAsProof']],
    ['POST',   '/api/facts/{id}/topics',                  [ConsolidationController::class, 'setTopics']],
    ['POST',   '/api/facts/{id}/reading/dismiss',         [DashboardController::class, 'dismissReading']],
    ['GET',    '/api/projects/{id}/consolidation',        [ConsolidationController::class, 'list']],
    ['POST',   '/api/projects/{id}/consolidation',        [ConsolidationController::class, 'suggest']],
    ['POST',   '/api/projects/{id}/consolidation/bulk',   [ConsolidationController::class, 'bulk']],
    ['POST',   '/api/fact-suggestions/{sid}/accept',      [ConsolidationController::class, 'accept']],
    ['POST',   '/api/fact-suggestions/{sid}/reject',      [ConsolidationController::class, 'reject']],
    ['POST',   '/api/fact-suggestions/{sid}/undo',        [ConsolidationController::class, 'undo']],
    ['POST',   '/api/fact-suggestions/{sid}/restore',     [ConsolidationController::class, 'restore']],
    ['POST',   '/api/projects/{id}/consolidation/settings', [ConsolidationController::class, 'settings']],
    ['GET',    '/api/projects/{id}/admin',                [AdminController::class, 'show']],
    ['GET',    '/api/projects/{id}/audit-keys',           [AuditController::class, 'keys']],
    ['POST',   '/api/projects/{id}/audit-keys',           [AuditController::class, 'create']],
    ['DELETE', '/api/projects/{id}/audit-keys/{kid}',     [AuditController::class, 'revoke']],
    ['GET',    '/api/audit/project',                      [AuditController::class, 'project'], false],
    ['GET',    '/api/audit/graph',                        [AuditController::class, 'graph'], false],
    ['GET',    '/api/audit/facts',                        [AuditController::class, 'facts'], false],
    ['GET',    '/api/audit/notation',                     [AuditController::class, 'notation'], false],
    ['GET',    '/api/audit/tasks',                        [AuditController::class, 'tasks'], false],
    ['GET',    '/api/audit/questions',                    [AuditController::class, 'questions'], false],
    ['GET',    '/api/audit/decisions',                    [AuditController::class, 'decisions'], false],
    ['GET',    '/api/audit/sources',                      [AuditController::class, 'sources'], false],
    ['GET',    '/api/audit/health',                       [AuditController::class, 'health'], false],
    ['GET',    '/api/projects/{id}/health',               [ProjectController::class, 'health']],
    ['GET',    '/api/audit/prover',                       [AuditController::class, 'prover'], false],
    ['GET',    '/api/audit/journal',                      [AuditController::class, 'journal'], false],
    ['GET',    '/api/audit/traces',                       [AuditController::class, 'traces'], false],
    ['GET',    '/api/projects/{id}/admin/preview',        [AdminController::class, 'preview']],
    ['POST',   '/api/projects/{id}/admin',                [AdminController::class, 'run']],
    ['GET',    '/api/projects/{id}/notation',             [NotationController::class, 'list']],
    ['POST',   '/api/projects/{id}/notation',             [NotationController::class, 'create']],
    ['POST',   '/api/projects/{id}/notation/rephrase-all', [NotationController::class, 'rephraseAll']],
    ['PATCH',  '/api/notation/{nid}',                     [NotationController::class, 'update']],
    ['POST',   '/api/notation/{nid}/spellings',          [NotationController::class, 'spelling']],
    ['POST',   '/api/notation/{nid}/status',              [NotationController::class, 'decide']],
    ['DELETE', '/api/notation/{nid}',                     [NotationController::class, 'delete']],
    ['POST',   '/api/facts/{id}/rephrasings',             [NotationController::class, 'rephrase']],
    ['POST',   '/api/fact-rephrasings/{rid}/check',       [NotationController::class, 'check']],
    ['PATCH',  '/api/fact-proofs/{proof}',                [FactController::class, 'updateProof']],
    ['DELETE', '/api/fact-proofs/{proof}',                [FactController::class, 'deleteProof']],
    ['POST',   '/api/fact-proofs/{proof}/reviews',        [FactController::class, 'reviewProof']],
    ['DELETE', '/api/fact-proofs/{proof}/reviews/{rid}',  [FactController::class, 'deleteProofReview']],
    ['POST',   '/api/facts/{id}/lean',                    [FactController::class, 'addLean']],
    ['POST',   '/api/fact-lean/{lid}/check',              [FactController::class, 'checkLean']],
    ['DELETE', '/api/fact-lean/{lid}',                    [FactController::class, 'deleteLean']],
    // conversations
    ['GET',    '/api/projects/{pid}/conversations',       [ConversationController::class, 'list']],
    ['POST',   '/api/projects/{pid}/conversations',       [ConversationController::class, 'create']],
    ['GET',    '/api/conversations/{id}',                 [ConversationController::class, 'show']],
    ['POST',   '/api/conversations/{id}/messages',        [ConversationController::class, 'postMessage']],
    ['GET',    '/api/projects/{id}/chat',                 [ChatController::class, 'show']],
    ['POST',   '/api/projects/{id}/chat',                 [ChatController::class, 'post']],
    ['POST',   '/api/projects/{id}/chat/to-conversation', [ChatController::class, 'toConversation']],
    ['DELETE', '/api/chat/{id}',                          [ChatController::class, 'delete']],
    ['PATCH',  '/api/chat/{id}',                          [ChatController::class, 'edit']],
    ['POST',   '/api/conversations/{id}/participants',    [ConversationController::class, 'addParticipants']],
    ['POST',   '/api/conversations/{id}/leave',           [ConversationController::class, 'leave']],
    ['PATCH',  '/api/conversations/{id}/flags',           [ConversationController::class, 'flags']],
    ['PATCH',  '/api/messages/{mid}',                     [ConversationController::class, 'editMessage']],
    // comments
    ['GET',    '/api/comments',                           [CommentController::class, 'list']],
    ['POST',   '/api/comments',                           [CommentController::class, 'create']],
    ['PATCH',  '/api/comments/{id}',                      [CommentController::class, 'update']],
    ['DELETE', '/api/comments/{id}',                      [CommentController::class, 'delete']],
    ['GET',    '/api/search',                             [SearchController::class, 'search']],
    // notifications
    ['GET',    '/api/notifications',                      [NotificationController::class, 'list']],
    ['POST',   '/api/notifications/read',                 [NotificationController::class, 'markRead']],
    ['POST',   '/api/projects/{id}/read',                 [NotificationController::class, 'read']],
    ['POST',   '/api/projects/{id}/read-all',             [NotificationController::class, 'readAll']],
    ['POST',   '/api/projects/{id}/unread',               [NotificationController::class, 'unread']],
    ['GET',    '/api/counters',                           [NotificationController::class, 'counters']],
];

$req = new Request();
$isApi = str_starts_with($req->path, '/api/');

// A restore is running: refuse requests so that nothing is written meanwhile.
if (is_file(App\Backup::maintenanceFile())) {
    header('Retry-After: 120');
    if ($isApi) Response::json(['error' => 'The platform is being restored. Please try again in a few minutes.'], 503);
    http_response_code(503);
    header('Content-Type: text/html; charset=utf-8');
    exit('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Maintenance</title><p style="font-family:sans-serif;text-align:center;margin-top:20vh">Open Questions is being restored.<br>Please try again in a few minutes.</p>');
}

try {
    App\Db::ensureSchema();
    if (Auth::bearer() === null) Auth::startSession();
    // Browsers may only send GET/POST from forms; allow method override for PATCH/DELETE.
    if ($req->method === 'POST' && !empty($_SERVER['HTTP_X_HTTP_METHOD_OVERRIDE'])) {
        $req->method = strtoupper($_SERVER['HTTP_X_HTTP_METHOD_OVERRIDE']);
    }
    App\ClientProtocol::announce();
    foreach ($routes as $route) {
        [$method, $pattern, $handler] = $route;
        $needsAuth = $route[3] ?? true;
        $regex = '#^' . preg_replace('#\{(\w+)\}#', '(?P<$1>\d+)', $pattern) . '$#';
        if (!preg_match($regex, $req->path, $m)) continue;
        if ($method !== $req->method) { $allowedOther = true; continue; }
        $req->params = array_filter($m, 'is_string', ARRAY_FILTER_USE_KEY);
        if ($needsAuth) { Auth::require(); App\ClientProtocol::check(); Auth::checkCsrf($req); Auth::checkClientRoute($method, $pattern); }
        $handler($req);
    }
    if ($isApi) throw new HttpError(isset($allowedOther) ? 405 : 404, 'Not found');

    // Everything else: the single-page application shell (served at the root only).
    if ($req->path !== '/') Response::redirect((Config::appUrl() ?: '') . '/');
    header('Content-Type: text/html; charset=utf-8');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: same-origin');
    echo App\AppShell::html(__DIR__);
} catch (HttpError $e) {
    if ($isApi) Response::json(['error' => $e->getMessage()], $e->status);
    http_response_code($e->status);
    echo '<!doctype html><meta charset="utf-8"><title>Error</title><p style="font-family:sans-serif">'
        . htmlspecialchars($e->getMessage()) . ' — <a href="' . htmlspecialchars(Config::appUrl() ?: '/') . '/">back</a></p>';
} catch (Throwable $e) {
    error_log((string)$e);
    // A server error is a bug: kept in the journal, where an audit finds it, not only in a log file that rotates.
    \App\Journal::event('error', null, ['method' => $_SERVER['REQUEST_METHOD'] ?? '', 'path' => parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH),
        'error' => get_class($e) . ': ' . mb_substr($e->getMessage(), 0, 2000), 'at' => basename($e->getFile()) . ':' . $e->getLine(),
        'trace' => mb_substr($e->getTraceAsString(), 0, 4000)]);
    $msg = Config::isDev() ? $e->getMessage() . ' @ ' . basename($e->getFile()) . ':' . $e->getLine() : 'Internal server error';
    if ($isApi) Response::json(['error' => $msg], 500);
    http_response_code(500);
    echo htmlspecialchars($msg);
}
