'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { signEntry, entryId, decisionAddress } = require('../lib/entry');
const { buildWorld } = require('../lib/world');
const { Executor, findings } = require('../lib/executor');
const { Replica } = require('../lib/chain');

const X = decisionAddress({ action: 'close the workshop' });
const LAN = { latency: 20, jitter: 10 };

function veto(w, member, node, at) {
  return signEntry(w.keys.members[member], {
    kind: 'veto', context: w.context, decision: X, grounds: { note: member }, prev: w.nodes[node].replica.prevFor(), seq: 1, signed_at: at,
  });
}

function fourNodes() {
  const ids = ['A1', 'A2', 'A3', 'E'];
  const links = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) links.push([ids[i], ids[j], LAN]);
  return buildWorld({ seed: 5, model: 'dag', members: ['alice'], nodes: ids.map((id) => ({ id, operator: id.toLowerCase() })), links });
}

test('executor: with no veto it executes at the deadline and records the execution in the chain', () => {
  const w = fourNodes();
  const ex = new Executor({ node: w.nodes.E, decision: X, deadline: 400 });
  w.sim.run();
  assert.equal(ex.state, 'executed');
  assert.equal(ex.executedAt, 400);
  const executions = [...w.nodes.A1.replica.entries.values()].filter((e) => e.kind === 'execution' && e.decision === X);
  assert.equal(executions.length, 1);
});

test('executor: an accepted veto that arrives before the deadline makes it refuse, when it arrives', () => {
  const w = fourNodes();
  const ex = new Executor({ node: w.nodes.E, decision: X, deadline: 400 });
  w.sim.at(100, () => w.nodes.A1.submit(veto(w, 'alice', 'A1', 100)));
  w.sim.run();
  assert.equal(ex.state, 'refused');
  assert.ok(ex.refusedAt > 100 && ex.refusedAt < 400, String(ex.refusedAt));
  assert.equal([...w.nodes.E.replica.entries.values()].some((e) => e.kind === 'execution'), false);
});

test('executor: a valid veto with only two operators at the deadline holds, then refuses at the third', () => {
  const w = buildWorld({
    seed: 5, model: 'dag', members: ['alice'],
    nodes: [{ id: 'A1', operator: 'a1' }, { id: 'E', operator: 'e' }, { id: 'A3', operator: 'a3' }],
    links: [['A1', 'E', LAN]],
  });
  const ex = new Executor({ node: w.nodes.E, decision: X, deadline: 400 });
  w.sim.at(100, () => w.nodes.A1.submit(veto(w, 'alice', 'A1', 100)));
  w.sim.at(401, () => assert.equal(ex.state, 'held'));
  w.sim.at(600, () => w.net.link('E', 'A3', LAN));
  w.sim.run();
  assert.equal(ex.heldAt, 400);
  assert.equal(ex.state, 'refused');
  assert.ok(ex.refusedAt > 600);
});

test('executor: an execution concurrent with the veto is found as unaware, by any node', () => {
  const w = buildWorld({
    seed: 5, model: 'dag', members: ['alice'],
    nodes: ['A1', 'A2', 'A3', 'E'].map((id) => ({ id, operator: id.toLowerCase() })),
    links: [['A1', 'A2', LAN], ['A2', 'A3', LAN], ['A1', 'A3', LAN], ['A3', 'E', { latency: 80, jitter: 30 }]],
  });
  const ex = new Executor({ node: w.nodes.E, decision: X, deadline: 300 });
  w.sim.at(50, () => w.net.cut('A3', 'E'));
  w.sim.at(100, () => w.nodes.A1.submit(veto(w, 'alice', 'A1', 100)));
  w.sim.at(800, () => w.net.restore('A3', 'E'));
  w.sim.run();
  assert.equal(ex.state, 'executed');
  for (const n of ['A1', 'E']) {
    const f = findings(w.nodes[n].replica, X);
    assert.equal(f.length, 1, n);
    assert.equal(f[0].kind, 'unaware', n);
  }
  assert.ok(w.sim.events.some((e) => e.type === 'veto-after-execution' && e.kind === 'unaware'));
});

test('executor: an execution whose own history holds the veto is found as ignored', () => {
  const w = fourNodes();
  const r = new Replica({ model: 'dag' });
  r.add(w.genesis);
  const v = signEntry(w.keys.members.alice, { kind: 'veto', context: w.context, decision: X, grounds: {}, prev: r.prevFor(), seq: 1, signed_at: 100 });
  r.add(v);
  const exec = signEntry(w.keys.nodes.E, { kind: 'execution', context: w.context, decision: X, grounds: null, prev: r.prevFor(), seq: 1, signed_at: 200 });
  r.add(exec);
  assert.deepEqual(findings(r, X), [{ veto: entryId(v), execution: entryId(exec), kind: 'ignored' }]);
});

test('executor: executing two decisions on the same node uses distinct sequence numbers without false equivocation', () => {
  const w = fourNodes();
  const Y = decisionAddress({ action: 'rotate shared backup host' });
  const ex1 = new Executor({ node: w.nodes.E, decision: X, deadline: 300 });
  const ex2 = new Executor({ node: w.nodes.E, decision: Y, deadline: 450 });
  w.sim.run();
  assert.equal(ex1.state, 'executed');
  assert.equal(ex2.state, 'executed');
  assert.deepEqual(w.nodes.A1.replica.conflicts(), []);
  const executions = [...w.nodes.A1.replica.entries.values()].filter((e) => e.kind === 'execution');
  assert.equal(executions.length, 2);
  assert.notEqual(executions[0].seq, executions[1].seq);
});
