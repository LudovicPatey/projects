// The live chat of a project (src/Controllers/ChatController.php): a button at the bottom right of every project page, opening a panel
// with the room of the whole project and a direct chat with each member. New messages arrive within a few seconds while it is open.
import { api } from './api.js';
import { store, attempt, toast, link, isOnline } from './store.js';
import { groupMessages, chatTime } from './chat-model.js';

const POLL_MS = 3000;

export const ChatDock = {
  data() {
    return { open: false, screen: 'rooms', room: 'project', rooms: [], messages: [], more: false, since: '', text: '', sending: false, aiPending: 0, timer: null,
      copying: false, copy: { subject: '', count: 30 }, highlight: null, lastSent: false };
  },
  computed: {
    store() { return store; },
    unread() { return store.counters.chat || 0; },
    current() { return this.rooms.find((r) => r.room === this.room) || { room: this.room, kind: this.room === 'project' ? 'project' : 'direct', title: this.room === 'project' ? 'Whole project' : 'Direct chat' }; },
    groups() { return groupMessages(this.messages); },
    direct() { return this.current.kind === 'direct'; },
    other() { return this.direct ? store.project?.members.find((m) => m.id === this.current.user_id) : null; },
    onlineNow() { return (store.project?.members || []).filter(isOnline).length; },
    lastId() { const live = this.messages; return live.length ? live[live.length - 1].id : 0; },
  },
  watch: {
    // A link to a chat or one of its messages opens it: "?chat=project&msg=12".
    'store.route.query': { immediate: true, handler(q) { if (q?.chat) this.show(String(q.chat), q.msg ? +q.msg : null); } },
    'store.project.id'() { this.close(); this.rooms = []; },
  },
  beforeUnmount() { clearInterval(this.timer); document.removeEventListener('visibilitychange', this.onVisible); },
  mounted() { document.addEventListener('visibilitychange', this.onVisible); },
  methods: {
    link, chatTime, isOnline,
    onVisible() { if (this.open && !document.hidden) this.poll(); },
    toggle() { if (this.open) this.close(); else { this.open = true; this.screen = 'rooms'; this.loadRooms(); this.start(); } },
    close() { this.open = false; this.copying = false; clearInterval(this.timer); this.timer = null; },
    start() { clearInterval(this.timer); this.timer = setInterval(() => { if (!document.hidden) this.poll(); }, POLL_MS); },
    async loadRooms() { const r = await attempt(() => api.get(`api/projects/${store.project.id}/chat?room=project`)); if (r) { this.rooms = r.rooms; this.aiPending = r.ai_pending; } },
    async show(room, msg = null) {
      this.open = true; this.screen = 'room'; this.room = room; this.messages = []; this.copying = false; this.highlight = msg;
      const r = await attempt(() => api.get(`api/projects/${store.project.id}/chat?room=${encodeURIComponent(room)}&read=1`));
      if (!r) { this.screen = 'rooms'; return; }
      Object.assign(this, { messages: r.messages, more: r.more, rooms: r.rooms, since: r.now, aiPending: r.ai_pending });
      this.start(); this.unreadDown(); this.$nextTick(() => this.scrollEnd(msg));
    },
    async older() {
      const first = this.messages[0]; if (!first) return;
      const box = this.$refs.list; const h = box?.scrollHeight || 0;
      const r = await attempt(() => api.get(`api/projects/${store.project.id}/chat?room=${encodeURIComponent(this.room)}&before=${first.id}`));
      if (!r) return;
      this.messages = [...r.messages, ...this.messages]; this.more = r.more;
      this.$nextTick(() => { if (box) box.scrollTop = box.scrollHeight - h; });
    },
    async poll() {
      if (!this.open || !store.project) return;
      if (this.screen !== 'room') return this.loadRooms();
      try {
        const r = await api.get(`api/projects/${store.project.id}/chat?room=${encodeURIComponent(this.room)}&after=${this.lastId}&since=${encodeURIComponent(this.since)}&read=1`);
        if (r.room !== this.room) return;
        const box = this.$refs.list; const atEnd = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 60;
        const known = new Set(this.messages.map((m) => m.id));
        const fresh = r.messages.filter((m) => !known.has(m.id));
        const gone = new Map(r.changed.map((m) => [m.id, m]));
        if (gone.size) this.messages = this.messages.map((m) => gone.get(m.id) || m);
        if (fresh.length) { this.messages = [...this.messages, ...fresh]; if (atEnd) this.$nextTick(() => this.scrollEnd()); }
        this.rooms = r.rooms; this.since = r.now; this.aiPending = r.ai_pending; this.unreadDown();
      } catch { /* a missed poll is retried in a few seconds */ }
    },
    unreadDown() { store.counters.chat = this.rooms.reduce((n, r) => n + (r.room === this.room ? 0 : r.unread), 0); },
    scrollEnd(msg = null) {
      const box = this.$refs.list; if (!box) return;
      const el = msg && box.querySelector(`[data-msg="${msg}"]`);
      if (el) el.scrollIntoView({ block: 'center' }); else box.scrollTop = box.scrollHeight;
    },
    async send() {
      const text = this.text.trim(); if (!text || this.sending) return;
      this.sending = true;
      const r = await attempt(() => api.post(`api/projects/${store.project.id}/chat`, { room: this.room, text }));
      this.sending = false;
      if (!r) return;
      this.text = ''; this.$nextTick(() => this.grow());
      if (!this.messages.some((m) => m.id === r.message.id)) this.messages = [...this.messages, r.message];
      if (r.ai) { this.aiPending += 1; toast('Asked the AI: the next AI client of a member answers here, usually within minutes'); }
      this.$nextTick(() => this.scrollEnd());
    },
    key(e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.send(); } },
    grow() { const t = this.$refs.input; if (!t) return; t.style.height = 'auto'; t.style.height = Math.min(140, t.scrollHeight) + 'px'; },
    async remove(m) {
      if (!confirm('Remove this message? It shows as removed for everyone in this chat. A copy already made in Mail is not changed.')) return;
      if (await attempt(() => api.del(`api/chat/${m.id}`), 'Message removed')) this.messages = this.messages.map((x) => (x.id === m.id ? { ...x, deleted: true, body_html: '' } : x));
    },
    startCopy() { this.copying = true; this.copy = { subject: this.direct ? `Chat with ${this.current.title}` : 'From the project chat', count: 30 }; },
    async doCopy() {
      const r = await attempt(() => api.post(`api/projects/${store.project.id}/chat/to-conversation`, { room: this.room, subject: this.copy.subject, count: +this.copy.count }));
      if (!r) return;
      this.copying = false;
      toast(`Copied ${r.copied} message${r.copied === 1 ? '' : 's'} to Mail`);
      location.hash = link('conversations', r.conversation_id);
    },
  },
  template: `<div class="chat-dock" :class="{open}">
    <section v-if="open" class="chat-panel" role="dialog" aria-label="Live chat">
      <header class="chat-head">
        <button v-if="screen === 'room'" class="btn ghost xs icon-only" title="All chats" aria-label="All chats" @click="screen = 'rooms'; loadRooms()"><icon name="chevron-left" :size="16"/></button>
        <template v-if="screen === 'room'">
          <avatar v-if="direct" :name="current.title" :id="current.user_id" :size="28" :online="current.online"/>
          <span v-else class="chat-room-icon"><icon name="users" :size="15"/></span>
          <div class="chat-title"><b>{{ current.title }}</b><small>{{ direct ? (current.online ? 'Online now · only the two of you' : 'Only the two of you see this chat') : 'Every member of the project · ' + onlineNow + ' online' }}</small></div>
          <button class="btn ghost xs" :title="'Copy the last messages of this chat to Mail, as a new conversation' + (direct ? ' between the two of you' : ' of the whole project') + '. The chat is not changed.'" @click="copying ? copying = false : startCopy()"><icon name="mail" :size="13"/> To Mail</button>
        </template>
        <div v-else class="chat-title"><b>Live chat</b><small>{{ store.project.title }}</small></div>
        <button class="btn ghost xs icon-only" title="Close the chat: messages keep arriving, and the button counts them" aria-label="Close the chat" @click="close"><icon name="x" :size="16"/></button>
      </header>

      <form v-if="copying && screen === 'room'" class="chat-copy" @submit.prevent="doCopy">
        <p class="muted small">A new Mail conversation {{ direct ? 'between the two of you' : 'of the whole project' }}, with each message under its author and time. AIs may then read it and extract facts from it. The chat is not changed.</p>
        <label class="field"><span>Subject</span><input v-model="copy.subject" required maxlength="255"></label>
        <label class="field"><span>Messages</span><select v-model="copy.count"><option :value="10">The last 10</option><option :value="30">The last 30</option><option :value="100">The last 100</option><option :value="200">The last 200</option></select></label>
        <div class="row-end"><button type="button" class="btn sm" @click="copying = false">Cancel</button><button class="btn sm primary">Copy to Mail</button></div>
      </form>

      <div v-if="screen === 'rooms'" class="chat-rooms">
        <button v-for="r in rooms" :key="r.room" class="chat-room" @click="show(r.room)">
          <avatar v-if="r.kind === 'direct'" :name="r.title" :id="r.user_id" :size="34" :online="r.online"/>
          <span v-else class="chat-room-icon lg"><icon name="users" :size="17"/></span>
          <span class="chat-room-main"><b>{{ r.title }}</b><small>{{ r.kind === 'project' ? 'Every member · @AI answers here' : r.online ? 'Online now' : r.last_at ? 'Last message ' + chatTime(r.last_at) : 'No message yet' }}</small></span>
          <b v-if="r.unread" class="chat-badge" :title="r.unread + ' unread'">{{ r.unread > 99 ? '99+' : r.unread }}</b>
        </button>
        <p v-if="rooms.length === 1" class="chat-empty">Nobody else in this project yet: direct chats appear here when members join.</p>
      </div>

      <template v-else>
        <div ref="list" class="chat-list" aria-live="polite">
          <button v-if="more" class="btn ghost xs chat-older" @click="older">Earlier messages</button>
          <p v-if="!messages.length" class="chat-empty">{{ direct ? 'Start a direct chat: only the two of you see it, and no AI reads it.' : 'Say hello to the project. Write @AI to ask the next AI client of a member; its answer appears here.' }}</p>
          <div v-for="g in groups" :key="g.key" class="chat-group" :class="{mine: g.mine, ai: g.ai}">
            <avatar v-if="!g.mine" :name="g.author.name" :id="g.author.id" :kind="g.author.kind" :size="26"/>
            <div class="chat-col">
              <div class="chat-meta"><b v-if="!g.mine">{{ g.author.name }}</b><span v-if="g.ai" class="tag" :title="'Answer to @AI, written by ' + (g.model || 'an AI model')">{{ g.model || 'AI' }}</span><time :title="g.at + ' UTC'">{{ chatTime(g.at) }}</time></div>
              <div v-for="m in g.items" :key="m.id" class="chat-bubble" :class="{gone: m.deleted, hl: m.id === highlight}" :data-msg="m.id">
                <i v-if="m.deleted">Message removed</i><rich-content v-else :html="m.body_html"/>
                <button v-if="m.mine && !m.deleted" class="chat-del" title="Remove this message for everyone in this chat" aria-label="Remove this message" @click="remove(m)"><icon name="x" :size="11"/></button>
              </div>
            </div>
          </div>
          <p v-if="aiPending && !direct" class="chat-ai-wait"><icon name="sparkles" :size="12"/> {{ aiPending === 1 ? 'An answer to @AI is on its way' : aiPending + ' answers to @AI are on their way' }}: the next AI client of a member writes it here.</p>
        </div>
        <form class="chat-compose" @submit.prevent="send">
          <textarea ref="input" v-model="text" rows="1" maxlength="4000" :placeholder="direct ? 'Message ' + current.title : 'Message everyone · @AI to ask an AI'" aria-label="Message" @keydown="key" @input="grow"></textarea>
          <button class="btn primary icon-only" :disabled="!text.trim() || sending" title="Send (Enter). Shift+Enter starts a new line." aria-label="Send"><icon name="send" :size="15"/></button>
        </form>
      </template>
    </section>
    <button class="chat-fab" :class="{on: open}" :title="open ? 'Close the chat' : 'Live chat with the members of this project' + (unread ? ': ' + unread + ' unread' : '')" :aria-label="open ? 'Close the chat' : 'Open the live chat'" :aria-expanded="open" @click="toggle">
      <icon :name="open ? 'x' : 'chat'" :size="21"/><b v-if="unread && !open" class="chat-badge">{{ unread > 99 ? '99+' : unread }}</b></button>
  </div>`,
};
