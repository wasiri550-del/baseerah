// أدوات مشتركة: إعدادات البيئة، CORS، تحديد المعدل، الاتصال بـ Claude API، قاعدة المعرفة.
const fs = require('fs');
const path = require('path');

const API_URL = process.env.ANTHROPIC_API_URL || 'https://api.anthropic.com/v1/messages';
const MODEL_FAST = () => process.env.MODEL_FAST || 'claude-haiku-5-5';
const MODEL_VERIFY = () => process.env.MODEL_VERIFY || 'claude-sonnet-5-5';
const OFFICIAL_DOMAINS = () => (process.env.OFFICIAL_DOMAINS ||
  'gcam.gov.sa,gmedia.gov.sa,media.gov.sa,laws.boe.gov.sa,uqn.gov.sa,spa.gov.sa')
  .split(',').map(s => s.trim()).filter(Boolean);

// ---------- CORS ----------
// الافتراضي: نفس الأصل (الواجهة والخادم على دومين واحد) فلا حاجة لـ CORS.
// لو الواجهة على دومين آخر: ALLOWED_ORIGINS=https://example.com,https://www.example.com
function cors(req, res) {
  const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const origin = req.headers.origin;
  if (origin && allowed.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  if (req.method === 'OPTIONS') { res.status(204).end(); return true; }
  return false;
}

// ---------- تحديد المعدل (بسيط، في ذاكرة الدالة) ----------
const hits = new Map();
function limited(req, max = 12, windowMs = 60000, bucket = 'x') {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const k = bucket + ':' + ip, now = Date.now();
  const arr = (hits.get(k) || []).filter(t => now - t < windowMs);
  arr.push(now); hits.set(k, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > max;
}

// ---------- أخطاء موحّدة ----------
class ApiError extends Error {
  constructor(code, status, detail) { super(code); this.code = code; this.status = status; this.detail = detail; }
}
function fail(res, e) {
  const err = e instanceof ApiError ? e : new ApiError('internal_error', 500, String(e && e.message));
  if (err.status >= 500 || err.code === 'server_misconfigured') {
    console.error('[baseerah]', err.code, err.status, err.detail || ''); // لا نطبع المفتاح أبدًا
  }
  res.status(err.status).json({ error: err.code });
}

// ---------- الاتصال بـ Claude API ----------
async function claude(body, timeoutMs = 45000, attempt = 0) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key || /ضع_المفتاح|your_key|^sk-ant-xxx/i.test(key)) throw new ApiError('not_configured', 503, 'ANTHROPIC_API_KEY missing');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let r;
  try {
    r = await fetch(API_URL, {
      method: 'POST', signal: ctl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(body)
    });
  } catch (e) {
    throw new ApiError(e.name === 'AbortError' ? 'timeout' : 'upstream_unavailable', 504, String(e.message));
  } finally { clearTimeout(timer); }
  if (!r.ok) {
    let detail = ''; try { detail = (await r.text()).slice(0, 400); } catch (_) {}
    // ازدحام مؤقت عند المزوّد: نعيد المحاولة مرة واحدة بعد ثانيتين.
    if ((r.status === 429 || r.status === 529 || r.status === 503) && attempt < 1) {
      await new Promise(res => setTimeout(res, 2000));
      return claude(body, timeoutMs, attempt + 1);
    }
    if (r.status === 401 || r.status === 403) throw new ApiError('server_misconfigured', 502, 'upstream ' + r.status + ' ' + detail);
    if (r.status === 429) throw new ApiError('upstream_rate_limited', 503, detail);
    if (r.status === 400 && /credit balance|billing/i.test(detail)) throw new ApiError('credit_exhausted', 503, detail);
    if (r.status === 400) throw new ApiError('bad_upstream_request', 502, detail);
    throw new ApiError('upstream_unavailable', 502, 'upstream ' + r.status + ' ' + detail);
  }
  return r.json();
}
// نفس الطلب، وإن رفض الخادم أداة البحث (غير مفعّلة للمؤسسة مثلًا) نعيد المحاولة بدونها.
// أدوات الخادم قد توقف الدور مؤقتًا (pause_turn)، فنكمل حتى مرتين بدل أن نعرض إجابة ناقصة.
async function runWithContinue(body, timeoutMs) {
  let data = await claude(body, timeoutMs), msgs = body.messages;
  for (let i = 0; i < 2 && data.stop_reason === 'pause_turn'; i++) {
    msgs = msgs.concat([{ role: 'assistant', content: data.content }]);
    const next = await claude({ ...body, messages: msgs }, timeoutMs);
    next.content = (data.content || []).concat(next.content || []);
    data = next;
  }
  return data;
}
async function claudeWithSearch(body, timeoutMs) {
  try { return { data: await runWithContinue(body, timeoutMs), searched: !!body.tools }; }
  catch (e) {
    if (body.tools && e instanceof ApiError && e.code === 'bad_upstream_request') {
      const { tools, ...rest } = body;
      console.error('[baseerah] web_search refused, retrying without it');
      return { data: await claude(rest, timeoutMs), searched: false };
    }
    throw e;
  }
}

const textOf = d => (d.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
function parseJson(s) {
  const i = s.indexOf('{'), j = s.lastIndexOf('}');
  if (i < 0 || j <= i) return null;
  try { return JSON.parse(s.slice(i, j + 1)); } catch (_) { return null; }
}
const isOfficial = u => { try { const h = new URL(u).hostname.toLowerCase();
  return h.endsWith('.gov.sa') || OFFICIAL_DOMAINS().some(d => h === d || h.endsWith('.' + d)); } catch (_) { return false; } };
const normUrl = u => String(u || '').trim().replace(/#.*$/, '').replace(/\/$/, '');
// كل الروابط التي أعادها البحث فعلًا (https فقط، بلا تكرار)
function webSources(d, max = 8) {
  const seen = new Set(), out = [];
  for (const b of d.content || []) {
    if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
      for (const r of b.content) {
        const k = normUrl(r.url);
        if (r.url && /^https:\/\//.test(r.url) && !seen.has(k) && out.length < max) {
          seen.add(k); out.push({ title: r.title || r.url, url: r.url, official: isOfficial(r.url) });
        }
      }
    }
  }
  return out;
}
// الروابط التي استشهد بها النموذج فعلًا في نص إجابته (citations)، وهي أدق من قائمة نتائج البحث كلها
function citedSources(d, max = 5) {
  const seen = new Set(), out = [];
  for (const b of d.content || []) {
    if (b.type !== 'text' || !Array.isArray(b.citations)) continue;
    for (const c of b.citations) {
      const k = normUrl(c.url);
      if (c.url && /^https:\/\//.test(c.url) && !seen.has(k) && out.length < max) {
        seen.add(k); out.push({ title: c.title || c.url, url: c.url, official: isOfficial(c.url) });
      }
    }
  }
  return out;
}
// تشخيص بنيوي لا يتضمن أي نص من المستخدم أو النموذج
const diag = d => ({ stop: d.stop_reason, blocks: (d.content || []).map(b => b.type).join(','), textLen: textOf(d).length });
async function readBody(req, field, max) {
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (_) { b = {}; } }
  const v = String((b || {})[field] || '').trim();
  if (!v) throw new ApiError('empty', 400);
  return v.slice(0, max);
}

// ---------- قاعدة المعرفة (kb/index.json) ----------
// كل عنصر: {id,title,authority,category,url,published,updated,text}
let KB = null;
function loadKb() {
  if (KB) return KB;
  try { KB = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'kb', 'index.json'), 'utf8')); }
  catch (_) { KB = []; }
  if (!Array.isArray(KB)) KB = [];
  return KB;
}
const norm = s => String(s).replace(/[ً-ْـ]/g, '').replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').toLowerCase();
const tok = s => norm(s).split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2).map(w => w.replace(/^(ال|وال|بال|لل)/, ''));
function retrieve(q, k = 3) {
  const docs = loadKb(); if (!docs.length) return [];
  const qt = new Set(tok(q)); if (!qt.size) return [];
  return docs.map(d => {
    const dt = tok(d.title + ' ' + d.text); const set = new Set(dt);
    let s = 0; for (const w of qt) if (set.has(w)) s += 1;
    return { d, s: s / Math.sqrt(qt.size) };
  }).filter(x => x.s >= 1).sort((a, b) => b.s - a.s).slice(0, k).map(x => x.d);
}

module.exports = { MODEL_FAST, MODEL_VERIFY, OFFICIAL_DOMAINS, cors, limited, ApiError, fail, claude, claudeWithSearch,
  textOf, parseJson, webSources, citedSources, isOfficial, normUrl, diag, readBody, loadKb, retrieve };
