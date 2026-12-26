// Sheets on different work options, and changing between them (HVNL ss 262–263).
// Run with: node test/change.test.js
'use strict';

const assert = require('node:assert/strict');
const { check, plan, H, SLOTS_PER_DAY } = require('../rules.js');

const DAYS = 6;
const day = (d) => d * SLOTS_PER_DAY;

function record(entries) {
  const slots = new Array(DAYS * SLOTS_PER_DAY).fill('R');
  for (const [from, to, v] of entries) for (let i = H(from); i < H(to); i++) slots[i] = v;
  return slots;
}

// One option per day, e.g. ['standard-solo', 'bfm-solo', ...].
function segments(perDay) {
  const out = [];
  perDay.forEach((id, d) => {
    const last = out[out.length - 1];
    if (last && last.rulesetId === id) last.to = day(d + 1);
    else out.push({ from: day(d), to: day(d + 1), rulesetId: id });
  });
  return out;
}

// A 13-hour day starting at `start` (hours from the start of the record), with breaks that suit
// BFM: 6h work, 30m rest, 5h work, 30m rest, 2h work.
function bfmDay(start) {
  return [[start, start + 6, 'W'], [start + 6.5, start + 11.5, 'W'], [start + 12, start + 14, 'W']];
}

const ids = (r) => r.breaches.map((b) => b.ruleId);

const tests = {
  'all sheets on one option gives the same result as without segments'() {
    const slots = record([[6, 12, 'W'], [12.5, 20, 'W'], [30, 36, 'W']]);
    const plain = check(slots, 'standard-solo');
    const same = check(slots, 'standard-solo', { segments: segments(Array(DAYS).fill('standard-solo')) });
    assert.deepEqual(ids(same), ids(plain));
    assert.ok(same.breaches.every((b) => b.rulesetId === 'standard-solo'));
  },

  'each sheet is checked against its own option'() {
    // 13 hours on day 2 is over Standard Hours (12) but within BFM (14).
    const slots = record([[6, 11, 'W'], [11.5, 16, 'W'], ...bfmDay(24 + 6)]);
    const asStandard = check(slots, 'standard-solo');
    assert.ok(ids(asStandard).includes('std-24h'));
    const mixed = check(slots, 'standard-solo', { segments: segments(['standard-solo', 'bfm-solo', 'bfm-solo', 'bfm-solo', 'bfm-solo', 'bfm-solo']) });
    assert.deepEqual(ids(mixed), []);
    // Standard to BFM without a reset rest break is allowed when the BFM limits are met.
    assert.equal(mixed.changes.length, 1);
    assert.equal(mixed.changes[0].reset, false);
    assert.ok(mixed.notes.some((n) => /without a reset rest break/.test(n) && /263\(1\)\(a\)/.test(n)));
  },

  'a breach on a standard sheet is still found when the next sheet is BFM'() {
    const slots = record([[6, 12, 'W'], [12.5, 20, 'W'], ...bfmDay(24 + 9)]);
    const r = check(slots, 'standard-solo', { segments: segments(['standard-solo', 'bfm-solo', 'bfm-solo', 'bfm-solo', 'bfm-solo', 'bfm-solo']) });
    assert.ok(r.breaches.some((b) => b.ruleId === 'std-24h' && b.rulesetId === 'standard-solo'));
    assert.ok(r.breaches.every((b) => b.slots[0] < day(1) || b.rulesetId === 'bfm-solo'));
  },

  'changing from BFM to Standard Hours without a 48-hour rest is allowed, within the standard limits'() {
    // BFM on days 1–2, then Standard Hours from day 3 after an overnight rest. From BFM, as from
    // standard hours, the driver may drive once within every limit of the new option, or after a
    // reset rest (HVNL s 263(1)(a); the law continuing for BFM accreditations, s 761; NHVR "Work
    // and rest hours": "Changing from BFM hours").
    const slots = record([...bfmDay(6), ...bfmDay(30), [54, 59, 'W'], [59.5, 64, 'W']]);
    const r = check(slots, 'bfm-solo', { segments: segments(['bfm-solo', 'bfm-solo', 'standard-solo', 'standard-solo', 'standard-solo', 'standard-solo']) });
    assert.ok(!r.breaches.some((b) => b.ruleId === 'option-change'), 'no change-of-option breach');
    assert.ok(r.notes.some((n) => /BFM hours to Standard Hours.*263\(1\)\(a\).*s 761/.test(n)), 'says why');
    // Working beyond a standard limit after the change is still a breach (12 hours in 24).
    const over = record([...bfmDay(6), ...bfmDay(30), [54, 59, 'W'], [59.5, 64, 'W'], [64.5, 68, 'W']]);
    const r2 = check(over, 'bfm-solo', { segments: segments(['bfm-solo', 'bfm-solo', 'standard-solo', 'standard-solo', 'standard-solo', 'standard-solo']) });
    assert.ok(r2.breaches.some((b) => b.ruleId === 'std-24h'), 'over 12 hours in 24 under standard hours');
  },

  'changing from AFM, ACH or exemption hours without a 48-hour rest is a breach'() {
    const { RULESETS } = require('../rules.js');
    for (const kind of ['afm', 'ach', 'exemption']) {
      RULESETS[`${kind}-t`] = { name: `${kind} test`, option: kind, alternative: kind !== 'exemption', rules: RULESETS['bfm-solo'].rules };
      const slots = record([...bfmDay(6), ...bfmDay(30), [54, 59, 'W'], [59.5, 64, 'W']]);
      const r = check(slots, `${kind}-t`, { segments: segments([`${kind}-t`, `${kind}-t`, 'standard-solo', 'standard-solo', 'standard-solo', 'standard-solo']) });
      const change = r.breaches.find((b) => b.ruleId === 'option-change');
      assert.ok(change, `${kind}: expected a change-of-option breach`);
      assert.equal(change.slots[0], H(54));
      assert.equal(change.severity, null);
      assert.match(change.message, /263\(1\)\(b\)/);
      delete RULESETS[`${kind}-t`];
    }
  },

  'changing from BFM to Standard Hours after a 48-hour rest is fine, and counting starts again'() {
    // BFM on days 1–2 ends at 44:00; 48 hours rest; Standard Hours from day 4 at 92:00.
    const slots = record([...bfmDay(6), ...bfmDay(30), [92, 97, 'W'], [97.5, 102, 'W']]);
    const r = check(slots, 'bfm-solo', { segments: segments(['bfm-solo', 'bfm-solo', 'bfm-solo', 'standard-solo', 'standard-solo', 'standard-solo']) });
    assert.deepEqual(ids(r), []);
    assert.equal(r.changes[0].reset, true);
    assert.ok(r.notes.some((n) => /counted from the end of that rest/.test(n)));
  },

  'solo to two-up is not a change of work option'() {
    // 5 hours rest overnight is enough for a two-up driver but not a solo driver.
    const slots = record([[6, 11, 'W'], [11.5, 16, 'W'], [16.5, 19, 'W'], [24, 29, 'W'], [29.5, 34, 'W']]);
    const solo = check(slots, 'standard-solo');
    const r = check(slots, 'standard-solo', { segments: segments(['standard-solo', 'standard-two-up', 'standard-two-up', 'standard-two-up', 'standard-two-up', 'standard-two-up']) });
    assert.ok(ids(solo).includes('std-24h'));
    assert.ok(!ids(r).includes('option-change'));
    assert.ok(r.breaches.every((b) => b.rulesetId === 'standard-two-up' ? b.ruleId.startsWith('std2-') : b.ruleId.startsWith('std-')));
    assert.ok(r.notes.some((n) => /isn't a change of work option/.test(n)));
  },

  'solo bus and solo tables mixed gets a caution'() {
    const slots = record([[6, 11, 'W'], [30, 35, 'W']]);
    const r = check(slots, 'standard-solo', { segments: segments(['standard-solo', 'standard-bus', 'standard-bus', 'standard-bus', 'standard-bus', 'standard-bus']) });
    assert.ok(r.notes.some((n) => /but not both/.test(n)));
  },

  'time before the sheets is taken to have met the rules, without a note for each period'() {
    const slots = record([[6, 11, 'W'], [11.5, 16, 'W']]).slice(0, day(3));
    const r = check(slots, 'standard-solo');
    assert.deepEqual(r.notes, []);
    assert.deepEqual(ids(r), []);
    assert.ok(r.unchecked.length > 0);
  },

  'the planner uses the option of the sheet it starts on'() {
    const slots = record([[6, 11, 'W'], [11.5, 16, 'W']]);
    const segs = segments(['standard-solo', 'bfm-solo', 'bfm-solo', 'bfm-solo', 'bfm-solo', 'bfm-solo']);
    const items = plan(slots, 'bfm-solo', day(1) + H(6), { segments: segs });
    const first = items.find((x) => x.rule.id === 'bfm-6.25h');
    assert.equal(first.stopAt, day(1) + H(12));
  },
};

let failed = 0;
for (const [name, fn] of Object.entries(tests)) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name}\n     ${err.message.split('\n').join('\n     ')}`);
  }
}
process.exitCode = failed ? 1 : 0;
