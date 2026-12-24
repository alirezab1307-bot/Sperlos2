/* خواندن مشخصات از متنِ صفحه‌ای که کاربر باز کرده است */
function parseAd(title, text) {
  const latin = s => s.replace(/[۰-۹]/g, d => d.charCodeAt(0) - 1776).replace(/[٠-٩]/g, d => d.charCodeAt(0) - 1632);
  const lines = latin(text).replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/هٔ/g, 'ه').split(/[\n\t]+/).map(s => s.trim()).filter(Boolean);
  const num = s => Number((s || '').replace(/[^\d]/g, '')) || 0;
  const after = re => { const i = lines.findIndex(l => re.test(l)); return i < 0 ? '' : lines[i + 1] || ''; };
  const f = { title };
  const h = lines.findIndex((l, i) => l === 'متراژ' && lines[i + 1] === 'ساخت'); // جدول: متراژ | ساخت | اتاق
  if (h >= 0) Object.assign(f, { area: num(lines[h + 3]), yearBuilt: num(lines[h + 4]), bedrooms: num(lines[h + 5]) });
  else Object.assign(f, { area: num(after(/^متراژ$/)), yearBuilt: num(after(/^ساخت$/)), bedrooms: num(after(/^اتاق$/)) });
  f.totalArea = num(after(/^متراژ زمین$/));
  f.totalPrice = num(after(/^قیمت کل$/)); f.rahnPrice = num(after(/^ودیعه$/)); f.ejarePrice = num(after(/^اجاره( ماهانه)?$/));
  const floor = after(/^طبقه$/).match(/(\d+)(?:\s*از\s*(\d+))?/);
  if (floor) Object.assign(f, { floor: Number(floor[1]), totalFloors: Number(floor[2]) || 0 });
  const start = lines.indexOf('توضیحات');
  const head = start < 0 ? lines : lines.slice(0, start); // امکانات فقط از بالای توضیحات
  for (const [key, word] of [['elevator', 'آسانسور'], ['parking', 'پارکینگ'], ['storage', 'انباری'], ['balcony', 'بالکن']]) {
    const l = head.find(x => x === word || x === word + ' ندارد' || x === word + ' دارد');
    if (l) f[key] = l.endsWith('ندارد') ? 'ندارد' : 'دارد';
  }
  if (start >= 0) {
    const rest = lines.slice(start + 1), end = rest.findIndex(l => /^(بازخورد|گزارش|یادداشت|آگهی‌های مشابه)/.test(l));
    f.description = rest.slice(0, end < 0 ? 40 : end).join('\n');
  }
  Object.keys(f).forEach(k => { if (!f[k]) delete f[k]; });
  return f;
}
if (typeof module !== 'undefined') module.exports = parseAd;
