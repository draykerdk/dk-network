# Carry one veto through a network partition

A small experiment that anyone can rerun, for open function [dk-network#5](https://github.com/draykerdk/dk-network/issues/5). A veto is signed on a disconnected device. The network splits in two, and the device reconnects to one side. At least three independent nodes check the entry. The partition heals, and an execution layer that was about to carry out the contested action refuses it once the entry arrives.

It is a simulation. No part of the Dk Network runs. The results and their limits are in **[REPORT.md](./REPORT.md)**.

## Run it

Requires Node.js 20 or newer. Nothing to install.

```sh
npm test                                  # the test suite
node run.js                               # the issue's sequence, seed 1, both chain models
node run.js --scenario all --model dag    # issue, executed-in-partition, forged, equivocation
node run.js --sweep 200 --background 5    # 200 seeds, with ordinary concurrent activity
node run.js --seed 9 --json               # machine-readable; same seed, same bytes
```

## Files

| File | Role |
|---|---|
| `lib/crypto.js` | Canonical JSON, SHA-256, Ed25519 keys derived from a seed (`node:crypto`) |
| `lib/entry.js` | The experiment's provisional entry, plus the standing (roster) and node-directory stand-ins. The real format is [uid#5](https://github.com/draykerdk/uid/issues/5). |
| `lib/chain.js` | A node's replica, as a `linear` chain or a `dag`. Forks, equivocation, causal order. |
| `lib/sim.js` | Virtual clock, seeded randomness, links that can be cut and restored |
| `lib/node.js` | Check, attest, relay, acknowledge, synchronise on link-up, accept at three operators |
| `lib/executor.js` | The execution layer: refuse, hold or execute. Detects executions that were unaware of a veto or ignored it. |
| `lib/world.js` | Builds keys, stand-ins, genesis, nodes and links |
| `scenarios.js` | The timeline and its variants, and the seed sweep |
| `run.js` | Command line |
| `test/` | `node --test` suites |

Code under the MIT license ([LICENSE](./LICENSE)). The report is licensed CC BY 4.0, like the rest of this repository's documentation.
