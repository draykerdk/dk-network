'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { canonical, keyFromSeed, sign, verify } = require('../lib/crypto');
const {
  decisionAddress, makeRoster, makeDirectory, signEntry, entryId, checkEntry,
} = require('../lib/entry');

const SEED = 7;
const registry = keyFromSeed('registry', SEED);
const alice = keyFromSeed('member:alice', SEED);
const mallory = keyFromSeed('member:mallory', SEED);
const nodeA = keyFromSeed('node:A1', SEED);

const CONTEXT = 'ctx:commons';
const roster = makeRoster(registry, CONTEXT, [alice.pub]);
const directory = makeDirectory(registry, [{ pub: nodeA.pub, operator: 'a1' }]);
const ctx = { registryPub: registry.pub, roster, directory };

const decision = decisionAddress({ action: 'close the shared workshop', context: CONTEXT });

function veto(key, overrides) {
  return signEntry(key, Object.assign({
    kind: 'veto',
    context: CONTEXT,
    decision,
    grounds: { intention: 'keep it open', motives: 'only place to work', scope: 'workshop members', facts: 'no alternative space' },
    prev: ['0'.repeat(64)],
    seq: 1,
    signed_at: 300,
  }, overrides));
}

test('crypto: a signature verifies with its key and fails with another', () => {
  const sig = sign(alice, 'hello');
  assert.equal(verify(alice.pub, 'hello', sig), true);
  assert.equal(verify(mallory.pub, 'hello', sig), false);
  assert.equal(verify(alice.pub, 'hullo', sig), false);
});

test('crypto: the same seed and label give the same key', () => {
  assert.equal(keyFromSeed('member:alice', SEED).pub, alice.pub);
  assert.notEqual(keyFromSeed('member:alice', SEED + 1).pub, alice.pub);
  assert.match(alice.pub, /^[0-9a-f]{64}$/);
});

test('crypto: canonical JSON does not depend on key order', () => {
  assert.equal(canonical({ b: 1, a: [{ d: 2, c: 3 }] }), canonical({ a: [{ c: 3, d: 2 }], b: 1 }));
});

test('entry: a member veto passes the check', () => {
  assert.deepEqual(checkEntry(veto(alice), ctx), { ok: true });
});

test('entry: grounds changed after signing fail as bad-signature', () => {
  const e = veto(alice);
  e.grounds = Object.assign({}, e.grounds, { facts: 'something else' });
  assert.deepEqual(checkEntry(e, ctx), { ok: false, reason: 'bad-signature' });
});

test('entry: a valid signature from outside the roster fails as no-standing', () => {
  assert.deepEqual(checkEntry(veto(mallory), ctx), { ok: false, reason: 'no-standing' });
});

test('entry: an execution signed by a key outside the node directory fails as no-standing', () => {
  const ok = signEntry(nodeA, { kind: 'execution', context: CONTEXT, decision, grounds: null, prev: ['0'.repeat(64)], seq: 1, signed_at: 900 });
  const bad = signEntry(alice, { kind: 'execution', context: CONTEXT, decision, grounds: null, prev: ['0'.repeat(64)], seq: 1, signed_at: 900 });
  assert.deepEqual(checkEntry(ok, ctx), { ok: true });
  assert.deepEqual(checkEntry(bad, ctx), { ok: false, reason: 'no-standing' });
});

test('entry: a genesis only passes when the registry signed it', () => {
  const g = signEntry(registry, { kind: 'genesis', context: CONTEXT, decision: null, grounds: null, prev: [], seq: 0, signed_at: 0 });
  const fake = signEntry(alice, { kind: 'genesis', context: CONTEXT, decision: null, grounds: null, prev: [], seq: 0, signed_at: 0 });
  assert.deepEqual(checkEntry(g, ctx), { ok: true });
  assert.deepEqual(checkEntry(fake, ctx), { ok: false, reason: 'no-standing' });
});

test('entry: an unknown kind is rejected', () => {
  assert.deepEqual(checkEntry(veto(alice, { kind: 'decree' }), ctx), { ok: false, reason: 'unknown-kind' });
});

test('entry: the id excludes the signature and is stable', () => {
  const e = veto(alice);
  assert.match(entryId(e), /^[0-9a-f]{64}$/);
  assert.equal(entryId(e), entryId(JSON.parse(JSON.stringify(e))));
  assert.equal(entryId(e), entryId(Object.assign({}, e, { sig: 'ff' })));
  assert.notEqual(entryId(e), entryId(veto(alice, { seq: 2 })));
});

test('entry: a forged roster is not accepted as standing', () => {
  const forged = makeRoster(mallory, CONTEXT, [mallory.pub]);
  assert.deepEqual(checkEntry(veto(mallory), Object.assign({}, ctx, { roster: forged })), { ok: false, reason: 'no-standing' });
});
