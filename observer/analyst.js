'use strict';
// Post-match analyst: the Mac's own local model (Ollama on 127.0.0.1, Metal GPU, free) reads the strategy
// database summary and the champion's record, writes a short analysis, and proposes one new genome that the
// evolution then has to prove in self-play (it is validated and clamped like everything else).
const OM = require('../shared/overmind');
const SYS = 'You are the analyst for OVERMIND, a learning commander in a simulated hex war game (all hacking is simulated). ' +
  'Units: inf armor drone ifv spg mlrs ssm sam laser ew heli jet loiter cyber sat. A plan has mix (unit -> weight 0-5), dcs 1-8 datacenters, ' +
  'factories 0-6, dcPlace/facPlace rear|spread|forward, posture forward|defensive|flank; doc has offense 0.1-0.95, upgrades 0-0.7, wDc 0.6-1.8, wTerr 0.4-1.6, disruptBias 0-0.5; adapt 0-1 = how hard to switch to learned counters. ' +
  'Reply ONLY with JSON: {"analysis":"<=120 words: what wins, what loses, why","genome":{"name":"...","plan":{...},"doc":{...},"adapt":0.5}}';
async function analyse({ url = 'http://127.0.0.1:11434', model, brief, champion, recent, timeoutMs = 240000 }) {
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const user = JSON.stringify({ database: brief, champion, recentCheckpoints: recent }).slice(0, 9000);
    const r = await fetch(new URL('/api/chat', url), { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, stream: false, think: false, format: 'json', keep_alive: '2m', options: { temperature: 0.7, num_ctx: 6144, num_thread: 4 },
        messages: [{ role: 'system', content: SYS }, { role: 'user', content: user }] }) });
    if (!r.ok) throw new Error('ollama HTTP ' + r.status);
    const j = await r.json(); let txt = (j.message && j.message.content) || '';
    txt = txt.replace(/<think>[\s\S]*?<\/think>/g, ''); const s = txt.indexOf('{'), e = txt.lastIndexOf('}');
    const out = JSON.parse(txt.slice(s, e + 1));
    const g = OM.sanitizeGenome({ ...(out.genome || {}), name: 'llm-' + String((out.genome && out.genome.name) || 'idea').replace(/[^\w\-]/g, '').slice(0, 24), origin: 'llm' });
    return { analysis: String(out.analysis || '').slice(0, 1500), genome: g };
  } finally { clearTimeout(tm); }
}
// Only the local loopback model is allowed (no paid or remote APIs).
function localOnly(url) { const u = new URL(url); return ['127.0.0.1', 'localhost', '::1'].includes(u.hostname); }
module.exports = { analyse, localOnly, SYS };
