// Thin JSON API client (relative URLs so the app also works in a sub-directory).
let csrf = '';
const pending = new Map();
export function setCsrf(t) { pending.clear(); csrf = t; }

// Only overlap identical reads. A write can change any view, including reads
// started while that write was in progress. Never retain a completed response.
function get(url) {
  let entry = pending.get(url);
  if (!entry) {
    entry = { shared: false, promise: request('GET', url).finally(() => {
      if (pending.get(url) === entry) pending.delete(url);
    }) };
    pending.set(url, entry);
  } else entry.shared = true;
  return entry.promise.then(data => entry.shared ? structuredClone(data) : data);
}

async function change(send) {
  pending.clear();
  try { return await send(); } finally { pending.clear(); }
}

async function request(method, url, body) {
  const opts = { method, headers: { Accept: 'application/json' }, credentials: 'same-origin' };
  if (method !== 'GET') opts.headers['X-CSRF-Token'] = csrf;
  if (body !== undefined) {
    if (body instanceof FormData) opts.body = body;
    else { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  }
  const res = await fetch(url, opts);
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

/** Multipart upload with progress callback (0..1). */
function upload(url, formData, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader('X-CSRF-Token', csrf);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
    xhr.onload = () => {
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch { /* empty */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new Error(data?.error || (xhr.status === 413 ? 'File too large for the server.' : `Upload failed (${xhr.status})`)));
    };
    xhr.onerror = () => reject(new Error('Network error during upload'));
    xhr.send(formData);
  });
}

/**
 * A GET that sends back the ETag of the previous answer. Returns {changed: false} when the server answers 304,
 * so that a poll costs neither the server's work nor the transfer when nothing changed.
 */
export async function getIfChanged(url, etag) {
  const headers = { Accept: 'application/json' };
  if (etag) headers['If-None-Match'] = etag;
  const res = await fetch(url, { headers, credentials: 'same-origin', cache: 'no-store' });
  if (res.status === 304) return { changed: false, etag };
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) { const err = new Error(data?.error || `Request failed (${res.status})`); err.status = res.status; throw err; }
  return { changed: true, etag: res.headers.get('ETag'), data };
}

/** The compact facts list arrives as columns, with repeated values sent once in `values` and given by their index: one object per fact again. */
export function expandFacts(data) {
  if (!data?.columns) return data?.facts || [];
  const values = data.columns.map((c) => data.values?.[c]);
  return data.rows.map((row) => Object.fromEntries(data.columns.map((c, i) => [c, values[i] ? values[i][row[i]] : row[i]])));
}

export const api = {
  get,
  post: (u, b) => change(() => request('POST', u, b ?? {})),
  patch: (u, b) => change(() => request('PATCH', u, b ?? {})),
  del: (u) => change(() => request('DELETE', u)),
  upload: (...args) => change(() => upload(...args)),
};
