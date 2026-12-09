// The personal use exemption (Personal Use Notice 2026): personalUse and checkPersonal.
// Run with: node test/personal.test.js
'use strict';

const assert = require('node:assert/strict');
const base = require('../rules.js');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// Runs each test with the 15-minute engine (the checker) and the 1-minute engine (Mercury).
for (const [label, E] of [['15-minute', base], ['1-minute', base.withSlotMinutes(1)]]) {
  const { H, SLOTS_PER_DAY, checkPersonal } = E;
  const day = (d) => d * SLOTS_PER_DAY;
  const at = (d, h) => day(d) + H(h);
  // Work blocks [day, from hour, to hour] over `days` days.
  const record = (days, works) => {
    const slots = new Array(day(days)).fill('R');
    for (const [d, a, z] of works) for (let i = at(d, a); i < at(d, z); i++) slots[i] = 'W';
    return slots;
  };
  const run = (rulesetId, works, uses, days = 4) => {
    const slots = record(days, works);
    const blocks = uses.map(([d, a, z, recorded = true]) => ({ from: at(d, a), to: at(d, z), rulesetId, recorded }));
    return checkPersonal(slots, rulesetId, {}, blocks);
  };
  const has24 = (result, id) => result.breaches.some((b) => b.ruleId === id);

  test(`${label}: standard hours, an hour of personal use after 12 hours work isn't counted`, () => {
    const without = run('standard-solo', [[1, 5, 18]], []);
    assert.ok(has24(without.result, 'std-24h'), '13 hours work in 24 is a breach');
    const withUse = run('standard-solo', [[1, 5, 18]], [[1, 17, 18]]);
    assert.equal(withUse.personal.results[0].ok, true);
    assert.ok(!has24(withUse.result, 'std-24h'), 'the personal use hour is left out');
  });

  test(`${label}: not recorded, too long, or two-up: counted as work`, () => {
    assert.equal(run('standard-solo', [[1, 5, 18]], [[1, 17, 18, false]]).personal.results[0].reason, 'record');
    assert.equal(run('standard-solo', [[1, 5, 18.25]], [[1, 17, 18.25]]).personal.results[0].reason, 'length');
    const two = run('standard-two-up', [[1, 5, 18]], [[1, 17, 18]]);
    assert.equal(two.personal.results[0].reason, 'option');
    assert.ok(has24(two.result, 'std2-24h'));
  });

  test(`${label}: BFM only inside a 24-hour rest, not in its first hour or last 3 hours`, () => {
    assert.equal(run('bfm-solo', [[1, 4, 19]], [[1, 18, 19]]).personal.results[0].reason, 'rest24');
    // Rest from 18:00 on day 1 to 04:00 on day 3: 34 hours.
    const mid = run('bfm-solo', [[1, 4, 18], [2, 10, 11], [3, 4, 18]], [[2, 10, 11]]);
    assert.equal(mid.personal.results[0].ok, true);
    assert.equal(mid.personal.results[0].inRest, true);
    assert.equal(run('bfm-solo', [[1, 4, 18], [1, 18.5, 19], [3, 4, 18]], [[1, 18.5, 19]]).personal.results[0].reason, 'firsthour');
    assert.equal(run('bfm-solo', [[1, 4, 18], [3, 2, 3], [3, 4, 18]], [[3, 2, 3]]).personal.results[0].reason, 'last3');
  });

  test(`${label}: inside a 24-hour rest it doesn't break the rest`, () => {
    // Standard hours: 24 hours rest from 18:00 day 1, with personal use at 06:00-07:00 on day 2.
    const out = run('standard-solo', [[1, 6, 18], [2, 6, 7], [2, 22, 23]], [[2, 6, 7]], 3);
    assert.equal(out.personal.results[0].inRest, true);
    assert.ok(!out.result.breaches.some((b) => b.kind === 'rest' && b.ruleId === 'std-7d'));
  });

  test(`${label}: solo bus drivers are covered too`, () => {
    const out = run('standard-bus', [[1, 5, 18]], [[1, 17, 18]]);
    assert.equal(out.personal.results[0].ok, true);
    assert.ok(!has24(out.result, 'bus-24h'));
  });

  test(`${label}: 48 hours after the last personal use started, it is allowed again`, () => {
    const out = run('standard-solo', [[1, 5, 18], [3, 5, 18]], [[1, 17, 18], [3, 17, 18]]);
    assert.equal(out.personal.results[1].ok, true);
  });

  test(`${label}: not in consecutive 24-hour periods`, () => {
    const out = run('standard-solo', [[1, 5, 18], [2, 5, 18]], [[1, 17, 18], [2, 17, 18]]);
    assert.equal(out.personal.results[0].ok, true);
    assert.equal(out.personal.results[1].reason, 'consecutive');
  });
}

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${e.message}`);
  }
}
console.log(failed ? `${failed} failed` : `all ${tests.length} passed`);
process.exit(failed ? 1 : 0);
