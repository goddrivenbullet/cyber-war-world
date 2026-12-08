// Test helper: acts as a "human" side, sending scripted orders (move its armor toward tile 22).
const E = process.env.ENGINE_URL || 'http://127.0.0.1:18081', SIDE = process.env.SIDE || 'red';
(async () => {
  for (let i = 0; i < +(process.env.STEPS || 14); i++) {
    try {
      const s = await (await fetch(`${E}/api/state?side=${SIDE}`)).json(); if (s.done) break;
      const armor = s.view.units.find((u) => u.side === SIDE && u.type === 'armor');
      const orders = { moves: armor ? [{ id: armor.id, to: 22 }, { id: 424242, to: 5 }] : [] };
      const r = await fetch(`${E}/api/orders?side=${SIDE}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ matchId: s.matchId, turn: s.turn, orders }) });
      console.log('T' + s.turn, JSON.stringify(await r.json()), 'armor@', armor && armor.t);
    } catch (e) { console.log('err', e.message); }
    await new Promise((r) => setTimeout(r, 400));
  }
})();
