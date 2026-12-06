'use strict';

// A discrete-event simulator with a virtual clock in milliseconds, a seeded PRNG and
// links that can be cut and restored. Nothing here reads the wall clock or
// Math.random(), so the same seed replays the same run.

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Sim {
  constructor(seed) {
    this.now = 0;
    this.rand = mulberry32(seed);
    this.queue = [];
    this.counter = 0;
    this.events = [];
  }

  at(time, fn) {
    if (time < this.now) throw new Error(`cannot schedule in the past: ${time} < ${this.now}`);
    this.queue.push({ time, n: this.counter++, fn });
  }

  after(delay, fn) { this.at(this.now + delay, fn); }

  run(until = Infinity) {
    while (this.queue.length) {
      let best = 0;
      for (let i = 1; i < this.queue.length; i++) {
        const q = this.queue[i];
        const b = this.queue[best];
        if (q.time < b.time || (q.time === b.time && q.n < b.n)) best = i;
      }
      if (this.queue[best].time > until) break;
      const [next] = this.queue.splice(best, 1);
      this.now = next.time;
      next.fn();
    }
  }

  trace(type, data) {
    this.events.push(Object.assign({ t: this.now, type }, data));
  }
}

function linkKey(a, b) { return a < b ? `${a}|${b}` : `${b}|${a}`; }

class Network {
  constructor(sim) {
    this.sim = sim;
    this.nodes = new Map();
    this.links = new Map();
    this.stats = { sent: 0, delivered: 0, dropped: 0 };
  }

  add(node) { this.nodes.set(node.id, node); }

  // Creates a link that is up, and lets both ends synchronise.
  link(a, b, { latency, jitter }) {
    this.links.set(linkKey(a, b), { a, b, latency, jitter, up: true });
    this.linkUp(a, b);
  }

  cut(a, b) {
    this.links.get(linkKey(a, b)).up = false;
    this.sim.trace('cut', { a, b });
  }

  restore(a, b) {
    this.links.get(linkKey(a, b)).up = true;
    this.sim.trace('restore', { a, b });
    this.linkUp(a, b);
  }

  linkUp(a, b) {
    this.sim.after(0, () => {
      this.nodes.get(a).onLinkUp(b);
      this.nodes.get(b).onLinkUp(a);
    });
  }

  isUp(a, b) {
    const link = this.links.get(linkKey(a, b));
    return Boolean(link && link.up);
  }

  neighbours(id) {
    const out = [];
    for (const link of this.links.values()) {
      if (!link.up) continue;
      if (link.a === id) out.push(link.b);
      else if (link.b === id) out.push(link.a);
    }
    return out.sort();
  }

  // Latency plus uniform jitter, at least 1 ms. A message on a link that is down when it
  // is sent, or that goes down before it arrives, is lost.
  send(from, to, msg) {
    this.stats.sent++;
    const link = this.links.get(linkKey(from, to));
    if (!link || !link.up) { this.stats.dropped++; return; }
    const delay = Math.max(1, Math.round(link.latency + (this.sim.rand() * 2 - 1) * link.jitter));
    this.sim.after(delay, () => {
      if (!this.isUp(from, to)) { this.stats.dropped++; return; }
      this.stats.delivered++;
      this.nodes.get(to).receive(from, msg);
    });
  }
}

module.exports = { Sim, Network, mulberry32 };
