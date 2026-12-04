// The facts drawn from a file or a reference: the Facts tab lists them in the order of the paper, the PDF marks the passage each
// was drawn from, and a bar above the PDF names the fact of the passage shown. Shared by the Files and Biblio pages.
import { api } from './api.js';
import { link } from './store.js';
import { STATUS } from './factgraph.js';
import { kindLabel } from './fact-format.js';
import { shownQuote, sourceFactRows } from './pdf-find.js';

export const SourceFacts = {
  props: {
    facts: { type: Array, default: () => [] }, // rows of sourceFactRows
    located: { type: Object, default: () => ({}) }, // fact id → page where its passage was found, null when not found
    active: Number,
    hasPdf: Boolean,
    noun: { type: String, default: 'reference' },
    waiting: String, // what an AI pass still has to add here, if anything
  },
  emits: ['show'],
  template: `<div class="sf">
    <p v-if="waiting" class="sf-wait"><icon name="clock" :size="14"/><span>{{ waiting }}</span></p>
    <div v-if="!facts.length" class="empty">No fact has been drawn from this {{ noun }} yet.<template v-if="!waiting"> Extracting the facts of its PDF asks an AI client to list the results it states, each with the passage it comes from.</template></div>
    <template v-else>
      <p class="sf-intro muted small">{{ facts.length === 1 ? 'One fact was' : facts.length + ' facts were' }} drawn from this {{ noun }}, in the order of the paper.
        <template v-if="hasPdf">Their passages are marked in the PDF. <b>Show in the PDF</b> opens it at a fact's passage, and changes nothing.</template></p>
      <ol class="sf-list">
        <li v-for="f in facts" :key="f.id" class="sf-row" :class="{on: f.id === active}">
          <div class="sf-head"><span class="tag">{{ kindLabel(f.kind) }}</span>
            <a class="sf-title" :href="link('facts', f.id)" :title="'Open ' + f.label"><math-text :text="f.title"/></a>
            <span v-if="f.status !== 'definition'" class="sf-status" :style="{color: status(f).color, background: status(f).bg}">{{ status(f).label }}</span></div>
          <blockquote v-if="f.passages[0]?.quote" class="sf-quote">{{ shownQuote(f.passages[0].quote) }}</blockquote>
          <div class="sf-foot">
            <span class="muted small">{{ where(f) }}</span>
            <button class="btn xs" :disabled="!canShow(f)" :title="showTitle(f)" @click="$emit('show', f.id)"><icon name="eye" :size="13"/> Show in the PDF</button>
          </div>
        </li>
      </ol>
    </template>
  </div>`,
  methods: {
    link, kindLabel, shownQuote,
    status(f) { return STATUS[f.status] || STATUS.unchecked; },
    where(f) {
      if (!f.passages.length) return `Drawn from version ${f.otherVersions.join(', ')} of this file`;
      const at = this.located[f.id];
      if (at === null) return `${f.where} · its passage is not in this PDF's text`;
      if (at && !f.pages.includes(at)) return `${f.where}, found on p. ${at}`;
      return f.where;
    },
    canShow(f) { return this.hasPdf && f.passages.length > 0 && this.located[f.id] !== null; },
    showTitle(f) {
      if (!this.hasPdf) return 'No PDF is attached';
      if (!f.passages.length) return 'Its passage is in another version of this file: open that version';
      if (this.located[f.id] === null) return 'The quoted passage could not be found in the text of this PDF';
      return 'Opens the PDF at the passage this fact was drawn from. Changes nothing.';
    },
  },
};

/**
 * What a page showing a PDF needs for its facts: load them, give the viewer one passage per fact (the one that covers the
 * statement first), follow ?fact= from a fact's page, and show a fact from the list or from a click on its passage.
 */
export const sourceFactsMixin = {
  data() { return { sourceFacts: [], factsLocated: {}, activeFact: null }; },
  computed: {
    factRows() { return sourceFactRows(this.sourceFacts, this.factsVersionId ?? null); },
    passages() {
      const order = { statement: 0, both: 1, proof: 2, context: 3 };
      return this.factRows.filter((f) => f.passages.length).map((f) => {
        const p = [...f.passages].sort((a, b) => (order[a.covers] ?? 4) - (order[b.covers] ?? 4))[0];
        return { id: f.id, page: p.page, quote: p.quote };
      });
    },
    activeFactRow() { return this.factRows.find((f) => f.id === this.activeFact) || null; },
  },
  methods: {
    async loadSourceFacts(url, id) {
      try {
        const r = await api.get(url);
        if (id === this.id) this.sourceFacts = r.facts;
      } catch (e) { /* the list stays as it was */ }
    },
    // The viewer reports every passage each time it looks, from what it already found when its PDF did not change: the map is
    // replaced, never cleared by the page, which would leave the list without it until the PDF changes.
    onLocated(map) { this.factsLocated = map; },
    showFact(id) {
      this.activeFact = id;
      this.tab = this.pdfTab;
      this.$nextTick(() => this.$refs.pdf?.scrollToPassage(id));
    },
    factStatus(f) { return STATUS[f.status] || STATUS.unchecked; },
  },
};
