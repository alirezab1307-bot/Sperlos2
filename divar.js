'use strict';
/* فایل‌های دیوار: ثبت، تقسیم بین مشاوران، پیگیری و پیامک */
const crypto = require('crypto');
const ADS = 'sl_divar_ads_v1', CFG = 'sl_divar_config_v1';
const DEALS = ['sale','rent'], TYPES = ['apartment','villa','office','presale','garden'];
const FIELDS = ['title','neighborhood','address','area','totalArea','buildingArea','yearBuilt','bedrooms','floor','totalFloors',
  'elevator','parking','storage','balcony','totalPrice','rahnPrice','ejarePrice','description'];
let queue = Promise.resolve(); // درخواست‌های هم‌زمان پشت سر هم اجرا می‌شوند
const locked = fn => { const r = queue.then(fn); queue = r.catch(() => {}); return r; };

async function sendSms(phone, message) {
  const { KAVENEGAR_API_KEY: key, SMS_SENDER: sender } = process.env;
  if (!key) return 'not_configured';
  try {
    const r = await fetch(`https://api.kavenegar.com/v1/${key}/sms/send.json`, { method: 'POST',
      body: new URLSearchParams(Object.assign({ receptor: phone, message }, sender ? { sender } : {})),
      signal: AbortSignal.timeout(10000) });
    return r.ok ? 'sent' : 'failed';
  } catch (e) { return 'failed'; }
}

module.exports = async function divar(req, res, pathname, c) {
  const { authed, sendJson, readBody, storeGet, storeSet, getAccounts, normalizeIranMobile } = c;
  const me = authed.acc, admin = me.role === 'admin';
  const body = req.method === 'GET' ? {} : await readBody(req);
  const send = (s, o) => sendJson(res, s, o);
  return locked(async () => {
    const ads = (await storeGet(ADS)) || [];
    const cfg = Object.assign({ rules: {}, blocked: [], optOut: [], smsEnabled: false,
      smsText: 'سلام، از املاک اسپرلوس درباره آگهی شما پیام می‌دهیم. لغو۱۱', next: 0 }, await storeGet(CFG));
    const agents = getAccounts().filter(a => a.role === 'agent').map(a => ({ id: a.id, name: a.name }));
    const now = new Date().toISOString();

    if (pathname === '/api/divar/ads' && req.method === 'GET') {
      const mine = admin ? ads : (cfg.blocked.includes(me.id) ? [] : ads.filter(a => a.agentId === me.id));
      return send(200, Object.assign({ admin, ads: mine }, admin ? { agents, config: cfg } : {}));
    }
    if (pathname === '/api/divar/ads' && req.method === 'POST') {
      if (!admin && cfg.blocked.includes(me.id)) return send(403, { error: 'blocked' });
      let url; try { url = new URL(body.url); } catch (e) { return send(400, { error: 'bad_url' }); }
      if (url.protocol !== 'https:' || url.hostname !== 'divar.ir' || !url.pathname.startsWith('/v/')) return send(400, { error: 'bad_url' });
      if (!DEALS.includes(body.dealType) || !TYPES.includes(body.propType)) return send(400, { error: 'bad_type' });
      const divarId = url.pathname.split('/').filter(Boolean).pop();
      let ad = ads.find(a => a.divarId === divarId);
      const phone = normalizeIranMobile(body.phone);
      if (ad && (ad.ownerPhone || !phone)) return send(200, { duplicate: true, agentName: ad.agentName });
      if (ad && !admin && ad.agentId !== me.id) return send(200, { duplicate: true, agentName: ad.agentName });
      if (!ad) {
        const rule = cfg.rules[body.dealType + ':' + body.propType] || [];
        const pool = agents.filter(a => !cfg.blocked.includes(a.id) && (!rule.length || rule.includes(a.id)));
        const agent = pool.length ? pool[cfg.next++ % pool.length] : null; // نوبتی
        ad = { id: 'divar_' + crypto.randomBytes(8).toString('hex'), divarId, url: url.origin + url.pathname, source: 'divar',
          dealType: body.dealType, propType: body.propType, ownerName: 'آگهی‌دهنده دیوار', ownerPhone: '',
          agentId: agent ? agent.id : '', agentName: agent ? agent.name : 'تقسیم‌نشده', status: 'active', hideFromSite: true,
          followed: false, sms: '', locationSchemaVersion: 13, createdAt: now };
        const d = body.fields || {};
        FIELDS.forEach(k => { if (d[k] !== undefined) ad[k] = typeof d[k] === 'number' ? d[k] : String(d[k]).slice(0, k === 'description' ? 3000 : 300); });
        ads.unshift(ad);
      }
      ad.ownerPhone = phone; ad.updatedAt = now;
      /* پیامک: فقط یک بار برای هر شماره و نه برای فهرست لغو */
      if (phone && cfg.smsEnabled) {
        if (cfg.optOut.includes(phone)) ad.sms = 'opted_out';
        else if (ads.some(a => a !== ad && a.ownerPhone === phone && a.sms === 'sent')) ad.sms = 'already_sent';
        else ad.sms = await sendSms(phone, cfg.smsText);
      }
      await storeSet(ADS, ads); await storeSet(CFG, cfg);
      return send(200, { ok: true, agentName: ad.agentName, sms: ad.sms });
    }
    if (pathname === '/api/divar/config' && req.method === 'PUT') {
      if (!admin) return send(403, { error: 'forbidden' });
      ['rules', 'blocked', 'smsEnabled', 'smsText'].forEach(k => { if (body[k] !== undefined) cfg[k] = body[k]; });
      if (Array.isArray(body.optOut)) cfg.optOut = body.optOut.map(normalizeIranMobile).filter(Boolean);
      await storeSet(CFG, cfg); return send(200, { ok: true });
    }
    const m = pathname.match(/^\/api\/divar\/ads\/([\w]+)\/(follow|assign|transfer)$/);
    const ad = m && ads.find(a => a.id === m[1]);
    if (!ad || req.method !== 'POST') return send(404, { error: 'not_found' });
    if (!admin && (m[2] !== 'follow' || ad.agentId !== me.id || cfg.blocked.includes(me.id))) return send(403, { error: 'forbidden' });
    if (m[2] === 'follow') Object.assign(ad, { followed: true, followType: body.type === 'view' ? 'دیدن آگهی' : 'تماس تلفنی',
      followNote: String(body.note || '').slice(0, 500), followedBy: me.name, followedAt: now });
    if (m[2] === 'assign') {
      const a = agents.find(x => x.id === body.agentId);
      if (!a || cfg.blocked.includes(a.id)) return send(400, { error: 'bad_agent' });
      Object.assign(ad, { agentId: a.id, agentName: a.name, followed: false });
    }
    if (m[2] === 'transfer') { // انتقال به فایل‌های دفتر
      if (!ad.ownerPhone) return send(400, { error: 'phone_required' });
      const files = (await storeGet('sl_office_files_v1')) || [];
      if (!files.some(f => f.id === ad.id)) {
        files.unshift(Object.assign({}, ad, { address: ad.address || ad.neighborhood || ad.title || '' }));
        await storeSet('sl_office_files_v1', files);
      }
      ad.transferred = true;
    }
    ad.updatedAt = now; await storeSet(ADS, ads); return send(200, { ok: true });
  });
};
