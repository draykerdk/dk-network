'use strict';

// The operational layer that is about to carry out a decision. Before it executes, it
// checks its node's replica for vetoes against the decision's address (UID, "What it
// binds"):
//
// - an accepted veto (attested by enough independent operators) -> refused;
// - a veto that passed this node's own checks but is not yet accepted, at the deadline
//   -> held, until it is accepted (then refused);
// - no veto at the deadline -> executed, and the execution is appended to the chain
//   under the same address, so that any node can later set it beside a veto.
//
// It refuses as soon as an accepted veto arrives, not only at the deadline.

const { signEntry, entryId } = require('./entry');

// For every execution of `decision` in the replica, and every veto on it, whether the
// veto was in the execution's own history (ignored) or not (unaware: concurrent, for
// example across a partition).
function findings(replica, decision) {
  const out = [];
  const entries = replica.order().map((id) => [id, replica.get(id)]);
  const vetoes = entries.filter(([, e]) => e.kind === 'veto' && e.decision === decision);
  for (const [execId, e] of entries) {
    if (e.kind !== 'execution' || e.decision !== decision) continue;
    const history = replica.ancestors(execId);
    for (const [vetoId] of vetoes) out.push({ veto: vetoId, execution: execId, kind: history.has(vetoId) ? 'ignored' : 'unaware' });
  }
  return out;
}

class Executor {
  constructor({ node, decision, deadline, context = null }) {
    Object.assign(this, { node, decision, deadline, context });
    this.sim = node.sim;
    this.state = 'pending';
    this.refusedAt = null;
    this.heldAt = null;
    this.executedAt = null;
    this.reported = new Set();
    node.on(() => this.evaluate());
    this.sim.at(deadline, () => this.atDeadline());
  }

  vetoes() {
    return this.node.replica.vetoesOn(this.decision).map(entryId);
  }

  evaluate() {
    if (this.state === 'refused') return;
    if (this.state === 'executed') return this.reportLateVetoes();
    const accepted = this.vetoes().find((id) => this.node.accepted(id));
    if (!accepted) return;
    const from = this.state;
    this.state = 'refused';
    this.refusedAt = this.sim.now;
    this.sim.trace('refused', { node: this.node.id, decision: this.decision, veto: accepted, from });
  }

  atDeadline() {
    this.evaluate();
    if (this.state !== 'pending') return;
    if (this.vetoes().length > 0) {
      this.state = 'held';
      this.heldAt = this.sim.now;
      this.sim.trace('held', { node: this.node.id, decision: this.decision });
      return;
    }
    this.state = 'executed';
    this.executedAt = this.sim.now;
    this.sim.trace('executed', { node: this.node.id, decision: this.decision });
    const genesisEntry = [...this.node.replica.entries.values()].find((e) => e.kind === 'genesis');
    const context = this.context || (genesisEntry ? genesisEntry.context : null);
    this.node.submit(signEntry(this.node.key, {
      kind: 'execution', context,
      decision: this.decision, grounds: null, prev: this.node.replica.prevFor(), seq: this.node.nextSeq(), signed_at: this.sim.now,
    }));
  }

  reportLateVetoes() {
    for (const f of findings(this.node.replica, this.decision)) {
      const key = f.veto + f.execution;
      if (this.reported.has(key)) continue;
      this.reported.add(key);
      this.sim.trace('veto-after-execution', { node: this.node.id, decision: this.decision, veto: f.veto, kind: f.kind });
    }
  }

  findings() { return findings(this.node.replica, this.decision); }
}

module.exports = { Executor, findings };
