// The searchable bibliography picker: one field to choose an entry among many, by an author's name, words of the title, the year or
// the key, with the keyboard or the mouse. It looks and behaves like the fact picker; its logic is in bib-picker-model.js, tested.
import { searchEntries, entriesLine, entryLine, firstAuthor } from './bib-picker-model.js';
import { moveActive, placeList } from './fact-picker-model.js';

let uid = 0;

/**
 * Emits `pick` with the chosen entry's id. `entries` are those to choose from, `suggested` the ids to offer first, `exclude` those
 * that cannot be chosen. `effect` says what choosing changes, under the field.
 */
export const BibPicker = {
  props: {
    entries: { type: Array, default: () => [] }, suggested: { type: Array, default: () => [] }, exclude: { type: Array, default: () => [] },
    label: { type: String, default: 'Bibliography entry' }, placeholder: { type: String, default: 'Search by author, title, year or key' }, effect: String, sm: Boolean,
  },
  emits: ['pick'],
  data() { return { id: 'bp' + ++uid, query: '', open: false, active: -1, pos: {} }; },
  computed: {
    result() { return searchEntries(this.entries, this.query, { suggested: this.suggested, exclude: this.exclude }); },
    rows() { return this.result.items; },
    count() { return entriesLine(this.result, this.query); },
  },
  watch: { query(q) { this.active = this.rows.length && q.trim() ? 0 : -1; } },
  mounted() {
    this.place = () => { if (this.open) this.measure(); };
    window.addEventListener('scroll', this.place, true);
    window.addEventListener('resize', this.place);
  },
  unmounted() { window.removeEventListener('scroll', this.place, true); window.removeEventListener('resize', this.place); },
  methods: {
    entryLine, firstAuthor,
    measure() {
      const box = this.$refs.input?.getBoundingClientRect();
      if (!box) return;
      const main = (this.$el.closest('.modal') || document.querySelector('.main'))?.getBoundingClientRect();
      const p = placeList(box, { width: document.documentElement.clientWidth, height: window.innerHeight }, main ? { area: { left: main.left, right: main.right } } : {});
      this.pos = { left: p.left + 'px', width: p.width + 'px', maxHeight: p.maxHeight + 'px', ...(p.top !== undefined ? { top: p.top + 'px' } : { bottom: p.bottom + 'px' }) };
    },
    show() { if (this.open) return; this.open = true; this.measure(); },
    hide() { this.open = false; this.active = -1; },
    pick(e) { this.$emit('pick', e.id); this.query = ''; this.hide(); this.$refs.input?.blur(); },
    blur(ev) { if (!this.$el.contains(ev.relatedTarget)) this.hide(); },
    suggestedOne(e) { return this.suggested.includes(e.id); },
    key(ev) {
      if (['ArrowDown', 'ArrowUp'].includes(ev.key) || (this.open && ['Home', 'End'].includes(ev.key) && this.rows.length)) {
        ev.preventDefault(); this.show();
        this.active = moveActive(this.active, ev.key, this.rows.length);
        this.$nextTick(() => document.getElementById(this.id + '-' + this.active)?.scrollIntoView({ block: 'nearest' }));
      } else if (ev.key === 'Enter') {
        if (!this.open) return;
        ev.preventDefault();
        const row = this.rows[this.active] || (this.rows.length === 1 ? this.rows[0] : null);
        if (row) this.pick(row);
      } else if (ev.key === 'Escape' && this.open) { ev.stopPropagation(); this.hide(); }
    },
  },
  template: `<div class="fact-picker bib-picker" :class="{sm, open}">
    <div class="fp-search"><icon name="search" :size="14" class="fp-icon"/>
      <input ref="input" v-model="query" type="search" role="combobox" autocomplete="off" spellcheck="false" :placeholder="placeholder" :aria-label="label"
        :aria-expanded="open" :aria-controls="id + '-list'" :aria-activedescendant="active >= 0 ? id + '-' + active : null" aria-autocomplete="list"
        @focus="show" @click="show" @input="show" @keydown="key" @blur="blur"></div>
    <small v-if="effect" class="fp-effect">{{ effect }}</small>
    <div v-if="open" class="fp-pop" :style="pos" @mousedown.prevent>
      <ul :id="id + '-list'" class="fp-list" role="listbox" :aria-label="label">
        <li v-for="(e, i) in rows" :id="id + '-' + i" :key="e.id" role="option" class="fp-opt" :class="{active: i === active}" :aria-selected="i === active" @mousemove="active = i" @click="pick(e)">
          <span class="fp-title"><math-text :text="e.title"/></span>
          <span class="fp-meta"><span>{{ e.authors }}</span><span v-if="e.year">{{ e.year }}</span><span v-if="!e.has_pdf">no PDF yet</span><span v-if="suggestedOne(e)" class="fp-state t-info">suggested</span></span>
        </li>
      </ul>
      <p class="fp-count" role="status">{{ count }}<span v-if="rows.length" class="fp-keys"> ↑↓ to move, Enter to choose, Esc to close.</span></p>
    </div>
  </div>`,
};
