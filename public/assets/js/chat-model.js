// The live chat's logic, with no dependency, so that it can be unit tested (chat.js draws it).

/** Consecutive messages of one author within five minutes form one group, with the name and time shown once. */
export function groupMessages(list) {
  const out = [];
  for (const m of list) {
    const last = out[out.length - 1];
    const t = Date.parse(m.created_at.replace(' ', 'T') + 'Z');
    if (last && last.author.id === m.author.id && t - last.end < 5 * 60000) { last.items.push(m); last.end = t; } else out.push({ key: m.id, author: m.author, mine: m.mine, ai: m.author.kind === 'agent', model: m.ai_model, at: m.created_at, end: t, items: [m] });
  }
  return out;
}

/** "14:05" today, "Mon 14:05" this week, else the date. */
export function chatTime(at, now = Date.now()) {
  const d = new Date(String(at).replace(' ', 'T') + 'Z');
  const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (new Date(now).toDateString() === d.toDateString()) return hm;
  if (now - d < 6 * 86400000) return d.toLocaleDateString([], { weekday: 'short' }) + ' ' + hm;
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

/** How many of the last messages "To Mail" can copy: the form offers these, and starts on one of them. */
export const COPY_COUNTS = [10, 30, 100, 200];

/** The form of "To Mail" as it opens. Its count is always one the dropdown offers, so that it never shows empty. */
export function copyDefaults(direct, title) {
  return { subject: direct ? `Chat with ${title}` : 'From the project chat', count: 30 };
}
