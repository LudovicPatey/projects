// Where a long AI run stands, as its client sends it with each heartbeat (AiTaskController::progress): a proof search on a member's
// computer can last hours, waiting for a usage limit or stopping on an error, and the platform showed nothing of it until its first
// strategy (4 December 2026). Shown on the question it works on and on the AI page. No dependency but util.js and client-limit.js: tests run it.
import { limitPlace, limitPointer } from './client-limit.js';
import { parseDate } from './util.js';

const STATE = {
  starting: { label: 'Starting', tone: 'info' },
  running: { label: 'Running', tone: 'info' },
  finishing: { label: 'Finishing its round', tone: 'info' },
  waiting: { label: 'Waiting', tone: 'warn' },
  stopping: { label: 'Stopping', tone: 'neutral' },
  stopped: { label: 'Stopped', tone: 'neutral' },
  failed: { label: 'Stopped on an error', tone: 'bad' },
  cancelled: { label: 'Stopped by a member', tone: 'off' },
};
const ACTIVE = ['starting', 'running', 'finishing', 'waiting', 'stopping'];
export const SILENT_MINUTES = 3; // a client sends its state every 30 s or so: longer means it is not running now
const STEP_ICON = { text: 'comment', tool: 'code', error: 'x', done: 'check' };

const clock = (unix) => new Date(unix * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const ago = (unix, now) => {
  const s = Math.max(0, now / 1000 - unix);
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ${String(Math.floor(s / 60) % 60).padStart(2, '0')} ago`;
};

/**
 * What the pages show of a run's progress `p`: its state (with why it waits or stopped), a line of what it did, its agents and its
 * latest steps, newest first. `status` is the task's: a task that ended says so even if its client never sent its last state.
 */
export function runProgress(p, { status = 'running', now = Date.now() } = {}) {
  if (!p) return null;
  let state = p.state && STATE[p.state] ? p.state : 'running';
  if (status === 'failed' && ACTIVE.includes(state)) state = 'failed';
  if (status === 'done' && ACTIVE.includes(state)) state = 'stopped';
  if (status === 'cancelled') { state = 'cancelled'; p = { ...p, reason: null }; } // why it waited before; who stopped it is on the task
  const heard = parseDate(p.received_at)?.getTime() ?? (p.at ? p.at * 1000 : null);
  const silent = ACTIVE.includes(state) && status === 'running' && heard !== null && now - heard > SILENT_MINUTES * 60000;
  const minutes = Math.round((p.active_seconds || 0) / 60);
  const facts = p.facts || 0;
  const where = state === 'waiting' ? limitPointer(p.reason) : '';
  const reason = state === 'waiting' && limitPlace(p.reason) === 'signin' ? `The AI's login on this computer has expired. ${where}` : (state === 'waiting' && p.reason && p.retry_at ? `${p.reason.replace(/\.?\s*$/, '.')} It resumes on its own at about ${clock(p.retry_at)}.` : (p.reason || '')) + (where ? ' ' + where : '');
  const line = [
    `${facts === 0 ? 'No new fact' : facts === 1 ? 'One new fact' : `${facts} new facts`} so far`,
    `${minutes} min of work`,
    p.billing === 'api' ? 'Claude on its API key' : p.billing === 'subscription' ? 'Claude on its subscription' : null,
  ].filter(Boolean).join(' · ');
  const agents = (p.agents || []).filter((a) => a.name).map((a) => ({
    name: a.name,
    text: [a.round ? `round ${a.round}` : null, a.state === 'error' ? `stopped: ${a.error || 'an error'}` : a.state === 'running' ? 'working' : a.state === 'idle' ? 'between rounds' : a.state].filter(Boolean).join(', '),
    bad: a.state === 'error',
  }));
  const steps = (p.steps || []).slice().reverse().map((x, i) => ({
    key: `${x.at}-${i}`, kind: x.kind, icon: STEP_ICON[x.kind] || 'comment', text: x.text,
    who: [x.role && x.role !== 'worker' ? x.role : null, x.at ? ago(x.at, now) : null].filter(Boolean).join(' · '),
  }));
  return {
    state, label: silent ? 'Not heard from' : STATE[state].label, tone: silent ? 'warn' : STATE[state].tone, reason: silent
      ? `Its client last sent where it stands ${ago(heard / 1000, now)}: the computer may be asleep or the client closed. The run picks up again when the client does.`
      : reason,
    line, agents, steps, active: ACTIVE.includes(state) && !silent,
  };
}

/** The state, the line, the agents and the latest steps of a run, folded: one structure wherever a run is shown. */
export const RunProgress = {
  // `noState`: the page already says the task's state and error (the AI page, once the task ended).
  props: { progress: Object, status: { type: String, default: 'running' }, noState: Boolean },
  computed: { r() { return runProgress(this.progress, { status: this.status }); } },
  template: `<div v-if="r" class="run-prog">
    <p v-if="!noState" class="run-state"><span class="pill" :class="'t-' + r.tone">{{ r.label }}</span><span v-if="r.reason"><math-text :text="r.reason"/></span></p>
    <p class="run-line">{{ r.line }}<template v-for="a in r.agents" :key="a.name"> · <span :class="{bad: a.bad}">agent {{ a.name }}: {{ a.text }}</span></template></p>
    <details v-if="r.steps.length" class="run-steps">
      <summary :title="'What its agents did last, as its client reported it. Reading this changes nothing.'">Latest steps of its agents ({{ r.steps.length }})</summary>
      <ol><li v-for="x in r.steps" :key="x.key" :class="'k-' + x.kind"><icon :name="x.icon" :size="13"/><span><math-text :text="x.text"/></span><small v-if="x.who">{{ x.who }}</small></li></ol>
    </details>
  </div>`,
};
