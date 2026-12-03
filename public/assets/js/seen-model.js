// "Seen" under one's own messages, in the live chat and in Mail. No dependency, so that it can be unit tested.
//
// It goes under the last message of one's own, as in most messengers: who of the others has seen it. In a direct chat it reads "Seen"
// or "Sent"; in a group it names who saw it, and the full list opens on demand.

const SHOWN = 2; // names written out in the line; the others are counted, and listed in the overlay

/** The last of one's own messages, not removed: where "Seen" goes. */
export function lastOwn(messages, isMine) {
  for (let i = messages.length - 1; i >= 0; i--) if (isMine(messages[i]) && !messages[i].deleted) return messages[i];
  return null;
}

/**
 * Who of `readers` has seen `message`. In the live chat a reader saw every message up to `last_read_id`; in Mail, every message up to
 * the last one they fetched (`seen_message_id`). A Mail read recorded before that has only its time (`seen_at`): it covers the messages
 * written strictly before, since one written in the same second may have come after the read (audit of 3 December).
 * @returns {string[]} their names, in the order given
 */
export function seenBy(message, readers) {
  if (!message) return [];
  const saw = (r) => (r.last_read_id !== undefined ? r.last_read_id >= message.id
    : r.seen_message_id != null ? r.seen_message_id >= message.id : !!r.seen_at && r.seen_at > message.created_at);
  return readers.filter(saw).map((r) => r.name);
}

/**
 * The line under one's last message, and the list of the overlay.
 * @param {string[]} names who saw it
 * @param {number} audience how many others could see it
 * @param {boolean} direct a conversation with one other person
 * @returns {{text: string, title: string, names: string[], all: boolean}}
 */
export function seenLine(names, audience, direct) {
  if (direct) return { text: names.length ? 'Seen' : 'Sent', title: names.length ? `${names[0]} has seen it` : 'Not seen yet', names, all: names.length > 0 };
  if (!names.length) return { text: 'Sent', title: 'Nobody has seen it yet', names, all: false };
  const all = audience > 0 && names.length >= audience;
  const shown = names.slice(0, SHOWN).join(', ');
  const text = all ? (audience === 1 ? `Seen by ${names[0]}` : 'Seen by everyone') : names.length <= SHOWN ? `Seen by ${shown}` : `Seen by ${shown} and ${names.length - SHOWN} more`;
  return { text, title: `Seen by ${names.join(', ')}`, names, all };
}
