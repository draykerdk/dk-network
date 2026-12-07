'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { keyFromSeed } = require('../lib/crypto');
const { signEntry, entryId, decisionAddress } = require('../lib/entry');
const { Replica } = require('../lib/chain');

const registry = keyFromSeed('registry', 1);
const alice = keyFromSeed('member:alice', 1);
const bob = keyFromSeed('member:bob', 1);
const X = decisionAddress({ action: 'x' });
const Y = decisionAddress({ action: 'y' });

const genesis = signEntry(registry, { kind: 'genesis', context: 'c', decision: null, grounds: null, prev: [], seq: 0, signed_at: 0 });
const G = entryId(genesis);

function veto(key, prev, seq, at, decision, note) {
  return signEntry(key, { kind: 'veto', context: 'c', decision: decision || X, grounds: { note: note || '' }, prev, seq, signed_at: at });
}

function replica(model) {
  const r = new Replica({ model });
  assert.equal(r.add(genesis), 'added');
  return r;
}

test('chain: a replica with only the genesis has it as its single head', () => {
  for (const model of ['linear', 'dag']) {
    const r = replica(model);
    assert.deepEqual(r.heads(), [G]);
    assert.deepEqual(r.prevFor(), [G]);
    assert.deepEqual(r.conflicts(), []);
  }
});

test('chain: linear: two entries on the same previous entry surface one fork', () => {
  const r = replica('linear');
  const u = veto(alice, [G], 1, 150, Y);
  const v = veto(bob, [G], 1, 300, X);
  r.add(u); r.add(v);
  const conflicts = r.conflicts();
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].type, 'fork');
  assert.equal(conflicts[0].at, G);
  assert.deepEqual(conflicts[0].entries, [entryId(u), entryId(v)].sort());
  // a linear entry extends one head deterministically by causal depth then smallest id
  assert.deepEqual(r.prevFor(), [[entryId(u), entryId(v)].sort()[0]]);
});

test('chain: dag: the same pair is concurrency, not a conflict, and the next entry merges both heads', () => {
  const r = replica('dag');
  const u = veto(alice, [G], 1, 150, Y);
  const v = veto(bob, [G], 1, 300, X);
  r.add(u); r.add(v);
  assert.deepEqual(r.conflicts(), []);
  assert.equal(r.stats().concurrent, 1);
  assert.deepEqual(r.prevFor(), [entryId(u), entryId(v)].sort());
  const z = veto(alice, r.prevFor(), 2, 700, Y);
  assert.equal(r.add(z), 'added');
  assert.deepEqual(r.heads(), [entryId(z)]);
});

test('chain: the same author signing two entries with one sequence number is equivocation, in both models', () => {
  for (const model of ['linear', 'dag']) {
    const r = replica(model);
    r.add(veto(alice, [G], 1, 300, X, 'first'));
    r.add(veto(alice, [G], 1, 310, X, 'second'));
    const eq = r.conflicts().filter((c) => c.type === 'equivocation');
    assert.equal(eq.length, 1, model);
    assert.equal(eq[0].author, alice.pub);
    assert.equal(eq[0].seq, 1);
    assert.equal(eq[0].entries.length, 2);
    // both are kept: nothing is dropped
    assert.equal(r.stats().entries, 3);
  }
});

test('chain: an entry whose parent is missing is held, then released once the parent arrives', () => {
  const r = replica('dag');
  const u = veto(alice, [G], 1, 150);
  const w = veto(bob, [entryId(u)], 1, 500);
  assert.equal(r.add(w), 'orphan');
  assert.equal(r.has(entryId(w)), false);
  assert.deepEqual(r.drainOrphans(), []);
  assert.equal(r.add(u), 'added');
  const released = r.drainOrphans();
  assert.deepEqual(released.map(entryId), [entryId(w)]);
  assert.equal(r.add(released[0]), 'added');
  assert.deepEqual(r.drainOrphans(), []);
});

test('chain: adding an entry twice reports a duplicate, held or stored', () => {
  const r = replica('linear');
  const u = veto(alice, [G], 1, 150);
  const orphan = veto(bob, [entryId(u)], 1, 500);
  assert.equal(r.add(orphan), 'orphan');
  assert.equal(r.add(orphan), 'duplicate');
  assert.equal(r.add(u), 'added');
  assert.equal(r.add(u), 'duplicate');
});

test('chain: shapes that do not fit the model are invalid', () => {
  const linear = replica('linear');
  const dag = replica('dag');
  const u = veto(alice, [G], 1, 150);
  linear.add(u); dag.add(u);
  const merge = veto(bob, [G, entryId(u)].sort(), 1, 400);
  assert.equal(linear.add(merge), 'invalid');
  assert.equal(dag.add(merge), 'added');
  assert.equal(dag.add(veto(bob, [], 2, 500)), 'invalid');
});

test('chain: order is topological and independent of arrival order or claimed signed_at', () => {
  const u = veto(alice, [G], 1, 999999, Y);
  const v = veto(bob, [G], 1, 1, X);
  const r1 = replica('dag');
  const r2 = replica('dag');
  r1.add(u); r1.add(v);
  r2.add(v); r2.add(u);
  const z = veto(alice, r1.prevFor(), 2, 700);
  r1.add(z); r2.add(z);
  assert.deepEqual(r1.order(), r2.order());
  assert.deepEqual(r1.order(), [G, ...[entryId(u), entryId(v)].sort(), entryId(z)]);
});

test('chain: ancestors and vetoes on a decision', () => {
  const r = replica('dag');
  const u = veto(alice, [G], 1, 150, Y);
  const v = veto(bob, [entryId(u)], 1, 300, X);
  r.add(u); r.add(v);
  assert.deepEqual([...r.ancestors(entryId(v))].sort(), [G, entryId(u)].sort());
  assert.deepEqual(r.vetoesOn(X).map(entryId), [entryId(v)]);
  assert.deepEqual(r.vetoesOn(Y).map(entryId), [entryId(u)]);
});
