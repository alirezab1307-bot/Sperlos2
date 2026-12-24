#!/usr/bin/env node
/* =============================================================================
   پشتیبان‌گیری گفت‌وگویی از دفتر (اسپرلوس)
   ─────────────────────────────────────────────────────────────────────────────
   این برنامه فقط سه چیز از شما می‌پرسد و بعد کل اطلاعات دفتر را روی همین
   کامپیوتر ذخیره می‌کند: همه‌ی ملک‌ها، قراردادها، فایل‌های دفتر، تنظیمات،
   حساب همکاران و همه‌ی عکس‌ها.

   طرز اجرا:
     • ویندوز: روی فایل «backup.bat» دوبار کلیک کنید
     • مک: روی «backup-mac.command» دوبار کلیک کنید
     • یا در ترمینال:  node tools/backup-now.js

   پیش‌نیاز: Node.js نسخه ۱۸ یا بالاتر  (https://nodejs.org)
   ============================================================================= */

'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const readline = require('readline');

const DEFAULT_SERVER = 'https://esperlous.alirezab1307.workers.dev';
const ROOT = path.join(__dirname, '..');
const MIGRATE = path.join(__dirname, 'migrate.js');

const C = { g: '\x1b[1;32m', y: '\x1b[1;33m', r: '\x1b[1;31m', c: '\x1b[1;36m', d: '\x1b[2m', x: '\x1b[0m' };
const ok = (s) => console.log(`${C.g}✓${C.x} ${s}`);
const warn = (s) => console.log(`${C.y}!${C.x} ${s}`);
const bad = (s) => console.log(`${C.r}✗ ${s}${C.x}`);
const head = (s) => console.log(`\n${C.c}── ${s} ${'─'.repeat(Math.max(0, 46 - s.length))}${C.x}`);

/* ---------- پرسیدن سؤال (رمز را ستاره‌دار می‌پرسد) ----------
   دو حالت داریم:
     • کاربر واقعی در ترمینال (TTY) → سؤال‌ها تعاملی پرسیده می‌شوند.
     • ورودی از فایل/پایپ می‌آید → همه‌ی خطوط از قبل خوانده و به‌نوبت مصرف می‌شوند
       (اگر برای هر سؤال یک readline جدا بسازیم، خطوط بعدی گم می‌شوند). */
const IS_TTY = !!process.stdin.isTTY;
let pipedLines = null;
if (!IS_TTY) {
  try { pipedLines = fs.readFileSync(0, 'utf8').split(/\r?\n/); } catch (e) { pipedLines = []; }
}
const rl = IS_TTY
  ? readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
  : null;
let muted = false;
if (rl) {
  rl._writeToOutput = function (s) {
    if (!muted) return this.output.write(s);
    return this.output.write(/[\r\n]/.test(s) ? '\n' : '*');
  };
}

function ask(question, { hidden = false, def = '' } = {}) {
  const q = def ? `${question} ${C.d}[${def}]${C.x} ` : `${question} `;
  if (!IS_TTY) {
    process.stdout.write(q);
    const raw = pipedLines.length ? pipedLines.shift() : '';
    const val = String(raw).trim() || def;
    return Promise.resolve(val);
  }
  return new Promise((resolve) => {
    if (hidden) {
      process.stdout.write(q);
      muted = true;
      rl.question('', (a) => { muted = false; resolve((a || '').trim()); });
      return;
    }
    rl.question(q, (a) => resolve(((a || '').trim()) || def));
  });
}

async function tryLogin(server, user, pass) {
  const base = server.replace(/\/+$/, '');
  const res = await fetch(base + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: user, password: pass }),
  });
  let json = null;
  try { json = await res.json(); } catch (e) {}
  return { status: res.status, json };
}

const countOf = (v) => (Array.isArray(v) ? v.length : (v && typeof v === 'object' ? 1 : 0));

(async () => {
  console.log(`\n${C.c}╔══════════════════════════════════════════════════════════╗`);
  console.log(`║        پشتیبان‌گیری از اطلاعات دفتر (اسپرلوس)             ║`);
  console.log(`╚══════════════════════════════════════════════════════════╝${C.x}`);
  console.log('\nاین برنامه اطلاعات دفتر را از پنل زنده برمی‌دارد و روی همین');
  console.log('کامپیوتر ذخیره می‌کند. چیزی پاک نمی‌شود — فقط یک نسخه کپی می‌گیرد.\n');

  /* ۰) بررسی نسخه Node */
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 18) {
    bad(`نسخه‌ی Node.js شما قدیمی است (${process.versions.node}).`);
    console.log('   نسخه ۱۸ یا بالاتر از اینجا نصب کنید: https://nodejs.org/en/download');
    process.exit(1);
  }
  if (!fs.existsSync(MIGRATE)) {
    bad('فایل tools/migrate.js پیدا نشد. مطمئن شوید کل پوشه‌ی پروژه را دارید.');
    process.exit(1);
  }

  /* ۱) آدرس سرور */
  head('۱) آدرس سرور');
  const server = await ask('آدرس سایت (Enter = همان آدرس فعلی):', { def: DEFAULT_SERVER });

  let health = null;
  try {
    const r = await fetch(server.replace(/\/+$/, '') + '/api/health');
    health = await r.json();
  } catch (e) {
    bad('به سرور وصل نشدم.');
    console.log('   • اتصال اینترنت را چک کنید.');
    console.log('   • اگر اینترنت‌تان محدود است، یک بار با فیلترشکن امتحان کنید (فقط همین یک بار لازم است).');
    process.exit(1);
  }
  ok(`ارتباط برقرار شد (وضعیت سرور: ${health.backend === 'mongo' ? 'دیتابیس آنلاین' : health.backend})`);

  /* ۲ و ۳) نام کاربری و رمز مدیر */
  head('۲) ورود مدیر');
  console.log(`${C.d}همان نام‌کاربری و رمزی که هر روز با آن به پنل وارد می‌شوید.${C.x}`);
  console.log(`${C.d}(رمز روی صفحه نمایش داده نمی‌شود — این طبیعی است)${C.x}\n`);

  let user = '', pass = '', logged = false;
  for (let attempt = 1; attempt <= 3 && !logged; attempt++) {
    user = await ask('نام کاربری مدیر:');
    pass = await ask('رمز عبور:', { hidden: true });
    if (!user || !pass) { warn('نام کاربری و رمز را وارد کنید.'); continue; }
    process.stdout.write('   در حال ورود... ');
    let r;
    try { r = await tryLogin(server, user, pass); }
    catch (e) { console.log(''); bad('ارتباط قطع شد. دوباره تلاش کنید.'); continue; }
    if (r.status === 200 && r.json && r.json.token) {
      console.log('');
      ok(`خوش آمدید ${r.json.account && r.json.account.name ? r.json.account.name : user} (${r.json.account ? r.json.account.role : ''})`);
      logged = true;
      if (r.json.account && r.json.account.role !== 'admin') {
        warn('این حساب «مدیر» نیست؛ ممکن است بعضی بخش‌ها در پشتیبان نیاید.');
      }
    } else if (r.status === 401) {
      console.log('');
      warn(`نام کاربری یا رمز درست نیست (تلاش ${attempt} از ۳).`);
      if (attempt === 3) {
        console.log('\n   اگر رمز را به خاطر ندارید یا حساب مدیر ندارید، به سازنده‌ی سایت پیام بدهید و بگویید:');
        console.log('   «یک حساب مدیر با دسترسی کامل در پنل برایم بساز» یا «آدرس MONGODB_URI را بفرست».');
        process.exit(1);
      }
    } else {
      console.log('');
      warn(`پاسخ غیرمنتظره از سرور (کد ${r.status}).`);
    }
  }
  if (!logged) process.exit(1);

  /* ۴) گرفتن پشتیبان */
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
  const outDir = path.join(ROOT, 'backup-' + stamp);

  head('۳) دریافت اطلاعات');
  console.log(`${C.d}ممکن است چند دقیقه طول بکشد (عکس‌ها هم دانلود می‌شوند). صبر کنید...${C.x}\n`);
  try { if (rl) rl.close(); } catch (e) {}
  const res = spawnSync(process.execPath, [
    MIGRATE, 'pull', '--server', server, '--user', user, '--pass', pass, '--out', outDir,
  ], { stdio: 'inherit' });

  if (res.status !== 0 || !fs.existsSync(path.join(outDir, 'manifest.json'))) {
    console.log('');
    bad('پشتیبان‌گیری کامل نشد. متن خطای بالا را برای من بفرستید (بدون رمز).');
    process.exit(1);
  }

  /* ۵) گزارش نهایی */
  const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'manifest.json'), 'utf8'));
  const kvDir = path.join(outDir, 'kv');
  const read = (k) => {
    try { return JSON.parse(fs.readFileSync(path.join(kvDir, k + '.json'), 'utf8')); } catch (e) { return null; }
  };
  const files = read('sl_files');
  const office = read('sl_office_files_v1');
  const rentals = read('sl_contracts_rent');
  const settings = read('sl_settings');
  let accounts = [];
  try { accounts = JSON.parse(fs.readFileSync(path.join(outDir, 'accounts.json'), 'utf8')); } catch (e) {}
  const photoIds = Object.keys(manifest.photos || {});
  const photoBytes = photoIds.reduce((s, id) => s + ((manifest.photos[id] || {}).bytes || 0), 0);

  console.log(`\n${C.g}╔══════════════════════════════════════════════════════════╗`);
  console.log(`║                  ✅ پشتیبان آماده است                     ║`);
  console.log(`╚══════════════════════════════════════════════════════════╝${C.x}`);
  console.log(`
   ملک‌ها:            ${String(countOf(files)).padStart(5)}
   قراردادهای اجاره:  ${String(countOf(rentals)).padStart(5)}
   فایل‌های دفتر:      ${String(countOf(office)).padStart(5)}
   حساب همکاران:      ${String(accounts.length).padStart(5)}   (بدون رمز — رمز بعداً تنظیم می‌شود)
   عکس‌ها:            ${String(photoIds.length).padStart(5)}   (${(photoBytes / 1048576).toFixed(1)} مگابایت)
   تنظیمات:           ${settings ? 'ذخیره شد' : '—'}
`);
  console.log(`   ${C.c}محل ذخیره:${C.x}`);
  console.log(`   ${outDir}\n`);

  /* ۶) یک یادداشت فارسی داخل پوشه‌ی پشتیبان */
  try {
    fs.writeFileSync(path.join(outDir, 'توضیح.txt'),
`این پوشه، پشتیبان اطلاعات دفتر اسپرلوس است.
تاریخ: ${now.toLocaleString('fa-IR')}

محتوای پوشه:
  kv/       → اطلاعات اصلی (ملک‌ها، قراردادها، تنظیمات)
  photos/   → عکس‌ها
  accounts.json → فهرست همکاران (بدون رمز)

⚠️ این پوشه را پاک نکنید و جای مطمئن نگه دارید.
برای انتقال به سرور جدید، همین پوشه کافی است.
`);
  } catch (e) {}

  console.log(`${C.y}قدم بعدی:${C.x}`);
  console.log('   ۱. این پوشه را نگه دارید (به هیچ‌وجه پاک نشود).');
  console.log('   ۲. یک نسخه هم در فلش یا ایمیل/تلگرام خودتان بگذارید.');
  console.log('   ۳. به من خبر بدهید تا سرور مجازی را با هم راه بیندازیم.');
  console.log(`\n${C.d}(هیچ اطلاعاتی از این کامپیوتر بیرون نرفت — همه‌چیز فقط اینجا ذخیره شد.)${C.x}\n`);
  process.exit(0);
})().catch((e) => { bad('خطای غیرمنتظره: ' + e.message); process.exit(1); });
