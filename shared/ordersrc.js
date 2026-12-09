'use strict';
// Pluggable order source per side: ai (default) | human | replay.
// human: the engine waits up to HUMAN_TIMEOUT_MS for orders submitted over HTTP (POST /api/orders)
//        then falls back to the AI (HUMAN_FALLBACK=ai, default) or holds (HUMAN_FALLBACK=hold).
// overmind: the learned Overmind commander (shared/overmind.js, NORMAL mode only: same physics and validator;
//        champion genome from OVERMIND_GENOME or observer/champion.json). Unbound/boss mode is never available here.
// replay: orders come from a recorded replay (meta.ordersByTurn[turn][side]); falls back to AI when missing.
const fs = require('fs');
const { validateOrders } = require('./orders');

function sourcesFromEnv(env = process.env) {
  const pick = (v) => (['ai', 'human', 'replay', 'overmind'].includes(v) ? v : 'ai');
  return { red: pick(env.RED_SOURCE), blue: pick(env.BLUE_SOURCE) };
}
class OrderSources {
  constructor(opts = {}) {
    this.sources = opts.sources || sourcesFromEnv();
    this.humanTimeout = +(opts.humanTimeout ?? process.env.HUMAN_TIMEOUT_MS ?? 60000);
    this.humanFallback = opts.humanFallback || process.env.HUMAN_FALLBACK || 'ai';
    this.pending = { red: null, blue: null }; // { matchId, turn, orders }
    this.replay = null;
    if (opts.replayFile || process.env.REPLAY_ORDERS_FILE) {
      try { this.replay = JSON.parse(fs.readFileSync(opts.replayFile || process.env.REPLAY_ORDERS_FILE, 'utf8')).ordersByTurn || null; } catch (e) { this.replay = null; }
    }
    this.log = [];
  }
  // Called by the HTTP/WS handler when a submission arrives. Returns { ok, errors }.
  submit(side, raw, st, map, matchId) {
    if (this.sources[side] !== 'human' && this.sources[side] !== 'replay') return { ok: false, errors: [`${side} is not a human/replay-controlled side`] };
    const v = validateOrders(raw, st, map, side);
    if (v.errors.length && !Object.keys(v.orders).some((k) => v.orders[k].length)) return { ok: false, errors: v.errors };
    this.pending[side] = { matchId, turn: st.turn, orders: v.orders };
    return { ok: true, errors: v.errors };
  }
  // Resolve one side's orders for the current turn. aiOrders = () => orders from the AI commander (lazy).
  async get(side, st, map, matchId, aiOrders, sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
    const src = this.sources[side];
    if (src === 'overmind') {
      if (!this.overmind) { const OM = require('./overmind'); const c = OM.loadChampion(); this.overmind = {}; this.overmindCfg = c; this._OM = OM; }
      if (!this.overmind[side] || this.overmind[side].matchId !== matchId) this.overmind[side] = { matchId, c: new this._OM.OvermindCommander({ ...this.overmindCfg, unbound: false }) };
      const R = require('./rules');
      return { orders: validateOrders(this.overmind[side].c.decide(R.sideView(st, map, side), map).orders, st, map, side).orders, from: 'overmind' };
    }
    if (src === 'replay') {
      const rec = this.replay && this.replay[st.turn] && this.replay[st.turn][side];
      if (rec) return { orders: validateOrders(rec, st, map, side).orders, from: 'replay' };
      return { orders: validateOrders(await aiOrders(), st, map, side).orders, from: 'ai-fallback' };
    }
    if (src === 'human') {
      const t0 = Date.now();
      while (Date.now() - t0 < this.humanTimeout) {
        const p = this.pending[side];
        if (p && p.turn === st.turn && p.matchId === matchId) { this.pending[side] = null; return { orders: p.orders, from: 'human' }; }
        await sleep(50);
      }
      if (this.humanFallback === 'hold') return { orders: { moves: [], cyber: [], strikes: [], builds: [] }, from: 'hold' };
      return { orders: validateOrders(await aiOrders(), st, map, side).orders, from: 'ai-fallback' };
    }
    return { orders: validateOrders(await aiOrders(), st, map, side).orders, from: 'ai' };
  }
}
module.exports = { OrderSources, sourcesFromEnv };
