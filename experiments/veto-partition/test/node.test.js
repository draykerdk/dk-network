'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { signEntry, entryId, decisionAddress } = require('../lib/entry');
const { buildWorld } = require('../lib/world');

const X = decisionAddress({ action: 'x' });
const LAN = { latency: 20, jitter: 10 };

function mesh(ids) {
  const links = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) links.push([ids[i], ids[j], LAN]);
  return links;
}

function world(opts) {
  return buildWorld(Object.assign({ seed: 3, model: 'dag', members: ['alice', 'bob'] }, opts));
}

function veto(w, member, node, at, extra) {
  return signEntry(w.keys.members[member], Object.assign({
    kind: 'veto', context: w.context, decision: X, grounds: { note: member }, prev: w.nodes[node].replica.prevFor(), seq: 1, signed_at: at,
  }, extra));
}

test('node: an entry submitted in a 4-node mesh reaches every node and is accepted by 3+ operators', () => {
  const ids = ['A1', 'A2', 'A3', 'A4'];
  const w = world({ nodes: ids.map((id) => ({ id, operator: id.toLowerCase() })), links: mesh(ids) });
  let id;
  w.sim.at(100, () => { const e = veto(w, 'alice', 'A1', 100); id = entryId(e); w.nodes.A1.submit(e); });
  w.sim.run();
  for (const n of ids) {
    assert.equal(w.nodes[n].replica.has(id), true, n);
    assert.equal(w.nodes[n].accepted(id), true, n);
    assert.ok(w.nodes[n].operatorsFor(id).length >= 3, n);
  }
  assert.ok(w.sim.events.some((e) => e.type === 'accepted' && e.id === id));
});

test('node: a forged entry is rejected by the first node and never relayed', () => {
  const ids = ['A1', 'A2', 'A3', 'A4'];
  const w = world({ nodes: ids.map((id) => ({ id, operator: id.toLowerCase() })), links: mesh(ids) });
  const forged = veto(w, 'alice', 'A1', 100);
  forged.grounds = { note: 'rewritten after signing' };
  w.sim.at(100, () => w.nodes.A1.submit(forged));
  w.sim.run();
  assert.equal(w.nodes.A1.rejected, 1);
  for (const n of ids) assert.equal(w.nodes[n].replica.has(entryId(forged)), false, n);
  for (const n of ['A2', 'A3', 'A4']) assert.equal(w.nodes[n].rejected, 0, n);
  assert.equal(w.sim.events.filter((e) => e.type === 'reject').length, 1);
});

test('node: an entry from outside the roster is rejected with no-standing', () => {
  const w = world({ nodes: [{ id: 'A1', operator: 'a1' }, { id: 'A2', operator: 'a2' }], links: [['A1', 'A2', LAN]] });
  const outsider = signEntry(w.keys.outsider, { kind: 'veto', context: w.context, decision: X, grounds: {}, prev: w.nodes.A1.replica.prevFor(), seq: 1, signed_at: 50 });
  w.sim.at(50, () => w.nodes.A1.submit(outsider));
  w.sim.run();
  assert.equal(w.sim.events.find((e) => e.type === 'reject').reason, 'no-standing');
  assert.equal(w.nodes.A2.replica.has(entryId(outsider)), false);
});

test('node: partitioned halves stay apart and converge after the link is restored', () => {
  const ids = ['A1', 'A2', 'B1', 'B2'];
  const w = world({
    nodes: ids.map((id) => ({ id, operator: id.toLowerCase() })),
    links: [['A1', 'A2', LAN], ['B1', 'B2', LAN], ['A1', 'B1', { latency: 80, jitter: 30 }]],
  });
  let a; let b;
  w.sim.at(10, () => w.net.cut('A1', 'B1'));
  w.sim.at(100, () => { const e = veto(w, 'alice', 'A2', 100); a = entryId(e); w.nodes.A2.submit(e); });
  w.sim.at(120, () => { const e = veto(w, 'bob', 'B2', 120); b = entryId(e); w.nodes.B2.submit(e); });
  w.sim.at(500, () => {
    assert.equal(w.nodes.B1.replica.has(a), false);
    assert.equal(w.nodes.A1.replica.has(b), false);
  });
  w.sim.at(600, () => w.net.restore('A1', 'B1'));
  w.sim.run();
  const sets = ids.map((n) => [...w.nodes[n].replica.entries.keys()].sort().join());
  assert.equal(new Set(sets).size, 1);
  assert.equal(w.nodes.B2.replica.has(a), true);
  assert.equal(w.nodes.A2.replica.has(b), true);
  assert.ok(w.net.stats.dropped >= 0);
});

test('node: a child that arrives before its parent is held, then stored with it', () => {
  const w = world({ nodes: [{ id: 'A1', operator: 'a1' }], links: [] });
  const g = w.nodes.A1.replica.prevFor();
  const parent = signEntry(w.keys.members.alice, { kind: 'veto', context: w.context, decision: X, grounds: {}, prev: g, seq: 1, signed_at: 10 });
  const child = signEntry(w.keys.members.bob, { kind: 'veto', context: w.context, decision: X, grounds: {}, prev: [entryId(parent)], seq: 1, signed_at: 20 });
  w.nodes.A1.receive('elsewhere', { t: 'entry', entry: child, atts: [] });
  assert.equal(w.nodes.A1.replica.has(entryId(child)), false);
  w.nodes.A1.receive('elsewhere', { t: 'entry', entry: parent, atts: [] });
  assert.equal(w.nodes.A1.replica.has(entryId(parent)), true);
  assert.equal(w.nodes.A1.replica.has(entryId(child)), true);
  assert.equal(w.nodes.A1.replica.stats().pending, 0);
});

test('node: flooding a mesh produces duplicates, which are stored once and carry attestations', () => {
  const ids = ['A1', 'A2', 'A3', 'A4'];
  const w = world({ nodes: ids.map((id) => ({ id, operator: id.toLowerCase() })), links: mesh(ids) });
  let id;
  w.sim.at(100, () => { const e = veto(w, 'alice', 'A1', 100); id = entryId(e); w.nodes.A1.submit(e); });
  w.sim.run();
  const dups = ids.reduce((s, n) => s + w.nodes[n].duplicates, 0);
  assert.ok(dups > 0);
  assert.equal(w.nodes.A1.replica.stats().entries, 2);
  // A1 learns the other attestations from the acknowledgements of the nodes it reached
  assert.equal(w.nodes.A1.operatorsFor(id).length, 4);
});

test('node: two nodes run by one operator count once', () => {
  const ids = ['A1', 'A2', 'A3'];
  const w = world({ nodes: [{ id: 'A1', operator: 'same' }, { id: 'A2', operator: 'same' }, { id: 'A3', operator: 'a3' }], links: mesh(ids) });
  let id;
  w.sim.at(100, () => { const e = veto(w, 'alice', 'A1', 100); id = entryId(e); w.nodes.A1.submit(e); });
  w.sim.run();
  assert.deepEqual(w.nodes.A3.operatorsFor(id), ['a3', 'same']);
  assert.equal(w.nodes.A3.accepted(id), false);
});

test('node: an attestation that does not match the directory is ignored', () => {
  const w = world({ nodes: [{ id: 'A1', operator: 'a1' }], links: [] });
  const e = veto(w, 'alice', 'A1', 10);
  const id = entryId(e);
  const fake = [{ pub: w.keys.members.bob.pub, operator: 'b9', sig: '00'.repeat(64) }];
  w.nodes.A1.receive('elsewhere', { t: 'entry', entry: e, atts: fake });
  assert.deepEqual(w.nodes.A1.operatorsFor(id), ['a1']);
});

test('node: a silent node cannot block acceptance when an alternate peer path exists', () => {
  const ids = ['A1', 'A2', 'A3', 'A4'];
  const w = world({
    nodes: [
      { id: 'A1', operator: 'a1' },
      { id: 'A2', operator: 'a2', silent: true },
      { id: 'A3', operator: 'a3' },
      { id: 'A4', operator: 'a4' },
      { id: 'D', operator: 'device', attests: false },
    ],
    links: mesh(ids).concat([['D', 'A2', LAN], ['D', 'A3', LAN]]),
  });
  let id;
  w.sim.at(50, () => { const e = veto(w, 'alice', 'D', 50); id = entryId(e); w.nodes.D.submit(e); });
  w.sim.run();
  assert.equal(w.nodes.A1.accepted(id), true);
  assert.deepEqual(w.nodes.A1.operatorsFor(id), ['a1', 'a3', 'a4']);
});
