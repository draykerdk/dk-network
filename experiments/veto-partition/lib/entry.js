'use strict';

// A provisional encoding of one veto-chain entry, made only for this experiment.
// The entry format is the subject of uid#5 ("Specify one entry of the veto chain");
// nothing here is that specification. Three stand-ins are named as such:
//
// - Standing. UID requires that an entry prove its signer is a member with standing in
//   the affected context without revealing who they are. Here the signer uses a
//   pseudonymous key that appears in a roster for the context, signed by a registry
//   key. Verifiers learn the pseudonym, not the person, but the registry knows both:
//   this tests propagation, not anonymity.
// - Sealed grounds. Grounds are carried in clear. Sealing them for triage is not tested.
// - Node directory. Nodes and their operators are listed by the same registry, so that
//   "independent" can be checked as "different operator".

const { canonical, sha256, sign, verify } = require('./crypto');

const KINDS = new Set(['genesis', 'veto', 'execution']);

function decisionAddress(body) {
  return sha256(canonical(body));
}

function makeRoster(registryKey, context, memberPubs) {
  const body = { context, members: memberPubs.slice().sort() };
  return Object.assign(body, { registry: registryKey.pub, sig: sign(registryKey, 'roster:' + canonical(body)) });
}

function makeDirectory(registryKey, nodes) {
  const body = { nodes: nodes.map((n) => ({ pub: n.pub, operator: n.operator })).sort((a, b) => (a.pub < b.pub ? -1 : 1)) };
  return Object.assign(body, { registry: registryKey.pub, sig: sign(registryKey, 'directory:' + canonical(body)) });
}

function rosterValid(roster, registryPub) {
  return Boolean(roster) && roster.registry === registryPub &&
    verify(registryPub, 'roster:' + canonical({ context: roster.context, members: roster.members }), roster.sig);
}

function directoryValid(directory, registryPub) {
  return Boolean(directory) && directory.registry === registryPub &&
    verify(registryPub, 'directory:' + canonical({ nodes: directory.nodes }), directory.sig);
}

function operatorOf(directory, pub) {
  const node = directory.nodes.find((n) => n.pub === pub);
  return node ? node.operator : null;
}

function body(entry) {
  const rest = Object.assign({}, entry);
  delete rest.sig;
  return rest;
}

function signEntry(key, fields) {
  const unsigned = {
    v: 1,
    kind: fields.kind,
    context: fields.context,
    decision: fields.decision,
    grounds: fields.grounds,
    prev: fields.prev.slice(),
    author: key.pub,
    seq: fields.seq,
    signed_at: fields.signed_at,
  };
  return Object.assign(unsigned, { sig: sign(key, 'entry:' + canonical(unsigned)) });
}

function entryId(entry) {
  return sha256(canonical(body(entry)));
}

// What every node checks before it stores or relays an entry, apart from the link to
// the previous entry, which the replica checks because only it knows what it holds.
function checkEntry(entry, ctx) {
  if (!entry || !KINDS.has(entry.kind)) return { ok: false, reason: 'unknown-kind' };
  if (!verify(entry.author, 'entry:' + canonical(body(entry)), entry.sig)) return { ok: false, reason: 'bad-signature' };
  if (entry.kind === 'genesis') {
    return entry.author === ctx.registryPub ? { ok: true } : { ok: false, reason: 'no-standing' };
  }
  if (entry.kind === 'veto') {
    const roster = ctx.roster;
    const standing = rosterValid(roster, ctx.registryPub) && roster.context === entry.context && roster.members.includes(entry.author);
    return standing ? { ok: true } : { ok: false, reason: 'no-standing' };
  }
  const listed = directoryValid(ctx.directory, ctx.registryPub) && operatorOf(ctx.directory, entry.author) !== null;
  return listed ? { ok: true } : { ok: false, reason: 'no-standing' };
}

module.exports = {
  decisionAddress, makeRoster, makeDirectory, directoryValid, operatorOf, signEntry, entryId, checkEntry,
};
