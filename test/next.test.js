// The next rest breaks after the sheets (nextRests).
// Run with: node test/next.test.js
'use strict';

const assert = require('node:assert/strict');
const { nextRests, H, SLOTS_PER_DAY } = require('../rules.js');

const day = (d) => d * SLOTS_PER_DAY;

// `days` sheets with work from `from` to `to` o'clock on each day `on(d)` allows.
function sheets(days, from, to, on = () => true) {
  const slots = new Array(day(days)).fill('R');
  for (let d = 0; d < days; d++) {
    if (!on(d)) continue;
    for (let i = day(d) + H(from); i < day(d) + H(to); i++) slots[i] = 'W';
  }
  return slots;
}
const find = (items, id, need) => items.find((x) => x.rule.id === id && (!need || x.need === need));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('standard hours: 7 hours rest within 24 hours of the last one ending', () => {
  // Work midday to midnight: the last long rest ended at midday, so 7 hours rest must start by 5am.
  const r = nextRests(sheets(3, 12, 24), 'standard-solo', day(3));
  assert.equal(find(r, 'std-24h').latest, day(3) + H(5));
});

test('standard hours: 24 hours rest within 7 days, counted from the first rest', () => {
  const r = nextRests(sheets(3, 12, 24), 'standard-solo', day(3));
  // The 7 days run from midday on the first sheet, so 24 hours rest has to start by midday on day 6.
  assert.equal(find(r, 'std-7d').latest, day(6) + H(12));
});

test('on rest when the sheets end: the rest already under way counts', () => {
  const r = nextRests(sheets(3, 6, 18), 'standard-solo', day(3));
  const x = find(r, 'std-24h');
  assert.equal(x.latest, day(3));
  assert.equal(x.onRest, true);
  assert.equal(x.restStart, day(2) + H(18));
});

test('BFM: 84 hours work between 24-hour rests', () => {
  // Six 13-hour days with no 24-hour rest: 78 hours, so 6 more hours of work at most.
  const r = nextRests(sheets(6, 5, 18), 'bfm-solo', day(6));
  assert.equal(find(r, 'bfm-84h').latest, day(6) + H(6));
});

test('BFM: two 24-hour rests in 14 days leaves room for both', () => {
  const r = nextRests(sheets(6, 5, 18), 'bfm-solo', day(6));
  const x = find(r, 'bfm-14d', 'blocks');
  // The 14 days from 5am on the first sheet need two 24-hour rests, with 15 minutes of work between them.
  assert.equal(x.latest, day(14) + H(5) - 2 * H(24) - 1);
  assert.ok(find(r, 'bfm-14d', 'night'));
});

test('bus: four 24-hour rests in 28 days, counting those on the sheets', () => {
  const r = nextRests(sheets(14, 6, 16, (d) => d % 5 !== 4), 'standard-bus', day(14));
  const x = find(r, 'bus-28d');
  assert.ok(x.latest > day(14) && x.latest < day(28));
});

test('nothing due within five weeks gives no time', () => {
  // Three weeks of nothing but rest before a single short day.
  const slots = new Array(day(21)).fill('R');
  for (let i = day(20) + H(8); i < day(20) + H(9); i++) slots[i] = 'W';
  const r = nextRests(slots, 'standard-bus', day(21));
  assert.ok(r.every((x) => x.latest == null || x.latest >= day(21)));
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
