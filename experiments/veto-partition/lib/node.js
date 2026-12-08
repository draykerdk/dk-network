'use strict';

// A node that keeps a replica of the veto chain. It checks an entry's signature, the
// standing of its signer and its link to the previous entries before it stores or
// relays it; it then attests the check with its own key and relays the entry, with the
// attestations it has, to every neighbour except the one it came from. An entry is
// accepted at a node once attestations from at least `threshold` distinct operators
// are known there: "independent nodes on the route, at least three".

const { sign, verify } = require('./crypto');
const { entryId, checkEntry, operatorOf } = require('./entry');
const { Replica } = require('./chain');

class Node {
  constructor({ id, operator, key, attests = true, silent = false, model, ctx, net, sim, threshold = 3 }) {
    Object.assign(this, { id, operator, key, attests, silent, ctx, net, sim, threshold });
    this.replica = new Replica({ model });
    this.atts = new Map();
    this.origin = new Map();
    this.acceptedIds = new Set();
    this.listeners = [];
    this.duplicates = 0;
    this.rejected = 0;
    this.seqCounter = 0;
    net.add(this);
  }

  nextSeq() {
    this.seqCounter += 1;
    return this.seqCounter;
  }

  on(listener) { this.listeners.push(listener); }

  emit(event, id) { for (const l of this.listeners) l(event, id, this); }

  // Entries every node holds before the run starts (the genesis).
  preload(entry) {
    this.replica.add(entry);
  }

  // An entry signed by a member or process using this node.
  submit(entry) {
    this.handle(null, entry, []);
  }

  receive(from, msg) {
    if (msg.t === 'entry') this.handle(from, msg.entry, msg.atts || []);
    else if (msg.t === 'att') this.acknowledged(msg.id, msg.atts);
    else if (msg.t === 'sync') this.answerSync(from, new Set(msg.ids));
  }

  onLinkUp(peer) {
    if (this.silent) return;
    const ids = [...this.replica.entries.keys(), ...this.replica.pending.keys()].sort();
    this.net.send(this.id, peer, { t: 'sync', ids });
  }

  answerSync(peer, theirs) {
    if (this.silent) return;
    for (const id of this.replica.order()) {
      if (!theirs.has(id)) this.net.send(this.id, peer, this.message(id));
    }
  }

  message(id) {
    const atts = [...this.attestations(id).entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([pub, a]) => ({ pub, operator: a.operator, sig: a.sig }));
    return { t: 'entry', entry: this.replica.get(id), atts };
  }

  attestations(id) {
    if (!this.atts.has(id)) this.atts.set(id, new Map());
    return this.atts.get(id);
  }

  // The operator comes from the directory, never from the message.
  mergeAttestations(id, atts) {
    const mine = this.attestations(id);
    for (const a of atts) {
      if (mine.has(a.pub)) continue;
      const operator = operatorOf(this.ctx.directory, a.pub);
      if (operator === null || !verify(a.pub, 'att:' + id, a.sig)) continue;
      mine.set(a.pub, { operator, sig: a.sig });
    }
  }

  operatorsFor(id) {
    return [...new Set([...this.attestations(id).values()].map((a) => a.operator))].sort();
  }

  accepted(id) {
    return this.replica.has(id) && this.operatorsFor(id).length >= this.threshold;
  }

  acknowledged(id, atts) {
    this.mergeAttestations(id, atts);
    this.checkAccepted(id);
  }

  handle(from, entry, atts) {
    const id = entryId(entry);
    if (this.replica.has(id) || this.replica.pending.has(id)) {
      if (from !== null) this.duplicates++;
      this.sim.trace('duplicate', { node: this.id, id });
      this.mergeAttestations(id, atts);
      this.checkAccepted(id);
      return;
    }
    const check = checkEntry(entry, this.ctx);
    if (!check.ok) return this.reject(id, check.reason);
    const status = this.replica.add(entry);
    if (status === 'invalid') return this.reject(id, 'invalid-shape');
    this.mergeAttestations(id, atts);
    this.origin.set(id, from);
    if (status === 'orphan') {
      this.sim.trace('orphan', { node: this.id, id });
      return;
    }
    this.store(id);
  }

  reject(id, reason) {
    this.rejected++;
    this.sim.trace('reject', { node: this.id, id, reason });
  }

  store(id) {
    const entry = this.replica.get(id);
    if (this.silent) {
      this.sim.trace('omitted', { node: this.id, id, kind: entry.kind });
      this.emit('added', id);
      this.checkAccepted(id);
      for (const released of this.replica.drainOrphans()) {
        const rid = entryId(released);
        if (this.replica.add(released) === 'added') this.store(rid);
      }
      return;
    }
    if (this.attests) this.attestations(id).set(this.key.pub, { operator: this.operator, sig: sign(this.key, 'att:' + id) });
    this.sim.trace('stored', { node: this.id, id, kind: entry.kind });
    const origin = this.origin.get(id);
    for (const peer of this.net.neighbours(this.id)) {
      if (peer !== origin) this.net.send(this.id, peer, this.message(id));
    }
    // Relaying skips the node the entry came from, so without this acknowledgement the
    // first nodes on the route would never learn that later nodes checked it.
    if (origin !== null && origin !== undefined && this.attests) {
      this.net.send(this.id, origin, { t: 'att', id, atts: this.message(id).atts.filter((a) => a.pub === this.key.pub) });
    }
    this.emit('added', id);
    this.checkAccepted(id);
    for (const released of this.replica.drainOrphans()) {
      const rid = entryId(released);
      if (this.replica.add(released) === 'added') this.store(rid);
    }
  }

  checkAccepted(id) {
    if (this.acceptedIds.has(id) || !this.accepted(id)) return;
    this.acceptedIds.add(id);
    this.sim.trace('accepted', { node: this.id, id, operators: this.operatorsFor(id).length });
    this.emit('accepted', id);
  }
}

module.exports = { Node };
