// Fleet mock-up: a driver app and a manager web app built on the work diary checker's rules
// engine (rules.js). Everything here runs on one device: the driver's record is kept in this
// browser, and the other drivers in the manager app are sample data generated around the time
// now. A real build needs a server that both apps talk to, real GPS and sign-in.
//
// Time is held in 15-minute blocks counted in the time zone of the driver's base, whatever the
// zone the driver is in (Heavy Vehicle National Law s 248).

(function () {
  'use strict';
  const E = window.EWD;
  const { RULESETS, SLOTS_PER_DAY: SPD, H } = E;
  const SLOT_MIN = 15;
  const TODAY = 14; // days 0-13 are the 14 days before today; day 15 is tomorrow, for planning
  const N = (TODAY + 2) * SPD;
  const STORE = 'fleet-mockup-v1';

  const ZONES = {
    QLD: 'Australia/Brisbane', NSW: 'Australia/Sydney', ACT: 'Australia/Sydney', VIC: 'Australia/Melbourne',
    TAS: 'Australia/Hobart', SA: 'Australia/Adelaide', NT: 'Australia/Darwin', WA: 'Australia/Perth',
  };
  const STATES = Object.keys(ZONES);

  // Routes the sample drivers (and this device) travel, stop by stop.
  const ROUTES = {
    bruce: [['Brisbane', 'QLD', -27.47, 153.03], ['Gympie', 'QLD', -26.19, 152.66], ['Maryborough', 'QLD', -25.54, 152.7],
      ['Childers', 'QLD', -25.24, 152.28], ['Gin Gin', 'QLD', -24.99, 151.95], ['Miriam Vale', 'QLD', -24.33, 151.56],
      ['Rockhampton', 'QLD', -23.38, 150.51], ['Marlborough', 'QLD', -22.82, 149.89], ['Sarina', 'QLD', -21.42, 149.22], ['Mackay', 'QLD', -21.14, 149.19]],
    warrego: [['Brisbane', 'QLD', -27.47, 153.03], ['Gatton', 'QLD', -27.56, 152.28], ['Toowoomba', 'QLD', -27.56, 151.95],
      ['Dalby', 'QLD', -27.18, 151.26], ['Chinchilla', 'QLD', -26.74, 150.63], ['Miles', 'QLD', -26.66, 150.18], ['Roma', 'QLD', -26.57, 148.79]],
    newell: [['Toowoomba', 'QLD', -27.56, 151.95], ['Goondiwindi', 'QLD', -28.55, 150.31], ['Moree', 'NSW', -29.47, 149.84],
      ['Narrabri', 'NSW', -30.33, 149.78], ['Coonabarabran', 'NSW', -31.27, 149.28], ['Dubbo', 'NSW', -32.25, 148.6], ['Parkes', 'NSW', -33.14, 148.17]],
    hume: [['Sydney', 'NSW', -33.87, 151.21], ['Goulburn', 'NSW', -34.75, 149.72], ['Yass', 'NSW', -34.84, 148.91],
      ['Gundagai', 'NSW', -35.07, 148.1], ['Albury', 'NSW', -36.08, 146.92], ['Wangaratta', 'VIC', -36.36, 146.31], ['Melbourne', 'VIC', -37.81, 144.96]],
  };

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hm = (min) => {
    const m = Math.max(0, Math.round(min));
    return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
  };

  // ---- Base-zone clock ----------------------------------------------------------------------

  const fmts = {};
  function wall(state, t) {
    const zone = ZONES[state] || ZONES.QLD;
    fmts[zone] = fmts[zone] || new Intl.DateTimeFormat('en-AU', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    const p = {};
    for (const x of fmts[zone].formatToParts(new Date(t))) p[x.type] = x.value;
    return { day: Date.UTC(+p.year, +p.month - 1, +p.day) / 86400000, min: +p.hour * 60 + +p.minute, text: `${p.hour}:${p.minute}` };
  }
  // The moment a base-zone wall time happens.
  function epochAt(state, day, min) {
    let t = (day * 1440 + min) * 60000;
    for (let k = 0; k < 3; k++) {
      const w = wall(state, t);
      t -= ((w.day * 1440 + w.min) - (day * 1440 + min)) * 60000;
    }
    return t;
  }
  // The mock-up's clock. "Skip to next alarm" moves it forward; a real app uses the phone's clock.
  const CLOCK = 'fleet-mockup-clock';
  let clockOffset = 0;
  try { clockOffset = +localStorage.getItem(CLOCK) || 0; } catch (e) { /* no storage: real time */ }
  const nowMs = () => Date.now() + clockOffset;
  function setClock(off) {
    clockOffset = off;
    try { if (off) localStorage.setItem(CLOCK, String(off)); else localStorage.removeItem(CLOCK); } catch (e) { /* kept in memory */ }
  }
  window.addEventListener('storage', (e) => { if (e.key === CLOCK) clockOffset = +e.newValue || 0; });
  const dayName = (day) => new Date(day * 86400000).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

  // ---- Storage --------------------------------------------------------------------------------

  function loadMe() {
    try {
      const v = JSON.parse(localStorage.getItem(STORE));
      if (!v || typeof v.name !== 'string') return null;
      // Rest in berth is now just rest.
      if (Array.isArray(v.events)) v.events = v.events.map((e) => (e.type === 'B' ? { ...e, type: 'R', moving: true } : e));
      return v;
    } catch (e) {
      return null;
    }
  }
  function saveMe(me) {
    try {
      if (me) localStorage.setItem(STORE, JSON.stringify(me));
      else localStorage.removeItem(STORE);
    } catch (e) { /* this browser keeps nothing; the page still works until reload */ }
    window.dispatchEvent(new Event('fleet-change'));
  }

  // ---- Sample records -----------------------------------------------------------------------

  // A day's work as [start, end] in hours on the base-zone clock, with rest between.
  const PATTERNS = {
    day: [[5, 10], [10.5, 15.5], [16, 17.5]],
    early: [[3.5, 8.5], [9, 13], [13.5, 15]],
    long: [[4, 9.75], [10, 14], [14.5, 17]],
    twoUp: [[6, 11], [16, 21]],
    night: [[18, 23], [23.5, 26.5]],
  };

  // Events for the 14 days before today and today up to now. Each work stretch drives to the next
  // stop on the route; rest is taken where it ends. With `berth` (two-up), the rest between a
  // day's shifts is taken while the co-driver drives on, so it's marked `moving`.
  function sampleEvents(state, routeKey, pattern, now, opts = {}) {
    // With `endIn`, start wherever makes the driver be in that state now.
    if (opts.endIn && opts.start == null) {
      for (let s = 0; s < ROUTES[routeKey].length; s++) {
        for (const dir of [1, -1]) {
          const ev = sampleEvents(state, routeKey, pattern, now, { ...opts, start: s, dir });
          const last = ev[ev.length - 1];
          if (last && last.place[1] === opts.endIn && last.type === 'W') return ev;
        }
      }
    }
    const route = ROUTES[routeKey];
    const today = wall(state, now).day;
    const events = [];
    let stop = opts.start || 0;
    let dir = opts.dir || 1;
    const place = () => route[stop];
    const move = () => {
      if (stop + dir < 0 || stop + dir >= route.length) dir = -dir;
      stop += dir;
    };
    for (let d = today - TODAY; d <= today; d++) {
      if (opts.daysOff && opts.daysOff.includes((d - today + 70) % 7)) continue;
      let blocks = d === today && opts.todayPattern ? opts.todayPattern : pattern;
      // When today's work starts before midnight, keep at least 10 hours' rest before it.
      if (d === today - 1 && opts.todayPattern) {
        const first = Math.min(...opts.todayPattern.map((x) => x[0]));
        blocks = blocks.filter(([, b]) => b <= 24 + first - 10);
      }
      blocks.forEach(([a, b], k) => {
        const start = epochAt(state, d, Math.round(a * 60));
        const end = epochAt(state, d, Math.round(b * 60));
        events.push({ t: start, type: 'W', place: place(), rego: opts.rego, co: opts.co });
        move();
        const moving = !!(opts.berth && k < blocks.length - 1);
        events.push({ t: end, type: 'R', place: place(), rego: opts.rego, co: opts.co, ...(moving ? { moving } : {}) });
      });
    }
    return events.filter((e) => e.t <= now).sort((x, y) => x.t - y.t);
  }

  // Today's work for the sample drivers is set around the time the page was opened, so whenever
  // it's opened some are driving: hours before then (negative) to then or later. From then on
  // their records stay put and time moves on, so their limits count down.
  let sampleAnchor = null;
  function around(state, now, blocks) {
    if (sampleAnchor == null) sampleAnchor = now;
    const h = (wall(state, sampleAnchor).min + (wall(state, sampleAnchor).day - wall(state, now).day) * 1440) / 60;
    return blocks.map(([a, b]) => [h + a, h + b]);
  }

  // A two-up partner's sample record, from the other driver's: same truck and places, resting
  // while the other drives and driving while the other rests between shifts. (Sample data only:
  // the apps never change one driver's record because of the other's.)
  function partnerEvents(events, co) {
    return events.map((e) => {
      if (e.type === 'W') return { ...e, type: 'R', moving: true, co };
      if (e.moving) return { ...e, type: 'W', moving: undefined, co };
      return { ...e, co };
    });
  }

  function sampleDrivers(now) {
    const lee = sampleEvents('NSW', 'hume', PATTERNS.twoUp, now, { rego: 'BH07RA', berth: true, co: 'Jordan Blake', daysOff: [3, 4], todayPattern: around('NSW', now, [[-7, -2], [3, 8]]) });
    return [
      { id: 'sam', name: 'Sam Nguyen', phone: '0491 570 156', rego: 'XQ42LM', ruleset: 'standard-solo', zone: 'QLD', route: 'bruce',
        events: sampleEvents('QLD', 'bruce', PATTERNS.day, now, { rego: 'XQ42LM', daysOff: [1, 2], todayPattern: around('QLD', now, [[-3.5, -1], [-0.5, 2]]) }) },
      { id: 'priya', name: 'Priya Shah', phone: '0491 570 157', rego: '128ZKT', ruleset: 'standard-solo', zone: 'QLD', route: 'newell',
        events: sampleEvents('QLD', 'newell', PATTERNS.long, now, { rego: '128ZKT', daysOff: [3], endIn: 'NSW', todayPattern: around('QLD', now, [[-7.5, -1.75], [-0.75, 2.5]]) }) },
      { id: 'lee', name: 'Lee Walker', phone: '0491 570 158', rego: 'BH07RA', ruleset: 'standard-two-up', zone: 'NSW', route: 'hume',
        coDriver: { id: 'jordan', name: 'Jordan Blake' }, events: lee },
      { id: 'jordan', name: 'Jordan Blake', phone: '0491 570 159', rego: 'BH07RA', ruleset: 'standard-two-up', zone: 'NSW', route: 'hume',
        coDriver: { id: 'lee', name: 'Lee Walker' }, events: partnerEvents(lee, 'Lee Walker') },
      { id: 'ana', name: 'Ana Costa', phone: '0491 570 110', rego: '559FTB', ruleset: 'bfm-solo', zone: 'QLD', route: 'warrego',
        events: sampleEvents('QLD', 'warrego', PATTERNS.early, now, { rego: '559FTB', daysOff: [2] }) },
    ];
  }

  // ---- Working out the record ---------------------------------------------------------------

  function analyse(d, now) {
    const wn = wall(d.zone, now);
    const day0 = wn.day - TODAY;
    const slotOf = (t) => {
      const w = wall(d.zone, t);
      return (w.day - day0) * SPD + Math.floor(w.min / SLOT_MIN);
    };
    const nowSlot = slotOf(now);
    const slots = new Array(N).fill(null);
    for (let i = 0; i <= nowSlot; i++) slots[i] = 'R';
    const ev = d.events;
    ev.forEach((a, k) => {
      if (a.type !== 'W') return;
      const end = k + 1 < ev.length ? ev[k + 1].t : now;
      const s = Math.max(0, slotOf(a.t));
      const e = Math.min(nowSlot, slotOf(Math.max(a.t, end - 1)));
      for (let i = s; i <= e; i++) slots[i] = 'W';
    });
    const ruleset = RULESETS[d.ruleset];
    const fmtTime = (i) => {
      const m = (((i % SPD) + SPD) % SPD) * SLOT_MIN;
      return `${dayName(day0 + Math.floor(i / SPD))} ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    };
    // Each stretch of the record is checked against the work option in force then, including the
    // rules for changing option (HVNL ss 262-263), using the checker's per-sheet option checking.
    const hist = optionHistory(d);
    const segments = hist.map((h, k) => ({
      from: k ? Math.max(0, Math.min(N, slotOf(h.t))) : 0,
      to: k + 1 < hist.length ? Math.max(0, Math.min(N, slotOf(hist[k + 1].t))) : N,
      rulesetId: h.ruleset,
    })).filter((g) => g.to > g.from);
    const result = E.check(slots, d.ruleset, { fmtTime, segments });
    const last = ev[ev.length - 1];
    const state = last ? last.type : 'R';
    const work = slots.slice(0, nowSlot + 1).map((v) => v === 'W');

    // 1. Work in this stretch, and how much more before a rest is needed.
    let contig = 0;
    for (let i = nowSlot; i >= 0 && slots[i] === 'W'; i--) contig++;
    const items = E.plan(slots, d.ruleset, nowSlot + 1, { segments });
    const next = items[0] || null;
    const left = next ? Math.max(0, (next.stopAt - nowSlot - 1) * SLOT_MIN) : null;
    let resume = null;
    if (left === 0) {
      const s = E.earliestStart(slots, d.ruleset, nowSlot + 1, { segments });
      if (s >= 0) resume = fmtTime(s).split(' ').pop();
    }
    // The moment the stretch must end: the start of the first block that has to be rest.
    const stopEpoch = next ? epochAt(d.zone, day0 + Math.floor(next.stopAt / SPD), (next.stopAt % SPD) * SLOT_MIN) : null;
    const stretch = { done: contig * SLOT_MIN, left, next, over: next && next.overNow, resume, stopEpoch };

    // 2. Work in the current 24-hour period, counted from the end of the last major rest.
    const rule24 = ruleset.rules.find((r) => r.period === H(24) && r.maxWork != null);
    const runs = E.findRestRuns(work);
    const lastRun = runs[runs.length - 1];
    const resting = state !== 'W' && lastRun && lastRun.end === nowSlot + 1;
    let day24 = { done: 0, max: rule24.maxWork * SLOT_MIN, fresh: false };
    if (resting && lastRun.end - lastRun.start >= rule24.relevantRest) {
      day24.fresh = true;
    } else {
      const starts = E.windowStarts(runs, rule24, nowSlot + 1).filter((s) => s <= nowSlot);
      const start = starts.length ? starts[starts.length - 1] : 0;
      let c = 0;
      for (let i = start; i < Math.min(start + rule24.period, nowSlot + 1); i++) if (work[i]) c++;
      day24 = { done: c * SLOT_MIN, max: rule24.maxWork * SLOT_MIN, fresh: false, start };
    }

    // 3. Work over the last 7 days (or the option's next longer limit, if it has no 7-day one).
    const long = ruleset.rules.find((r) => r.period === 7 * SPD && r.maxWork != null) ||
      ruleset.rules.filter((r) => r.period > 7 * SPD && r.maxWork != null).sort((a, b) => a.period - b.period)[0];
    let lc = 0;
    for (let i = Math.max(0, nowSlot + 1 - long.period); i <= nowSlot; i++) if (work[i]) lc++;
    const week = { done: lc * SLOT_MIN, max: long.maxWork * SLOT_MIN, days: long.period / SPD };

    // Where the driver is: the last change, moving along towards the next stop while on work.
    const route = ROUTES[d.route] || ROUTES.bruce;
    let pos = last ? last.place : route[0];
    if (last && (last.type === 'W' || last.moving)) {
      const to = nextStop(ev, d.route);
      const f = Math.min(0.9, (now - last.t) / (3 * 3600000));
      pos = [last.place[0], last.place[1], last.place[2] + (to[2] - last.place[2]) * f, last.place[3] + (to[3] - last.place[3]) * f, to[0]];
    }
    const slotEpoch = (i) => epochAt(d.zone, day0 + Math.floor(i / SPD), (i % SPD) * SLOT_MIN);
    return { d, now, wn, day0, slotOf, nowSlot, slots, result, state, since: last ? last.t : null, stretch, day24, week, pos, ruleset, plan: items, slotEpoch, recordEnd: slotEpoch(N) };
  }

  // The next stop after the driver's last change, carrying on the way they were going.
  function nextStop(events, routeKey) {
    const route = ROUTES[routeKey] || ROUTES.bruce;
    const last = events[events.length - 1];
    if (!last) return route[1];
    const k = route.findIndex((p) => p[0] === last.place[0]);
    const prev = [...events].reverse().find((e) => e.place[0] !== last.place[0]);
    const j = prev ? route.findIndex((p) => p[0] === prev.place[0]) : -1;
    const dir = j > k ? -1 : 1;
    return route[k + dir] || route[k - dir] || last.place;
  }

  // A driver's work options over time: [{ t, ruleset }], oldest first, the first from the start
  // of the record. Older records have only the current option.
  function optionHistory(d) {
    const log = (d.optionLog || []).filter((h) => RULESETS[h.ruleset]);
    if (!log.length) return [{ t: 0, ruleset: d.ruleset }];
    return [{ t: 0, ruleset: log[0].from || d.ruleset }].concat(log.map((h) => ({ t: h.t, ruleset: h.ruleset })));
  }
  // Record a change of work option at time t.
  function withOption(d, ruleset, t) {
    if (!ruleset || ruleset === d.ruleset) return d;
    const log = [...(d.optionLog || [])];
    if (!log.length) log.push({ t, ruleset, from: d.ruleset });
    else log.push({ t, ruleset });
    return { ...d, ruleset, optionLog: log };
  }

  const breachesOn = (a, dayIdx) => a.result.breaches.filter((b) => Math.floor(b.slots[0] / SPD) === dayIdx);

  // ---- Limits coming up ---------------------------------------------------------------------

  // The periods managers watch, and how close (minutes of work left) counts as coming up. Each
  // option's rules go in the first group their period fits: 8 and 9-hour rules with 11 hours,
  // 52 and 82-hour rules with 7 days, and the bus 28-day rule with 14 days.
  const LIMIT_GROUPS = [
    { key: '5h', label: '5 hours', adj: '5-hour', upTo: H(7), warn: 30 },
    { key: '11h', label: '11 hours', adj: '11-hour', upTo: H(12), warn: 60 },
    { key: '24h', label: '24 hours', adj: '24-hour', upTo: H(24), warn: 120 },
    { key: '7d', label: '7 days', adj: '7-day', upTo: 7 * SPD, warn: 6 * 60 },
    { key: '14d', label: '14 days', adj: '14-day', upTo: Infinity, warn: 12 * 60 },
  ];

  // For each group: the work left (minutes, working on from now) before the first breach of any
  // of its rules, and that rule. `beyond` when no breach falls within the record (to the end of
  // tomorrow); `none` when the driver's option has no rule in that group.
  function limitsAhead(a) {
    const rules = RULESETS[a.d.ruleset].rules;
    const horizon = Math.max(0, (a.recordEnd - a.now) / 60000);
    return LIMIT_GROUPS.map((g, k) => {
      const lo = k ? LIMIT_GROUPS[k - 1].upTo : 0;
      const inGroup = (r) => r.period > lo && r.period <= g.upTo;
      if (!rules.some(inGroup)) return { g, none: true };
      const items = a.plan.filter((it) => inGroup(it.rule));
      if (!items.length) return { g, beyond: horizon };
      const it = items.reduce((p, q) => (q.stopAt < p.stopAt ? q : p));
      const at = it.overNow ? a.now : a.slotEpoch(it.stopAt);
      return { g, rule: it.rule, over: !!it.overNow, at, left: Math.max(0, (at - a.now) / 60000) };
    });
  }
  const isComingUp = (a, x) => x.left != null && x.left <= x.g.warn && (a.state === 'W' || x.g.upTo > H(24));

  const SEVERITY = { minor: 1, substantial: 2, severe: 3, critical: 4 };

  // ---- Pieces both apps use ------------------------------------------------------------------

  function ring(label, done, max, centre, sub, cls) {
    const f = max ? Math.min(1, done / max) : 0;
    const tone = cls || (done > max ? 'over' : f >= 0.85 ? 'near' : 'ok');
    const c = 2 * Math.PI * 52;
    return `<figure class="ring ${tone}">
      <svg viewBox="0 0 120 120" aria-hidden="true"><circle class="ring-track" cx="60" cy="60" r="52"/>
      <circle class="ring-fill" cx="60" cy="60" r="52" stroke-dasharray="${(f * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 60 60)"/></svg>
      <div class="ring-centre"><strong>${esc(centre)}</strong><span>${esc(sub)}</span></div>
      <figcaption>${esc(label)}</figcaption></figure>`;
  }

  function rings(a) {
    const s = a.stretch;
    const one = s.left == null
      ? ring('Until next rest', 0, 1, 'No limit', 'before tomorrow', 'ok')
      : s.left === 0
        ? ring('Until next rest', 1, 1, s.over || a.state === 'W' ? 'Rest now' : 'Resting', s.resume ? `can work from ${s.resume}` : 'no more work today', 'over')
        : ring('Until next rest', s.done, s.done + s.left, hm(s.left), a.state === 'W' ? `left · ${hm(s.done)} done` : 'available', null);
    const two = a.day24.fresh
      ? ring('24-hour period', 0, a.day24.max, '0h', `new period with next work · max ${hm(a.day24.max)}`)
      : ring('24-hour period', a.day24.done, a.day24.max, hm(a.day24.done), `of ${hm(a.day24.max)}`);
    const three = ring(`${a.week.days}-day period`, a.week.done, a.week.max, hm(a.week.done), `of ${hm(a.week.max)}`);
    const why = s.next ? `<p class="ring-note">Next rest is set by the rule "${esc(E.describeRule(s.next.rule).period)}: ${esc(E.describeRule(s.next.rule).work)}".</p>` : '';
    return `<div class="rings">${one}${two}${three}</div>${why}`;
  }

  // A simplified daily sheet: WORK and REST lines for one day on the base-zone clock.
  function sheet(a, dayIdx) {
    const base = dayIdx * SPD;
    const bad = new Set();
    for (const b of a.result.breaches) for (const i of b.slots) bad.add(i);
    let d = '';
    let prev = null;
    const last = dayIdx === TODAY ? a.nowSlot : SPD + base - 1;
    for (let q = 0; q < SPD && base + q <= last; q++) {
      const y = a.slots[base + q] === 'W' ? 18 : 54;
      d += prev == null ? `M${q * 10} ${y}` : y !== prev ? ` L${q * 10} ${prev} L${q * 10} ${y}` : '';
      prev = y;
    }
    if (prev != null) d += ` L${(Math.min(last - base, SPD - 1) + 1) * 10} ${prev}`;
    let red = '';
    for (let q = 0; q < SPD; q++) if (bad.has(base + q) && a.slots[base + q] === 'W') red += `<line x1="${q * 10}" y1="18" x2="${q * 10 + 10}" y2="18" class="pen-red"/>`;
    let grid = '';
    for (let h = 0; h <= 24; h++) grid += `<line x1="${h * 40}" y1="0" x2="${h * 40}" y2="72" class="${h % 6 ? 'g-h' : 'g-6'}"/>`;
    const nowX = dayIdx === TODAY ? (a.nowSlot - base) * 10 + ((a.wn.min % SLOT_MIN) / SLOT_MIN) * 10 : null;
    const future = nowX != null ? `<rect x="${nowX}" y="0" width="${960 - nowX}" height="72" class="future"/>` : '';
    let work = 0;
    for (let q = 0; q < SPD; q++) if (a.slots[base + q] === 'W') work++;
    const hours = Array.from({ length: 24 }, (_, h) => `<span class="${h % 3 ? 'h1' : h % 6 ? 'h3' : 'h3 h6'}">${h === 0 ? 'Mid' : h === 12 ? 'Noon' : h > 12 ? h - 12 : h}</span>`).join('');
    return `<div class="sheet">
      <div class="sheet-hours">${hours}</div>
      <div class="sheet-body"><div class="sheet-rows"><span>Work</span><span>Rest</span></div>
      <svg viewBox="0 0 960 72" preserveAspectRatio="none" class="sheet-svg" aria-label="Work and rest for ${esc(dayName(a.day0 + dayIdx))}">
        <line x1="0" y1="36" x2="960" y2="36" class="g-mid"/>${grid}${future}
        <path d="${d}" class="pen"/>${red}
        ${nowX != null ? `<line x1="${nowX}" y1="0" x2="${nowX}" y2="72" class="now"/>` : ''}
      </svg>
      <div class="sheet-tot"><b>${hm(work * SLOT_MIN)}</b><b>${hm((dayIdx === TODAY ? a.nowSlot - base + 1 - work : SPD - work) * SLOT_MIN)}</b></div></div>
    </div>`;
  }

  // The driver's sheet: one continuous strip from the first day held to now, drawn at `px` pixels
  // per 15 minutes so about 6 hours fit on screen. It scrolls sideways.
  function strip(a, px) {
    const total = (TODAY + 1) * SPD;
    const W = Math.round(total * px);
    const bad = new Set();
    for (const b of a.result.breaches) for (const i of b.slots) bad.add(i);
    const y = (i) => (a.slots[i] === 'W' ? 40 : 76);
    let d = '';
    let prev = null;
    for (let i = 0; i <= a.nowSlot && i < total; i++) {
      const yy = y(i);
      const x = (i * px).toFixed(1);
      d += prev == null ? `M${x} ${yy}` : yy !== prev ? ` L${x} ${prev} L${x} ${yy}` : '';
      prev = yy;
    }
    const nowX = (a.nowSlot + (a.wn.min % SLOT_MIN) / SLOT_MIN) * px;
    d += ` L${nowX.toFixed(1)} ${prev}`;
    let red = '';
    for (let i = 0; i <= a.nowSlot; i++) {
      if (bad.has(i) && a.slots[i] === 'W') red += `<line x1="${(i * px).toFixed(1)}" y1="40" x2="${((i + 1) * px).toFixed(1)}" y2="40" class="pen-red"/>`;
    }
    let grid = '';
    for (let h = 0; h <= total / 4; h++) {
      const x = (h * 4 * px).toFixed(1);
      const hr = h % 24;
      const cls = hr === 0 ? 'g-day' : hr % 6 ? 'g-h' : 'g-6';
      grid += `<line x1="${x}" y1="${hr === 0 ? 0 : 22}" x2="${x}" y2="94" class="${cls}"/>`;
      for (const q of [1, 2, 3]) grid += `<line x1="${((h * 4 + q) * px).toFixed(1)}" y1="${q === 2 ? 52 : 54}" x2="${((h * 4 + q) * px).toFixed(1)}" y2="58" class="g-q"/>`;
      const label = hr === 0 ? dayName(a.day0 + h / 24) : hr === 12 ? 'Noon' : String(hr > 12 ? hr - 12 : hr);
      // The date at midnight takes the room of the first hour labels after it.
      if (hr === 0 || hr * 4 * px > 96) grid += `<text x="${(+x + 3).toFixed(1)}" y="15" class="${hr === 0 ? 't-day' : 't-h'}">${esc(label)}</text>`;
    }
    return `<div class="strip"><div class="strip-rows"><span>Work</span><span>Rest</span></div>
      <div class="strip-scroll" aria-label="Work and rest, 6 hours at a time. Drag sideways to look back.">
      <svg width="${W}" height="94" viewBox="0 0 ${W} 94" class="strip-svg">
        <rect x="0" y="22" width="${W}" height="72" class="strip-bg"/>
        <line x1="0" y1="58" x2="${W}" y2="58" class="g-mid"/>${grid}
        <rect x="${nowX.toFixed(1)}" y="22" width="${(W - nowX).toFixed(1)}" height="72" class="future"/>
        <path d="${d}" class="pen"/>${red}
        <line x1="${nowX.toFixed(1)}" y1="22" x2="${nowX.toFixed(1)}" y2="94" class="now"/>
      </svg></div></div>`;
  }

  // The work and rest changes on one day, with times on the base-zone clock.
  function changes(a, dayIdx) {
    const dayStart = epochAt(a.d.zone, a.day0 + dayIdx, 0);
    const dayEnd = epochAt(a.d.zone, a.day0 + dayIdx + 1, 0);
    const rows = a.d.events.filter((e) => e.t >= dayStart && e.t < dayEnd);
    const optionNotes = (a.d.optionLog || []).map((h) => ({ t: h.t, text: `Work option changed to ${RULESETS[h.ruleset].name}` }));
    const notes = (a.d.coLog || []).concat(optionNotes).filter((n) => n.t >= dayStart && n.t < dayEnd).map((n) => ({ ...n, note: true }));
    if (!rows.length && !notes.length) return '<p class="empty">No work or rest changes on this day.</p>';
    const all = rows.concat(notes).sort((x, y) => x.t - y.t);
    const label = { W: 'Start work', R: 'Start rest' };
    return `<div class="scroll"><table class="changes"><thead><tr><th>Time</th><th>Change</th><th>Location</th><th>${rows.some((e) => e.co) ? 'Vehicle, co-driver' : 'Vehicle'}</th></tr></thead><tbody>
      ${all.map((e) => e.note ? `<tr class="c-N"><td class="t">${esc(wall(a.d.zone, e.t).text)}</td><td colspan="3">${esc(e.text)}</td></tr>` : `<tr class="c-${e.type}"><td class="t">${esc(wall(a.d.zone, e.t).text)}</td><td>${label[e.type]}${e.co ? `<small class="co co-m">with ${esc(e.co)}</small>` : ''}</td><td>${esc(e.place[0])} ${esc(e.place[1])}</td><td>${esc(e.rego || '')}${e.co ? `<small class="co">with ${esc(e.co)}</small>` : ''}</td></tr>`).join('')}
    </tbody></table></div>`;
  }

  // A drawn route map (the real app would use map tiles): the last 24 hours of travel, solid
  // while on work and dashed while resting as the vehicle moved (two-up), and where the driver is now.
  function map(a, width) {
    const since = a.now - 24 * 3600000;
    const ev = a.d.events.filter((e) => e.t >= since);
    const before = a.d.events.filter((e) => e.t < since).pop();
    if (before) ev.unshift(before);
    const pts = ev.map((e) => e.place).concat([a.pos]);
    const lats = pts.map((p) => p[2]);
    const lons = pts.map((p) => p[3]);
    const pad = 0.5;
    let [la0, la1, lo0, lo1] = [Math.min(...lats) - pad, Math.max(...lats) + pad, Math.min(...lons) - pad, Math.max(...lons) + pad];
    // Drawn at about the size it shows, so the labels stay readable.
    const W = Math.round(Math.max(320, Math.min(900, width || 800)));
    const Hh = W > 600 ? 300 : 240;
    // Keep the shape true: widen whichever side is short for the box.
    const k = Math.cos(((la0 + la1) / 2) * Math.PI / 180);
    const spanX = (lo1 - lo0) * k;
    const spanY = la1 - la0;
    if (spanX / spanY < W / Hh) {
      const grow = (spanY * (W / Hh)) / k - (lo1 - lo0);
      lo0 -= grow / 2; lo1 += grow / 2;
    } else {
      const grow = spanX / (W / Hh) - spanY;
      la0 -= grow / 2; la1 += grow / 2;
    }
    const X = (lon) => ((lon - lo0) / (lo1 - lo0)) * W;
    const Y = (lat) => ((la1 - lat) / (la1 - la0)) * Hh;
    let segs = '';
    for (let i = 0; i < ev.length; i++) {
      const from = ev[i].place;
      const to = i + 1 < ev.length ? ev[i + 1].place : a.pos;
      if (ev[i].type === 'R' && from[0] === to[0] && from[2] === to[2]) continue;
      segs += `<line x1="${X(from[3]).toFixed(1)}" y1="${Y(from[2]).toFixed(1)}" x2="${X(to[3]).toFixed(1)}" y2="${Y(to[2]).toFixed(1)}" class="${ev[i].type === 'R' ? 'trk-berth' : 'trk-work'}"/>`;
    }
    const towns = new Map();
    for (const p of pts.slice(0, -1)) towns.set(p[0], p);
    const route = (ROUTES[a.d.route] || []).map((p) => `${X(p[3]).toFixed(1)},${Y(p[2]).toFixed(1)}`).join(' ');
    const dots = [...towns.values()].map((p) => `<g><circle cx="${X(p[3]).toFixed(1)}" cy="${Y(p[2]).toFixed(1)}" r="4" class="town"/><text x="${(X(p[3]) + 8).toFixed(1)}" y="${(Y(p[2]) + 4).toFixed(1)}">${esc(p[0])}</text></g>`).join('');
    const me = `<circle cx="${X(a.pos[3]).toFixed(1)}" cy="${Y(a.pos[2]).toFixed(1)}" r="14" class="me-pulse"/><circle cx="${X(a.pos[3]).toFixed(1)}" cy="${Y(a.pos[2]).toFixed(1)}" r="7" class="me"/>`;
    return `<div class="map"><svg viewBox="0 0 ${W} ${Hh}" preserveAspectRatio="xMidYMid meet" aria-label="Route over the last 24 hours">
      <defs><pattern id="mapgrid" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" class="map-grid"/></pattern></defs>
      <rect x="-2000" y="-2000" width="${W + 4000}" height="${Hh + 4000}" class="map-land"/><rect x="-2000" y="-2000" width="${W + 4000}" height="${Hh + 4000}" fill="url(#mapgrid)"/>
      <polyline points="${route}" class="road"/>${segs}${dots}${me}</svg>
      <p class="map-key"><span class="k-work"></span>On work <span class="k-berth"></span>On rest, vehicle moving <span class="k-me"></span>Now · drawn map for the mock-up</p></div>`;
  }

  function stateText(a) {
    if (!a.since) return 'No entries yet';
    const word = { W: 'On work', R: 'On rest' }[a.state] || 'On rest';
    return `${word} since ${wall(a.d.zone, a.since).text} · ${hm((a.now - a.since) / 60000)}`;
  }

  // Local time where the driver is, when that isn't the base zone.
  function zoneNote(a) {
    const here = a.pos[1];
    if (here === a.d.zone || ZONES[here] === ZONES[a.d.zone]) return '';
    const local = wall(here, a.now).text;
    if (local === a.wn.text) return '';
    return `In ${esc(here)} (local time ${esc(local)}). The diary stays on ${esc(a.d.zone)} time: ${esc(a.wn.text)}.`;
  }

  function optionsHtml(sel) {
    return Object.entries(RULESETS).map(([id, rs]) => `<option value="${id}"${id === sel ? ' selected' : ''}>${esc(rs.name)}</option>`).join('');
  }
  const statesHtml = (sel) => STATES.map((s) => `<option${s === sel ? ' selected' : ''}>${s}</option>`).join('');

  // ---- Alarm sound (both apps) -----------------------------------------------------------------

  // Browsers only play sound after a tap on the page, so the first tap anywhere turns it on.
  let audio = null;
  function unlockAudio() {
    try {
      if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
    } catch (e) { audio = null; }
  }

  function beep(urgent) {
    if (!audio || audio.state !== 'running') return;
    const t0 = audio.currentTime;
    [0, 0.22, ...(urgent ? [0.44] : [])].forEach((dt, k) => {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.type = 'square';
      o.frequency.value = urgent ? (k % 2 ? 1320 : 990) : 880;
      g.gain.setValueAtTime(0.0001, t0 + dt);
      g.gain.exponentialRampToValueAtTime(0.25, t0 + dt + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.16);
      o.connect(g).connect(audio.destination);
      o.start(t0 + dt);
      o.stop(t0 + dt + 0.18);
    });
  }

  window.addEventListener('pointerdown', unlockAudio, { capture: true });

  // ---- Driver app ---------------------------------------------------------------------------

  // A co-driver counts once they've confirmed on their own phone. Older records have no status.
  const coConfirmed = (d) => !!(d && d.coDriver && d.coDriver.status !== 'pending');
  // The two-up option that goes with a solo one, for a driver who accepts a co-driver request.
  const TWO_UP_OF = { 'standard-solo': 'standard-two-up', 'standard-bus': 'standard-bus-two-up', 'bfm-solo': 'bfm-two-up' };

  // When this device's driver and a fleet driver have confirmed a two-up pairing, it shows in the
  // other driver's record too: their co-driver, their vehicle, a line in their changes, and the
  // co-driver's name on their changes from then on. (A real build keeps both records on the server.)
  function linkPartner(list, me) {
    if (!me) return list;
    // Pairings that have ended stay in the other driver's record, with their own line.
    (me.coLog || []).filter((n) => n.id && n.start != null).forEach((n) => {
      const d = list.find((x) => x.id === n.id);
      if (!d) return;
      d.events = d.events.map((e) => (e.t >= n.start && e.t < n.t ? { ...e, co: me.name, rego: me.rego } : e));
      d.coLog = [...(d.coLog || []), { t: n.start, text: `Two-up with ${me.name} confirmed` }, { t: n.t, text: `Two-up with ${me.name} ended` }];
      // A solo driver went to the matching two-up option for the pairing, and back after it.
      if (!RULESETS[d.ruleset].twoUp && TWO_UP_OF[d.ruleset]) {
        const solo = d.ruleset;
        Object.assign(d, withOption(withOption(d, TWO_UP_OF[solo], n.start), solo, n.t));
      }
    });
    if (!coConfirmed(me)) return list;
    const at = me.coDriver.at || 0;
    const d = list.find((x) => x.id === me.coDriver.id);
    if (!d) return list;
    list.forEach((x) => {
      // Their earlier partner is now on their own.
      if (x !== d && x.coDriver && x.coDriver.id === d.id) {
        x.coDriver = null;
        x.events = x.events.map((e) => (e.t >= at ? { ...e, co: undefined } : e));
        x.coLog = [...(x.coLog || []), { t: at, text: `Two-up with ${d.name} ended` }];
      }
    });
    d.coDriver = { id: 'me', name: me.name, status: 'confirmed', at };
    d.rego = me.rego;
    // Confirming moves a solo co-driver to the matching two-up option.
    if (!RULESETS[d.ruleset].twoUp) Object.assign(d, withOption(d, TWO_UP_OF[d.ruleset] || 'standard-two-up', at));
    d.events = d.events.map((e) => (e.t >= at ? { ...e, co: me.name, rego: me.rego } : e));
    d.coLog = [...(d.coLog || []), { t: at, text: `Two-up with ${me.name} confirmed` }];
    return list;
  }
  function pairLog(me, next) {
    const log = [...(me.coLog || [])];
    const was = coConfirmed(me) ? me.coDriver : null;
    const now = coConfirmed(next) ? next.coDriver : null;
    if (was && (!now || now.id !== was.id)) log.push({ t: nowMs(), text: `Two-up with ${was.name} ended`, id: was.id, start: was.at });
    if (now && (!was || now.id !== was.id)) log.push({ t: now.at, text: `Two-up with ${now.name} confirmed`, id: now.id });
    return log;
  }
  // Save a change to this device's driver, with a line in the changes for a pairing that starts or ends.
  function saveWithPair(me, next) {
    saveMe({ ...next, coLog: pairLog(me, next) });
  }

  // The request a co-driver sees on their phone.
  function inviteCard(from, rego, ruleset, ids) {
    return `<div class="invite" role="alertdialog" aria-labelledby="${ids}-h">
      <h3 id="${ids}-h">Co-driver request</h3>
      <p><b>${esc(from)}</b> wants you as their two-up co-driver in <b>${esc(rego)}</b>.</p>
      ${ruleset ? `<p class="small">Confirming changes your work option to ${esc(RULESETS[ruleset].name)} and your vehicle to ${esc(rego)}.</p>` : ''}
      <div class="invite-btns"><button type="button" class="ghost" id="${ids}-no">Decline</button><button type="button" class="primary" id="${ids}-yes">Confirm</button></div>
    </div>`;
  }

  // Alarm steps before the end of a work stretch: minutes left, and the colour the screen flashes.
  const ALARMS = [[30, 'orange'], [15, 'red'], [10, 'red'], [5, 'red']];
  // Above walking pace REST can't be chosen: the vehicle has to be stopped, though the driver may be
  // walking around with the phone. Two-up drivers too: the co-driver goes into the berth before the
  // vehicle moves, and can then come out and go back while it's moving.
  const REST_LOCK_KMH = 7;
  // The lock uses the average GPS speed over this many seconds, leaving out the highest readings, so
  // jumps in the GPS fix (common when parked near buildings or under a shed roof) don't lock REST.
  const SPEED_WINDOW_S = 10;
  const SPEED_DROP_TOP = 2;

  function mountDriver(root, opts = {}) {
    let view = TODAY;
    let sheetOpen = null; // 'setup' | 'vehicle' | 'settings'
    // The strip follows the time now until the driver drags it, and goes back to following
    // after two minutes untouched, or when they tap Now.
    let follow = true;
    let touchedAt = 0;
    let scrollX = null;
    let lastA = null;
    let armed = null; // { act, until }: the first of the two taps a change needs
    let armTimer = 0;
    // Speed. A real app takes a reading from the phone's GPS about once a second; here the readings
    // are simulated around the speed picked in the mock-up controls, with the odd GPS jump.
    let simSpeed = 0;
    const readings = []; // { t, v } in km/h, the last SPEED_WINDOW_S seconds
    let movingShown = false; // whether the last render saw the vehicle moving
    let movePrompted = false; // beeped for this time moving on rest
    function addReading(v) {
      const t = Date.now();
      readings.push({ t, v });
      while (readings.length && readings[0].t < t - SPEED_WINDOW_S * 1000) readings.shift();
    }
    function gpsReading() {
      const noise = (Math.random() - 0.5) * (simSpeed ? 4 : 1.5);
      const jump = simSpeed < 10 && Math.random() < 0.05 ? 8 + Math.random() * 12 : 0;
      return Math.max(0, simSpeed + noise + jump);
    }
    function avgSpeed() {
      const v = readings.map((r) => r.v).sort((x, y) => x - y);
      const kept = v.length > SPEED_DROP_TOP * 2 ? v.slice(0, v.length - SPEED_DROP_TOP) : v;
      return kept.length ? kept.reduce((n, x) => n + x, 0) / kept.length : 0;
    }
    const lastSpeed = () => (readings.length ? readings[readings.length - 1].v : 0);
    for (let k = 0; k < SPEED_WINDOW_S; k++) readings.push({ t: Date.now() - (SPEED_WINDOW_S - k) * 1000, v: 0 });
    function speedText() {
      return `Last GPS reading ${Math.round(lastSpeed())} km/h · ${SPEED_WINDOW_S}-second average ${Math.round(avgSpeed())} km/h`;
    }
    const fired = new Set(); // alarm steps already given, as 'stopEpoch:minutes'
    let alarmEl = null;
    let beepTimer = 0;

    function setupForm(me, mode) {
      const first = mode === 'setup';
      return `<form class="sheet-form" id="drv-form">
        <h2>${first ? 'Welcome' : mode === 'vehicle' ? 'Change vehicle' : 'Settings'}</h2>
        ${first ? '<p>Enter your details once. You can change the vehicle and work option at any time.</p>' : ''}
        ${mode !== 'vehicle' ? `<label>Your name<input id="f-name" required maxlength="60" value="${esc(me && me.name)}" autocomplete="name"></label>` : ''}
        ${mode !== 'vehicle' ? `<label>Mobile number <small>so your manager can call you</small><input id="f-phone" type="tel" maxlength="16" value="${esc(me && me.phone)}" autocomplete="tel" inputmode="tel"></label>` : ''}
        <label>Vehicle registration<input id="f-rego" required maxlength="9" value="${esc(me && me.rego)}" autocapitalize="characters"></label>
        ${mode !== 'vehicle' ? `<label>Work option<select id="f-option">${optionsHtml(me ? me.ruleset : 'standard-solo')}</select></label>
        <label id="f-co-wrap"${me && RULESETS[me.ruleset].twoUp ? '' : ' hidden'}>Co-driver<select id="f-co">${coOptions(me)}</select></label>
        <label>Base time zone (state)<select id="f-zone">${statesHtml(me ? me.zone : 'QLD')}</select></label>
        <p class="hint">All times are recorded in your base time zone, even when you drive into another state.</p>` : ''}
        ${first ? '<label class="check"><input type="checkbox" id="f-sample" checked> Start with a sample fortnight of entries, to try it out</label>' : ''}
        <div class="form-buttons">${first ? '' : '<button type="button" class="ghost" id="f-cancel">Cancel</button>'}<button type="submit" class="primary">${first ? 'Start' : 'Save'}</button></div>
      </form>`;
    }

    // The fleet's other drivers, for choosing a two-up co-driver.
    function fleetDrivers(me) {
      return linkPartner(sampleDrivers(nowMs()), me).filter((d) => !me || d.name !== me.name);
    }
    function coOptions(me) {
      const cur = me && me.coDriver ? me.coDriver.id : '';
      return `<option value="">Not chosen yet</option>${fleetDrivers(me).map((d) => `<option value="${esc(d.id)}"${d.id === cur ? ' selected' : ''}>${esc(d.name)}</option>`).join('')}`;
    }

    // The two-up option a solo co-driver would switch to on confirming.
    function partnerSwitch(me) {
      const d = fleetDrivers(me).find((x) => x.id === me.coDriver.id);
      return d && !RULESETS[d.ruleset].twoUp ? (TWO_UP_OF[d.ruleset] || 'standard-two-up') : null;
    }

    function coPicker(me) {
      const now = nowMs();
      const cur = me.coDriver ? me.coDriver.id : '';
      const items = fleetDrivers(me).map((d) => {
        const x = analyse(d, now);
        const paired = d.coDriver ? (d.coDriver.id === 'me' ? 'Two-up with you' : `Two-up with ${d.coDriver.name}`) : RULESETS[d.ruleset].twoUp ? 'Two-up' : 'Solo';
        return `<li><button type="button" class="co-item${d.id === cur ? ' sel' : ''}" data-co="${esc(d.id)}"${d.id === cur ? ' aria-pressed="true"' : ''}>
          <span class="dot s-${x.state}"></span>
          <span class="who"><b>${esc(d.name)}</b><small>${esc(d.rego)} · ${esc(paired)}</small></span>
          <small class="what">${esc(stateText(x).split(' since')[0])}</small></button></li>`;
      }).join('');
      return `<div class="sheet-form co-pick"><h2>Co-driver</h2>
        <p>Choose the driver you're working two-up with. They get a request to confirm on their phone, and their name goes on your changes once they confirm.</p>
        <ul class="co-list">${items}</ul>
        <div class="form-buttons">${cur ? '<button type="button" class="ghost" id="co-clear">No co-driver</button>' : ''}<button type="button" class="ghost" id="f-cancel">Cancel</button></div></div>`;
    }

    function render(reuse) {
      const me = loadMe();
      if (me && sheetOpen === 'codriver') {
        root.innerHTML = `<div class="drv">${coPicker(me)}</div>`;
        const pick = (co) => { sheetOpen = null; saveWithPair(me, { ...me, coDriver: co }); };
        root.querySelectorAll('[data-co]').forEach((b) => b.addEventListener('click', () => {
          const d = fleetDrivers(me).find((x) => x.id === b.dataset.co);
          pick({ id: d.id, name: d.name, status: 'pending', at: nowMs() });
        }));
        const clear = root.querySelector('#co-clear');
        if (clear) clear.addEventListener('click', () => pick(null));
        root.querySelector('#f-cancel').addEventListener('click', () => { sheetOpen = null; render(); });
        return;
      }
      if (!me || sheetOpen) {
        root.innerHTML = `<div class="drv">${setupForm(me, me ? sheetOpen : 'setup')}</div>`;
        bindForm(me);
        return;
      }
      const a = reuse === true && lastA ? lastA : analyse(me, nowMs());
      lastA = a;
      const old = root.querySelector('.strip-scroll');
      if (old) scrollX = old.scrollLeft;
      if (!follow && nowMs() - touchedAt > 120000) follow = true;
      if (follow) view = TODAY;
      // 6 hours (24 blocks) across the strip.
      const stripW = Math.max(200, Math.min(448, (root.clientWidth || 390)) - 32 - 44);
      const px = stripW / 24;
      let dayWork = 0;
      for (let q = 0; q < SPD; q++) if (a.slots[view * SPD + q] === 'W') dayWork++;
      const twoUp = RULESETS[me.ruleset].twoUp;
      // Above walking pace the vehicle is moving: a two-up driver on rest is in the berth, and a
      // solo driver on rest must really be working, so the app asks them to start work.
      const moving = trackMove();
      if (moving && a.state === 'R' && !twoUp && !movePrompted) {
        movePrompted = true;
        beep(true);
        if (navigator.vibrate) try { navigator.vibrate([300, 150, 300]); } catch (e) { /* not allowed yet */ }
      }
      if (!moving) movePrompted = false;
      const today = breachesOn(a, TODAY);
      const lastEv = me.events[me.events.length - 1];
      const canUndo = lastEv && nowMs() - lastEv.t < 5 * 60000;
      // Minutes until this work stretch has to end, to the minute.
      const toStop = a.state === 'W' && a.stretch.stopEpoch ? Math.ceil((a.stretch.stopEpoch - nowMs()) / 60000) : null;
      root.innerHTML = `<div class="drv">
        <header class="drv-top">
          <div><h1>${esc(me.name)}</h1><p class="sub">${esc(RULESETS[me.ruleset].name)} · ${esc(me.zone)} time</p></div>
          <button class="chip" id="d-vehicle" type="button" aria-label="Change vehicle">${esc(me.rego)}</button>
          <button class="icon" id="d-settings" type="button" aria-label="Settings">⋯</button>
        </header>
        ${me.coInvite ? inviteCard(me.coInvite.name, me.coInvite.rego, RULESETS[me.ruleset].twoUp ? null : (TWO_UP_OF[me.ruleset] || 'standard-two-up'), 'inv') : ''}
        ${me.coNote ? `<p class="co-note">${esc(me.coNote)} <button type="button" class="link" id="d-co-note">OK</button></p>` : ''}
        ${twoUp ? `<button type="button" class="co-row${coConfirmed(me) ? '' : me.coDriver ? ' wait' : ' none'}" id="d-co"><span class="co-who">${coConfirmed(me) ? `Two-up with <b>${esc(me.coDriver.name)}</b>` : me.coDriver ? `Waiting for <b>${esc(me.coDriver.name)}</b> to confirm` : '<b>Choose your co-driver</b>'}</span><span class="co-go">Change ›</span></button>` : ''}
        <p class="status s-${a.state}">${esc(stateText(a))}</p>
        ${moving && a.state === 'R' && !twoUp ? `<div class="move-prompt" role="alert"><p><b>Moving at <span class="d-speed">${Math.round(avgSpeed())}</span> km/h while on rest.</b> A solo driver in a moving vehicle is working.</p><button type="button" class="primary" id="d-move-work">Start work now</button></div>`
          : moving ? `<p class="moving">Moving at <span class="d-speed">${Math.round(avgSpeed())}</span> km/h${a.state === 'R' ? ' · resting in the berth' : ''}</p>` : ''}
        <div class="btns">${bigButton('W', 'Work', 'work', a)}${bigButton('R', 'Rest', 'rest', a)}</div>
        <p class="tap-hint">Tap twice to change</p>
        ${canUndo ? '<button type="button" class="link" id="d-undo">Undo last change</button>' : ''}
        ${toStop != null ? `<p class="next${toStop <= 30 ? ' soon' : ''}">${a.stretch.over || toStop <= 0 ? 'Over a limit: rest now.' : `Rest needed in ${hm(toStop)}, by ${esc(wall(me.zone, a.stretch.stopEpoch).text)}.`}</p>` : ''}
        ${zoneNote(a) ? `<p class="zone">${zoneNote(a)}</p>` : ''}
        ${today.length ? `<div class="alert"><b>${today.length} breach${today.length === 1 ? '' : 'es'} today</b>${today.slice(0, 2).map((b) => `<p>${esc(b.message)}</p>`).join('')}</div>` : ''}
        <div class="day-nav"><button type="button" class="icon" id="d-prev" ${view <= 0 ? 'disabled' : ''} aria-label="Day before">‹</button>
          <div class="day-title"><h2>${view === TODAY ? 'Today' : esc(dayName(a.day0 + view))}</h2><small>Work ${hm(dayWork * SLOT_MIN)} this day</small></div>
          <button type="button" class="icon" id="d-next" ${view >= TODAY ? 'disabled' : ''} aria-label="Day after">›</button></div>
        ${strip(a, px)}
        <div class="strip-foot"><span>Drag the sheet to look back</span>${follow ? '' : '<button type="button" class="link" id="d-now">Back to now</button>'}</div>
        ${changes(a, view)}
        <div class="demo"><h3>Mock-up controls</h3>
          <p>A real app reads the speed from the phone's GPS. Here the readings are simulated, with the odd GPS jump while stopped. Rest locks when the ${SPEED_WINDOW_S}-second average is over ${REST_LOCK_KMH} km/h.</p>
          <div class="seg" role="group" aria-label="Simulated speed">${[[0, 'Stopped'], [4, 'Walking'], [15, '15 km/h'], [100, '100 km/h']].map(([v, t]) => `<button type="button" data-speed="${v}" aria-pressed="${simSpeed === v}">${t}</button>`).join('')}</div>
          <p class="gps" id="d-gps">${speedText()}</p>
          <button type="button" class="ghost" id="d-skip" ${toStop != null && toStop >= 5 ? '' : 'disabled'}>Skip to next rest alarm</button>
          <h3>Co-driver requests</h3>
          ${twoUp && me.coDriver && me.coDriver.status === 'pending' ? `<p>On ${esc(me.coDriver.name)}'s phone:</p>${inviteCard(me.name, me.rego, partnerSwitch(me), 'sim')}` : `<p>See the request a co-driver gets, as if another driver chose you.</p><button type="button" class="ghost" id="d-invite"${me.coInvite ? ' disabled' : ''}>Get a co-driver request</button>`}
          ${clockOffset ? `<p>The clock is ${hm(clockOffset / 60000)} ahead. <button type="button" class="link" id="d-clock">Back to the real time</button></p>` : '<p>Start work to try the alarms.</p>'}
        </div>
        <p class="foot">Locations are simulated in this mock-up. <button type="button" class="link" id="d-reset">Start again</button></p>
      </div>`;
      root.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => tap(b.dataset.act, a)));
      const on = (sel, fn) => { const el = root.querySelector(sel); if (el) el.addEventListener('click', fn); };
      movingShown = moving;
      on('#d-move-work', () => { movePrompted = false; change('W'); });

      // My request, answered on the co-driver's phone (simulated here).
      on('#sim-yes', () => saveWithPair(me, { ...me, coDriver: { ...me.coDriver, status: 'confirmed', at: nowMs() } }));
      on('#sim-no', () => saveMe({ ...me, coDriver: null, coNote: `${me.coDriver.name} declined your co-driver request.` }));
      on('#d-co-note', () => saveMe({ ...me, coNote: null }));
      // A request to me from another driver (simulated here).
      on('#d-invite', () => {
        unlockAudio();
        const d = fleetDrivers(me).find((x) => !me.coDriver || x.id !== me.coDriver.id);
        saveMe({ ...me, coInvite: { id: d.id, name: d.name, rego: d.rego } });
        const card = root.querySelector('.invite');
        if (card) card.scrollIntoView({ block: 'center', behavior: 'smooth' });
        beep(false);
        if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
      });
      on('#inv-yes', () => {
        const inv = me.coInvite;
        const ruleset = RULESETS[me.ruleset].twoUp ? me.ruleset : (TWO_UP_OF[me.ruleset] || 'standard-two-up');
        saveWithPair(me, { ...withOption(me, ruleset, nowMs()), rego: inv.rego, coInvite: null, coNote: null, coDriver: { id: inv.id, name: inv.name, status: 'confirmed', at: nowMs() } });
      });
      on('#inv-no', () => saveMe({ ...me, coInvite: null }));
      root.querySelectorAll('[data-speed]').forEach((b) => b.addEventListener('click', () => { simSpeed = +b.dataset.speed; render(true); }));
      root.querySelector('#d-skip').addEventListener('click', () => skipToAlarm());
      const clk = root.querySelector('#d-clock');
      if (clk) clk.addEventListener('click', () => {
        // Changes made in the skipped-ahead time haven't happened yet, so they go.
        me.events = me.events.filter((e) => e.t <= Date.now());
        me.coLog = (me.coLog || []).filter((n) => n.t <= Date.now());
        if (me.optionLog) {
          const first = optionHistory(me)[0].ruleset;
          me.optionLog = me.optionLog.filter((h) => h.t <= Date.now());
          if (me.optionLog.length && !me.optionLog[0].from) me.optionLog[0].from = first;
          me.ruleset = me.optionLog.length ? me.optionLog[me.optionLog.length - 1].ruleset : first;
        }
        if (me.coDriver && me.coDriver.at > Date.now()) me.coDriver = null;
        setClock(0);
        fired.clear();
        hideAlarm();
        saveMe(me);
      });
      root.querySelector('#d-vehicle').addEventListener('click', () => { sheetOpen = 'vehicle'; render(); });
      root.querySelector('#d-settings').addEventListener('click', () => { sheetOpen = 'settings'; render(); });
      const coBtn = root.querySelector('#d-co');
      if (coBtn) coBtn.addEventListener('click', () => { sheetOpen = 'codriver'; render(); });
      const sc = root.querySelector('.strip-scroll');
      const nowX = (a.nowSlot + (a.wn.min % SLOT_MIN) / SLOT_MIN) * px;
      // Keep the time now about four-fifths of the way across, unless the driver is looking back.
      sc.scrollLeft = follow || scrollX == null ? nowX - stripW * 0.8 : scrollX;
      const toDay = (d) => {
        follow = false;
        touchedAt = nowMs();
        view = d;
        sc.scrollLeft = (d * SPD + SPD / 2) * px - stripW / 2;
        render(true);
      };
      root.querySelector('#d-prev').addEventListener('click', () => toDay(view - 1));
      root.querySelector('#d-next').addEventListener('click', () => toDay(view + 1));
      const nowBtn = root.querySelector('#d-now');
      if (nowBtn) nowBtn.addEventListener('click', () => { follow = true; render(true); });
      const touched = () => {
        touchedAt = nowMs();
        if (follow) {
          follow = false;
          const foot = root.querySelector('.strip-foot');
          if (foot && !foot.querySelector('#d-now')) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'link';
            b.id = 'd-now';
            b.textContent = 'Back to now';
            b.addEventListener('click', () => { follow = true; render(true); });
            foot.append(b);
          }
        }
      };
      sc.addEventListener('touchstart', touched, { passive: true });
      sc.addEventListener('wheel', touched, { passive: true });
      // With a mouse, press and drag to move the sheet, as with a finger.
      let drag = null;
      sc.addEventListener('pointerdown', (e) => {
        touched();
        if (e.pointerType !== 'mouse') return;
        drag = { x: e.clientX, left: sc.scrollLeft };
        sc.setPointerCapture(e.pointerId);
        sc.classList.add('dragging');
      });
      sc.addEventListener('pointermove', (e) => {
        if (drag) sc.scrollLeft = drag.left - (e.clientX - drag.x);
      });
      const endDrag = () => { drag = null; sc.classList.remove('dragging'); };
      sc.addEventListener('pointerup', endDrag);
      sc.addEventListener('pointercancel', endDrag);
      // The day in the middle of the strip is the one the title and changes table show.
      let settle = 0;
      sc.addEventListener('scroll', () => {
        clearTimeout(settle);
        settle = setTimeout(() => {
          if (follow) return;
          const mid = Math.floor((sc.scrollLeft + stripW / 2) / px / SPD);
          const d = Math.max(0, Math.min(TODAY, mid));
          if (d !== view) {
            view = d;
            render(true);
          }
        }, 150);
      });
      root.querySelector('#d-reset').addEventListener('click', () => { setClock(0); fired.clear(); hideAlarm(); saveMe(null); });
      const undo = root.querySelector('#d-undo');
      if (undo) undo.addEventListener('click', () => { me.events.pop(); saveMe(me); });
      checkAlarms();
    }

    // ---- Two taps to change, and no REST while moving ----

    // Whether the driver was on rest when the vehicle started moving: a two-up co-driver who went
    // into the berth while it was stopped. They can come out (Work) and go back (Rest) while it's
    // still moving. Anyone else needs the vehicle stopped to start rest.
    let movingFromRest = null; // null while stopped
    function trackMove() {
      const mv = avgSpeed() > REST_LOCK_KMH;
      if (!mv) movingFromRest = null;
      else if (movingFromRest === null) movingFromRest = !!(lastA && lastA.state === 'R');
      return mv;
    }
    const berthReturn = () => !!(movingFromRest && lastA && RULESETS[lastA.d.ruleset].twoUp);

    function restLocked(act) {
      return act === 'R' && trackMove() && !berthReturn();
    }

    function bigButton(act, label, cls, a) {
      const on = a.state === act;
      const locked = restLocked(act) && !on;
      const arm = armed && armed.act === act && armed.until > Date.now();
      const sub = locked ? 'Stop the vehicle first' : arm ? 'Tap again to confirm' : act === 'R' && !on && trackMove() && berthReturn() ? 'Back to the berth' : '';
      return `<button type="button" class="big ${cls}${on ? ' on' : ''}${arm ? ' armed' : ''}" data-act="${act}"${locked ? ' disabled' : ''}${on ? ' aria-pressed="true"' : ''}>${label}${sub ? `<small>${sub}</small>` : ''}</button>`;
    }

    function tap(act, a) {
      unlockAudio();
      if (a.state === act || restLocked(act)) return;
      if (armed && armed.act === act && armed.until > Date.now()) {
        armed = null;
        clearTimeout(armTimer);
        if (act === 'R') hideAlarm();
        change(act);
        return;
      }
      armed = { act, until: Date.now() + 3000 };
      clearTimeout(armTimer);
      armTimer = setTimeout(() => { armed = null; render(true); }, 3000);
      render(true);
    }

    // ---- Rest alarms ----

    function showAlarm(minutes, colour) {
      hideAlarm();
      const host = opts.host || document.body;
      alarmEl = document.createElement('div');
      alarmEl.className = `alarm alarm-${colour}${opts.host ? ' in-host' : ''}`;
      alarmEl.setAttribute('role', 'alertdialog');
      alarmEl.setAttribute('aria-live', 'assertive');
      alarmEl.innerHTML = `<button type="button" class="alarm-msg"><span class="alarm-big">${minutes} minute${minutes === 1 ? '' : 's'} until next rest</span><span class="alarm-small">Tap to stop the alarm</span></button>`;
      alarmEl.addEventListener('click', () => {
        hideAlarm();
        // The manager's console shows that the driver has seen it.
        const me = loadMe();
        if (me && lastA && lastA.stretch.stopEpoch) saveMe({ ...me, alarmSeen: { stop: lastA.stretch.stopEpoch, minutes, t: nowMs() } });
      });
      host.append(alarmEl);
      alarmEl.querySelector('button').focus({ preventScroll: true });
      const urgent = colour === 'red';
      beep(urgent);
      beepTimer = setInterval(() => beep(urgent), 1500);
      if (navigator.vibrate) navigator.vibrate(urgent ? [400, 150, 400, 150, 400] : [500, 200, 500]);
    }

    function hideAlarm() {
      clearInterval(beepTimer);
      if (!alarmEl) return;
      alarmEl.remove();
      alarmEl = null;
      if (navigator.vibrate) navigator.vibrate(0);
    }

    // Give the alarm for the most urgent step passed, once per step, while the driver is on work.
    function checkAlarms() {
      const a = lastA;
      if (!a || a.state !== 'W' || !a.stretch.stopEpoch) { hideAlarm(); return; }
      const left = (a.stretch.stopEpoch - nowMs()) / 60000;
      if (left <= 0) return;
      const passed = ALARMS.filter(([m]) => left <= m);
      if (!passed.length) return;
      const [m, colour] = passed[passed.length - 1];
      const key = `${a.stretch.stopEpoch}:${m}`;
      if (fired.has(key)) return;
      passed.forEach(([x]) => fired.add(`${a.stretch.stopEpoch}:${x}`));
      showAlarm(Math.max(1, Math.ceil(left)), colour);
    }

    // Mock-up only: move the clock to just past the next alarm step.
    function skipToAlarm() {
      unlockAudio();
      const a = lastA;
      if (!a || a.state !== 'W' || !a.stretch.stopEpoch) return;
      const left = a.stretch.stopEpoch - nowMs();
      const step = ALARMS.find(([m]) => left > m * 60000);
      if (!step) return;
      setClock(clockOffset + left - step[0] * 60000 + 2000);
      window.dispatchEvent(new Event('fleet-change')); // both apps redraw at the new time
    }

    function change(type) {
      const me = loadMe();
      const last = me.events[me.events.length - 1];
      if (last && last.type === type) return;
      const route = ROUTES[me.route] || ROUTES.bruce;
      let place = last ? last.place : route[0];
      // Simulated GPS: after a stretch of work the driver has reached the next stop.
      if (last && last.type === 'W') place = nextStop(me.events, me.route);
      const co = RULESETS[me.ruleset].twoUp && coConfirmed(me) ? me.coDriver.name : undefined;
      me.events.push({ t: nowMs(), type, place, rego: me.rego, co });
      saveMe(me);
    }

    function bindForm(me) {
      const form = root.querySelector('#drv-form');
      const cancel = root.querySelector('#f-cancel');
      if (cancel) cancel.addEventListener('click', () => { sheetOpen = null; render(); });
      const opt = root.querySelector('#f-option');
      const coWrap = root.querySelector('#f-co-wrap');
      if (opt && coWrap) opt.addEventListener('change', () => { coWrap.hidden = !RULESETS[opt.value].twoUp; });
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const v = (id) => { const x = root.querySelector(id); return x ? x.value.trim() : null; };
        const next = me ? { ...me } : { id: 'me', route: 'bruce', events: [] };
        if (v('#f-name') != null) next.name = v('#f-name');
        if (v('#f-phone') != null) next.phone = v('#f-phone').replace(/[^\d +()-]/g, '');
        next.rego = v('#f-rego').toUpperCase().replace(/\s+/g, '');
        if (v('#f-option') != null && me) {
          const o = withOption(me, v('#f-option'), nowMs());
          next.ruleset = o.ruleset;
          next.optionLog = o.optionLog;
        }
        else if (v('#f-option') != null) next.ruleset = v('#f-option');
        if (v('#f-zone') != null) next.zone = v('#f-zone');
        if (v('#f-option') != null) {
          const id = RULESETS[next.ruleset].twoUp ? v('#f-co') : '';
          const d = id && fleetDrivers(next).find((x) => x.id === id);
          const same = d && me && me.coDriver && me.coDriver.id === d.id;
          next.coDriver = d ? (same ? me.coDriver : { id: d.id, name: d.name, status: 'pending', at: nowMs() }) : null;
        }
        if (!me && root.querySelector('#f-sample').checked) {
          next.events = sampleEvents(next.zone, 'bruce', PATTERNS.day, nowMs(), { rego: next.rego, daysOff: [1, 2], todayPattern: [[6, 10.5]] });
        }
        sheetOpen = null;
        if (me) saveWithPair(me, next);
        else saveMe(next);
      });
    }

    render();
    window.addEventListener('fleet-change', render);
    window.addEventListener('storage', (e) => { if (e.key === STORE) render(); });
    setInterval(() => { if (!sheetOpen) render(); }, 30000);
    setInterval(() => { if (!sheetOpen) checkAlarms(); }, 5000);
    // A GPS reading each second. Redraw only when the lock changes; otherwise just update the readout.
    setInterval(() => {
      addReading(gpsReading());
      trackMove();
      if (sheetOpen) return;
      if ((avgSpeed() > REST_LOCK_KMH) !== movingShown) render(true);
      const g = root.querySelector('#d-gps');
      if (g) g.textContent = speedText();
      root.querySelectorAll('.d-speed').forEach((el) => { el.textContent = Math.round(avgSpeed()); });
    }, 1000);
  }

  // ---- Manager app --------------------------------------------------------------------------

  function mountManager(root, opts = {}) {
    let selected = null;
    let view = TODAY;
    let lastList = [];
    const mgrFired = new Set(); // 'driver:stopEpoch:minutes' already sounded
    let alarmEl = null;
    let beepTimer = 0;
    let settingsOpen = false;
    let page = 'drivers'; // 'drivers' | 'breaches' | 'soon'
    let brRange = 7; // days of breaches shown: 1 (today), 7 or 15 (the whole record)

    // Escalation: if the manager hasn't acknowledged a rest warning within `delay` minutes, the
    // supervisor gets a text. Simulated here; a real build sends it from the server through an
    // SMS service, so it goes even when nobody has the console open.
    const MGR = 'fleet-mockup-manager';
    const DEFAULTS = { supName: 'Dana Reid', supPhone: '0491 570 313', delay: 3 };
    function loadSettings() {
      try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(MGR) || '{}') }; } catch (e) { return { ...DEFAULTS }; }
    }
    let settings = loadSettings();
    function saveSettings(next) {
      settings = { ...settings, ...next };
      try { localStorage.setItem(MGR, JSON.stringify(settings)); } catch (e) { /* kept for this visit */ }
    }
    const waiting = new Map(); // warning key -> { since, id }: sounded, not yet acknowledged
    const texts = []; // { t, to, phone, body, key }, newest last

    function smsBody(x, left) {
      const d = x.d;
      const mins = Math.max(1, Math.ceil(left));
      const seen = d.device && d.alarmSeen && d.alarmSeen.stop === x.a.stretch.stopEpoch;
      return `Rest warning not acknowledged: ${d.name} (${d.rego}) has ${mins} min until a required rest, due ${wall(d.zone, x.a.stretch.stopEpoch).text} ${d.zone} time, near ${x.a.pos[0]} ${x.a.pos[1]}.`
        + (d.device ? ` The driver ${seen ? 'has' : "hasn't"} stopped the alarm on their phone.` : '')
        + (d.phone ? ` Driver's phone ${d.phone}.` : '');
    }

    function escalate() {
      const now = nowMs();
      let sent = false;
      waiting.forEach((w, key) => {
        const x = lastList.find((e) => e.d.id === w.id);
        const left = x ? minsLeft(x) : null;
        // The driver has gone on rest (or the stretch ended): nothing to chase.
        if (left == null || left <= 0 || !key.startsWith(`${w.id}:${x.a.stretch.stopEpoch}:`)) { waiting.delete(key); return; }
        if (w.texted || now - w.since < settings.delay * 60000) return;
        w.texted = now;
        texts.push({ t: now, to: settings.supName, phone: settings.supPhone, body: smsBody(x, left), key, zone: x.d.zone });
        sent = true;
      });
      if (sent) {
        if (alarmEl) fillAlarm();
        render();
      }
    }

    // Minutes until a driver on work has to rest, or null.
    const minsLeft = (x) => (x.a.state === 'W' && x.a.stretch.stopEpoch ? (x.a.stretch.stopEpoch - nowMs()) / 60000 : null);

    // The same warnings the driver gets, at 30 (orange), 15, 10 and 5 minutes (red), sounded and
    // flashed on the console so the manager can check on the driver.
    function checkAlarms() {
      const fresh = [];
      lastList.forEach((x) => {
        const left = minsLeft(x);
        if (left == null || left <= 0) return;
        const passed = ALARMS.filter(([m]) => left <= m);
        if (!passed.length) return;
        const [m] = passed[passed.length - 1];
        const key = (mm) => `${x.d.id}:${x.a.stretch.stopEpoch}:${mm}`;
        if (mgrFired.has(key(m))) return;
        passed.forEach(([mm]) => mgrFired.add(key(mm)));
        if (![...waiting.values()].some((w) => w.id === x.d.id)) waiting.set(key(m), { since: nowMs(), id: x.d.id });
        fresh.push(x);
      });
      if (fresh.length) showAlarm();
      else if (alarmEl) fillAlarm();
      escalate();
    }

    function due() {
      return lastList.map((x) => ({ x, left: minsLeft(x) })).filter((e) => e.left != null && e.left > 0 && e.left <= 30).sort((p, q) => p.left - q.left);
    }

    function fillAlarm() {
      const list = due();
      if (!list.length) { hideAlarm(); return; }
      const red = list[0].left <= 15;
      alarmEl.className = `alarm mgr-alarm alarm-${red ? 'red' : 'orange'}${opts.host ? ' in-host' : ''}`;
      alarmEl.querySelector('.mgr-alarm-list').innerHTML = list.map(({ x, left }) => {
        const mins = Math.max(1, Math.ceil(left));
        const d = x.d;
        const seen = d.device && d.alarmSeen && d.alarmSeen.stop === x.a.stretch.stopEpoch;
        return `<li>
          <p class="alarm-big">${esc(d.name)}: ${mins} minute${mins === 1 ? '' : 's'} until next rest</p>
          <p>${esc(d.rego)} · near ${esc(x.a.pos[0])} ${esc(x.a.pos[1])} · rest by ${esc(wall(d.zone, x.a.stretch.stopEpoch).text)} ${esc(d.zone)} time</p>
          ${(() => {
            const w = [...waiting.values()].find((e) => e.id === d.id);
            if (!w) return '';
            if (w.texted) return `<p class="esc sent">Not acknowledged: texted ${esc(settings.supName)} at ${esc(wall(d.zone, w.texted).text)}.</p>`;
            const s = Math.max(0, Math.ceil((w.since + settings.delay * 60000 - nowMs()) / 1000));
            return `<p class="esc">If this isn't acknowledged, ${esc(settings.supName)} gets a text in ${s >= 60 ? `${Math.ceil(s / 60)} min` : `${s} s`}.</p>`;
          })()}
          <p class="seen">${d.device ? (seen ? `${esc(d.name.split(' ')[0])} stopped the alarm on their phone at ${esc(wall(d.zone, d.alarmSeen.t).text)}.` : `${esc(d.name.split(' ')[0])} hasn't stopped the alarm on their phone yet.`) : 'The driver gets the same alarm on their phone.'}</p>
          <div class="mgr-alarm-btns">${d.phone ? `<a class="primary" href="tel:${esc(d.phone.replace(/[^\d+]/g, ''))}">Call ${esc(d.name.split(' ')[0])} · ${esc(d.phone)}</a>` : '<span class="nophone">No phone number given</span>'}<button type="button" class="ghost" data-open="${esc(d.id)}">Open driver</button></div>
        </li>`;
      }).join('');
      alarmEl.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => {
        selected = b.dataset.open;
        view = TODAY;
        root.dataset.detail = 'on';
        acknowledge();
        render();
      }));
    }

    // The manager has seen the warning: stop the alarm, and no text goes to the supervisor.
    function acknowledge() {
      waiting.clear();
      hideAlarm();
    }

    function showAlarm() {
      if (!alarmEl) {
        alarmEl = document.createElement('div');
        alarmEl.setAttribute('role', 'alertdialog');
        alarmEl.setAttribute('aria-label', 'Rest warning');
        alarmEl.innerHTML = `<div class="mgr-alarm-card"><h2>Rest warning</h2><ul class="mgr-alarm-list"></ul>
          <button type="button" class="ack">Acknowledge and stop the alarm</button></div>`;
        alarmEl.querySelector('.ack').addEventListener('click', acknowledge);
        // A tap on the flashing edge also stops it.
        alarmEl.addEventListener('click', (e) => { if (e.target === alarmEl) acknowledge(); });
        (opts.host || document.body).append(alarmEl);
      }
      fillAlarm();
      if (!alarmEl) return;
      clearInterval(beepTimer);
      const urgent = alarmEl.classList.contains('alarm-red');
      beep(urgent);
      beepTimer = setInterval(() => beep(urgent), 1500);
      alarmEl.querySelector('.ack').focus({ preventScroll: true });
    }

    function hideAlarm() {
      clearInterval(beepTimer);
      if (alarmEl) alarmEl.remove();
      alarmEl = null;
    }

    // The detail column's width, so the map is drawn at about the size it shows.
    function mapWidth() {
      const w = root.clientWidth || window.innerWidth;
      return window.innerWidth > 760 ? w - 380 : w - 32;
    }

    function drivers(now) {
      const me = loadMe();
      const list = linkPartner(sampleDrivers(now), me);
      if (me) list.unshift({ ...me, device: true });
      return list;
    }

    const firstName = (d) => d.name.split(' ')[0];
    const callLink = (d) => (d.phone ? `<a class="primary call" href="tel:${esc(d.phone.replace(/[^\d+]/g, ''))}">Call ${esc(firstName(d))}</a>` : '');

    // Every driver's breaches over the record, newest first.
    function breachesPage(list) {
      const rows = [];
      list.forEach(({ d, a }) => a.result.breaches.forEach((b) => {
        const slot = b.slots.length ? Math.min(...b.slots) : b.start;
        const day = Math.floor(slot / SPD);
        if (day > TODAY || day < TODAY + 1 - brRange) return;
        rows.push({ d, a, b, slot, day, t: a.slotEpoch(slot) });
      }));
      rows.sort((p, q) => q.t - p.t);
      const count = (sev) => rows.filter((r) => (r.b.severity || 'other') === sev).length;
      const sevs = ['critical', 'severe', 'substantial', 'minor', 'other'].filter((v) => count(v));
      const byDriver = list.map(({ d }) => ({ d, n: rows.filter((r) => r.d.id === d.id).length })).filter((x) => x.n).sort((p, q) => q.n - p.n);
      const rangeName = { 1: 'today', 7: 'in the last 7 days', 15: 'in the last 14 days and today' }[brRange];
      return `<section class="mgr-page">
        <header class="page-head"><div><h2>Breaches</h2><p class="sub">All drivers, ${rangeName}. Times are in each driver's base time zone.</p></div>
          <div class="seg" role="group" aria-label="Period">${[[1, 'Today'], [7, '7 days'], [15, '14 days']].map(([v, t]) => `<button type="button" data-range="${v}" aria-pressed="${brRange === v}">${t}</button>`).join('')}</div></header>
        <div class="br-summary">
          <p class="br-total"><b>${rows.length}</b> breach${rows.length === 1 ? '' : 'es'} ${rangeName}</p>
          ${sevs.map((v) => `<span class="sev sev-${v}">${count(v)} ${v === 'other' ? 'other' : v}</span>`).join('')}
          ${byDriver.length ? `<p class="br-drivers">${byDriver.map((x) => `<button type="button" class="link" data-open="${esc(x.d.id)}">${esc(x.d.name)}</button> ${x.n}`).join(' · ')}</p>` : ''}
        </div>
        ${rows.length ? `<ul class="br-list">${rows.map((r) => `<li>
            <button type="button" class="br-row" data-open="${esc(r.d.id)}" data-day="${r.day}">
              <span class="br-when"><b>${esc(r.day === TODAY ? 'Today' : dayName(r.a.day0 + r.day))}</b> ${esc(wall(r.d.zone, r.t).text)}</span>
              <span class="br-who"><b>${esc(r.d.name)}</b><small>${esc(RULESETS[r.b.rulesetId || r.d.ruleset].name)}</small></span>
              <span class="br-rule">${esc(r.b.ruleLabel || (r.b.change ? 'Change of work option' : ''))}</span>
              <span class="sev sev-${r.b.severity || 'other'}">${esc(r.b.severity || (r.b.change ? 'option change' : 'other'))}</span>
              <span class="br-msg">${esc(r.b.message)}</span>
            </button></li>`).join('')}</ul>` : `<p class="empty">No breaches ${rangeName}.</p>`}
      </section>`;
    }

    // Drivers coming up to a limit: a card per driver with a circle for each period (5 and
    // 11-hour, 24-hour, 7-day and 14-day), most urgent first, so top left to bottom right.
    const compact = (m) => {
      const v = Math.max(0, Math.round(m));
      if (v < 60) return `${v}m`;
      if (v < 600) return `${Math.floor(v / 60)}h${String(v % 60).padStart(2, '0')}`;
      return `${Math.floor(v / 60)}h`;
    };
    // How urgent a driver is: their closest limit as a share of its warning time (lower is more
    // urgent; below 1 is coming up). Shorter periods only count while the driver is on work.
    function urgency(a, lim) {
      let u = Infinity;
      lim.forEach((x) => {
        if (x.left == null || (a.state !== 'W' && x.g.upTo <= H(24))) return;
        u = Math.min(u, x.over ? -1 : x.left / x.g.warn);
      });
      return u;
    }
    function miniRing(a, x) {
      const c = 2 * Math.PI * 52;
      if (x.none) {
        return `<figure class="mring none" title="No ${esc(x.g.label)} rule for this work option"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="ring-track" cx="60" cy="60" r="52"/></svg><div class="mring-c">—</div><figcaption>${esc(x.g.label)}</figcaption></figure>`;
      }
      const resting = a.state !== 'W' && x.g.upTo <= H(24);
      const rule = x.rule || null;
      const cap = rule ? (rule.maxWork != null ? rule.maxWork : rule.period) * SLOT_MIN : x.beyond || 1;
      const left = x.beyond != null ? x.beyond : x.left;
      const used = x.beyond != null ? 0.15 : Math.min(1, Math.max(0.02, 1 - left / cap));
      const tone = x.over ? 'red' : isComingUp(a, x) ? (x.left <= x.g.warn / 2 ? 'red' : 'amber') : resting ? 'rest' : 'ok';
      const centre = x.over ? 'Over' : x.beyond != null ? `${Math.floor(x.beyond / 60)}h+` : compact(left);
      const title = x.beyond != null ? `${x.g.label}: no limit before the end of tomorrow` : `${x.g.label}: ${hm(left)} of work left. ${E.ruleLabel(rule)}: ${E.describeRule(rule).work}`;
      return `<figure class="mring ${tone}" title="${esc(title)}"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="ring-track" cx="60" cy="60" r="52"/>
        <circle class="ring-fill" cx="60" cy="60" r="52" stroke-dasharray="${(used * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 60 60)"/></svg>
        <div class="mring-c">${esc(centre)}</div><figcaption>${esc(x.g.label)}</figcaption></figure>`;
    }

    function soonPage(list) {
      const rows = list.map(({ d, a }) => {
        const lim = limitsAhead(a);
        return { d, a, lim, u: urgency(a, lim) };
      }).sort((p, q) => p.u - q.u || p.d.name.localeCompare(q.d.name));
      const soon = rows.filter((r) => r.u < 1).length;
      const card = ({ d, a, lim, u }) => {
        const flagged = lim.filter((x) => isComingUp(a, x)).sort((p, q) => p.left - q.left)[0];
        const tone = u < 0 || (flagged && flagged.left <= flagged.g.warn / 2) ? 'red' : flagged ? 'amber' : 'ok';
        const note = flagged
          ? (flagged.over ? `Over a ${flagged.g.adj} limit now` : `${hm(flagged.left)} of work left in the ${flagged.g.adj} period`)
          : 'No limits close';
        return `<li><button type="button" class="lim-card ${tone}" data-open="${esc(d.id)}">
          <span class="lim-head"><b class="lim-name">${esc(d.name)}</b><span class="pill s-${a.state}">${a.state === 'W' ? 'On work' : 'On rest'}</span></span>
          <small class="lim-sub">${esc(d.rego)} · ${esc(a.pos[0])} ${esc(a.pos[1])}</small>
          <span class="mrings">${lim.map((x) => miniRing(a, x)).join('')}</span>
          <span class="lim-note">${esc(note)}${a.state !== 'W' ? '<small>On rest: shorter periods show work if they started now</small>' : ''}</span>
        </button></li>`;
      };
      return `<section class="mgr-page">
        <header class="page-head"><div><h2>Coming up to a limit</h2><p class="sub">${soon ? `${soon} driver${soon === 1 ? '' : 's'} close to a limit.` : 'No drivers are close to a limit right now.'} Most urgent first. Each circle shows the work left before a breach in that period, working on from now. Click a driver for their full page.</p></div></header>
        <ul class="lim-grid">${rows.map(card).join('')}</ul>
        <p class="sub">Amber when a driver on work is within 30 minutes of a 5-hour limit, 1 hour of an 11-hour limit or 2 hours of a 24-hour limit, or any driver is within 6 hours of a 7-day limit or 12 hours of a 14-day limit. Red at half that. A dash means the work option has no rule in that period; "+" means no limit before the end of tomorrow.</p>
      </section>`;
    }

    function render() {
      const now = nowMs();
      const list = drivers(now).map((d) => ({ d, a: analyse(d, now) }));
      lastList = list;
      if (!selected || !list.some((x) => x.d.id === selected)) selected = list[0].d.id;
      const cur = list.find((x) => x.d.id === selected);
      const a = cur.a;
      const items = list.map(({ d, a: x }) => {
        const n = breachesOn(x, TODAY).length;
        return `<li><button type="button" class="drv-item${d.id === selected ? ' sel' : ''}" data-id="${esc(d.id)}">
          <span class="dot s-${x.state}"></span>
          <span class="who"><b>${esc(d.name)}</b>${d.device ? ' <em>this device</em>' : ''}<small>${esc(d.rego)} · ${esc(x.pos[0])} ${esc(x.pos[1])}</small></span>
          <span class="what"><small>${esc(stateText(x).split(' since')[0])}</small>${n ? `<span class="bad">${n} breach${n === 1 ? '' : 'es'}</span>` : ''}${(() => {
            const left = minsLeft({ d, a: x });
            return left != null && left > 0 && left <= 30 ? `<span class="due${left <= 15 ? ' red' : ''}">Rest in ${Math.ceil(left)}m</span>` : '';
          })()}</span>
        </button></li>`;
      }).join('');
      const brWeek = list.reduce((n, { a: x }) => n + x.result.breaches.filter((b) => Math.floor((b.slots.length ? Math.min(...b.slots) : b.start) / SPD) > TODAY - 7).length, 0);
      const soonN = list.reduce((n, { a: x }) => n + limitsAhead(x).filter((l) => isComingUp(x, l)).length, 0);
      const tabs = `<nav class="mgr-tabs" aria-label="Manager pages">${[['drivers', 'Drivers', ''], ['breaches', 'Breaches', brWeek ? `<span class="tab-n">${brWeek}</span>` : ''], ['soon', 'Coming up', soonN ? `<span class="tab-n warn">${soonN}</span>` : '']].map(([k, t, n]) => `<button type="button" data-page="${k}"${page === k ? ' aria-current="page"' : ''}>${t}${n}</button>`).join('')}</nav>`;
      if (page !== 'drivers') {
        root.innerHTML = `<div class="mgr-wrap">${tabs}${page === 'breaches' ? breachesPage(list) : soonPage(list)}</div>`;
        bindCommon(list);
        root.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => { brRange = +b.dataset.range; render(); }));
        checkAlarms();
        return;
      }
      root.innerHTML = `<div class="mgr-wrap">${tabs}<div class="mgr${root.dataset.detail === 'on' ? ' show-detail' : ''}">
        <aside class="mgr-list"><h1>Drivers</h1><p class="sub">${list.length} using the app · updates live</p><ul>${items}</ul>
          <div class="esc-box">
            <div class="esc-head"><h3>If a rest warning isn't acknowledged</h3><button type="button" class="link" id="m-esc-edit">${settingsOpen ? 'Close' : 'Change'}</button></div>
            ${settingsOpen ? `<form class="esc-form" id="m-esc-form">
              <label>Supervisor<input id="m-sup-name" required maxlength="60" value="${esc(settings.supName)}"></label>
              <label>Supervisor's mobile<input id="m-sup-phone" required type="tel" maxlength="16" value="${esc(settings.supPhone)}"></label>
              <label>Text them after<select id="m-delay">${[1, 3, 5, 10].map((v) => `<option value="${v}"${v === settings.delay ? ' selected' : ''}>${v} minute${v === 1 ? '' : 's'}</option>`).join('')}</select></label>
              <button type="submit" class="primary">Save</button></form>`
            : `<p>Text <b>${esc(settings.supName)}</b> (${esc(settings.supPhone)}) after ${settings.delay} minute${settings.delay === 1 ? '' : 's'}.</p>`}
            ${texts.length ? `<h4>Texts sent</h4><ul class="sms-log">${texts.slice().reverse().map((m) => `<li><small>${esc(wall(m.zone, m.t).text)} to ${esc(m.to)} · ${esc(m.phone)}</small><p>${esc(m.body)}</p></li>`).join('')}</ul>` : ''}
          </div></aside>
        <section class="mgr-detail">
          <button type="button" class="link back" id="m-back">‹ All drivers</button>
          <header class="mgr-head"><div><h2>${esc(a.d.name)}</h2>
            <p class="sub">${esc(a.d.rego)} · ${esc(RULESETS[a.d.ruleset].name)} · base ${esc(a.d.zone)}</p>
            ${RULESETS[a.d.ruleset].twoUp || a.d.coDriver ? `<p class="sub co-line">${a.d.coDriver ? `${coConfirmed(a.d) ? 'Two-up with' : 'Asked'} ${list.some((x) => x.d.id === a.d.coDriver.id) ? `<button type="button" class="link" data-go="${esc(a.d.coDriver.id)}">${esc(a.d.coDriver.name)}</button>` : esc(a.d.coDriver.name)}${coConfirmed(a.d) ? '' : ' to be co-driver, waiting for them to confirm'}` : 'Two-up: no co-driver chosen'}</p>` : ''}</div>
            <p class="status s-${a.state}">${esc(stateText(a))}</p></header>
          ${zoneNote(a) ? `<p class="zone">${zoneNote(a)}</p>` : ''}
          ${rings(a)}
          ${map(a, mapWidth())}
          <div class="day-nav"><button type="button" class="icon" id="m-prev" ${view <= 0 ? 'disabled' : ''} aria-label="Day before">‹</button>
            <h3>${view === TODAY ? 'Today' : esc(dayName(a.day0 + view))} · ${esc(a.d.zone)} time</h3>
            <button type="button" class="icon" id="m-next" ${view >= TODAY ? 'disabled' : ''} aria-label="Day after">›</button></div>
          ${sheet(a, view)}
          ${breachesOn(a, view).length ? `<ul class="breaches">${breachesOn(a, view).map((b) => `<li>${esc(b.message)}</li>`).join('')}</ul>` : ''}
          ${changes(a, view)}
        </section></div></div>`;
      bindCommon(list);
      root.querySelectorAll('.drv-item').forEach((b) => b.addEventListener('click', () => {
        selected = b.dataset.id;
        view = TODAY;
        root.dataset.detail = 'on';
        render();
      }));
      root.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => { selected = b.dataset.go; view = TODAY; render(); }));
      root.querySelector('#m-esc-edit').addEventListener('click', () => { settingsOpen = !settingsOpen; render(); });
      const escForm = root.querySelector('#m-esc-form');
      if (escForm) escForm.addEventListener('submit', (e) => {
        e.preventDefault();
        saveSettings({ supName: root.querySelector('#m-sup-name').value.trim(), supPhone: root.querySelector('#m-sup-phone').value.replace(/[^\d +()-]/g, '').trim(), delay: +root.querySelector('#m-delay').value });
        settingsOpen = false;
        render();
      });
      root.querySelector('#m-back').addEventListener('click', () => { root.dataset.detail = ''; render(); });
      root.querySelector('#m-prev').addEventListener('click', () => { view--; render(); });
      root.querySelector('#m-next').addEventListener('click', () => { view++; render(); });
      checkAlarms();
    }

    // Tabs, and links that open a driver (on a given day) from any page.
    function bindCommon() {
      root.querySelectorAll('[data-page]').forEach((b) => b.addEventListener('click', () => { page = b.dataset.page; render(); }));
      root.querySelectorAll('.mgr-page [data-open]').forEach((b) => b.addEventListener('click', () => {
        selected = b.dataset.open;
        view = b.dataset.day != null ? +b.dataset.day : TODAY;
        page = 'drivers';
        root.dataset.detail = 'on';
        render();
      }));
    }

    render();
    window.addEventListener('fleet-change', render);
    window.addEventListener('storage', (e) => { if (e.key === STORE) render(); });
    let resizing = 0;
    window.addEventListener('resize', () => { clearTimeout(resizing); resizing = setTimeout(render, 200); });
    setInterval(() => { if (!settingsOpen) render(); }, 30000);
    setInterval(checkAlarms, 5000);
    // Keep the countdown to the supervisor's text current while the alarm shows.
    setInterval(() => { if (alarmEl) fillAlarm(); }, 1000);
  }

  window.Fleet = { mountDriver, mountManager, analyse, sampleDrivers };
})();
