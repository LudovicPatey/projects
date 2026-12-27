// The plan of a proof search, the same on a question's strategy and for the whole project: where it stands, its routes with the lanes
// that work on them, the closed routes with why, the guidance and the latest audit (docs/INTERFACE.md, section 6).
import { texToUnicode } from './bare-tex.js';
import { link } from './store.js';
import { timeAgo, fullDate } from './util.js';
import { StackBar } from './dashboard.js';
import { ROUTE_PROGRESS, ROUTE_STATE, closedState, planModel, planParts, routeModels } from './questions-model.js';

/** A text of the plan: formulas, bold, and the facts it names by number as links that give their title. */
const PlanText = {
  props: { text: String, facts: Object },
  computed: { parts() { return planParts(this.text, this.facts || {}); } },
  methods: { link, texToUnicode },
  template: `<span class="pv-text"><template v-for="(p, i) in parts" :key="i"><a v-if="p.fact" class="pv-fact" :href="link('facts', p.fact)" :title="texToUnicode(p.title)">{{ p.fact }}</a><b v-else-if="p.bold"><math-text :text="p.bold"/></b><math-text v-else :text="p.text"/></template></span>`,
};

const PlanLane = {
  components: { PlanText },
  props: { lane: Object, facts: Object },
  computed: {
    state() {
      if (this.lane.running.length) return { icon: 'bot', tone: 't-good', label: 'An AI is on it', hint: this.who(this.lane) };
      if (this.lane.done) return { icon: 'check-circle', tone: 't-info', label: 'Finished', hint: 'The AI that worked on it reported it finished. The lead takes this into account in its next plan.' };
      return { icon: 'clock', tone: 't-neutral', label: 'Waiting for an AI', hint: 'No AI works on this task now. One takes it at its next round.' };
    },
  },
  methods: {
    timeAgo,
    who(l) { return l.running.map((r) => `${r.ai_model || 'An AI'}${r.escalation ? ', the stronger model of its search,' : ''}${r.client_name ? ' on ' + r.client_name : ''}, started ${timeAgo(r.started_at)}`).join('; '); },
  },
  template: `<li class="pv-lane"><icon :name="state.icon" :size="14"/><div>
    <b><plan-text :text="lane.title" :facts="facts"/></b> <span class="pill" :class="state.tone" :title="state.hint">{{ state.label }}</span> <span v-if="lane.hard && !lane.done" class="pill t-warn" title="The lead marked this task as the main obstacle of the search. AIs with a stronger model use it here first.">Main obstacle</span>
    <p v-if="lane.first"><plan-text :text="lane.task" :facts="facts"/></p><p v-else class="muted small">This task also serves a route above, where it is given in full.</p>
    <p v-if="lane.first && lane.done"><b>Outcome:</b> <plan-text :text="lane.done.report" :facts="facts"/></p></div></li>`,
};

const PlanRoute = {
  components: { PlanText, PlanLane },
  props: { r: Object, facts: Object, strategies: Array, closed: Boolean },
  computed: {
    state() { return ROUTE_STATE[this.closed ? closedState(this.r) : this.r.status] || ROUTE_STATE.untried; },
    progress() { return this.closed ? '' : ROUTE_PROGRESS[this.r.progress] || ''; },
    team() { return this.r.strategy ? (this.strategies || []).find((s) => s.id === this.r.strategy) || null : null; },
    working() { return this.closed ? 0 : this.r.lanes.reduce((n, l) => n + l.running.length, 0); },
    models() { return routeModels(this.r); },
    rows() {
      const r = this.r;
      return (this.closed ? [['Obstacle', r.obstruction], ['Evidence', r.evidence], ['Reopen when', r.retry ? r.revisit : ''], ['Idea', r.mechanism]]
        : [['Idea', r.mechanism], ['Next step', r.frontier], ['Obstacle', r.obstruction], ['Evidence', r.evidence]]).filter(([, v]) => v);
    },
  },
  methods: { link, texToUnicode },
  template: `<details class="pv-route">
    <summary><span class="pill" :class="'t-' + state.tone" :title="state.hint">{{ state.label }}</span><b class="pv-name"><math-text :text="r.name"/></b>
      <span class="pv-meta muted small"><span v-if="team" title="It develops a strategy the team wrote"><icon name="user" :size="12"/> Team's idea</span><span v-if="working" class="pv-on"><icon name="bot" :size="12"/> {{ working }} at work</span><span v-if="progress">{{ progress }}</span></span><span class="q-chev" aria-hidden="true">›</span></summary>
    <dl class="pv-rows">
      <template v-if="closed && !r.retry"><dt>Closed by</dt><dd><template v-if="r.facts.length"><template v-for="(f, k) in r.facts" :key="f">{{ k ? ', ' : '' }}<a class="pv-fact" :href="link('facts', f)" :title="facts?.[f] ? texToUnicode(facts[f]) : null">fact {{ f }}</a></template></template><template v-else>It was taken over by <math-text :text="r.takenOver"/></template></dd></template>
      <template v-if="team"><dt>Develops</dt><dd><a :href="link('questions', team.question_id, { strategy: team.id })" title="Opens the team's strategy. The search reads it and never changes it."><math-text :text="team.title"/></a></dd></template>
      <template v-for="[k, v] in rows" :key="k"><dt>{{ k }}</dt><dd><plan-text :text="v" :facts="facts"/></dd></template>
      <template v-if="models"><dt>Tried by</dt><dd class="muted small">{{ models }}</dd></template>
      <template v-if="!closed && r.lanes.length"><dt>Tasks</dt><dd><ul class="pv-lanes"><plan-lane v-for="l in r.lanes" :key="l.i" :lane="l" :facts="facts"/></ul></dd></template>
    </dl></details>`,
};

export const PlanView = {
  components: { StackBar, PlanText, PlanLane, PlanRoute },
  props: { plan: Object, strategies: Array },
  computed: {
    g() { return this.plan.guidance; },
    m() { return planModel(this.plan); },
    facts() { return this.plan.named_facts || {}; },
    segments() { return Object.entries(ROUTE_STATE).map(([k, s]) => [k, s.label, s.color]); },
    audit() {
      const c = this.plan.checkpoint;
      return c ? [['Established', c.established], ['Expected', c.expected], ['Risks', c.dangerous], ['What changed', c.changes]].filter(([, v]) => v) : [];
    },
    paused() { return this.plan.status !== 'active'; },
  },
  methods: { timeAgo, fullDate },
  template: `<div class="pv">
    <p class="pv-by muted small">Started by {{ plan.created_by || 'a project member' }} · {{ plan.rounds }} {{ plan.rounds === 1 ? 'round' : 'rounds' }} · {{ plan.facts }} {{ plan.facts === 1 ? 'fact' : 'facts' }}<template v-if="g"> · plan by {{ g.model || 'an AI' }}, <span :title="fullDate(g.at)">{{ timeAgo(g.at) }}</span></template><template v-if="paused"> · {{ plan.status === 'done' ? 'closed' : 'paused: no AI works on it now' }}</template></p>
    <section v-if="plan.goal"><h3>Goal</h3><p><plan-text :text="plan.goal" :facts="facts"/></p></section>
    <p v-if="!g" class="muted small">The lead has yet to publish a plan.</p>
    <template v-else>
      <section v-if="g.summary || g.elaboration"><h3>Where it stands</h3>
        <p v-if="g.summary"><plan-text :text="g.summary" :facts="facts"/></p>
        <details v-if="g.elaboration" class="pv-more"><summary>In detail</summary><p><plan-text :text="g.elaboration" :facts="facts"/></p></details>
        <details v-if="g.advice" class="pv-more"><summary>Independent advice, from {{ g.advice.model }}</summary><p class="muted small">Asked because the last plans saw no substantial progress. It is an opinion, not a checked result: the lead decides what to take up, and says so in its plan.</p><p><plan-text :text="g.advice.text" :facts="facts"/></p></details></section>
      <section v-if="g.routes?.length"><h3>Routes <span class="count">{{ g.routes.length }}</span></h3>
        <stack-bar :counts="m.counts" :segments="segments" label="Routes"/>
        <div v-if="m.routes.length" class="pv-list"><plan-route v-for="r in m.routes" :key="r.id" :r="r" :facts="facts" :strategies="strategies"/></div>
        <p v-else class="muted small">No route is open now: the lead chooses new ones in its next round.</p>
        <details v-if="m.closed.length" class="pv-more"><summary>Closed routes ({{ m.closed.length }})</summary>
          <p class="muted small">A route is dead only when a checked fact rules it out, or another route took it over. The others are set aside: the search reviews them when another AI model takes over.</p>
          <div class="pv-list"><plan-route v-for="r in m.closed" :key="r.id" :r="r" :facts="facts" :strategies="strategies" closed/></div></details></section>
      <section v-if="m.otherLanes.length"><h3>{{ g.routes?.length ? 'Other tasks' : 'Tasks' }}</h3>
        <ul class="pv-lanes"><plan-lane v-for="l in m.otherLanes" :key="l.i" :lane="l" :facts="facts"/></ul></section>
      <section v-if="g.guidance"><h3>Instructions to the AIs at work</h3><details class="pv-more"><summary>Read them</summary><p><plan-text :text="g.guidance" :facts="facts"/></p></details></section>
      <section v-if="plan.checkpoint"><h3>Latest audit <small class="muted" :title="fullDate(plan.checkpoint.at)">{{ timeAgo(plan.checkpoint.at) }}</small></h3>
        <p><plan-text :text="plan.checkpoint.verdict" :facts="facts"/></p>
        <details v-if="audit.length" class="pv-more"><summary>In detail</summary><dl class="pv-rows"><template v-for="[k, v] in audit" :key="k"><dt>{{ k }}</dt><dd><plan-text :text="v" :facts="facts"/></dd></template></dl></details></section>
    </template></div>`,
};
