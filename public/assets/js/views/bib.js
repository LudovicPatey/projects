import { api } from '../api.js';
import { store, go, link, attempt, toast, refreshMentionables, unreadCount, markRead, markItemUnread } from '../store.js';
import { timeAgo, fullDate, fileSize } from '../util.js';
import { EXTRACTION_LABEL, bibProgress } from '../ai-model.js';
import { bibBadges } from '../fact-badges.js';
import { BibPicker } from '../bib-picker.js';
import { entryLine, firstAuthor } from '../bib-picker-model.js';
import { SourceFacts, sourceFactsMixin } from '../source-facts.js';
import { kindLabel } from '../fact-format.js';
import { hasFiles, isPdf } from '../file-drop.js';
import { texToUnicode } from '../bare-tex.js';

const TYPES = ['article', 'inproceedings', 'book', 'incollection', 'phdthesis', 'mastersthesis', 'techreport', 'misc', 'unpublished'];

/**
 * The PDFs cited results wait for (src/Controllers/SourcesController.php): the works whose PDF would let an AI check them, with an
 * upload button each, and the results whose work nobody named yet, with the entries their authors' names suggest.
 */
export const MissingPdfs = {
  props: { pid: Number },
  emits: ['changed'],
  components: { BibPicker },
  data() { return { d: null, busy: null, entries: [], over: null }; },
  mounted() { this.load(); },
  methods: {
    link,
    async load() {
      try { [this.d, this.entries] = await Promise.all([api.get(`api/projects/${this.pid}/missing-sources`), api.get(`api/projects/${this.pid}/bib`).then((r) => r.entries)]); } catch { /* shown empty */ }
    },
    entry(id) { return this.entries.find((e) => e.id === id); },
    author(e) { return e ? [firstAuthor(e), e.year].filter(Boolean).join(' ') : ''; },
    short: entryLine,
    choose(w, ev) { const file = ev.target.files[0]; ev.target.value = ''; this.upload(w, file); },
    // A PDF dragged from the computer onto a work's line is its PDF: dropped anywhere else, the browser would open it instead.
    drag(w, ev) { if ([...(ev.dataTransfer?.types || [])].includes('Files')) { ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; this.over = w.bib.id; } },
    leave(w, ev) { if (!ev.currentTarget.contains(ev.relatedTarget)) this.over = null; },
    drop(w, ev) {
      ev.preventDefault(); this.over = null;
      const file = [...(ev.dataTransfer?.files || [])].find((x) => x.type === 'application/pdf' || /\.pdf$/i.test(x.name));
      if (!file) { toast('Drop a PDF file: this line takes the PDF of its work.', 'error'); return; }
      this.upload(w, file);
    },
    async upload(w, file) {
      if (!file || this.busy) return;
      const fd = new FormData(); fd.append('pdf', file);
      this.busy = w.bib.id;
      try {
        await api.upload(`api/bib/${w.bib.id}/pdf`, fd);
        toast(`PDF attached: the next AI client checks the ${w.facts.length === 1 ? 'cited result' : w.facts.length + ' cited results'} again with it`, 'success');
        await this.load(); this.$emit('changed');
      } catch (e) { toast(e.message, 'error'); }
      this.busy = null;
    },
    async setWork(f, bib) {
      if (!bib) return;
      const r = await attempt(() => api.post(`api/facts/${f.id}/cited-work`, { bib_id: +bib }), 'Recorded: its source check will read that work once its PDF is here');
      if (r) this.d = r;
    },
  },
  template: `<section v-if="d && d.count" class="panel missing-pdfs">
    <header><h2><icon name="upload" :size="15"/> PDFs the AI checks need</h2><span class="pill t-warn">{{ d.count }}</span></header>
    <p class="muted small">Cited results whose source check could not read the work they come from, read only what others say of it, or did not find them in it. Upload the work's PDF, or drag it onto its line: the next AI client checks them again with it. People still accept each one.</p>
    <article v-for="w in d.works" :key="w.bib.id" class="mp-work mp-drop" :class="{over: over === w.bib.id, busy: busy === w.bib.id}"
      @dragenter="drag(w, $event)" @dragover="drag(w, $event)" @dragleave="leave(w, $event)" @drop="drop(w, $event)">
      <div class="mp-main"><a :href="link('bib', w.bib.id)"><b><math-text :text="w.bib.title"/></b></a>
        <small>{{ w.bib.authors }}{{ w.bib.year ? ', ' + w.bib.year : '' }}<template v-if="w.bib.doi"> · <a :href="'https://doi.org/' + w.bib.doi" target="_blank" rel="noopener">find it by its DOI</a></template><template v-else-if="w.bib.url"> · <a :href="w.bib.url" target="_blank" rel="noopener">open its page</a></template></small>
        <details><summary>{{ w.facts.length === 1 ? '1 cited result waits for it' : w.facts.length + ' cited results wait for it' }}</summary>
          <a v-for="f in w.facts" :key="f.id" class="mp-fact" :href="link('facts', f.id)" :title="f.label"><math-text :text="f.title"/></a></details></div>
      <label class="btn sm primary" :class="{disabled: busy === w.bib.id}" :title="'Attach the PDF of this work to its bibliography entry. The cited results that wait for it are checked again with it; nothing else changes.'">
        <icon name="upload" :size="13"/> {{ busy === w.bib.id ? 'Uploading…' : 'Upload PDF' }}<input type="file" accept="application/pdf,.pdf" hidden :disabled="busy === w.bib.id" @change="choose(w, $event)"></label>
      <span v-if="over === w.bib.id" class="mp-drop-hint" aria-hidden="true"><icon name="upload" :size="16"/> Drop to attach this PDF to {{ author(w.bib) || 'this work' }}</span>
    </article>
    <template v-if="d.unassigned.length">
      <h3 class="mp-sub">Which work do they come from?</h3>
      <p class="muted small">These were found quoted in another paper. Choose the bibliography entry of the work they come from; it then appears above, ready for its PDF. Add the entry first if it is missing.</p>
      <article v-for="f in d.unassigned" :key="f.id" class="mp-work">
        <div class="mp-main"><a :href="link('facts', f.id)" :title="f.label"><b><math-text :text="f.title"/></b></a>
          <small class="mp-check">{{ f.verdict === 'unreadable' ? 'Its check could not read the cited work' : f.verdict === 'secondhand' ? 'Its check read only what others say of the cited work' : 'Its check did not find it in its source' }}<template v-if="f.check">: <math-text :text="f.check"/></template></small></div>
        <button v-if="f.suggested.length" class="btn sm" :title="'Record that this result comes from ' + short(entry(f.suggested[0])) + '. Its source check will read that work once its PDF is uploaded. You can change it.'" @click="setWork(f, f.suggested[0])">From {{ author(entry(f.suggested[0])) }}</button>
        <bib-picker class="mp-pick" sm :entries="entries" :suggested="f.suggested" :label="'The work ' + f.label + ' comes from'"
          :placeholder="f.suggested.length ? 'Another work: author, title, year' : 'Its work: author, title, year'" @pick="setWork(f, $event)"/>
      </article>
    </template>
  </section>`,
};

export const BibView = {
  props: { pid: Number, id: Number, query: Object },
  mixins: [sourceFactsMixin],
  data() {
    return {
      entries: [], loaded: false, search: '', sort: 'key', extracting: false, progressData: null, extractingAll: false,
      entry: null, entryError: null, tab: 'pdf', pdfOver: false,
      adding: false, addMode: 'doi', addDoi: '', addBibtex: '', addManual: { entry_type: 'article', title: '', author: '', year: '', journal: '', url: '', doi: '' }, busy: false,
      editBib: null, uploadProgress: null,
      threads: [], pending: null, activeThread: null, allPdfs: false, backlinks: [],
      // A phone shows the list alone: the PDFs to add then sit above it (app.css, 640px).
      phone: typeof matchMedia === 'function' && matchMedia('(max-width: 640px)').matches,
    };
  },
  computed: {
    filtered() {
      const q = this.search.toLowerCase();
      const list = this.entries.filter((e) => !q || [e.cite_key, e.title, e.authors, e.venue, e.year].some((x) => String(x || '').toLowerCase().includes(q)));
      const by = { key: (e) => e.cite_key.toLowerCase(), year: (e) => -(+e.year || 0), added: (e) => -new Date(e.created_at.replace(' ', 'T')).getTime() }[this.sort];
      return [...list].sort((a, b) => (by(a) < by(b) ? -1 : by(a) > by(b) ? 1 : 0));
    },
    pdfUrl() { return this.entry?.has_pdf ? `api/bib/${this.entry.id}/pdf?b=${this.entry.pdf.blob_id}` : null; },
    highlights() {
      const blob = this.entry?.pdf?.blob_id;
      const h = this.threads.filter((t) => t.anchor?.rects && t.anchor.blob_id === blob)
        .map((t) => ({ id: t.id, page: t.anchor.page, rects: t.anchor.rects, resolved: t.resolved }));
      if (this.pending?.anchor.rects) h.push({ id: 'pending', page: this.pending.anchor.page, rects: this.pending.anchor.rects });
      return h;
    },
    progress() { return bibProgress(this.progressData); },
    listed() { return this.entries.find((e) => e.id === this.entry?.id) || null; },
    extractState() { return this.listed?.extraction?.state || 'none'; },
    canDelete() { return this.entry && (this.entry.created_by === store.user.id || store.project.my_role === 'owner'); },
    pdfTab() { return 'pdf'; },
    factsWaiting() {
      return this.extractState === 'queued' ? 'Extraction is queued: an AI client will add the facts of this PDF here. Nothing to do meanwhile.' : null;
    },
  },
  watch: {
    id: { immediate: true, handler() { this.onRoute(); } },
    // Another fact of the reference already open: the PDF moves to its passage.
    'query.fact'(v) { if (v && this.entry?.id === this.id) this.showFact(+v); },
  },
  mounted() { this.loadList(); },
  template: `<div class="cols3">
  <section class="col col-list">
    <header class="col-head"><h2>Bibliography</h2>
      <div class="row-gap">
        <mark-all-read type="bib"/>
        <a class="icon-btn" :href="'api/projects/' + pid + '/bib/export'" title="Export as .bib"><icon name="download" :size="16"/></a>
        <ai-action kind="bib" label="Find" title="Ask an AI client to search the literature for references"/>
        <button class="btn primary sm" @click="adding = true"><icon name="plus" :size="14"/> Add</button></div></header>
    <section v-if="progress.total" class="bib-progress" aria-label="Bibliography progress">
      <div class="bib-progress-row"><span>PDFs</span><b>{{ progress.with_pdf }} / {{ progress.total }}</b></div>
      <div class="progress" role="progressbar" :aria-valuenow="progress.pdfPercent" aria-valuemin="0" aria-valuemax="100" aria-label="References with a PDF"><div :style="{width: progress.pdfPercent + '%'}"></div></div>
      <div class="bib-progress-row"><span>Facts extracted</span><b>{{ progress.extracted }} / {{ progress.with_pdf }}</b></div>
      <div class="progress" role="progressbar" :aria-valuenow="progress.extractedPercent" aria-valuemin="0" aria-valuemax="100" aria-label="PDFs with extracted facts"><div :style="{width: progress.extractedPercent + '%'}"></div></div>
      <div class="bib-progress-foot"><small><template v-if="progress.queued">{{ progress.queued }} queued</template><template v-if="progress.queued && progress.failed"> · </template><template v-if="progress.failed">{{ progress.failed }} failed</template><template v-if="progress.new_comments"><template v-if="progress.queued || progress.failed"> · </template>{{ progress.new_comments }} with new comments</template></small>
        <button v-if="progress.toQueue" class="btn sm" :disabled="extractingAll" :title="explain('bib.extract')" @click="extractAll"><icon name="sparkles" :size="13"/> Extract {{ progress.toQueue }} remaining</button></div>
    </section>
    <missing-pdfs v-if="phone" class="mp-in-list" :pid="pid" @changed="loadList"/>
    <div class="col-tools">
      <div class="search"><icon name="search" :size="15"/><input v-model="search" placeholder="Search key, title, author…"></div>
      <div class="seg small">
        <button :class="{on: sort==='key'}" @click="sort='key'">Key</button>
        <button :class="{on: sort==='year'}" @click="sort='year'">Year</button>
        <button :class="{on: sort==='added'}" @click="sort='added'">Recent</button>
      </div>
    </div>
    <div class="list">
      <a v-for="e in filtered" :key="e.id" class="li bib-li" :class="{active: e.id === id, 'is-new': !!unreadOf(e.id)}" :href="link('bib', e.id)">
        <div class="li-top"><span class="li-subject"><math-text :text="e.title"/></span><span class="li-time">{{ e.year }}</span><unread-badge type="bib" :id="e.id"/></div>
        <div class="li-snippet">{{ e.authors }}</div>
        <div class="li-meta">
          <span class="fbadges"><span v-for="b in bibBadges(e)" :key="b.key" class="fb" :class="'t-' + b.tone" role="img" :title="b.title" :aria-label="b.title"><icon :name="b.icon" :size="13"/></span></span>
          <span v-if="e.comment_count" :title="e.comment_count + ' comments'"><icon name="comment" :size="12"/> {{ e.comment_count }}</span>
          <span class="muted small ellipsis">{{ e.venue }}</span>
        </div>
      </a>
      <div v-if="loaded && !filtered.length" class="empty">{{ entries.length ? 'No match.' : 'The bibliography is empty. Add references by DOI, arXiv id or BibTeX.' }}</div>
    </div>
  </section>

  <section class="col col-main page-drop" :class="{over: pdfOver}" @dragenter="pdfEnter" @dragover="pdfEnter" @dragleave="pdfLeave" @drop="pdfDrop">
    <div v-if="pdfOver" class="page-drop-hint" aria-hidden="true"><icon name="upload" :size="20"/><span>{{ entry.has_pdf ? 'Drop to replace the PDF of this entry. You confirm first.' : 'Drop to attach this PDF to this entry' }}</span></div>
    <template v-if="entry">
      <header class="doc-head">
        <div class="doc-title">
          <div class="row-gap"><code class="key big">{{ entry.cite_key }}</code>
            <button class="icon-btn xs" title="Copy \\cite command" @click="copyCite"><icon name="copy" :size="13"/></button>
            <span class="tag">{{ entry.entry_type }}</span></div>
          <h2><math-text :text="entry.title"/></h2>
          <div class="bib-authors">{{ entry.authors }}</div>
          <div class="muted">{{ [entry.venue, entry.year].filter(Boolean).join(', ') }}</div>
          <div class="row-gap small">
            <a v-if="entry.doi" :href="'https://doi.org/' + entry.doi" target="_blank" rel="noopener"><icon name="link" :size="12"/> doi:{{ entry.doi }}</a>
            <a v-if="entry.url" :href="entry.url" target="_blank" rel="noopener"><icon name="external" :size="12"/> {{ shortUrl(entry.url) }}</a>
            <span class="muted">added by {{ entry.added_by }} · {{ timeAgo(entry.created_at) }}</span>
            <ai-meta :model="entry.ai_model" :user="entry.ai_user_name" :ms="entry.ai_generation_ms"/>
          </div>
        </div>
        <div class="doc-actions">
          <label class="btn sm"><icon name="upload" :size="14"/> {{ entry.has_pdf ? 'Replace PDF' : 'Upload PDF' }}
            <input type="file" accept="application/pdf,.pdf" hidden @change="uploadPdf"></label>
          <button class="btn sm" :disabled="extracting || !entry.has_pdf || extractState === 'queued'" :title="!entry.has_pdf ? 'Upload a PDF first' : extractState === 'queued' ? 'Already in the AI queue' : 'Ask an AI client to extract the results stated in this PDF'" @click="extractFacts"><icon name="sparkles" :size="14"/> {{ extractState === 'done' ? 'Extract again' : extractState === 'comments' ? 'Update with comments' : 'Extract facts' }}</button>
          <button v-if="entry.has_pdf" class="icon-btn" title="Remove PDF" @click="removePdf"><icon name="x"/></button>
          <button class="icon-btn" title="Mark as unread" @click="markItemUnread('bib', entry.id)"><icon name="mail-unread"/></button>
          <button v-if="canDelete" class="icon-btn" title="Delete entry" @click="remove"><icon name="trash"/></button>
        </div>
      </header>
      <div v-if="uploadProgress !== null" class="progress"><div :style="{width: (uploadProgress * 100) + '%'}"></div></div>
      <nav class="tabs">
        <button :class="{on: tab==='pdf'}" @click="tab='pdf'"><icon name="eye" :size="14"/> PDF</button>
        <button :class="{on: tab==='facts'}" @click="tab='facts'"><icon name="graph" :size="14"/> Facts <b v-if="entry.fact_count" class="seg-n plain">{{ entry.fact_count }}</b></button>
        <button :class="{on: tab==='bibtex'}" @click="tab='bibtex'; editBib = entry.bibtex"><icon name="code" :size="14"/> BibTeX</button>
        <button :class="{on: tab==='links'}" @click="tab='links'; loadBacklinks()"><icon name="at" :size="14"/> Mentions</button>
      </nav>
      <div v-if="tab==='pdf' && entry.has_pdf && activeFactRow" class="pdf-fact-bar">
        <icon name="graph" :size="14"/><span>Drawn from the marked passage: <span class="tag">{{ kindLabel(activeFactRow.kind) }}</span> <a :href="link('facts', activeFactRow.id)"><math-text :text="activeFactRow.title"/></a>
          <span class="sf-status" :style="{color: factStatus(activeFactRow).color, background: factStatus(activeFactRow).bg}">{{ factStatus(activeFactRow).label }}</span></span>
        <button class="icon-btn xs" title="Stop pointing at this fact. Its passage stays marked." aria-label="Stop pointing at this fact" @click="activeFact = null"><icon name="x" :size="14"/></button></div>
      <pdf-viewer v-if="entry.has_pdf" v-show="tab==='pdf'" ref="pdf" :src="pdfUrl" :download-url="'api/bib/' + entry.id + '/pdf?download=1'"
        :highlights="highlights" :active-id="activeThread" :passages="passages" :active-passage="activeFact"
        @selection="onSelection" @highlight-click="activeThread = $event" @passage-click="activeFact = $event" @located="onLocated"/>
      <template v-if="tab==='pdf'">
        <label v-if="!entry.has_pdf" class="dropzone">
          <icon name="pdf" :size="36"/><p><b>No PDF attached.</b><br>Drop a PDF here or click to upload one.</p>
          <input type="file" accept="application/pdf,.pdf" hidden @change="uploadPdf">
        </label>
      </template>
      <div v-if="tab==='facts'" class="pad scroll">
        <source-facts :facts="factRows" :located="factsLocated" :active="activeFact" :has-pdf="entry.has_pdf" noun="reference" :waiting="factsWaiting" @show="showFact"/>
      </div>
      <div v-if="tab==='bibtex'" class="pad scroll">
        <textarea class="bibtex-edit" v-model="editBib" spellcheck="false"></textarea>
        <div class="row-end"><button class="btn ghost" :title="explain('bib.reset')" @click="editBib = entry.bibtex">Reset</button>
          <button class="btn primary" :title="explain('bib.saveBibtex')" @click="saveBibtex">Save BibTeX</button></div>
      </div>
      <div v-if="tab==='links'" class="pad scroll">
        <div v-if="!backlinks.length" class="empty">This reference has not been @mentioned yet.</div>
        <a v-for="(b, i) in backlinks" :key="i" class="backlink" :href="link(b.link.view, b.link.id, b.link.query)">
          <icon :name="b.kind === 'message' ? 'mail' : b.kind === 'question' ? 'target' : 'comment'" :size="14"/> {{ b.label }} <span class="muted small">{{ timeAgo(b.at) }}</span></a>
      </div>
    </template>
    <div v-else-if="entryError" class="placeholder">{{ entryError }}</div>
    <template v-else><missing-pdfs v-if="!phone" :pid="pid" @changed="loadList"/><section-home kind="bib"><button class="btn primary" @click="adding = true"><icon name="plus" :size="15"/> Add references</button></section-home></template>
  </section>

  <section class="col col-comments">
    <template v-if="entry">
      <comments-panel target-type="bib" :target-id="entry.id" :pending="pending" v-model:active-id="activeThread"
        :filter="threadFilter" :describe="describe"
        @threads="threads = $event" @anchor-click="onThreadClick" @cancel-pending="pending = null" @created="pending = null" @activity="onActivity"/>
    </template>
    <section-activity v-else kind="bib"/>
  </section>

  <modal v-if="adding" title="Add references" @close="adding=false" wide>
    <div class="seg">
      <button :class="{on: addMode==='doi'}" @click="addMode='doi'">DOI / arXiv</button>
      <button :class="{on: addMode==='bibtex'}" @click="addMode='bibtex'">Paste BibTeX</button>
      <button :class="{on: addMode==='manual'}" @click="addMode='manual'">Manual</button>
    </div>
    <div v-if="addMode==='doi'" class="pad-y">
      <label class="field"><span>DOI, DOI URL or arXiv identifier</span>
        <input v-model="addDoi" placeholder="10.1007/s00222-014-0513-2  or  2301.01234" @keydown.enter="addEntries"></label>
      <p class="muted small">Metadata is fetched from doi.org (Crossref / DataCite).</p>
    </div>
    <div v-if="addMode==='bibtex'" class="pad-y">
      <label class="field"><span>One or several BibTeX entries</span>
        <textarea v-model="addBibtex" rows="12" class="mono" placeholder="@article{key, title={...}, author={...}, year={2024}}"></textarea></label>
    </div>
    <div v-if="addMode==='manual'" class="pad-y grid2">
      <label class="field"><span>Type</span><select v-model="addManual.entry_type"><option v-for="t in types" :key="t">{{ t }}</option></select></label>
      <label class="field"><span>Year</span><input v-model="addManual.year"></label>
      <label class="field span2"><span>Title</span><input v-model="addManual.title"></label>
      <label class="field span2"><span>Authors <small class="muted">(separated by “and”)</small></span><input v-model="addManual.author" placeholder="Erdős, Paul and Rényi, Alfréd"></label>
      <label class="field span2"><span>Journal / venue</span><input v-model="addManual.journal"></label>
      <label class="field"><span>DOI</span><input v-model="addManual.doi"></label>
      <label class="field"><span>URL</span><input v-model="addManual.url"></label>
    </div>
    <template #footer><button class="btn ghost" @click="adding=false">Cancel</button>
      <button class="btn primary" :disabled="busy" @click="addEntries">{{ busy ? 'Adding…' : 'Add' }}</button></template>
  </modal>
</div>`,
  created() { this.types = TYPES; this.extractionLabel = EXTRACTION_LABEL; },
  components: { MissingPdfs, SourceFacts },
  methods: {
    bibBadges,
    timeAgo, fullDate, fileSize, link, markItemUnread,
    unreadOf(id) { return unreadCount('bib', id); },
    onActivity() { if (this.tab !== 'bibtex' || this.editBib === this.entry?.bibtex) this.loadEntry(); },
    shortUrl(u) { try { const x = new URL(u); return x.host + x.pathname.slice(0, 30); } catch { return u; } },
    threadFilter(t) { return !t.anchor?.blob_id || t.anchor.blob_id === this.entry?.pdf?.blob_id; },
    describe(t) { return t.anchor?.page ? `Page ${t.anchor.page}` : ''; },
    async loadList() {
      try { const r = await api.get(`api/projects/${this.pid}/bib`); this.entries = r.entries; this.progressData = r.progress; this.loaded = true; } catch (e) { /* ignore */ }
    },
    kindLabel,
    onRoute() {
      this.pending = null; this.backlinks = [];
      this.activeThread = this.query?.comment ? +this.query.comment : null;
      // From a fact's page: the PDF opens at the passage it was drawn from.
      this.activeFact = this.query?.fact ? +this.query.fact : null;
      if (this.activeFact) this.tab = 'pdf';
      this.factScroll = this.activeFact;
      if (this.entry?.id !== this.id) { this.sourceFacts = []; this.factsLocated = {}; }
      if (this.id) this.loadEntry(); else this.entry = null;
    },
    async loadEntry() {
      const id = this.id;
      try {
        const e = await api.get(`api/bib/${id}`);
        if (id !== this.id) return;
        this.entry = e; this.entryError = null; this.editBib = e.bibtex;
        markRead('bib', e.id, e.last_activity_id);
        await this.loadSourceFacts(`api/bib/${id}/facts`, id);
        if (this.factScroll) { const f = this.factScroll; this.factScroll = null; this.$nextTick(() => this.$refs.pdf?.scrollToPassage(f)); }
        if (this.tab === 'links') this.loadBacklinks();
      } catch (e) { if (id === this.id) { this.entry = null; this.entryError = e.message; } }
    },
    async extractFacts() {
      this.extracting = true;
      await attempt(() => api.post(`api/projects/${this.pid}/ai/tasks`, { kind: 'extract', source_type: 'bib', source_id: this.entry.id }), 'Added to the AI queue. A running AI client will extract the facts.');
      this.extracting = false;
      this.loadList();
    },
    async extractAll() {
      const n = this.progress.toQueue;
      if (!confirm(`Queue ${n} PDF${n > 1 ? 's' : ''} for fact extraction? Each one uses the AI subscription of the member whose client processes it.`)) return;
      this.extractingAll = true;
      const r = await attempt(() => api.post(`api/projects/${this.pid}/bib/extract-all`, {}));
      this.extractingAll = false;
      if (r) { this.progressData = r.progress; toast(`${r.queued} added to the AI queue`, 'success'); this.loadList(); }
    },
    async loadBacklinks() {
      if (!this.entry) return;
      this.backlinks = (await attempt(() => api.get(`api/projects/${this.pid}/backlinks?type=bib&target=${this.entry.id}`)))?.backlinks || [];
    },
    async addEntries() {
      let body;
      if (this.addMode === 'doi') { if (!this.addDoi.trim()) return; body = { doi: this.addDoi.trim() }; }
      else if (this.addMode === 'bibtex') { if (!this.addBibtex.trim()) return; body = { bibtex: this.addBibtex }; }
      else {
        const { entry_type, ...fields } = this.addManual;
        if (!fields.title.trim()) return toast('A title is required', 'error');
        body = { entry_type, fields };
      }
      this.busy = true;
      const r = await attempt(() => api.post(`api/projects/${this.pid}/bib`, body));
      this.busy = false;
      if (!r) return;
      const n = r.created.length;
      toast(`${n} reference${n !== 1 ? 's' : ''} added` + (r.skipped.length ? ` — ${r.skipped.length} already present (same DOI)` : ''), n ? 'success' : 'info');
      this.adding = false; this.addDoi = ''; this.addBibtex = '';
      this.addManual = { entry_type: 'article', title: '', author: '', year: '', journal: '', url: '', doi: '' };
      await this.loadList();
      refreshMentionables();
      if (n) go(`/p/${this.pid}/bib/${r.created[0]}`);
    },
    async saveBibtex() {
      const e = await attempt(() => api.patch(`api/bib/${this.entry.id}`, { bibtex: this.editBib }), 'Saved');
      if (e) { this.entry = e; this.editBib = e.bibtex; this.loadList(); refreshMentionables(); }
    },
    // A PDF dragged onto the entry is its PDF; it replaces the one attached only once confirmed.
    pdfEnter(ev) { if (this.entry && hasFiles(ev)) { ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; this.pdfOver = true; } },
    pdfLeave(ev) { if (!ev.currentTarget.contains(ev.relatedTarget)) this.pdfOver = false; },
    pdfDrop(ev) {
      if (!this.entry || !hasFiles(ev)) return;
      ev.preventDefault(); this.pdfOver = false;
      const files = [...ev.dataTransfer.files]; const f = files.find(isPdf);
      if (!f) return toast(`Drop a PDF: this entry takes the PDF of its work${files.length ? `, and ${files.map((x) => x.name).join(', ')} is not one` : ''}.`, 'error');
      if (this.entry.has_pdf && !confirm(`Replace the PDF of ${this.entry.cite_key} (“${texToUnicode(this.entry.title)}”) with ${f.name}? The entry then shows the new PDF. The current file is not deleted from the server.`)) return;
      this.doUpload(f);
    },
    uploadPdf(ev) { const f = ev.target.files[0]; ev.target.value = ''; if (f) this.doUpload(f); },
    async doUpload(file) {
      const fd = new FormData();
      fd.append('pdf', file);
      this.uploadProgress = 0;
      try {
        this.entry = await api.upload(`api/bib/${this.entry.id}/pdf`, fd, (p) => { this.uploadProgress = p; });
        toast('PDF attached', 'success');
        this.tab = 'pdf';
        this.loadList();
      } catch (e) { toast(e.message, 'error'); }
      this.uploadProgress = null;
    },
    async removePdf() {
      if (!confirm('Detach the PDF from this reference? (Comments on the PDF are kept but hidden.)')) return;
      const e = await attempt(() => api.del(`api/bib/${this.entry.id}/pdf`));
      if (e) { this.entry = e; this.loadList(); }
    },
    async remove() {
      if (!confirm(`Delete the reference ${this.entry.cite_key} and its comments?`)) return;
      if (await attempt(() => api.del(`api/bib/${this.entry.id}`), 'Reference deleted')) {
        await this.loadList(); refreshMentionables(); go(`/p/${this.pid}/bib`);
      }
    },
    copyCite() {
      navigator.clipboard?.writeText(`\\cite{${this.entry.cite_key}}`);
      toast(`Copied \\cite{${this.entry.cite_key}}`);
    },
    onSelection(s) {
      this.pending = { anchor: { blob_id: this.entry.pdf.blob_id, page: s.page, quote: s.quote, rects: s.rects }, label: `Page ${s.page}` };
    },
    onThreadClick(t) {
      if (!t.anchor?.rects) return;
      this.tab = 'pdf';
      this.$nextTick(() => this.$refs.pdf?.scrollToHighlight(t.id));
    },
  },
};
