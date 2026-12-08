# Carrying one veto through a network partition: report

> **Status:** Working research baseline toward the base MVP. This experiment and its provisional design choices are an initial step to test and implement against—not a permanent commitment. They may evolve or be replaced entirely if a stronger mechanism proves better in practice.

This is the report of open function [dk-network#5](https://github.com/draykerdk/dk-network/issues/5). It covers a small experiment that anyone can rerun. A veto is signed on a disconnected device. The network splits in two. The device reconnects to one side, and the entry propagates and is checked by at least three independent nodes. Then the partition heals, and an execution layer that was about to carry out the contested action refuses it once the entry arrives. The issue asks what happens to ordering, duplicates and conflicting histories, and how long each step takes.

The experiment is a simulation. No part of the Dk Network runs, and nothing here should be read as evidence that it does. What the simulation can show is how the rules written in the [UID README](https://uid.drayker.org/#the-veto-chain) ("The veto chain") and in this repository's README ("Carrying the veto chain") behave when they are carried out exactly. It also shows which of those rules need more precision before anyone can build against them.

## In short

- **The sequence holds.** In the scripted run (seed 1), the veto is signed offline at 300 ms. Four independent operators on the reconnected side check it before the heal. The execution layer refuses the action 154 ms after the partition heals. Across 200 seeds, refusal comes a median of 151 ms after the heal (p95 182 ms).
- **Refusal is a race against the deadline.** After the heal, the execution layer acts on an out-of-date view for one synchronisation round trip: 108 to 204 ms here. In 1 run of 200, the veto arrived 4 ms after the deadline and the action was executed. Any node then detected that execution as concurrent with the veto.
- **Inside a partition, the chain can only detect.** When the deadline falls inside the partition, the action executes in 200 runs of 200. After the heal, every node finds the execution next to the veto and can tell it apart from an execution that ignored a veto it had already received.
- **A strictly linear chain turns every offline signature into a fork.** With one previous entry per record, as the UID README words it, every run surfaced at least one fork for human review, even though no history was contested. With ordinary concurrent activity the average rises from 1.81 to 4.87 forks per run. If each entry names every head its signer knew (a hash-linked DAG), none of the 600 runs surfaced a false alarm, and the one real conflict (equivocation) was still surfaced in 200 runs of 200.
- **Forged entries die at the first node.** A copy of the veto with rewritten grounds was rejected by the first node it reached. No node stored or relayed it.
- **Multi-peer submission defeats a silent gateway.** When `A2` omits relays and attestations (`omission` scenario), reconnecting `D` to a second peer (`A3`) still reaches 3 independent operators before the heal and refuses the action in 200 runs of 200.
- **Ordering converges without trusting clocks.** Every replica ended with the same entries in the same order in every run of every scenario. That order is strictly causal, breaking ties deterministically by entry id so no author can manipulate ordering via forged `signed_at` timestamps.

## What was built

A single Node.js program with no dependencies (`run.js`, `scenarios.js`, `lib/`). It uses real Ed25519 signatures and SHA-256 hashes from `node:crypto`, a discrete-event simulator with a virtual clock in milliseconds, and a seeded pseudo-random generator. The same seed gives the same output, byte for byte.

**Entries.** Each entry is signed, and its id is the SHA-256 of its canonical encoding without the signature. An entry carries `kind`, `context`, the contested decision's address, `grounds`, `prev`, the author's key, a per-author sequence number and the author's claimed signing time. The decision's address is the SHA-256 of the decision's canonical body, standing in for the network's function addressing. This encoding is provisional and was made only for this experiment. The format of an entry is the subject of [uid#5](https://github.com/draykerdk/uid/issues/5).

**Nodes.** Before it stores or relays an entry, a node checks the signature, the signer's standing and the link to the previous entries. It then signs an attestation of that check and relays the entry, with every attestation it knows, to each neighbour except the one the entry came from. It also returns its own attestation to that neighbour. An entry is *accepted* at a node once that node knows valid attestations from at least three distinct operators. When a link comes up, the two ends exchange the ids they hold and send each other what is missing, in causal order (anti-entropy).

**Execution layer.** It sits on one node and is about to carry out decision X. It checks that node's replica:

- **Refused:** an accepted veto against X is known. The layer refuses as soon as such a veto arrives, not only at the deadline.
- **Held:** at the deadline, a veto against X has passed this node's own checks but is not yet accepted.
- **Executed:** no veto against X is known at the deadline. The execution is then appended to the chain under X's address.

For each pair of a veto and an execution at the same address, any node can say whether the veto was part of the execution's own history (*ignored*) or not (*unaware*).

**Two chain models**, behind one interface:

- `linear`: each entry names one previous entry, the causally deepest head (breaking ties by smallest entry id, never by author-claimed `signed_at`). Two valid entries on the same previous entry are a fork, surfaced for human review.
- `dag`: each entry names every head its signer knew. Entries signed in parallel are concurrency, which the next entry merges. Only equivocation is surfaced: one author signing two different entries with the same sequence number.

Both models keep every valid entry. Nothing is dropped, and nothing is settled by majority.

### Stand-ins, named as such

- **Standing.** UID requires an entry to prove that its signer has standing in the affected context without revealing who they are. Here the signer uses a pseudonymous key that appears in a roster for the context, and a registry key signs that roster. Verifiers see the pseudonym, not the person, but the registry knows both. The experiment tests propagation. It does not test anonymity.
- **Sealed grounds.** Grounds travel in clear text. Sealing them so that only triage can read them is not tested.
- **Independence.** "Independent" means "a different operator in a directory the registry signs". The experiment assumes the directory is honest. It does not test how independence would be established against a well-resourced actor.
- **Channels.** Links deliver what they carry and never alter it. Living Cryptography is not modelled.

### Topology and timing assumptions

Side A has four nodes (A1 to A4) and side B has four (B1 to B4). Each side is a full mesh with 20 ± 10 ms per message. Three long links join the sides, A1–B1, A3–B3 and A4–B4, at 80 ± 30 ms. Each node has its own operator. The device D belongs to the member who vetoes: it stores and relays, but it does not attest. It is offline until it links to A2 (40 ± 20 ms). The execution layer is on B4. Jitter is uniform. A message on a link that is down, or that goes down before the message arrives, is lost.

| ms | event |
|---:|---|
| 150 | member N signs U, a veto on another decision, at A1. It reaches every node. |
| 300 | device D, offline since the start, signs the veto **V** on decision X |
| 400 | the network splits: the three long links are cut |
| 500 | member M signs W at B2 (side B) |
| 600 | D reconnects to A2 (side A) |
| 700 | member P signs Z at A3 (side A) |
| 1000 | the partition heals |
| 1200 | B4 was about to execute X |

Variants: `executed-in-partition` moves B4's deadline to 800 ms, inside the partition. `forged` submits a copy of V with rewritten grounds at A4 at 650 ms. `equivocation` gives a second device D's key: at 500 ms it signs another veto V′ on X, with V's sequence number, on side B. `omission` makes A2 silent (stores locally without relaying or attesting) while D reconnects to both A2 and A3 (multi-peer submission). `--background n` adds n ordinary entries, signed at seeded times and nodes, to load the chain with concurrent activity.

## The run, step by step (issue scenario, seed 1)

`node run.js` prints this for both models. The timings are the same in both models, because the chain model changes what is surfaced, not how entries travel.

| step | time | since previous step |
|---|---:|---:|
| veto signed on the disconnected device | 300 ms | |
| network splits | 400 ms | |
| device reconnects to side A | 600 ms | |
| first independent check (A2) | 684 ms | +84 ms |
| accepted by three operators at some node | 715 ms | +31 ms |
| accepted at every node of side A | 719 ms | +4 ms |
| partition heals | 1000 ms | |
| veto reaches the execution layer on B4, attested there by 8 operators | 1154 ms | +154 ms |
| execution layer refuses X | 1154 ms | at arrival, 46 ms before its deadline |

Before the heal, the veto was checked by four independent operators (a1 to a4), all on the side the device reconnected to.

## Across 200 seeds

`node run.js --sweep 200` (and `--background 5`, `--background 20`). Durations are in virtual milliseconds.

| issue scenario | median | p95 | min | max |
|---|---:|---:|---:|---:|
| reconnect → first independent check | 81 | 105 | 44 | 113 |
| reconnect → accepted (3 operators) | 111 | 137 | 69 | 144 |
| reconnect → accepted on all of side A | 123 | 149 | 84 | 161 |
| heal → veto reaches B4 | 151 | 182 | 108 | 204 |
| heal → refusal (199 runs) | 151 | 182 | 108 | 192 |

| | linear | dag |
|---|---:|---:|
| outcome of `issue`, 200 seeds | refused 199, executed 1 | refused 199, executed 1 |
| conflicts surfaced per run, `issue` | 1.81 (200 runs of 200 have one) | 0 (0 runs of 200) |
| … with 5 background entries | 2.17 (200 of 200) | 0 (0 of 200) |
| … with 20 background entries | 4.87 (200 of 200) | 0 (0 of 200) |
| equivocation surfaced, `equivocation` | 200 of 200 | 200 of 200 |
| outcome of `omission` (A2 silent, D → A2+A3) | refused 200 | refused 200 |
| outcome of `executed-in-partition` | executed 200 | executed 200 |
| forged copy stored or relayed, `forged` | 0 of 200 | 0 of 200 |
| replicas converged, same order (every scenario) | 200 of 200 | 200 of 200 |
| fewest operators checking the veto before the heal | 4 | 4 |

Duplicate deliveries per run (both models): 64 in total, 16 of them of the veto, with no background entries; about 146 with 5 background entries and 390 with 20. Messages per run: 163, 321 and 794.

Cost of the cryptography, for scale: an Ed25519 signature took about 36 µs and a verification about 101 µs on one core of a 2.3 GHz Xeon (Node 22). Each node verifies an entry's signature once, together with the roster's, and each attestation once. In the seed-1 run of the issue scenario, that came to 257 verifications across nine nodes, roughly 26 ms of processor time in total. Most of them were attestations.

## Ordering, duplicates and conflicting histories

**Ordering.** Every replica held the same entries in the same order at the end of every run (200 of 200, in every scenario and both models). The order is strictly causal: an entry comes after everything it names, directly or indirectly. Among entries that become ready together, ties are broken deterministically by entry id — never by `signed_at`. A disconnected device's clock cannot be trusted, so "its original order preserved", as the UID README puts it, means causal order anchored by `prev`. A claimed signing time never decides ordering.

**Duplicates.** Relaying to every neighbour delivered the veto 16 extra times in an eight-node network. Each duplicate was recognised by its id and stored once. Duplicates were not pure waste: they carried the attestations that let nodes further along the route accept the entry. One gap appeared while the experiment was being built. Relaying "to every neighbour except the sender" means the first nodes on a route never learn that later nodes checked the entry. The node where the entry entered the network could not reach three attestations. A short acknowledgement, in which each node returns its own attestation to the node it received the entry from, closed the gap. Any real protocol will need an equivalent.

**Conflicting histories.** This is where the two chain models part.

- With one previous entry per record, the offline device signed against the last entry it knew, which was the genesis. Meanwhile U had been appended. The veto therefore forked the chain the moment it arrived, though nobody disputed anything. Every run raised at least one fork for human review. The count grows with ordinary activity, because any two entries signed in parallel, on two sides of a partition or just at the same time, fork a linear chain. A linear chain also has to choose which head to extend when it knows more than one, and that choice is arbitrary.
- With every known head named, the same events merge. The next entry signed by a node that knows both branches names both. Concurrency still happens (2 to 8 branch points per run on average, depending on load), but it is recorded rather than raised. What remains to surface is what actually contradicts: the same signer giving two accounts under the same sequence number. In the `equivocation` scenario that was found on every node after the heal, in 200 runs of 200, with both entries kept.

## Findings

1. **The sequence the issue describes works as written.** The veto survives being signed offline, a partition and a heal, and it binds the execution layer. It needs no help from the side that did not see it.

2. **A veto binds only if it arrives before the action, and right after a heal it cannot always arrive in time.** After a heal, the execution layer's view stays out of date for one synchronisation round trip: 108 to 204 ms in this topology. With a deadline 200 ms after the heal, 1 run in 200 executed. The specification will need a freshness rule. Before it executes a decision that can be contested, the operational layer would first complete synchronisation with a stated number of independent nodes after any change in its connectivity. That rule would have to be stated against round-trip times measured on the real network.

3. **Inside a partition, the veto chain cannot prevent an action. It can only make it detectable afterwards.** In `executed-in-partition`, B4 had no way to know about the veto and executed in every run. After the heal, every node held the execution entry and the veto at the same address. The causal history told them apart: in all these runs the execution was *unaware* of the veto, not *ignored*. UID says that "an action that ignores one is detectable by any node". This experiment confirms that detection works when executions are recorded in the chain under the decision's address. It adds that detection has to separate "unaware" from "ignored", because only the second is a breach. What follows an unaware execution is not specified anywhere yet: reversal, triage, or a member council. Decisions whose effects cannot be undone may need a waiting period longer than the partitions the network expects.

4. **The entry format should name every head the signer knew, not one previous entry.** This is a recommendation for [uid#5](https://github.com/draykerdk/uid/issues/5). With one previous entry, every offline signature becomes a fork, and member councils would receive a steady flow of false conflicts. With all known heads named, ordinary concurrency merges, and the conflicts left to surface are equivocation and rewritten history. The guarantee stays the same: altering or removing an entry still breaks the hashes of everything after it.

5. **Acceptance by three independent operators creates a third state.** A node can hold a veto that passed its own checks but is not yet accepted, for example because fewer than three independent operators can reach it. The execution layer should hold in that state, neither executing nor refusing (`test/executor.test.js` covers it). The specification needs to say how long a hold can last and who resolves one that never reaches acceptance.

6. **A forged entry does not travel.** A veto with rewritten grounds failed the signature check at the first node and was never stored or relayed. The same holds for a correctly signed entry from a key outside the roster (`test/node.test.js`).

7. **Equivocation binds where it is seen and is surfaced everywhere.** A second device holding the member's key signed a different veto during the partition. That veto bound the execution layer on its own side about 460 ms before the heal. After the heal, both vetoes were on every node, kept and flagged. The chain cannot say which account is true. Triage has to decide, and the chain makes sure triage sees both.

8. **Multi-peer submission is required against silent gateways.** In `omission`, `A2` withholds relays and attestations. When `D` connects to both `A2` and `A3`, the veto still reaches 3 independent operators (`a1`, `a3`, `a4`) before the heal and refuses `X` in 200 runs of 200 (median 151 ms after heal, p95 181 ms). If a device submits only to a single silent node, that node can eclipse the entry; real Dk Network clients must gossip to multiple independent peers.

## What this experiment does not show

- Anonymity, sealed grounds, or the proof of standing that UID describes. The roster is a stand-in, and the provisional entry encoding here differs from the full draft envelope in `uid#5` (which also defines `kind: "execution"`).
- Coordinated eclipse attacks or Sybil operators. The experiment counts two nodes under one operator once (`test/node.test.js`), but the directory stand-in is signed by a single simulated registry key — real Dk Network must never depend on a centralized registry.
- Real networks: the latencies are a model, and there is no packet loss on links that are up.
- Scale beyond nine nodes, long partitions, repeated partitions, or a partition that leaves fewer than three independent operators on the device's side. Only the unit test of the hold state covers that last case.
- Triage, councils, and what happens after an unaware execution.

## Rerunning it

Requires Node.js 20 or newer and nothing else.

```sh
cd experiments/veto-partition
npm test                                  # 49 tests
node run.js                               # the issue scenario, seed 1, both chain models
node run.js --scenario all --model dag    # every scenario
node run.js --sweep 200                   # 200 seeds
node run.js --sweep 200 --background 20   # with ordinary concurrent activity
node run.js --scenario forged --seed 9 --json
```

The numbers in this report come from those commands. The same commands give the same numbers.

---

Code under the MIT license (`LICENSE` in this directory). This report is licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), like the rest of the repository's documentation.
