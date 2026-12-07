'use strict';

// The scenarios of the experiment. All times are virtual milliseconds.
//
// Topology: side A is four nodes A1..A4 and side B four nodes B1..B4, each side a full
// mesh (20 ms ± 10). Three long links join them: A1-B1, A3-B3, A4-B4 (80 ms ± 30).
// Every node has its own operator. The device D belongs to the member who vetoes; it
// stores and relays but does not attest, and it is offline until it links to A2
// (40 ms ± 20). The execution layer sits on B4.
//
// issue (the sequence of dk-network#5):
//   150  member N signs U (a veto on another decision) at A1; it reaches every node
//   300  device D, offline since the start, signs the veto V on decision X
//   400  the network splits: the three long links are cut
//   500  member M signs W at B2 (side B)
//   600  D reconnects to A2 (side A)
//   700  member P signs Z at A3 (side A)
//  1000  the partition heals
//  1200  B4 was about to execute X
//
// executed-in-partition: the same, with B4's deadline at 800, inside the partition.
// forged: the same, plus at 650 a copy of V with rewritten grounds submitted at A4.
// equivocation: the same, plus at 500 a second device holding D's key signs another veto
//   V' on X with V's sequence number, on side B at B2.
// omission: A2 withholds relay and attestations (silent node); D connects to both A2 and A3
//   (multi-peer submission), so the veto still reaches 3 independent operators on side A.
// background: n more entries, signed at seeded times in [1, 1400] by roster members at
//   seeded nodes, to load the chain with ordinary concurrent activity.

const { signEntry, entryId, decisionAddress } = require('./lib/entry');
const { buildWorld } = require('./lib/world');
const { Executor } = require('./lib/executor');

const SCENARIOS = ['issue', 'executed-in-partition', 'forged', 'equivocation', 'omission'];
const LAN = { latency: 20, jitter: 10 };
const WAN = { latency: 80, jitter: 30 };
const DEVICE = { latency: 40, jitter: 20 };
const A = ['A1', 'A2', 'A3', 'A4'];
const B = ['B1', 'B2', 'B3', 'B4'];
const CROSS = [['A1', 'B1'], ['A3', 'B3'], ['A4', 'B4']];
const BACKGROUND_MEMBERS = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'];

const X = decisionAddress({ decision: 'close the shared workshop on Saturdays', context: 'ctx:commons' });
const Y = decisionAddress({ decision: 'move the shared archive to a new host', context: 'ctx:commons' });

const T = { u: 150, sign: 300, partition: 400, w: 500, reconnect: 600, forged: 650, z: 700, heal: 1000 };

function mesh(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) out.push([ids[i], ids[j], LAN]);
  return out;
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

function runScenario(name, { seed = 1, model = 'dag', background = 0 } = {}) {
  if (!SCENARIOS.includes(name)) throw new Error(`unknown scenario "${name}"; known: ${SCENARIOS.join(', ')}`);
  const deadline = name === 'executed-in-partition' ? 800 : 1200;
  const w = buildWorld({
    seed,
    model,
    members: ['D', 'N', 'P', 'M'].concat(BACKGROUND_MEMBERS),
    nodes: A.concat(B).map((id) => ({ id, operator: id.toLowerCase(), silent: name === 'omission' && id === 'A2' }))
      .concat([{ id: 'D', operator: 'device', attests: false }]),
    links: mesh(A).concat(mesh(B), CROSS.map(([a, b]) => [a, b, WAN])),
  });
  const { sim, net, nodes } = w;
  const labels = new Map([[entryId(w.genesis), 'G']]);
  const seqs = new Map();

  function signAt(member, node, decision, label, extra) {
    const seq = (seqs.get(member) || 0) + 1;
    seqs.set(member, seq);
    const entry = signEntry(w.keys.members[member], Object.assign({
      kind: 'veto', context: w.context, decision, prev: nodes[node].replica.prevFor(), seq, signed_at: sim.now,
      grounds: { intention: `${label}: keep what the decision would remove`, motives: 'stated by the member', scope: 'members of the context', facts: 'stated by the member' },
    }, extra));
    labels.set(entryId(entry), label);
    return entry;
  }

  const executor = new Executor({ node: nodes.B4, decision: X, deadline });
  let V = null;
  let forged = null;

  sim.at(T.u, () => nodes.A1.submit(signAt('N', 'A1', Y, 'U')));
  sim.at(T.sign, () => {
    const entry = signAt('D', 'D', X, 'V');
    V = entryId(entry);
    sim.trace('signed', { node: 'D', id: V });
    nodes.D.submit(entry);
  });
  sim.at(T.partition, () => CROSS.forEach(([a, b]) => net.cut(a, b)));
  sim.at(T.w, () => nodes.B2.submit(signAt('M', 'B2', Y, 'W')));
  if (name === 'equivocation') {
    sim.at(T.w, () => {
      seqs.set('D', 0);
      // A second device holding D's key, attached on side B: it knows side B's state, not V.
      nodes.B2.submit(signAt('D', 'B2', X, "V'", { grounds: { intention: 'a different account of the same veto' } }));
    });
  }
  sim.at(T.reconnect, () => {
    net.link('D', 'A2', DEVICE);
    if (name === 'omission') net.link('D', 'A3', DEVICE);
  });
  if (name === 'forged') {
    sim.at(T.forged, () => {
      const copy = JSON.parse(JSON.stringify(nodes.D.replica.get(V)));
      copy.grounds = Object.assign({}, copy.grounds, { facts: 'rewritten by someone who did not sign' });
      forged = entryId(copy);
      labels.set(forged, 'V*');
      nodes.A4.submit(copy);
    });
  }
  sim.at(T.z, () => nodes.A3.submit(signAt('P', 'A3', Y, 'Z')));
  sim.at(T.heal, () => CROSS.forEach(([a, b]) => net.restore(a, b)));

  const all = A.concat(B);
  for (let i = 1; i <= background; i++) {
    const at = 1 + Math.floor(sim.rand() * 1400);
    const node = all[Math.floor(sim.rand() * all.length)];
    const member = BACKGROUND_MEMBERS[(i - 1) % BACKGROUND_MEMBERS.length];
    sim.at(at, () => nodes[node].submit(signAt(member, node, Y, 'bg' + i)));
  }

  sim.run();

  const ev = sim.events;
  const first = (pred) => { const e = ev.find(pred); return e ? e.t : null; };
  const last = (pred) => { const es = ev.filter(pred); return es.length ? es[es.length - 1].t : null; };
  const isV = (e) => e.id === V;
  const onA = (e) => A.includes(e.node);

  const times = {
    sign: T.sign,
    partition: T.partition,
    reconnect: T.reconnect,
    firstCheck: first((e) => e.type === 'stored' && isV(e) && onA(e)),
    acceptedFirst: first((e) => e.type === 'accepted' && isV(e) && onA(e)),
    acceptedAllA: A.every((n) => ev.some((e) => e.type === 'accepted' && isV(e) && e.node === n))
      ? last((e) => e.type === 'accepted' && isV(e) && onA(e)) : null,
    heal: T.heal,
    arrivedB4: first((e) => e.type === 'stored' && isV(e) && e.node === 'B4'),
    deadline,
    refused: executor.refusedAt,
    held: executor.heldAt,
    executed: executor.executedAt,
  };
  const minus = (a, b) => (a === null || b === null ? null : a - b);
  const durations = {
    reconnectToFirstCheck: minus(times.firstCheck, times.reconnect),
    reconnectToAccepted: minus(times.acceptedFirst, times.reconnect),
    reconnectToAcceptedAllA: minus(times.acceptedAllA, times.reconnect),
    healToArrivalB4: minus(times.arrivedB4, times.heal),
    healToRefusal: minus(times.refused, times.heal),
    signToRefusal: minus(times.refused, times.sign),
  };

  const checkedBeforeHeal = [...new Set(ev.filter((e) => e.type === 'stored' && isV(e) && e.t < T.heal && e.node !== 'D')
    .map((e) => nodes[e.node].operator))].sort();

  const holders = Object.values(nodes).filter((n) => !n.silent);
  const idSets = holders.map((n) => [...n.replica.entries.keys()].sort().join());
  const orders = holders.map((n) => n.replica.order().join());
  const conflicts = { fork: 0, equivocation: 0 };
  for (const c of nodes.B4.replica.conflicts()) conflicts[c.type]++;
  const label = (id) => labels.get(id) || (nodes.B4.replica.get(id) && nodes.B4.replica.get(id).kind === 'execution' ? 'EXEC' : id.slice(0, 8));

  return {
    scenario: name,
    model,
    seed,
    background,
    outcome: executor.state,
    times,
    durations,
    checkedBeforeHeal,
    operatorsAtB4: V && nodes.B4.replica.has(V) ? nodes.B4.operatorsFor(V).length : 0,
    conflicts,
    concurrent: nodes.B4.replica.stats().concurrent,
    duplicates: { total: holders.reduce((s, n) => s + n.duplicates, 0), ofVeto: ev.filter((e) => e.type === 'duplicate' && isV(e)).length },
    messages: Object.assign({}, net.stats),
    converged: new Set(idSets).size === 1 && holders.every((n) => n.replica.stats().pending === 0),
    ordersAgree: new Set(orders).size === 1,
    order: nodes.B4.replica.order().map(label),
    findings: executor.findings().map((f) => ({ veto: label(f.veto), execution: label(f.execution), kind: f.kind })),
    forged: forged === null ? null : {
      rejectedBy: ev.filter((e) => e.type === 'reject' && e.id === forged).map((e) => e.node),
      storedBy: holders.filter((n) => n.replica.has(forged)).map((n) => n.id),
    },
  };
}

function sweep({ scenario = 'issue', model = 'dag', seeds = 200, background = 0 } = {}) {
  const runs = [];
  for (let seed = 1; seed <= seeds; seed++) runs.push(runScenario(scenario, { seed, model, background }));
  const keys = Object.keys(runs[0].durations);
  const durations = {};
  for (const k of keys) {
    const values = runs.map((r) => r.durations[k]).filter((v) => v !== null).sort((a, b) => a - b);
    durations[k] = { n: values.length, min: values[0] ?? null, median: percentile(values, 0.5), p95: percentile(values, 0.95), max: values[values.length - 1] ?? null };
  }
  const outcomes = {};
  for (const r of runs) outcomes[r.outcome] = (outcomes[r.outcome] || 0) + 1;
  const mean = (f) => Number((runs.reduce((s, r) => s + f(r), 0) / runs.length).toFixed(2));
  return {
    scenario, model, seeds, background, outcomes, durations,
    conflictsMean: { fork: mean((r) => r.conflicts.fork), equivocation: mean((r) => r.conflicts.equivocation) },
    runsWithConflict: runs.filter((r) => r.conflicts.fork + r.conflicts.equivocation > 0).length,
    concurrentMean: mean((r) => r.concurrent),
    duplicatesMean: mean((r) => r.duplicates.total),
    duplicatesOfVetoMean: mean((r) => r.duplicates.ofVeto),
    messagesMean: mean((r) => r.messages.sent),
    converged: runs.filter((r) => r.converged).length,
    ordersAgree: runs.filter((r) => r.ordersAgree).length,
    checkedBeforeHealMin: Math.min(...runs.map((r) => r.checkedBeforeHeal.length)),
  };
}

module.exports = { runScenario, sweep, SCENARIOS };
