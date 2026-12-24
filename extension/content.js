const box = document.createElement('div');
box.dir = 'rtl';
box.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:99999;background:#fff;color:#000;border:2px solid #0d1a2c;border-radius:12px;padding:8px;font:13px Tahoma';
box.innerHTML = '<select id="d"><option value="sale">فروش</option><option value="rent">رهن و اجاره</option></select> <select id="t"><option value="apartment">آپارتمان</option><option value="villa">ویلایی</option><option value="office">اداری/تجاری</option><option value="presale">پیش‌فروش</option><option value="garden">باغ و زمین</option></select> <input id="ph" placeholder="شماره (اگر نمایش داده شده)"> <button id="go">ثبت در پنل</button><div id="msg"></div>';
document.body.append(box);
const q = s => box.querySelector(s);
let last = '';
setInterval(() => { // دیوار بدون بارگذاری مجدد صفحه عوض می‌شود
  box.hidden = !location.pathname.startsWith('/v/');
  if (box.hidden) return;
  const page = document.querySelector('h1')?.textContent || '';
  if (last !== location.pathname && page) {
    last = location.pathname; q('#ph').value = ''; q('#msg').textContent = '';
    q('#d').value = /اجاره|رهن|ودیعه/.test(page) ? 'rent' : 'sale';
    q('#t').value = /ویلا/.test(page) ? 'villa' : /اداری|تجاری|مغازه|دفتر/.test(page) ? 'office' : /زمین|باغ/.test(page) ? 'garden' : 'apartment';
  }
  const tel = document.querySelector('a[href^="tel:"]'); // فقط شماره‌ای که خود کاربر نمایش داده
  if (tel && !q('#ph').value) q('#ph').value = tel.getAttribute('href').slice(4);
}, 1000);
q('#go').onclick = () => {
  const main = document.querySelector('article') || document.querySelector('main') || document.body;
  const fields = parseAd(document.querySelector('h1')?.textContent.trim() || '', main.innerText);
  chrome.runtime.sendMessage({ type: 'save', data: { url: location.href, dealType: q('#d').value, propType: q('#t').value, phone: q('#ph').value, fields } },
    r => { q('#msg').textContent = !r.ok ? 'خطا: ' + r.error : r.duplicate ? 'قبلاً ثبت شده — ' + r.agentName : 'ثبت شد برای ' + r.agentName; });
};
