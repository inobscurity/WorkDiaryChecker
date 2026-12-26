// Run with: node test/escalated.test.js
// BFM escalated risk thresholds (Schedule 2, Table 2) and where BFM 14-day periods start.
'use strict';

const assert = require('node:assert/strict');
const { check, windowStarts, findRestRuns, RULESETS, H, SLOTS_PER_DAY } = require('../rules.js');

const D = SLOTS_PER_DAY;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// `days` days of rest, with work on the given [day, fromHour, toHour] entries.
function record(days, work) {
  const slots = new Array(days * D).fill('R');
  for (const [day, from, to] of work) {
    for (let i = day * D + H(from); i < day * D + H(to); i++) slots[i] = 'W';
  }
  return slots;
}

const rule = (rs, id) => RULESETS[rs].rules.find((r) => r.id === id);
const breaches = (r, id, kind) => r.breaches.filter((b) => b.ruleId === id && (!kind || b.kind === kind));

test('BFM 14 days counts from the end of a 24-hour rest or of a night rest break', () => {
  // NHVR "Counting time" (BFM): "A BFM solo driver would count a period of 14 days from the end of
  // a rest break of 24 or more continuous hours OR from the end of a night rest break."
  // Rest to 06:00 on day 0, then work 06-18 each day: rests of 12 hours, all night rest breaks.
  const days = [];
  for (let d = 0; d < 20; d++) days.push([d, 6, 18]);
  const runs = findRestRuns(record(20, days).map((v) => v === 'W'));
  const starts = windowStarts(runs, rule('bfm-solo', 'bfm-14d'), 20 * D);
  // Each night rest break ends at 06:00 and starts a period.
  assert.deepEqual(starts.filter((s) => s < 5 * D), [0, 1, 2, 3, 4].map((d) => d * D + H(6)));
});

test('BFM 14-day rest breach without 30 hours over two nights is escalated', () => {
  // Work 06-18 for 13 days, then one 24-hour rest from 18:00 day 12 to 18:00 day 13: only one of
  // the two 24-hour rests, and no 30-hour rest covering two midnight-to-6am periods.
  const work = [[13, 18, 24]];
  for (let d = 0; d < 13; d++) work.push([d, 6, 18]);
  for (let d = 14; d < 16; d++) work.push([d, 6, 18]);
  const r = check(record(16, work), 'bfm-solo');
  const rest = breaches(r, 'bfm-14d', 'rest');
  assert.ok(rest.length);
  assert.equal(rest[0].escalated, true);
  assert.equal(rest[0].severity, 'critical');
  assert.match(rest[0].message, /30 continuous hours/);
});

test('BFM 14-day rest breach with 30 hours over two nights is not escalated', () => {
  // A 36-hour rest from 18:00 day 5 to 06:00 day 7 covers midnight-6am on days 6 and 7, but
  // there's no second 24-hour rest in the 14 days.
  const work = [];
  for (let d = 0; d < 16; d++) if (d !== 6) work.push([d, 6, 18]);
  const r = check(record(16, work), 'bfm-solo');
  const rest = breaches(r, 'bfm-14d', 'rest');
  assert.ok(rest.length);
  assert.ok(rest.every((b) => !b.escalated));
});

test('BFM two-up night rest breach without 30 hours over two nights is escalated', () => {
  // Two-up: work 20:00-08:00 each night for 15 days, so no night rest breaks at all.
  const work = [];
  for (let d = 0; d < 15; d++) work.push([d, 0, 8], [d, 20, 24]);
  const r = check(record(15, work), 'bfm-two-up');
  const night = breaches(r, 'bfm2-14d', 'night');
  assert.ok(night.length);
  assert.equal(night[0].escalated, true);
});

test('over 288 hours in 28 days under BFM is an escalated risk breach', () => {
  // 11 hours a day, 6 days a week with one 24-hour+ rest each week: 264 hours in 28 days is fine.
  const ok = [];
  const over = [];
  for (let d = 0; d < 28; d++) {
    if (d % 7 === 6) continue;
    ok.push([d, 6, 17]);
    over.push([d, 5, 17.25]); // 12¼ hours: 294 hours in 28 days, 6 over
  }
  assert.deepEqual(breaches(check(record(29, ok), 'bfm-solo'), 'bfm-28d'), []);
  const b = breaches(check(record(29, over), 'bfm-solo'), 'bfm-28d');
  assert.equal(b.length, 1);
  assert.equal(b[0].escalated, true);
  assert.equal(b[0].severity, 'critical');
  assert.equal(b[0].amount, H(6));
  // The same threshold applies to two-up drivers.
  assert.equal(breaches(check(record(29, over), 'bfm-two-up'), 'bfm2-28d').length, 1);
});

test('288 hours in 28 days, 30 minutes over, is substantial', () => {
  const work = [];
  for (let d = 0; d < 24; d++) work.push([d, 6, 18]);
  work.push([24, 6, 6.5]);
  const b = breaches(check(record(29, work), 'bfm-solo'), 'bfm-28d');
  assert.equal(b.length, 1);
  assert.equal(b[0].severity, 'substantial');
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name}\n     ${err.message.split('\n').join('\n     ')}`);
  }
}
console.log(`${tests.length - failed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
