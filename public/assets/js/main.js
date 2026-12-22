import { setCsrf } from './api.js';
import { session } from './start.js';
import { ACTIONS, acceptAction, explain } from './action-help.js';
import { store, go, loadProject, refreshCounters, link } from './store.js';
import { registerCommon } from './components.js';
import { RichEditor, RichContent, MathText } from './editor.js';
import { PdfViewer } from './pdfviewer.js';
import { CommentsPanel } from './comments.js';
import { LandingPage } from './views/landing.js';
import { GlobalSearch } from './search.js';
import { ChatDock } from './chat.js';
import { TourGuide } from './tour.js';
import { FeedbackDialog, FeedbackView, openFeedback } from './views/feedback.js';
import { RefPreview } from './refs-client.js';
import { ArchitectureDiagram, ClientCard, ClientVersionsView, ClientView } from './views/client.js';
import { SectionActivity, SectionHome } from './dashboard.js';
import { VIEW_HELP } from './help/views.js';
import { ProjectsView, OverviewView, MembersView, ProfileView, NotificationsDrawer } from './views/misc.js';
import { VERSION_POLL_MS, fetchAppVersion, versionWatch } from './app-version.js';
import { texToUnicode } from './bare-tex.js';
import { FileDrop, hasFiles } from './file-drop.js';

/**
 * A list shown on hover stays in the window: opened near the right edge, it shifts left; near the left edge, right. One rule for every
 * hover list, run when it opens (and by the visual audit, which fires the same event before measuring).
 */
function placeHoverPop(e) {
  const list = e.target.closest?.('.hover-list');
  const pop = list?.querySelector(':scope > .hover-pop');
  if (!pop) return;
  pop.style.left = ''; pop.style.right = '';
  const shown = pop.style.display; pop.style.display = 'grid';
  const r = pop.getBoundingClientRect(); const vw = document.documentElement.clientWidth;
  const shift = r.right > vw - 8 ? vw - 8 - r.right : r.left < 8 ? 8 - r.left : 0;
  if (shift) { const base = parseFloat(getComputedStyle(pop).left) || 0; pop.style.left = `${base + shift}px`; pop.style.right = 'auto'; }
  pop.style.display = shown;
}
document.addEventListener('mouseover', placeHoverPop);
document.addEventListener('focusin', placeHoverPop);

// Start a direct link while its project is loading. For other pages, pointer
// and keyboard navigation give the browser a head start before the click.
const pages = {
  conversations: () => import('./views/conversations.js').then(m => m.ConversationsView),
  files: () => import('./views/files.js').then(m => m.FilesView),
  bib: () => import('./views/bib.js').then(m => m.BibView),
  facts: () => import('./views/facts.js').then(m => m.FactsView),
  questions: () => import('./views/questions.js').then(m => m.QuestionsView),
  help: () => import('./views/help.js').then(m => m.HelpView),
  ai: () => import('./views/ai.js').then(m => m.AiView),
  admin: () => import('./views/admin.js').then(m => m.AdminView),
};
function preparePage(view) {
  if (Object.hasOwn(pages, view)) pages[view]().catch(() => {}); // The view reports a failure if opened.
}

const App = {
  data() { return { ready: false, showNotifs: false, projectError: null, newVersion: false, versionHidden: false }; },
  computed: {
    store() { return store; },
    route() { return store.route; },
    nav() {
      const t = store.counters.totals || {};
      return [
        { view: 'overview', icon: 'home', label: 'Overview', badge: t.question },
        { view: 'questions', icon: 'target', label: 'Questions', badge: (t.oquestion || 0) + (t.strategy || 0) },
        { view: 'conversations', icon: 'mail', label: 'Mail', badge: t.conversation },
        { view: 'facts', icon: 'graph', label: 'Facts', badge: t.fact },
        { view: 'files', icon: 'files', label: 'Files', badge: t.document },
        { view: 'bib', icon: 'book', label: 'Biblio', badge: t.bib },
        { view: 'ai', icon: 'sparkles', label: 'AI', badge: store.counters.ai_suggestions },
        { view: 'members', icon: 'users', label: 'People', badge: (t.member || 0) + (store.counters.join_requests || 0) },
        ...(store.project?.my_role === 'owner' ? [{ view: 'admin', icon: 'settings', label: 'Admin' }] : []),
      ];
    },
    isHelp() { return store.route.name === 'help' || store.route.view === 'help'; },
    helpHome() { return store.route.name === 'project' ? `#/p/${store.route.pid}/help` : '#/help'; },
    contextHelp() {
      const r = store.route;
      if (r.name === 'project') return `#/p/${r.pid}/help?a=${VIEW_HELP[r.view] || 'welcome'}`;
      return `#/help?a=${r.name === 'profile' ? 'account' : r.name === 'feedback' ? 'feedback' : 'create-project'}`;
    },
    listViews() { return ['questions', 'conversations', 'facts', 'files', 'bib']; },
    itemOpen() { const r = store.route; return !!(r.id || r.query?.compose || r.query?.upload || (r.view === 'questions' && r.query?.overview === '1')); },
    backLink() { return link(store.route.view, null, store.route.query?.mode ? { mode: store.route.query.mode } : null); },
    unreadTotal() { return Object.values(store.counters.totals || {}).reduce((a, b) => a + b, 0); },
    projectInitials() {
      const t = store.project?.title && texToUnicode(store.project.title);
      if (!t) return '?';
      const skip = new Set(['the', 'and', 'for', 'with', 'from', 'une', 'les', 'des']);
      const words = t.split(/[\s\u2013\u2014-]+/u).filter((w) => w.length > 2 && !skip.has(w.toLowerCase()));
      return words.slice(0, 2).map((w) => w[0].toUpperCase()).join('') || t[0].toUpperCase();
    },
  },
  watch: {
    'route.pid': {
      immediate: false,
      async handler(pid) {
        if (!pid || !store.user) return;
        if (store.project?.id === pid) return;
        this.projectError = null;
        store.project = null;
        store.counters = { ...store.counters, totals: {}, unread: {} };
        try { await loadProject(pid); refreshCounters(); } catch (e) { if (store.route.pid === pid) this.projectError = e.message; }
      },
    },
    'store.project.title'() { this.setTitle(); },
    unreadTotal() { this.setTitle(); },
  },
  async mounted() {
    try {
      preparePage(store.route.view || store.route.name);
      const me = await session;
      if (!me) { this.ready = true; return; }
      setCsrf(me.csrf);
      store.user = me.user;
      store.toursSeen = me.tours_seen || [];
      store.showOnline = me.show_online !== false;
      store.dev = me.dev;
      if (me.user && store.route.pid) {
        try { await loadProject(store.route.pid); } catch (e) { this.projectError = e.message; }
      }
    } catch (e) { /* server error: show login */ }
    this.ready = true;
    if (store.user) {
      refreshCounters();
      setInterval(refreshCounters, 15000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshCounters(); }); // back in front: online at once
      this.watchVersion();
    }
  },
  template: `
  <div v-if="!ready" class="boot">Loading…</div>
  <landing-page v-else-if="!store.user"/>
  <div v-else class="shell" :class="{updated: newVersion && !versionHidden}">
    <nav class="rail">
      <a class="rail-logo" href="#/projects" :title="store.project ? plainTitle(store.project.title) + ' — switch project' : 'All projects'">
        {{ store.project ? projectInitials : '?' }}</a>
      <template v-if="store.project && route.name === 'project'">
        <a v-for="it in nav" :key="it.view" class="rail-item" :class="{on: route.view === it.view}" :href="link(it.view)" @pointerenter="preparePage(it.view)" @focus="preparePage(it.view)" :title="it.label" :data-tour="'nav-' + it.view">
          <icon :name="it.icon" :size="21"/><span>{{ it.label }}</span><b v-if="it.badge" class="badge">{{ it.badge > 99 ? '99+' : it.badge }}</b></a>
      </template>
      <a v-else class="rail-item" :class="{on: route.name === 'projects'}" href="#/projects" title="Projects" data-tour="nav-projects"><icon name="grid" :size="21"/><span>Projects</span></a>
      <div class="grow"></div>
      <a class="rail-item" :class="{on: route.name === 'client'}" href="#/client" title="Download the AI client" data-tour="client"><icon name="download" :size="21"/><span>Client</span></a>
      <a class="rail-item" :class="{on: isHelp}" :href="helpHome" title="Help center" data-tour="help"><icon name="help" :size="21"/><span>Help</span></a>
      <a class="rail-item" :class="{on: route.name === 'feedback'}" href="#/feedback" title="Report a bug or request a feature" data-tour="feedback" @click.prevent="feedbackClick"><icon name="megaphone" :size="21"/><span>Feedback</span><b v-if="store.counters.feedback" class="badge">{{ store.counters.feedback }}</b></a>
      <button class="rail-item" :class="{on: showNotifs}" @click="showNotifs = !showNotifs" title="Notifications" data-tour="alerts">
        <icon name="bell" :size="21"/><span>Alerts</span><b v-if="store.counters.notifications" class="badge">{{ store.counters.notifications }}</b></button>
      <a class="rail-item" href="#/profile" :title="store.user.name" data-tour="profile"><avatar :name="store.user.name" :id="store.user.id" :size="30"/></a>
    </nav>
    <div class="app-column">
    <div v-if="newVersion && !versionHidden" class="update-bar" role="status">
      <icon name="restore" :size="15"/>
      <span class="update-text" title="This tab still runs the version it loaded. Reloading loads the new one; text you have not saved in this tab would be lost.">
        <b class="update-more">A new version of the site is available.</b><b class="update-short">New version of the site</b><span class="update-more"> This tab still runs the one it loaded.</span></span>
      <button class="btn sm primary" title="Reloads this tab with the new version. Text you have not saved in it is lost; other tabs are left as they are." @click="reload">Reload</button>
      <button class="btn ghost sm icon-only" title="Hide this notice. The tab keeps running the version it loaded until you reload it." aria-label="Hide" @click="versionHidden = true"><icon name="x" :size="15"/></button>
    </div>
    <header class="topbar">
      <a class="topbar-title ellipsis" :href="store.project && route.name === 'project' ? link('overview') : '#/projects'"><math-text v-if="store.project && route.name === 'project'" :text="store.project.title"/><template v-else>Open Questions</template></a>
      <global-search/>
      <span class="topbar-side"><a v-if="!isHelp" class="btn ghost sm" :href="contextHelp" title="Help about this page"><icon name="help" :size="16"/> Help</a></span>
    </header>
    <main class="main" :class="{'item-open': itemOpen}">
      <a v-if="route.name === 'project' && itemOpen && listViews.includes(route.view)" class="mobile-back" :href="backLink"><span aria-hidden="true">‹</span> Back to list</a>
      <projects-view v-if="route.name === 'projects'"/>
      <profile-view v-else-if="route.name === 'profile'"/>
      <help-view v-else-if="route.name === 'help'" :pid="null" :query="route.query"/>
      <client-versions-view v-else-if="route.name === 'client' && route.view === 'versions'"/>
      <client-view v-else-if="route.name === 'client'"/>
      <feedback-view v-else-if="route.name === 'feedback'" :id="route.id"/>
      <template v-else-if="route.name === 'project'">
        <div v-if="projectError" class="placeholder"><p>{{ projectError }}</p><a class="btn" href="#/projects">Back to projects</a></div>
        <template v-else-if="store.project && store.project.id === route.pid">
          <overview-view v-if="route.view === 'overview'"/>
          <help-view v-else-if="route.view === 'help'" :pid="route.pid" :query="route.query"/>
          <questions-view v-else-if="route.view === 'questions'" :pid="route.pid" :id="route.id" :query="route.query"/>
          <conversations-view v-else-if="route.view === 'conversations'" :pid="route.pid" :id="route.id" :query="route.query"/>
          <facts-view :key="route.pid" v-else-if="route.view === 'facts'" :pid="route.pid" :id="route.id" :query="route.query"/>
          <files-view v-else-if="route.view === 'files'" :pid="route.pid" :id="route.id" :query="route.query"/>
          <bib-view v-else-if="route.view === 'bib'" :pid="route.pid" :id="route.id" :query="route.query"/>
          <ai-view v-else-if="route.view === 'ai'" :key="route.pid" :pid="route.pid" :id="route.id" :query="route.query"/>
          <members-view v-else-if="route.view === 'members'" :query="route.query"/>
          <admin-view v-else-if="route.view === 'admin'" :key="route.pid" :pid="route.pid"/>
        </template>
        <div v-else class="placeholder">Loading project…</div>
      </template>
    </main>
    </div>
    <notifications-drawer v-if="showNotifs" @close="showNotifs = false"/>
    <tour-guide/>
    <feedback-dialog/>
    <chat-dock v-if="store.project && route.name === 'project'"/>
    <ref-preview/>
  </div>
  <div class="toasts"><div v-for="t in store.toasts" :key="t.id" class="toast" :class="t.type">{{ t.message }}</div></div>`,
  methods: {
    preparePage,
    link,
    /** From another page it opens the form, which remembers that page. On the Feedback page it stays there. */
    /** Asks the server for its version now and then, and when the tab comes back to the front, at most once a minute. */
    watchVersion() {
      const check = versionWatch(fetchAppVersion);
      let last = 0;
      const ask = async () => {
        if (this.newVersion || Date.now() - last < 60000) return;
        last = Date.now();
        if (await check()) this.newVersion = true;
      };
      ask();
      setInterval(ask, VERSION_POLL_MS);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) ask(); });
    },
    reload() { window.location.reload(); },
    feedbackClick() { if (store.route.name === 'feedback') go('/feedback'); else openFeedback(); },
    setTitle() {
      const t = store.project?.title && texToUnicode(store.project.title);
      const n = t ? this.unreadTotal : 0;
      document.title = (n ? `(${n > 99 ? '99+' : n}) ` : '') + (t ? `${t} — Open Questions` : 'Open Questions');
    },
  },
};

// A file dropped where nothing takes it would make the browser open it in place of the app, losing what was being typed.
window.addEventListener('dragover', (e) => { if (hasFiles(e) && !e.defaultPrevented) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } });
window.addEventListener('drop', (e) => { if (hasFiles(e) && !e.defaultPrevented) e.preventDefault(); });

const app = Vue.createApp(App);
// What each action changes and leaves, for the tooltips and confirmations of every view.
app.config.globalProperties.explain = explain;
app.config.globalProperties.ACTIONS = ACTIONS;
app.config.globalProperties.acceptAction = acceptAction;
// A title where nothing can typeset it (a tooltip, a dropdown, a confirmation, the tab's title): its formulas in Unicode.
app.config.globalProperties.plainTitle = texToUnicode;
registerCommon(app);
app.component('rich-editor', RichEditor);
app.component('rich-content', RichContent);
app.component('math-text', MathText);
app.component('pdf-viewer', PdfViewer);
app.component('file-drop', FileDrop);
app.component('comments-panel', CommentsPanel);
app.component('client-view', ClientView);
app.component('client-versions-view', ClientVersionsView);
app.component('client-card', ClientCard);
app.component('architecture-diagram', ArchitectureDiagram);
app.component('landing-page', LandingPage);
app.component('global-search', GlobalSearch);
app.component('tour-guide', TourGuide);
app.component('feedback-view', FeedbackView);
app.component('feedback-dialog', FeedbackDialog);
app.component('chat-dock', ChatDock);
app.component('ref-preview', RefPreview);
app.component('section-home', SectionHome);
app.component('section-activity', SectionActivity);
app.component('projects-view', ProjectsView);
app.component('overview-view', OverviewView);
app.component('members-view', MembersView);
app.component('profile-view', ProfileView);
app.component('notifications-drawer', NotificationsDrawer);
for (const [view, loader] of Object.entries(pages)) {
  app.component(view + '-view', Vue.defineAsyncComponent({
    loader, delay: 150,
    loadingComponent: { template: '<div class="placeholder" role="status">Loading…</div>' },
    errorComponent: { template: '<div class="placeholder" role="alert">This page could not load. Check your connection and reload the page.</div>' },
  }));
}
app.mount('#app');
