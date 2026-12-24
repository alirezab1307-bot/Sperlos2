b.onclick = () => chrome.runtime.sendMessage({ type: 'login', data: { username: u.value, password: p.value } },
  r => { m.textContent = r.ok ? 'وارد شدید' : 'ورود ناموفق: ' + r.error; });
