// Choosing files by dragging them from the computer, wherever a file is uploaded. A file dropped anywhere else would make the
// browser open it in place of the page, losing what was being typed: the page refuses those drops (main.js).
import { toast } from './store.js';
import { fileSize } from './util.js';
import { hasFiles, pickFiles } from './file-drop-model.js';

export { hasFiles, isPdf, splitUpload, titleFromName } from './file-drop-model.js';

/**
 * A zone that takes files by a drop or a click, and lists those chosen, each with a button that takes it out (nothing is sent
 * before the form is). v-model: one File (or null), or an array of Files with `multiple`.
 */
export const FileDrop = {
  props: { modelValue: [Object, Array], accept: { type: String, default: '' }, multiple: Boolean, what: { type: String, default: 'a file' }, hint: String, disabled: Boolean },
  emits: ['update:modelValue'],
  data() { return { over: false }; },
  computed: {
    chosen() { return this.multiple ? (this.modelValue || []) : (this.modelValue ? [this.modelValue] : []); },
  },
  methods: {
    fileSize,
    enter(ev) { if (!this.disabled && hasFiles(ev)) { ev.dataTransfer.dropEffect = 'copy'; this.over = true; } },
    leave(ev) { if (!ev.currentTarget.contains(ev.relatedTarget)) this.over = false; },
    drop(ev) { this.over = false; if (!this.disabled) this.take(ev.dataTransfer?.files); },
    choose(ev) { this.take(ev.target.files); ev.target.value = ''; },
    /** Adds what is accepted (a single file replaces the one chosen), and says what was left out. */
    take(list) {
      const { files, refused } = pickFiles(list, { accept: this.accept, multiple: this.multiple });
      if (refused.length) toast(files.length || !list?.length ? `Left out: ${refused.map((f) => f.name).join(', ')}. This field takes ${this.what}.` : `This field takes ${this.what}: ${refused.map((f) => f.name).join(', ')} is not one.`, 'error');
      if (!files.length) return;
      if (this.multiple) {
        const known = new Set(this.chosen.map((f) => `${f.name}:${f.size}`));
        this.$emit('update:modelValue', [...this.chosen, ...files.filter((f) => !known.has(`${f.name}:${f.size}`))]);
      } else this.$emit('update:modelValue', files[0]);
    },
    remove(i) { this.$emit('update:modelValue', this.multiple ? this.chosen.filter((_, j) => j !== i) : null); },
  },
  template: `<div class="file-drop" :class="{over, has: chosen.length, disabled}" @dragenter.prevent.stop="enter" @dragover.prevent.stop="enter" @dragleave="leave" @drop.prevent.stop="drop">
    <ul v-if="chosen.length" class="fd-list">
      <li v-for="(f, i) in chosen" :key="f.name + i"><icon :name="/\\.pdf$/i.test(f.name) ? 'pdf' : 'code'" :size="15"/><span class="fd-name" :title="f.name">{{ f.name }}</span><small>{{ fileSize(f.size) }}</small>
        <button type="button" class="icon-btn xs" :disabled="disabled" :title="'Take ' + f.name + ' out of this upload. Nothing has been sent yet.'" :aria-label="'Take ' + f.name + ' out'" @click="remove(i)"><icon name="x" :size="14"/></button></li>
    </ul>
    <label class="fd-zone" :class="{disabled}">
      <input type="file" :accept="accept || null" :multiple="multiple" hidden :disabled="disabled" @change="choose">
      <icon name="upload" :size="18"/>
      <span><b>{{ chosen.length ? (multiple ? 'Add more' : 'Replace it') : 'Drop ' + what + ' here' }}</b> or <u>{{ multiple ? 'choose files' : 'choose ' + (chosen.length ? 'another' : 'one') }}</u><small v-if="hint && !chosen.length">{{ hint }}</small></span>
    </label>
  </div>`,
};
