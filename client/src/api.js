// Thin fetch wrapper. "Login" is just the chosen user id, sent as a header.
// The server looks the user up and decides the role; the client is never trusted.
let currentUserId = localStorage.getItem('userId') || '';

export function setCurrentUser(id) {
  currentUserId = id || '';
  if (id) localStorage.setItem('userId', id);
  else localStorage.removeItem('userId');
}

export function getStoredUserId() {
  return currentUserId;
}

export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-user-id': currentUserId },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('Cannot reach the server. Is it running?');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Request failed (${res.status})`);
    err.code = data?.error?.code;
    err.status = res.status;
    throw err;
  }
  return data;
}

export const fmtTime = (iso) =>
  new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

export function fmtCountdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
