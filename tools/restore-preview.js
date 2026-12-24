#!/usr/bin/env node
/* =============================================================================
   نمایش پشتیبان روی کامپیوتر خودت (بدون سرور، بدون اینترنت)
   ─────────────────────────────────────────────────────────────────────────────
   این برنامه پشتیبان گرفته‌شده را روی همین کامپیوتر بالا می‌آورد تا با چشم
   خودت ببینی همه‌ی ۳۰۳ ملک و اطلاعات دفتر سالم هستند.

   هیچ چیزی به اینترنت فرستاده نمی‌شود و پشتیبان اصلی دست‌نخورده می‌ماند.
   بعد از بستن پنجره، همه‌چیز پاک می‌شود.

   طرز اجرا:
     • ویندوز: دوبار کلیک روی «preview-backup.bat»
     • مک/لینوکس: دوبار کلیک روی «preview-backup.command»
     • ترمینال:  node tools/restore-preview.js
   ============================================================================= */

'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const MIGRATE = path.join(__dirname, 'migrate.js');
const SERVER = path.join(ROOT, 'server.js');
const WORK_DIR = path.join(ROOT, '_نمایش-پشتیبان');
const PORT = process.env.PREVIEW_PORT || 3999;

const C = { g: '\x1b[1;32m', y: '\x1b[1;33m', r: '\x1b[1;31m', c: '\x1b[1;36m', d: '\x1b[2m', x: '\x1b[0m' };
const ok = (s) => console.log(`${C.g}✓${C.x} ${s}`);
const warn = (s) => console.log(`${C.y}!${C.x} ${s}`);
const bad = (s) => console.log(`${C.r}✗ ${s}${C.x}`);
const head = (s) => console.log(`\n${C.c}── ${s} ${'─'.repeat(Math.max(0, 44 - s.length))}${C.x}`);

console.log(`\n${C.c}╔══════════════════════════════════════════════════════════╗`);
console.log(`║        نمایش پشتیبان روی همین کامپیوتر (تست سالم بودن)     ║`);
console.log(`╚══════════════════════════════════════════════════════════╝${C.x}`);
console.log('\nاین برنامه پشتیبان را همین‌جا بالا می‌آورد تا ببینی همه‌چیز سالم است.');
console.log('هیچ چیزی به اینترنت فرستاده نمی‌شود و پشتیبان اصلی دست‌نخورده می‌ماند.\n');

/* ---------- ۱) پیدا کردن پوشه‌ی پشتیبان ---------- */
head('۱) پیدا کردن پشتیبان');
const looksLikeBackup = (p) => fs.existsSync(path.join(p, 'kv')) && fs.existsSync(path.join(p, 'manifest.json'));

let backupDir = null;
// الف) اگر پوشه‌ی پشتیبان را روی همین فایل کشیده‌اند (drag & drop) یا مسیر داده‌اند
const argPath = process.argv.slice(2).find((a) => !a.startsWith('-'));
const fromFlag = process.argv.indexOf('--from');
const explicit = argPath || (fromFlag !== -1 ? process.argv[fromFlag + 1] : '');
if (explicit) {
  const p = path.resolve(explicit);
  if (looksLikeBackup(p)) backupDir = p;
  else warn(`پوشه‌ی «${explicit}» شبیه پشتیبان نیست (باید داخلش kv و manifest.json باشد).`);
}

// ب) جست‌وجوی خودکار: کنار پروژه و یک پوشه بالاتر (مثلاً دسکتاپ)
if (!backupDir) {
  const searchRoots = [ROOT, path.dirname(ROOT)];
  for (const root of searchRoots) {
    let entries = [];
    try { entries = fs.readdirSync(root); } catch (e) { continue; }
    for (const name of entries) {
      if (!/^backup/i.test(name)) continue;
      const p = path.join(root, name);
      if (looksLikeBackup(p)) { backupDir = p; break; }
    }
    if (backupDir) break;
  }
}

if (!backupDir) {
  bad('پوشه‌ی پشتیبان پیدا نشد.');
  console.log('   پشتیبان پوشه‌ای است مثل «backup-2026-10-02_1430» که داخلش kv و photos و manifest.json هست.');
  console.log('');
  console.log('   دو راه ساده:');
  console.log('   ۱) آن پوشه را بکش و روی همین فایل «preview-backup.bat» رها کن (Drag & Drop)'); 
  console.log('   ۲) یا آن پوشه را کنار همین پروژه کپی کن و دوباره اجرا کن');
  process.exit(1);
}
ok(`پشتیبان پیدا شد: ${backupDir}`);

/* ---------- ۲) تست سالم بودن فایل‌ها ---------- */
head('۲) بررسی سالم بودن فایل‌ها');
const manifest = JSON.parse(fs.readFileSync(path.join(backupDir, 'manifest.json'), 'utf8'));
const kvFiles = fs.readdirSync(path.join(backupDir, 'kv'));
const readKv = (k) => { try { return JSON.parse(fs.readFileSync(path.join(backupDir, 'kv', k + '.json'), 'utf8')); } catch (e) { return null; } };
const files = readKv('sl_files');
const propCount = Array.isArray(files) ? files.length : 0;
if (!propCount) { bad('فایل ملک‌ها خالی است! پشتیبان ناقص است — به من خبر بده.'); process.exit(1); }
ok(`ملک‌ها: ${propCount} عدد`);
console.log(`   ${C.d}بخش‌های دیگر: ${kvFiles.map((f) => f.replace(/\.json$/, '')).join('، ')}${C.x}`);
const photoCount = Object.keys(manifest.photos || {}).length;
ok(`عکس‌ها: ${photoCount} عدد`);

/* ---------- ۳) آماده‌سازی یک نسخه‌ی تستی ---------- */
head('۳) آماده‌سازی نسخه‌ی تستی');
fs.rmSync(WORK_DIR, { recursive: true, force: true });
const res = spawnSync(process.execPath, [
  MIGRATE, 'push', '--data-dir', WORK_DIR, '--from', backupDir, '--force',
], { stdio: 'inherit' });
if (res.status !== 0) { bad('آماده‌سازی ناموفق بود. متن خطای بالا را بفرست.'); process.exit(1); }
ok('نسخه‌ی تستی آماده شد');

/* ---------- ۴) رمز ورود را تعیین کن ---------- */
const hasRealPasswords = fs.existsSync(path.join(backupDir, 'accounts-full.json'));
let accounts = [];
try { accounts = JSON.parse(fs.readFileSync(path.join(backupDir, 'accounts.json'), 'utf8')); } catch (e) {}
const usernames = accounts.map((a) => a.username);
const admins = accounts.filter((a) => a.role === 'admin').map((a) => a.username);
const agents = accounts.filter((a) => a.role !== 'admin').map((a) => a.username);

/* ---------- ۵) بالا آوردن سرور ---------- */
head('۴) بالا آوردن سایت روی کامپیوتر خودت');
const child = spawn(process.execPath, [SERVER], {
  cwd: ROOT,
  env: { ...process.env, DATA_DIR: WORK_DIR, PORT: String(PORT), HOST: '127.0.0.1', PREVIEW_HINT: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let up = false;
child.stdout.on('data', (b) => { if (String(b).includes('اجرا شد')) up = true; });
child.stderr.on('data', (b) => process.stderr.write(b));

setTimeout(() => {
  const url = `http://localhost:${PORT}`;
  console.log(`\n${C.g}╔══════════════════════════════════════════════════════════╗`);
  console.log(`║              ✅ سایت روی کامپیوتر تو بالا آمد              ║`);
  console.log(`╚══════════════════════════════════════════════════════════╝${C.x}`);
  console.log(`
   ${C.c}سایت مشتری‌ها:${C.x}  ${url}/
   ${C.c}پنل مشاوران:${C.x}   ${url}/panel
`);
  console.log(`   ${C.y}🔑 رمز ورود این نسخه‌ی نمایشی:${C.x}`);
  if (hasRealPasswords) {
    console.log(`     با همان نام‌کاربری و رمز خودت وارد شو (رمزها دست‌نخورده منتقل شده‌اند).`);
  } else {
    console.log(`     ${C.y}رمز همه‌ی حساب‌ها: esp1234${C.x}   ${C.d}(نه رمز اصلی خودت!)${C.x}`);
    console.log(`     ${C.d}چون رمزها به‌صورت رمزنگاری‌شده در دیتابیس‌اند و از سرور قابل خواندن نیستند،${C.x}`);
    console.log(`     ${C.d}این نسخه‌ی موقتی با رمز پیش‌فرض ساخته شده. رمز اصلی تو روی سرور اصلی سالم است.${C.x}`);
  }
  if (usernames.length) {
    console.log(`\n   ${C.c}حساب‌های منتقل‌شده (${usernames.length} حساب):${C.x}`);
    if (admins.length) console.log(`     👤 مدیر:   ${admins.join('، ')}`);
    if (agents.length) console.log(`     👥 مشاوران: ${agents.join('، ')}`);
  }
  console.log(`
   ${C.d}بگرد و مطمئن شو: ملک‌ها، مشتری‌ها، قراردادها همه سر جایشان هستند.${C.x}
   ${C.d}وقتی کارت تمام شد، در همین پنجره Ctrl+C بزن (یا پنجره را ببند).${C.x}
   ${C.d}این نسخه‌ی تستی پاک می‌شود و پشتیبان اصلی دست‌نخورده می‌ماند.${C.x}
`);
  // باز کردن مرورگر
  const opener = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url + '/panel']]
    : process.platform === 'darwin' ? ['open', [url + '/panel']] : ['xdg-open', [url + '/panel']];
  try { spawn(opener[0], opener[1], { stdio: 'ignore', detached: true }).unref(); } catch (e) {}
  if (!up) warn('اگر سایت بالا نیامد، چند ثانیه صبر کن و صفحه را تازه کن.');
  console.log(`   ${C.d}اگر مرورگر خودش باز نشد، این آدرس را دستی بزن: ${url}/panel${C.x}\n`);
}, 2500);

const cleanup = () => {
  try { child.kill(); } catch (e) {}
  setTimeout(() => { try { fs.rmSync(WORK_DIR, { recursive: true, force: true }); } catch (e) {} process.exit(0); }, 300);
};
process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
child.on('exit', (code) => { if (code) bad(`سرور با کد ${code} بسته شد.`); });
