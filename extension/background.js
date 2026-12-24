const BASE = 'https://amlaksperlos.ir';
chrome.runtime.onMessage.addListener((msg, _s, reply) => {
  (async () => {
    const { token } = await chrome.storage.local.get('token');
    const login = msg.type === 'login';
    const r = await fetch(BASE + (login ? '/api/login' : '/api/divar/ads'), { method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token && !login ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify(msg.data) });
    const j = await r.json();
    if (login && j.token) await chrome.storage.local.set({ token: j.token });
    reply({ ok: r.ok, ...j, token: undefined });
  })().catch(e => reply({ ok: false, error: e.message }));
  return true;
});
