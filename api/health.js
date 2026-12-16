const L = require('./_lib');
// GET /api/health          → حالة الإعداد (بدون استدعاء مدفوع)
// GET /api/health?deep=1   → يجري اتصالًا فعليًا بسيطًا بـ Claude API للتأكد من صحة المفتاح
module.exports = async (req, res) => {
  if (L.cors(req, res)) return;
  const out = { ok: false, configured: !!process.env.ANTHROPIC_API_KEY, kb_docs: L.loadKb().length,
    web_search_domains: L.OFFICIAL_DOMAINS(), cors_origins: (process.env.ALLOWED_ORIGINS || '').split(',').filter(Boolean).length };
  if (req.query && req.query.deep === '1') {
    if (L.limited(req, 3, 60000, 'health')) return res.status(429).json({ error: 'rate_limited' });
    try { await L.claude({ model: L.MODEL_FAST(), max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }, 15000); out.upstream = 'ok'; out.ok = true; }
    catch (e) { out.upstream = e.code || 'error'; }
  } else out.ok = out.configured;
  res.status(out.ok ? 200 : 503).json(out);
};
