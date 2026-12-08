'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { runScenario, SCENARIOS } = require('../scenarios');

for (const model of ['linear', 'dag']) {
  test(`scenario issue (${model}): the veto signed offline makes the executor refuse after the partition heals`, () => {
    const r = runScenario('issue', { seed: 1, model });
    assert.equal(r.outcome, 'refused');
    assert.ok(r.times.refused > r.times.heal, JSON.stringify(r.times));
    assert.ok(r.times.refused < r.times.deadline);
    assert.ok(r.times.acceptedFirst < r.times.heal, 'accepted on side A before the heal');
    assert.ok(r.checkedBeforeHeal.length >= 3, 'at least three independent operators checked it before the heal');
    assert.ok(r.checkedBeforeHeal.every((op) => op.startsWith('a')));
    assert.equal(r.converged, true);
    assert.equal(r.ordersAgree, true);
    assert.deepEqual(r.findings, []);
  });

  test(`scenario executed-in-partition (${model}): the action runs blind and is found as unaware after the heal`, () => {
    const r = runScenario('executed-in-partition', { seed: 1, model });
    assert.equal(r.outcome, 'executed');
    assert.ok(r.times.executed < r.times.heal);
    assert.deepEqual(r.findings.map((f) => f.kind), ['unaware']);
    assert.equal(r.converged, true);
  });

  test(`scenario forged (${model}): the forged veto dies at the first node`, () => {
    const r = runScenario('forged', { seed: 1, model });
    assert.deepEqual(r.forged.rejectedBy, ['A4']);
    assert.equal(r.forged.storedBy.length, 0);
    assert.equal(r.outcome, 'refused');
  });

  test(`scenario equivocation (${model}): two vetoes with one sequence number are both kept and surfaced`, () => {
    const r = runScenario('equivocation', { seed: 1, model });
    assert.equal(r.conflicts.equivocation, 1);
    assert.equal(r.outcome, 'refused');
    assert.ok(r.times.refused < r.times.heal, 'V\' binds side B during the partition');
    assert.equal(r.converged, true);
  });

  test(`scenario omission (${model}): multi-peer reconnect defeats a silent gateway node`, () => {
    const r = runScenario('omission', { seed: 1, model });
    assert.equal(r.outcome, 'refused');
    assert.ok(r.times.refused > r.times.heal);
    assert.deepEqual(r.checkedBeforeHeal, ['a1', 'a3', 'a4']);
    assert.equal(r.converged, true);
    assert.equal(r.ordersAgree, true);
  });
}

test('scenario issue: the linear chain turns the offline signature into a fork, the DAG surfaces nothing', () => {
  assert.ok(runScenario('issue', { seed: 1, model: 'linear' }).conflicts.fork >= 1);
  const dag = runScenario('issue', { seed: 1, model: 'dag' });
  assert.deepEqual(dag.conflicts, { fork: 0, equivocation: 0 });
  assert.ok(dag.concurrent >= 1, 'the concurrency is still there, merged');
});

test('scenario issue with background traffic: the DAG never surfaces a conflict', () => {
  for (let seed = 1; seed <= 5; seed++) {
    const r = runScenario('issue', { seed, model: 'dag', background: 5 });
    assert.deepEqual(r.conflicts, { fork: 0, equivocation: 0 }, 'seed ' + seed);
    assert.equal(r.outcome, 'refused', 'seed ' + seed);
    assert.equal(r.converged, true, 'seed ' + seed);
  }
});

test('scenario: the same seed gives byte-identical results', () => {
  const a = JSON.stringify(runScenario('issue', { seed: 4, model: 'linear', background: 5 }));
  const b = JSON.stringify(runScenario('issue', { seed: 4, model: 'linear', background: 5 }));
  assert.equal(a, b);
  assert.notEqual(a, JSON.stringify(runScenario('issue', { seed: 5, model: 'linear', background: 5 })));
});

test('scenario: an unknown scenario name is an error that lists the known ones', () => {
  assert.throws(() => runScenario('nope', { seed: 1, model: 'dag' }), new RegExp(SCENARIOS.join('.*')));
});
