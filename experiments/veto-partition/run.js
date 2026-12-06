#!/usr/bin/env node
'use strict';

// node run.js [--scenario NAME|all] [--model linear|dag|both] [--seed N] [--background N]
//             [--sweep N] [--json]
//
// Runs the experiment and prints what happened. Same arguments, same output, byte for
// byte: everything is driven by the seed and a virtual clock.

const { runScenario, sweep, SCENARIOS } = require('./scenarios');

const USAGE = `usage: node run.js [--scenario ${SCENARIOS.join('|')}|all] [--model linear|dag|both] [--seed N] [--background N] [--sweep N] [--json]`;

function parse(argv) {
  const args = { scenario: 'issue', model: 'both', seed: 1, background: 0, sweep: 0, json: false };
  const int = (v) => { if (!/^\d+$/.test(v || '')) throw new Error('expected a whole number, got ' + v); return Number(v); };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') args.json = true;
    else if (a === '--scenario') args.scenario = argv[++i];
    else if (a === '--model') args.model = argv[++i];
    else if (a === '--seed') args.seed = int(argv[++i]);
    else if (a === '--background') args.background = int(argv[++i]);
    else if (a === '--sweep') args.sweep = int(argv[++i]);
    else throw new Error('unknown argument ' + a);
  }
  if (!['linear', 'dag', 'both'].includes(args.model)) throw new Error('unknown model ' + args.model);
  if (args.scenario !== 'all' && !SCENARIOS.includes(args.scenario)) throw new Error('unknown scenario ' + args.scenario);
  return args;
}

const ms = (v) => (v === null || v === undefined ? '—' : `${v} ms`);

function printRun(r) {
  const t = r.times;
  const d = r.durations;
  const lines = [
    `${r.scenario} · ${r.model} · seed ${r.seed}${r.background ? ` · background ${r.background}` : ''}`,
    `  outcome              ${r.outcome}`,
    `  veto signed offline  ${ms(t.sign)}`,
    `  partition            ${ms(t.partition)}`,
    `  device reconnects    ${ms(t.reconnect)} (side A)`,
    `  first check on A     ${ms(t.firstCheck)}   (+${ms(d.reconnectToFirstCheck)} after reconnect)`,
    `  accepted (3 ops)     ${ms(t.acceptedFirst)}   (+${ms(d.reconnectToAccepted)}); all of side A ${ms(t.acceptedAllA)}`,
    `  checked before heal  ${r.checkedBeforeHeal.length} operators: ${r.checkedBeforeHeal.join(', ')}`,
    `  partition heals      ${ms(t.heal)}`,
    `  veto reaches B4      ${ms(t.arrivedB4)}   (+${ms(d.healToArrivalB4)} after heal), ${r.operatorsAtB4} operators attest it there`,
    `  executor deadline    ${ms(t.deadline)}`,
    `  refused / held / ran ${ms(t.refused)} / ${ms(t.held)} / ${ms(t.executed)}`,
    `  conflicts surfaced   fork ${r.conflicts.fork}, equivocation ${r.conflicts.equivocation} (concurrent branch points ${r.concurrent})`,
    `  duplicates           ${r.duplicates.total} in total, ${r.duplicates.ofVeto} of the veto`,
    `  messages             ${r.messages.sent} sent, ${r.messages.dropped} dropped`,
    `  converged            ${r.converged ? 'yes' : 'NO'}; replicas agree on order: ${r.ordersAgree ? 'yes' : 'NO'}`,
    `  order at B4          ${r.order.join(' ')}`,
  ];
  if (r.findings.length) lines.push(`  findings             ${r.findings.map((f) => `${f.execution} ran ${f.kind} of ${f.veto}`).join('; ')}`);
  if (r.forged) lines.push(`  forged copy          rejected by ${r.forged.rejectedBy.join(', ') || 'nobody'}; stored by ${r.forged.storedBy.join(', ') || 'nobody'}`);
  return lines.join('\n');
}

function printSweep(s) {
  const lines = [`sweep · ${s.scenario} · ${s.model} · seeds 1..${s.seeds}${s.background ? ` · background ${s.background}` : ''}`];
  lines.push(`  outcomes             ${Object.entries(s.outcomes).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  for (const [k, v] of Object.entries(s.durations)) {
    if (!v.n) continue;
    lines.push(`  ${k.padEnd(24)} median ${v.median} · p95 ${v.p95} · min ${v.min} · max ${v.max} ms (n=${v.n})`);
  }
  lines.push(`  conflicts (mean)     fork ${s.conflictsMean.fork}, equivocation ${s.conflictsMean.equivocation}; runs with any ${s.runsWithConflict}/${s.seeds}`);
  lines.push(`  concurrency (mean)   ${s.concurrentMean} branch points`);
  lines.push(`  duplicates (mean)    ${s.duplicatesMean} in total, ${s.duplicatesOfVetoMean} of the veto; messages ${s.messagesMean}`);
  lines.push(`  converged            ${s.converged}/${s.seeds}; orders agree ${s.ordersAgree}/${s.seeds}; fewest operators checking before heal ${s.checkedBeforeHealMin}`);
  return lines.join('\n');
}

function main() {
  let args;
  try {
    args = parse(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${err.message}\n${USAGE}\n`);
    process.exit(2);
  }
  const models = args.model === 'both' ? ['linear', 'dag'] : [args.model];
  const scenarios = args.scenario === 'all' ? SCENARIOS : [args.scenario];
  const results = [];
  for (const scenario of scenarios) {
    for (const model of models) {
      results.push(args.sweep
        ? sweep({ scenario, model, seeds: args.sweep, background: args.background })
        : runScenario(scenario, { seed: args.seed, model, background: args.background }));
    }
  }
  if (args.json) process.stdout.write(JSON.stringify(results, null, 2) + '\n');
  else process.stdout.write(results.map(args.sweep ? printSweep : printRun).join('\n\n') + '\n');
}

main();
