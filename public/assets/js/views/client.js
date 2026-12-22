// The AI client: where to get it, and how the platform and the computers of the team work together.
import { api } from '../api.js';
import { store } from '../store.js';
import { GITHUB_REPO, RELEASES_URL, SOURCE_URL, SYSTEMS, clientCommand, detectSystem, downloadPlan, formatSize, mergeRelease } from '../client-download.js';

export const ArchitectureDiagram = {
  template: `<figure class="arch" aria-label="The platform stores the research. Each member's computer takes tasks, runs the AI with their own account, and returns checked results.">
    <div class="arch-side">
      <p class="arch-label">On each member's computer</p>
      <div class="arch-node"><span class="arch-icon ai"><icon name="sparkles" :size="19"/></span><div><b>AI client</b><small>Runs Claude or ChatGPT with your own account</small></div></div>
      <div class="arch-node"><span class="arch-icon"><icon name="graph" :size="19"/></span><div><b>Prove new facts, optional</b><small>AI agents search for proofs, isolated by default</small></div></div>
      <div class="arch-node"><span class="arch-icon"><icon name="clock" :size="19"/></span><div><b>Your usage limits</b><small>Checked before work starts</small></div></div>
    </div>
    <div class="arch-flow" aria-hidden="true">
      <div><span>Takes a task</span><i class="to-left"></i></div>
      <div><span>Returns checked results</span><i class="to-right"></i></div>
    </div>
    <div class="arch-side platform">
      <p class="arch-label">On the shared platform</p>
      <div class="arch-node"><span class="arch-icon"><icon name="layers" :size="19"/></span><div><b>Work queue</b><small>New papers, @AI questions, requests</small></div></div>
      <div class="arch-node"><span class="arch-icon"><icon name="target" :size="19"/></span><div><b>Structured research</b><small>Questions, facts, files, references</small></div></div>
      <div class="arch-node"><span class="arch-icon good"><icon name="check-circle" :size="19"/></span><div><b>Human validation</b><small>People endorse and ratify</small></div></div>
    </div>
  </figure>`,
};

const VERSIONS_SHOWN = 12;

/** What a version brought: its features, then its bug fixes. */
export const ClientChanges = {
  props: { v: { type: Object, required: true } },
  computed: { groups() { return [['New', 't-good', this.v.new], ['Fixed', 't-info', this.v.fixed]].filter((g) => g[2].length); } },
  methods: { parts: (text) => text.split('**').map((t, i) => ({ t, bold: i % 2 === 1 })) },
  template: `<div class="ver-groups"><div v-for="[label, tone, lines] in groups" :key="label" class="ver-group"><span class="pill" :class="tone">{{ label }}</span>
    <ul><li v-for="x in lines" :key="x"><template v-for="(p, i) in parts(x)" :key="i"><b v-if="p.bold">{{ p.t }}</b><template v-else>{{ p.t }}</template></template></li></ul></div></div>`,
};

/** Every version of the client, the newest first (#/client/versions). */
export const ClientVersionsView = {
  components: { ClientChanges },
  data() { return { all: null, filter: null, failed: false, query: '', kind: 'all', shown: VERSIONS_SHOWN }; },
  computed: {
    list() { return this.all ? this.filter(this.all, { query: this.query, kind: this.kind }) : []; },
    visible() { return this.list.slice(0, this.shown); },
  },
  watch: { query() { this.shown = VERSIONS_SHOWN; }, kind() { this.shown = VERSIONS_SHOWN; } },
  mounted() { store.project = null; this.load(); },
  methods: {
    async load() {
      this.failed = false;
      try { const m = await import('../client-changelog.js'); this.filter = m.filterVersions; this.all = m.CLIENT_VERSIONS; } catch { this.failed = true; }
    },
    day: (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }),
  },
  template: `<div class="page wide client-page versions-page">
    <header class="page-title"><span class="sh-icon"><icon name="download" :size="22"/></span><div><h1>Versions of the AI client</h1><p>What each version added and fixed. The desktop app updates itself; its Accounts page shows the version you have.</p></div><a class="btn" href="#/client">Get the AI client</a></header>
    <div v-if="failed" class="panel empty">The list could not be loaded. <button class="btn xs" @click="load">Retry</button></div>
    <section v-else-if="all" class="panel">
      <div class="ver-tools"><input v-model="query" type="search" placeholder="Search the changes" aria-label="Search the changes">
        <div class="seg" role="group" aria-label="Show"><button v-for="[k, l] in [['all', 'All'], ['new', 'New features'], ['fixed', 'Bug fixes']]" :key="k" type="button" :class="{on: kind === k}" :aria-pressed="kind === k" @click="kind = k">{{ l }}</button></div></div>
      <article v-for="v in visible" :key="v.version" class="ver">
        <div class="ver-id"><h2>{{ v.version }}</h2><small>{{ day(v.date) }}</small><span v-if="v.version === all[0].version" class="pill t-neutral">Latest</span></div>
        <div class="ver-body"><h3 v-if="v.title">{{ v.title }}</h3><client-changes :v="v"/></div>
      </article>
      <div v-if="!list.length" class="empty">No change matches. <button class="btn xs" @click="query = ''; kind = 'all'">Show every version</button></div>
      <button v-if="list.length > shown" type="button" class="btn ver-more" @click="shown += 24">Show earlier versions ({{ list.length - shown }})</button>
    </section>
  </div>`,
};

export const ClientView = {
  components: { ArchitectureDiagram, ClientChanges },
  data() { return { latest: null, info: null, copied: false, failed: false, releasesUrl: RELEASES_URL, sourceUrl: SOURCE_URL }; },
  computed: {
    site() { return (location.origin + location.pathname).replace(/\/$/, ''); },
    system() { return store.clientSystem || detectSystem({ userAgent: navigator.userAgent, platform: navigator.userAgentData?.platform || navigator.platform || '', touchPoints: navigator.maxTouchPoints || 0 }); },
    plan() { return downloadPlan(this.system, this.info); },
    command() { return clientCommand(this.system, this.site); },
    otherSystems() { return Object.entries(SYSTEMS).filter(([k]) => k !== this.system); },
  },
  async mounted() {
    store.project = null;
    import('../client-changelog.js').then((m) => { this.latest = m.CLIENT_VERSIONS[0]; }, () => { /* the page does without it */ });
    try {
      const ua = navigator.userAgentData;
      if (ua?.getHighEntropyValues && ua.platform === 'macOS') {
        const { architecture } = await ua.getHighEntropyValues(['architecture']);
        store.clientSystem = detectSystem({ userAgent: navigator.userAgent, platform: 'macOS', architecture });
      }
    } catch { /* the default detection stays */ }
    try { this.info = await api.get('api/client/info'); } catch { this.failed = true; this.info = { installers: [] }; }
    if (!['localhost', '127.0.0.1', '::1'].includes(location.hostname)) {
      try {
        const r = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, { credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (r.ok) this.info = mergeRelease(this.info, await r.json());
      } catch { /* the page keeps what the platform offers */ }
    }
  },
  methods: {
    formatSize,
    systemName(k) { return SYSTEMS[k]?.label || k; },
    href(x) { return x.url || `api/client/download?system=${encodeURIComponent(x.system)}`; },
    async copy() {
      try { await navigator.clipboard.writeText(this.command); this.copied = true; setTimeout(() => { this.copied = false; }, 1500); } catch { /* the text stays selectable */ }
    },
  },
  template: `<div class="page wide client-page">
    <header class="page-title"><span class="sh-icon"><icon name="download" :size="22"/></span><div><h1>AI client</h1><p>Let your computer work for your projects, with your own AI account and within your limits.</p></div><div v-if="info?.version" class="title-kpis"><div><b>{{ info.version }}</b><span>latest version</span></div></div></header>
    <section class="panel client-hero">
      <div class="client-main">
        <p class="eyebrow">{{ plan.phone ? 'On a computer' : 'For ' + plan.label }}</p>
        <template v-if="plan.phone"><h2>The client runs on a computer</h2><p>Open this page on a Mac, Windows or Linux computer to install it.</p></template>
        <template v-else-if="plan.installer">
          <h2>Download the desktop app</h2><p>It includes everything it needs. Open it, connect your account, and choose your limits.</p>
          <a class="btn primary client-btn" :href="href(plan.installer)" download><icon name="download" :size="17"/> Download for {{ plan.label }}</a>
          <small class="muted"><template v-if="plan.installer.version">Version {{ plan.installer.version }} · </template>{{ formatSize(plan.installer.size) }}</small>
          <details v-if="plan.installer.sha256" class="client-hash"><summary>File checksum</summary><code>{{ plan.installer.sha256 }}</code></details>
        </template>
        <template v-else>
          <h2>Start the client with one command</h2>
          <p>The installable app for your system is not published yet. This opens the same graphic interface in your browser. It needs Python 3.8 or later.</p>
          <div class="help-cmd"><pre tabindex="0"><code>{{ command }}</code></pre><button type="button" @click="copy">{{ copied ? 'Copied' : 'Copy' }}</button></div>
          <div class="row-gap"><a class="btn" href="api/client/oq.py" download><icon name="download" :size="15"/> Download the client file</a><a class="btn" href="#/help?a=ai-setup"><icon name="help" :size="15"/> Step-by-step guide</a></div>
        </template>
      </div>
      <img src="assets/img/guide/app-home.webp" width="1560" height="1140" alt="The Home page of the AI client, with its status, usage meters and projects" loading="lazy">
    </section>
    <div class="client-grid">
      <section class="panel"><h2><icon name="sparkles" :size="15"/> What it does</h2><ul class="client-list"><li>Extracts facts from new papers</li><li>Answers <code>@AI</code> in discussions</li><li>Suggests references for people to validate</li><li>Proves new facts when you press Start</li></ul></section>
      <section class="panel"><h2><icon name="clock" :size="15"/> You stay in control</h2><ul class="client-list"><li>Choose which projects are active</li><li>Set daily caps and working hours</li><li>Limit its share of your ChatGPT usage</li><li>Uses your subscription, not a paid API key</li><li>Give each proof search a time and usage limit</li><li>Optionally keep regular backups of your projects</li></ul></section>
      <section class="panel"><h2><icon name="terminal" :size="15"/> Other ways to run it</h2>
        <a v-for="x in plan.others" :key="x.system" class="d-row" :href="href(x)" download><icon name="download" :size="14"/><span class="d-title">{{ systemName(x.system) }}</span><small>{{ formatSize(x.size) }}</small></a>
        <a class="d-row" :href="releasesUrl" target="_blank" rel="noopener noreferrer"><icon name="download" :size="14"/><span class="d-title">All releases on GitHub</span><span class="chev">↗</span></a>
        <a class="d-row" :href="sourceUrl" target="_blank" rel="noopener noreferrer"><icon name="code" :size="14"/><span class="d-title">Source code (AGPL-3.0)</span><span class="chev">↗</span></a>
        <a class="d-row" href="#/help?a=ai-app"><icon name="terminal" :size="14"/><span class="d-title">Command line, for servers</span><span class="chev">›</span></a>
        <a class="d-row" href="#/help?a=ai-setup-claude"><icon name="help" :size="14"/><span class="d-title">Guide for Claude</span><span class="chev">›</span></a>
        <a class="d-row" href="#/help?a=ai-setup-chatgpt"><icon name="help" :size="14"/><span class="d-title">Guide for ChatGPT</span><span class="chev">›</span></a>
      </section>
    </div>
    <section v-if="latest" class="panel ver-latest"><header><h2>New in version {{ latest.version }}</h2><a class="btn sm" href="#/client/versions">All versions</a></header><client-changes :v="latest"/></section>
    <section class="panel"><h2>How the computing is shared</h2><architecture-diagram/></section>
  </div>`,
};

/** A compact invitation on the dashboards. */
export const ClientCard = {
  template: `<section class="panel client-card"><span class="sh-icon"><icon name="download" :size="20"/></span><div><b>Get the AI client</b><span>Let your computer process papers and AI requests, within the limits you set.</span></div><a class="btn primary" href="#/client"><icon name="download" :size="15"/> Download</a></section>`,
};
