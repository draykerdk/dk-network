'use strict';

// One node's replica of the veto chain, in either of two shapes:
//
// - linear: each entry names one previous entry, as the UID README describes the chain
//   ("each record ... carries the proof of the previous record"). Two valid entries on
//   the same previous entry are a fork, surfaced for human review.
// - dag: each entry names every head its signer knew. Entries signed in parallel are
//   concurrency, merged by the next entry; only equivocation is surfaced.
//
// Both keep every valid entry. Nothing is dropped and nothing is settled by majority.
// The replica checks only the link to previous entries; signatures and standing are
// checked by the node before it calls add().

const { entryId } = require('./entry');

const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

class Replica {
  constructor({ model }) {
    if (model !== 'linear' && model !== 'dag') throw new Error('unknown chain model: ' + model);
    this.model = model;
    this.entries = new Map();
    this.children = new Map();
    this.pending = new Map();
  }

  has(id) { return this.entries.has(id); }

  get(id) { return this.entries.get(id); }

  shapeValid(entry) {
    if (!Array.isArray(entry.prev)) return false;
    if (entry.kind === 'genesis') return entry.prev.length === 0;
    if (entry.prev.length === 0) return false;
    if (new Set(entry.prev).size !== entry.prev.length) return false;
    return this.model === 'dag' || entry.prev.length === 1;
  }

  add(entry) {
    const id = entryId(entry);
    if (this.entries.has(id) || this.pending.has(id)) return 'duplicate';
    if (!this.shapeValid(entry)) return 'invalid';
    if (!entry.prev.every((p) => this.entries.has(p))) {
      this.pending.set(id, entry);
      return 'orphan';
    }
    this.entries.set(id, entry);
    this.children.set(id, new Set());
    for (const p of entry.prev) this.children.get(p).add(id);
    return 'added';
  }

  // Held entries whose previous entries are all present now. They leave the pending set;
  // the caller checks and adds them, which may release more.
  drainOrphans() {
    const ready = [...this.pending.keys()].sort().filter((id) => this.pending.get(id).prev.every((p) => this.entries.has(p)));
    return ready.map((id) => {
      const entry = this.pending.get(id);
      this.pending.delete(id);
      return entry;
    });
  }

  heads() {
    return [...this.entries.keys()].filter((id) => this.children.get(id).size === 0).sort();
  }

  // What a new entry signed here would name as its previous entries.
  // Never relies on author-claimed signed_at: linear picks the deepest causal head,
  // breaking ties deterministically by entry id.
  prevFor() {
    const heads = this.heads();
    if (this.model === 'dag') return heads;
    let best = heads[0];
    let bestDepth = this.ancestors(best).size;
    for (let i = 1; i < heads.length; i++) {
      const h = heads[i];
      const depth = this.ancestors(h).size;
      if (depth > bestDepth || (depth === bestDepth && h < best)) {
        best = h;
        bestDepth = depth;
      }
    }
    return [best];
  }

  ancestors(id) {
    const seen = new Set();
    const stack = this.entries.get(id) ? this.entries.get(id).prev.slice() : [];
    while (stack.length) {
      const next = stack.pop();
      if (seen.has(next) || !this.entries.has(next)) continue;
      seen.add(next);
      stack.push(...this.entries.get(next).prev);
    }
    return seen;
  }

  // Topological order; among entries that are ready together, break ties strictly by
  // entry id. signed_at is an untrusted author claim and never affects ordering.
  order() {
    const remaining = new Map([...this.entries.keys()].map((id) => [id, this.entries.get(id).prev.length]));
    let ready = [...remaining.keys()].filter((id) => remaining.get(id) === 0);
    const out = [];
    while (ready.length) {
      ready.sort(byId);
      const id = ready.shift();
      out.push(id);
      for (const child of this.children.get(id)) {
        remaining.set(child, remaining.get(child) - 1);
        if (remaining.get(child) === 0) ready.push(child);
      }
    }
    return out;
  }

  vetoesOn(decision) {
    return this.order().map((id) => this.entries.get(id)).filter((e) => e.kind === 'veto' && e.decision === decision);
  }

  conflicts() {
    const out = [];
    if (this.model === 'linear') {
      for (const [id, kids] of [...this.children.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
        if (kids.size > 1) out.push({ type: 'fork', at: id, entries: [...kids].sort() });
      }
    }
    const bySlot = new Map();
    for (const [id, e] of this.entries) {
      if (e.kind === 'genesis') continue;
      const slot = `${e.author}|${e.context}|${e.seq}`;
      if (!bySlot.has(slot)) bySlot.set(slot, []);
      bySlot.get(slot).push(id);
    }
    for (const [slot, ids] of [...bySlot.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      if (ids.length < 2) continue;
      const [author, context, seq] = slot.split('|');
      out.push({ type: 'equivocation', author, context, seq: Number(seq), entries: ids.sort() });
    }
    return out;
  }

  stats() {
    let concurrent = 0;
    for (const kids of this.children.values()) if (kids.size > 1) concurrent++;
    return { entries: this.entries.size, pending: this.pending.size, concurrent };
  }
}

module.exports = { Replica };
