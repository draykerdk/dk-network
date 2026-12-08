'use strict';

// Builds a simulated world: keys, the roster and node directory stand-ins, the genesis
// every node starts with, nodes and links. Shared by the tests and the scenarios.

const { keyFromSeed } = require('./crypto');
const { makeRoster, makeDirectory, signEntry } = require('./entry');
const { Sim, Network } = require('./sim');
const { Node } = require('./node');

const CONTEXT = 'ctx:commons';

function buildWorld({ seed, model, members, nodes, links, threshold = 3 }) {
  const sim = new Sim(seed);
  const net = new Network(sim);
  const registry = keyFromSeed('registry', seed);
  const keys = { registry, members: {}, nodes: {}, outsider: keyFromSeed('outsider', seed) };
  for (const m of members) keys.members[m] = keyFromSeed('member:' + m, seed);
  for (const n of nodes) keys.nodes[n.id] = keyFromSeed('node:' + n.id, seed);

  const ctx = {
    registryPub: registry.pub,
    roster: makeRoster(registry, CONTEXT, members.map((m) => keys.members[m].pub)),
    directory: makeDirectory(registry, nodes.filter((n) => n.attests !== false).map((n) => ({ pub: keys.nodes[n.id].pub, operator: n.operator }))),
  };
  const genesis = signEntry(registry, { kind: 'genesis', context: CONTEXT, decision: null, grounds: null, prev: [], seq: 0, signed_at: 0 });

  const byId = {};
  for (const n of nodes) {
    byId[n.id] = new Node({ id: n.id, operator: n.operator, key: keys.nodes[n.id], attests: n.attests !== false, silent: Boolean(n.silent), model, ctx, net, sim, threshold });
    byId[n.id].preload(genesis);
  }
  for (const [a, b, opts] of links) net.link(a, b, opts);
  return { sim, net, nodes: byId, keys, ctx, genesis, context: CONTEXT };
}

module.exports = { buildWorld, CONTEXT };
