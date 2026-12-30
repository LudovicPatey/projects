// Stopping a proof search that runs on another computer (30 December 2026: a member's search kept failing while nobody was at that
// computer). An owner of the project, or the member who runs it, gives a reason; the other computers go on. `run` is the `stop` of a
// row of aiWorkRows: where to send it, whose run it is, and whether its client hears it at once.
import { api } from './api.js';
import { attempt } from './store.js';

export const StopRun = {
  props: { run: Object },
  emits: ['close', 'stopped'],
  data() { return { reason: '', busy: false }; },
  methods: {
    async send() {
      if (this.busy) return;
      this.busy = true;
      const ok = await attempt(() => api.post(this.run.url, { ...this.run.body, reason: this.reason.trim() }), 'The run was asked to stop');
      this.busy = false;
      if (ok) this.$emit('stopped');
    },
  },
  template: `<modal title="Stop this run" @close="$emit('close')">
    <p>This stops the proof search of <b>{{ run.member || 'this member' }}</b> on <b>{{ run.client }}</b> only. {{ run.when }}</p>
    <p class="muted small">Its facts and notes are kept, and other computers go on working on the question. What an AI had not saved yet is lost. {{ run.member || 'The member' }} is told who stopped it, and can start it again.</p>
    <label class="field"><span>Reason (optional), shown to {{ run.member || 'the member' }}</span><textarea v-model="reason" rows="3" maxlength="500" placeholder="For example: every plan fails, update the client first." autofocus></textarea></label>
    <template #footer><button class="btn ghost" title="Close without stopping anything." @click="$emit('close')">Keep it running</button><button class="btn danger" :disabled="busy" :title="explain('run.stop')" @click="send">{{ busy ? 'Stopping…' : 'Stop this run' }}</button></template>
  </modal>`,
};
