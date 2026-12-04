// What the drop zones take from files dragged from the computer. No dependency: tests run it.

/** Whether a drag carries files from the computer (and not text or a link from the page). */
export const hasFiles = (ev) => [...(ev?.dataTransfer?.types || [])].includes('Files');

/** Whether `file` is one of `accept`, written as for the accept attribute of a file input: "application/pdf,.pdf", "image/*", or '' for any. */
export function matchesAccept(file, accept = '') {
  const kinds = String(accept || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!kinds.length) return true;
  const name = String(file?.name || '').toLowerCase(); const type = String(file?.type || '').toLowerCase();
  return kinds.some((k) => (k.startsWith('.') ? name.endsWith(k) : k.endsWith('/*') ? type.startsWith(k.slice(0, -1)) : type === k));
}

export const isPdf = (file) => matchesAccept(file, 'application/pdf,.pdf');

/** The files a zone takes from a drop: those it accepts, only the first when it takes one; the others are refused. */
export function pickFiles(list, { accept = '', multiple = false } = {}) {
  const all = [...(list || [])];
  const ok = all.filter((f) => matchesAccept(f, accept));
  const files = multiple ? ok : ok.slice(0, 1);
  return { files, refused: all.filter((f) => !files.includes(f)) };
}

/**
 * Files dropped on the Files page, for its upload form: the first PDF is the file itself unless one is chosen already; every
 * other file is a LaTeX source (a .tex, a .bib, a figure, a .zip, a PDF figure).
 */
export function splitUpload(list, hasPdf = false) {
  let pdf = null; const sources = [];
  for (const f of list || []) {
    if (!pdf && !hasPdf && isPdf(f)) pdf = f;
    else sources.push(f);
  }
  return { pdf, sources };
}

/** A title to start from, read from the name of a dropped file: "proof_sketch-v2.pdf" gives "proof sketch-v2". */
export const titleFromName = (name) => String(name || '').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[_\s]+/g, ' ').trim();
