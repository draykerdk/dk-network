'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const RUN = path.join(__dirname, '..', 'run.js');

function run(args) {
  return spawnSync(process.execPath, [RUN].concat(args), { encoding: 'utf8' });
}

test('cli: the default run prints the issue scenario for both chain models', () => {
  const r = run([]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /issue · linear · seed 1/);
  assert.match(r.stdout, /issue · dag · seed 1/);
  assert.match(r.stdout, /outcome\s+refused/);
});

test('cli: --json prints results that parse, and the same seed prints the same bytes', () => {
  const a = run(['--scenario', 'forged', '--model', 'dag', '--seed', '9', '--json']);
  const b = run(['--scenario', 'forged', '--model', 'dag', '--seed', '9', '--json']);
  assert.equal(a.status, 0, a.stderr);
  assert.equal(a.stdout, b.stdout);
  const parsed = JSON.parse(a.stdout);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].scenario, 'forged');
});

test('cli: --sweep summarises many seeds', () => {
  const r = run(['--sweep', '5', '--model', 'dag', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const [s] = JSON.parse(r.stdout);
  assert.equal(s.seeds, 5);
  assert.equal(s.converged, 5);
  assert.ok(s.durations.healToRefusal.median > 0);
});

test('cli: a bad argument exits non-zero with a usage line', () => {
  const r = run(['--model', 'tree']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /usage: node run.js/);
});
