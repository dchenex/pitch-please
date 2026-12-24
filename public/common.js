export const $ = (id) => document.getElementById(id);

export const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } },
  drop(key) { try { localStorage.removeItem(key); } catch { /* private mode */ } }
};

export async function api(path, { token, body } = {}) {
  let response;
  try {
    response = await fetch(`/api/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body)
    });
  } catch {
    throw Object.assign(new Error("Can't reach the party. Check your Wi-Fi."), { status: 0 });
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error ?? 'Something went wrong. Try again.'), { status: response.status });
  return data;
}

/** Follows a party live. Reconnects by itself, and at once when a sleeping phone wakes. */
export function follow(code, onState, onLost) {
  let source, retry;
  const open = () => {
    clearTimeout(retry);
    source?.close();
    source = new EventSource(`/api/rooms/${code}/events`);
    source.onmessage = (event) => {
      const view = JSON.parse(event.data);
      if (!view.ended) return onState(view);
      source.close();
      onLost();
    };
    source.onerror = async () => {
      if (source.readyState !== EventSource.CLOSED) return;
      const gone = await api(`rooms/${code}`).then(() => false, (error) => error.status === 404);
      if (gone) onLost(); else retry = setTimeout(open, 3000);
    };
  };
  open();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) open(); });
}

/** Builds an element. Text goes in as text, never as markup. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined));
  return node;
}
