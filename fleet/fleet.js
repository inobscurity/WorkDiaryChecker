// Fleet mock-up: a driver app and a manager web app built on the work diary checker's rules
// engine (rules.js). Everything here runs on one device: the driver's record is kept in this
// browser, and the other drivers in the manager app are sample data generated around the time
// now. A real build needs a server that both apps talk to, real GPS and sign-in.
//
// Time is counted in 1-minute periods, as an electronic work diary counts it (EWD Standards
// s 6(1)(c); a written diary uses 15-minute blocks), on the clock of the driver's base, whatever
// the zone the driver is in (Heavy Vehicle National Law s 248). The record holds 28 days
// (EWD Standards s 17(2)).

(function () {
  'use strict';
  const E = window.EWD.withSlotMinutes ? window.EWD.withSlotMinutes(1) : window.EWD;
  const { RULESETS, SLOTS_PER_DAY: SPD, H } = E;
  const SLOT_MIN = E.SLOT_MINUTES;
  const SPH = 60 / SLOT_MIN; // slots an hour
  const TODAY = 28; // days 0-27 are the 28 days before today; day 29 is tomorrow, for planning
  const N = (TODAY + 2) * SPD;
  // The phone test version (live.html) keeps its record apart from the mock-up's sample data.
  const KEY = window.FLEET_LIVE ? 'fleet-live' : 'fleet-mockup';
  const STORE = `${KEY}-v1`;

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
  const CLOCK = `${KEY}-clock`;
  let clockOffset = 0;
  try { clockOffset = +localStorage.getItem(CLOCK) || 0; } catch (e) { /* no storage: real time */ }
  const nowMs = () => Date.now() + clockOffset;
  function setClock(off) {
    clockOffset = off;
    try { if (off) localStorage.setItem(CLOCK, String(off)); else localStorage.removeItem(CLOCK); } catch (e) { /* kept in memory */ }
  }
  window.addEventListener('storage', (e) => { if (e.key === CLOCK) clockOffset = +e.newValue || 0; });
  const dayName = (day) => new Date(day * 86400000).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const dayDate = (day) => new Date(day * 86400000).toISOString().slice(0, 10);
  // A timestamp as the EWD Standards want it: YYYY-MM-DDThh:mm:ss+HH:MM on the driver's base
  // clock (s 43(1), (3)).
  function iso(state, t) {
    const w = wall(state, t);
    const off = w.day * 1440 + w.min - Math.floor(t / 60000);
    const ss = String(Math.floor(t / 1000) % 60).padStart(2, '0');
    const oh = String(Math.floor(Math.abs(off) / 60)).padStart(2, '0');
    const om = String(Math.abs(off) % 60).padStart(2, '0');
    return `${dayDate(w.day)}T${w.text}:${ss}${off < 0 ? '-' : '+'}${oh}:${om}`;
  }
  // Date and time on the base clock, for tables: "Mon 7 Dec 14:05".
  const when = (state, t) => `${dayName(wall(state, t).day)} ${wall(state, t).text}`;

  // The Unique Driver Identifier: licence state, the last five letters or digits of the licence
  // number and the date of birth (EWD Standards s 38(6)).
  function udi(d) {
    if (!d || !d.licence || !d.licence.no || !d.dob) return '';
    const no = d.licence.no.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(-5);
    return `${d.licence.state}-${no}-${d.dob.replace(/-/g, '')}`;
  }
  // The work and rest option's name in the Standards' terms (s 30(2)(e)).
  const optionKind = (id) => (/^bfm/.test(id) ? 'BFM' : /^afm/.test(id) ? 'AFM' : /^exempt/.test(id) ? 'Exemption' : 'Standard');
  const optionText = (d, id) => {
    const k = optionKind(id || d.ruleset);
    return k === 'Standard' ? 'Standard' : `${k}${d.accreditation ? ` (accreditation ${d.accreditation})` : ''}`;
  };
  // The PIN is kept as a hash. (Mock-up only: a real build signs in against the provider's server.)
  const pinHash = (pin) => window.EWDKit.md5(new TextEncoder().encode(`fleet-mockup:${pin}`));
  const newId = () => `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  // Road distance between two places, roughly: the straight line plus a quarter.
  function roadKm(p, q) {
    if (!p || !q || p[2] == null || q[2] == null) return 0;
    const r = Math.PI / 180;
    const a = Math.sin(((q[2] - p[2]) * r) / 2) ** 2 + Math.cos(p[2] * r) * Math.cos(q[2] * r) * Math.sin(((q[3] - p[3]) * r) / 2) ** 2;
    return 6371 * 2 * Math.asin(Math.sqrt(a)) * 1.25;
  }
  // The location of an entry as the driver confirmed it: their wording if they changed it.
  const entryLoc = (e) => (e.loc != null && e.loc !== '' ? e.loc : e.place ? `${e.place[0]} ${e.place[1]}`.trim() : '');

  // ---- Storage --------------------------------------------------------------------------------

  function loadMe() {
    try {
      const v = JSON.parse(localStorage.getItem(STORE));
      if (!v || typeof v.name !== 'string') return null;
      // Rest in berth is now just rest.
      if (Array.isArray(v.events)) v.events = v.events.map((e) => (e.type === 'B' ? { ...e, type: 'R', moving: true } : e));
      // Entries from before entries had an id, a made-at time and an origin.
      if (Array.isArray(v.events)) v.events = v.events.map((e) => (e.id ? e : { ...e, id: newId(), created: e.created || e.t, origin: e.origin || 'EWD' }));
      return v;
    } catch (e) {
      return null;
    }
  }
  // A failure to keep the diary on the phone is a memory failure (EWD Standards s 9(1)(a)(iii)).
  let storageFailed = false;
  // `touch: false` for changes that aren't diary data (display, sync, notes read), so they
  // don't count as new data to send.
  function saveMe(me, { touch = true } = {}) {
    try {
      if (me && touch) me.updated = nowMs();
      if (me) localStorage.setItem(STORE, JSON.stringify(me));
      else localStorage.removeItem(STORE);
      storageFailed = false;
    } catch (e) { storageFailed = true; }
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

  // Events for the 28 days before today and today up to now. Each work stretch drives to the next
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
    let odo = opts.odo || 412000;
    const place = () => route[stop];
    const move = () => {
      if (stop + dir < 0 || stop + dir >= route.length) dir = -dir;
      const from = route[stop];
      stop += dir;
      odo += roadKm(from, route[stop]);
    };
    const entry = (t, type, extra) => ({ id: `s${routeKey}${t}`, t, type, place: place(), odo: Math.round(odo), rego: opts.rego, co: opts.co, created: t + 20000, origin: 'EWD', ...extra });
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
        events.push(entry(start, 'W'));
        move();
        const moving = !!(opts.berth && k < blocks.length - 1);
        events.push(entry(end, 'R', moving ? { moving } : {}));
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
      const p = { ...e, id: `p${e.id}`, co };
      if (e.type === 'W') return { ...p, type: 'R', moving: true };
      if (e.moving) return { ...p, type: 'W', moving: undefined };
      return p;
    });
  }

  // The sample drivers' licences and record-keeping details (made up).
  const PEOPLE = {
    sam: { phoneDevice: { text: 'Apple iPhone 15', os: 'iOS 19.1' }, licence: { no: '082715493', state: 'QLD' }, dob: '1984-03-11', base: 'Brisbane QLD', recordLocation: '14 Depot Rd, Eagle Farm QLD 4009' },
    priya: { phoneDevice: { text: 'Samsung Galaxy S24', os: 'Android 16' }, licence: { no: '104558820', state: 'QLD' }, dob: '1990-07-26', base: 'Toowoomba QLD', recordLocation: '14 Depot Rd, Eagle Farm QLD 4009' },
    lee: { phoneDevice: { text: 'Google Pixel 9', os: 'Android 16' }, licence: { no: '17734012', state: 'NSW' }, dob: '1979-11-02', base: 'Sydney NSW', recordLocation: '6 Freight Way, Wetherill Park NSW 2164' },
    jordan: { phoneDevice: { text: 'Apple iPhone 14', os: 'iOS 19.1' }, licence: { no: '20915576', state: 'VIC' }, dob: '1988-01-19', base: 'Sydney NSW', recordLocation: '6 Freight Way, Wetherill Park NSW 2164' },
    ana: { phoneDevice: { text: 'Samsung Galaxy A55', os: 'Android 15' }, licence: { no: '093316274', state: 'QLD' }, dob: '1975-05-30', base: 'Brisbane QLD', recordLocation: '14 Depot Rd, Eagle Farm QLD 4009', accreditation: 'BFM 70412' },
  };

  function sampleDrivers(now) {
    const lee = sampleEvents('NSW', 'hume', PATTERNS.twoUp, now, { rego: 'BH07RA', berth: true, co: 'Jordan Blake', daysOff: [3, 4], todayPattern: around('NSW', now, [[-7, -2], [3, 8]]) });
    return [
      { id: 'sam', name: 'Sam Nguyen', phone: '0491 570 156', rego: 'XQ42LM', ruleset: 'standard-solo', zone: 'QLD', route: 'bruce', ...PEOPLE.sam,
        events: sampleEvents('QLD', 'bruce', PATTERNS.day, now, { rego: 'XQ42LM', daysOff: [1, 2], todayPattern: around('QLD', now, [[-3.5, -1], [-0.5, 2]]) }) },
      { id: 'priya', name: 'Priya Shah', phone: '0491 570 157', rego: '128ZKT', ruleset: 'standard-solo', zone: 'QLD', route: 'newell', ...PEOPLE.priya,
        events: sampleEvents('QLD', 'newell', PATTERNS.long, now, { rego: '128ZKT', daysOff: [3], endIn: 'NSW', todayPattern: around('QLD', now, [[-7.5, -1.75], [-0.75, 2.5]]) }) },
      { id: 'lee', name: 'Lee Walker', phone: '0491 570 158', rego: 'BH07RA', ruleset: 'standard-two-up', zone: 'NSW', route: 'hume', ...PEOPLE.lee,
        coDriver: { id: 'jordan', name: 'Jordan Blake' }, events: lee },
      { id: 'jordan', name: 'Jordan Blake', phone: '0491 570 159', rego: 'BH07RA', ruleset: 'standard-two-up', zone: 'NSW', route: 'hume', ...PEOPLE.jordan,
        coDriver: { id: 'lee', name: 'Lee Walker' }, events: partnerEvents(lee, 'Lee Walker') },
      { id: 'ana', name: 'Ana Costa', phone: '0491 570 110', rego: '559FTB', ruleset: 'bfm-solo', zone: 'QLD', route: 'warrego', ...PEOPLE.ana,
        events: sampleEvents('QLD', 'warrego', PATTERNS.early, now, { rego: '559FTB', daysOff: [2] }) },
    ].map((d, i) => ({
      ...d,
      // Their phones sent their record a few minutes ago, and they confirmed each day up to today.
      sync: { lastSent: now - (2 + i * 3) * 60000 },
      confirmedTo: epochAt(d.zone, wall(d.zone, now).day, 0),
    })).map((d) => {
      // A few defect reports and a roadside compliance check, so the manager pages have some.
      const at = (h) => { const t = Math.round((now - h * 3600000) / 60000) * 60000; const e = d.events.filter((x) => x.t <= t).pop(); return { t, place: e ? e.place.slice(0, 4) : null, odo: e ? e.odo : null }; };
      const x = {};
      // This morning's pre-start checks: Sam and Ana in the app, Priya found a defect, Lee does his
      // on paper, and Jordan hasn't done one.
      const start = d.events.filter((e) => e.type === 'W' && e.t > now - 11.5 * 3600000)[0];
      const pst = start ? start.t - 10 * 60000 : now - 6 * 3600000;
      const pw = at((now - pst) / 3600000);
      if (['sam', 'ana', 'priya'].includes(d.id)) x.prestarts = [{ id: `ps-${d.id}`, t: pst, rego: d.rego, place: pw.place, odo: pw.odo, method: 'app', items: PRESTART_ITEMS.length, defects: d.id === 'priya' ? ['df-priya-1'] : [] }];
      if (d.id === 'lee') x.prestarts = [{ id: 'ps-lee', t: pst, rego: d.rego, place: pw.place, method: 'other', always: true }];
      if (d.id === 'sam') { const w = at(26); x.defects = [{ id: 'df-sam-1', t: w.t, rego: d.rego, part: 'Mirrors, windscreen and wipers', severity: 'minor', text: "Stone chip in the windscreen, passenger side, out of the driver's line of sight.", place: w.place, odo: w.odo, status: 'open' }]; }
      if (d.id === 'priya') x.defects = [{ id: 'df-priya-1', t: pst, rego: d.rego, part: 'Wheels and tyres: Tyre tread, damage and pressure', severity: 'major', text: 'Inner rear tyre on the trailer losing pressure. Checked and topped up.', place: pw.place, odo: pw.odo, status: 'open', prestart: 'ps-priya', notes: [{ t: Math.min(pst + 3 * 3600000, now - 5 * 60000), by: 'Priya Shah', text: 'Down 10 psi again at Moree. Topped up.' }] }];
      if (d.id === 'ana') { const w = at(60); x.defects = [{ id: 'df-ana-1', t: w.t, rego: d.rego, part: 'Lights and indicators', severity: 'minor', text: 'Left marker light out.', place: w.place, odo: w.odo, status: 'fixed', fixedAt: w.t + 20 * 3600000, fixNote: 'Globe replaced at the depot' }]; }
      if (d.id === 'lee') { const w = at(74); x.cvChecks = [{ id: 'cv-lee-1', t: w.t, end: w.t + 18 * 60000, place: w.place, rego: d.rego }]; }
      return { ...d, ...x };
    });
  }

  // ---- Working out the record ---------------------------------------------------------------

  // Working out a record takes a moment at 1-minute counting, so each driver's result is kept for
  // the minute, until their record changes.
  const analysed = new Map();
  function analyse(d, now) {
    const key = JSON.stringify([d.id, d.zone, d.ruleset, d.route, d.events, d.optionLog]) + Math.floor(now / 60000);
    const hit = analysed.get(key);
    if (hit) return { ...hit, d };
    const a = analyseNow(d, now);
    if (analysed.size > 40) analysed.clear();
    analysed.set(key, a);
    return a;
  }

  // Breaches of 8 minutes' work or less aren't breaches for a driver using an electronic work
  // diary (EWD Compliance Policy para 23).
  const WORK_TOLERANCE = 8;
  // Potential non-compliance of 15 minutes or less isn't shown in the Compliance View or the
  // investigation aid (EWD Compliance Policy para 24), though the driver is still warned of it.
  const SHOWN_OVER = 15;
  const shownToOfficer = (b) => !(b.amount > 0 && b.amount <= SHOWN_OVER);

  function analyseNow(d, now) {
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
    result.breaches = result.breaches.filter((b) => !['work', 'between', 'longnight'].includes(b.kind) || !(b.amount <= WORK_TOLERANCE));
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
      const s = E.earliestStart(slots, d.ruleset, nowSlot + 1, { segments, step: 15 });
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
    // (Entries with no GPS fix, or entered from a written diary, have no map position.)
    const placedEv = ev.filter((e) => e.place && e.place[2] != null);
    const lastP = placedEv[placedEv.length - 1];
    let pos = lastP ? lastP.place : route[0];
    if (lastP && last && (last.type === 'W' || last.moving)) {
      const to = nextStop(placedEv, d.route);
      const f = Math.min(0.9, (now - last.t) / (3 * 3600000));
      pos = [lastP.place[0], lastP.place[1], lastP.place[2] + (to[2] - lastP.place[2]) * f, lastP.place[3] + (to[3] - lastP.place[3]) * f, to[0]];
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

  // Runs of slots in [from, to) that are work and part of a breach, as [start, end) pairs.
  function breachRuns(a, from, to, keep) {
    const bad = new Set();
    for (const b of a.result.breaches) if (!keep || keep(b)) for (const i of b.slots) bad.add(i);
    const runs = [];
    let s0 = -1;
    for (let i = from; i <= to; i++) {
      const on = i < to && bad.has(i) && a.slots[i] === 'W';
      if (on && s0 < 0) s0 = i;
      if (!on && s0 >= 0) { runs.push([s0, i]); s0 = -1; }
    }
    return runs;
  }

  // The WORK/REST line from slot `from` to `to` (exclusive), as an SVG path, `k` pixels a slot.
  function penPath(a, from, to, k, yW, yR) {
    let d = '';
    let prev = null;
    for (let i = from; i < to; i++) {
      const y = a.slots[i] === 'W' ? yW : yR;
      const x = ((i - from) * k).toFixed(1);
      d += prev == null ? `M${x} ${y}` : y !== prev ? ` L${x} ${prev} L${x} ${y}` : '';
      prev = y;
    }
    if (prev != null) d += ` L${((to - from) * k).toFixed(1)} ${prev}`;
    return d;
  }

  // A simplified daily sheet: WORK and REST lines for one day on the base-zone clock.
  function sheet(a, dayIdx) {
    const base = dayIdx * SPD;
    const k = 960 / SPD;
    const end = dayIdx === TODAY ? a.nowSlot + 1 : base + SPD;
    const d = penPath(a, base, end, k, 18, 54);
    const red = breachRuns(a, base, end).map(([p, q]) => `<line x1="${((p - base) * k).toFixed(1)}" y1="18" x2="${((q - base) * k).toFixed(1)}" y2="18" class="pen-red"/>`).join('');
    let grid = '';
    for (let h = 0; h <= 24; h++) grid += `<line x1="${h * 40}" y1="0" x2="${h * 40}" y2="72" class="${h % 6 ? 'g-h' : 'g-6'}"/>`;
    const nowX = dayIdx === TODAY ? (a.nowSlot + 1 - base) * k : null;
    const future = nowX != null ? `<rect x="${nowX.toFixed(1)}" y="0" width="${(960 - nowX).toFixed(1)}" height="72" class="future"/>` : '';
    let work = 0;
    for (let q = 0; q < SPD; q++) if (a.slots[base + q] === 'W') work++;
    const hours = Array.from({ length: 24 }, (_, h) => `<span class="${h % 3 ? 'h1' : h % 6 ? 'h3' : 'h3 h6'}">${h === 0 ? 'Mid' : h === 12 ? 'Noon' : h > 12 ? h - 12 : h}</span>`).join('');
    return `<div class="sheet">
      <div class="sheet-hours">${hours}</div>
      <div class="sheet-body"><div class="sheet-rows"><span>Work</span><span>Rest</span></div>
      <svg viewBox="0 0 960 72" preserveAspectRatio="none" class="sheet-svg" aria-label="Work and rest for ${esc(dayName(a.day0 + dayIdx))}">
        <line x1="0" y1="36" x2="960" y2="36" class="g-mid"/>${grid}${future}
        <path d="${d}" class="pen"/>${red}
        ${nowX != null ? `<line x1="${nowX.toFixed(1)}" y1="0" x2="${nowX.toFixed(1)}" y2="72" class="now"/>` : ''}
      </svg>
      <div class="sheet-tot"><b>${hm(work * SLOT_MIN)}</b><b>${hm((end - base - work) * SLOT_MIN)}</b></div></div>
    </div>`;
  }

  // The driver's sheet: one continuous strip from the first day held to now, drawn at `px` pixels
  // a minute so about 6 hours fit on screen. It scrolls sideways.
  function strip(a, px) {
    const total = (TODAY + 1) * SPD;
    const W = Math.round(total * px);
    const d = penPath(a, 0, a.nowSlot + 1, px, 40, 76);
    const nowX = (a.nowSlot + 1) * px;
    const red = breachRuns(a, 0, a.nowSlot + 1).map(([p, q]) => `<line x1="${(p * px).toFixed(1)}" y1="40" x2="${(q * px).toFixed(1)}" y2="40" class="pen-red"/>`).join('');
    let grid = '';
    for (let h = 0; h <= total / SPH; h++) {
      const x = (h * SPH * px).toFixed(1);
      const hr = h % 24;
      const cls = hr === 0 ? 'g-day' : hr % 6 ? 'g-h' : 'g-6';
      grid += `<line x1="${x}" y1="${hr === 0 ? 0 : 22}" x2="${x}" y2="94" class="${cls}"/>`;
      for (const q of [1, 2, 3]) grid += `<line x1="${((h + q / 4) * SPH * px).toFixed(1)}" y1="${q === 2 ? 52 : 54}" x2="${((h + q / 4) * SPH * px).toFixed(1)}" y2="58" class="g-q"/>`;
      const label = hr === 0 ? dayName(a.day0 + h / 24) : hr === 12 ? 'Noon' : String(hr > 12 ? hr - 12 : hr);
      // The date at midnight takes the room of the first hour labels after it.
      if (hr === 0 || hr * SPH * px > 96) grid += `<text x="${(+x + 3).toFixed(1)}" y="15" class="${hr === 0 ? 't-day' : 't-h'}">${esc(label)}</text>`;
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

  // What an entry carries beyond the change itself: the driver's comment, a correction, a location
  // reworded, an entry added afterwards, or where it came from. These are the "comments" flagged
  // on the Compliance View graph (EWD Standards s 29(2)(j)).
  function entryNotes(e) {
    const out = [];
    if (e.origin === 'Historic') out.push('Historic: entered by the record keeper from a written work diary');
    if (e.origin === 'External') out.push('External: from another EWD provider');
    if (e.added) out.push(`Added afterwards, at ${e.addedText || 'a later time'}`);
    if (e.place && e.loc != null && e.loc !== '' && e.loc !== `${e.place[0]} ${e.place[1]}`.trim()) out.push(`Location reworded by the driver (GPS: ${e.place[0] ? `${e.place[0]} ${e.place[1]}` : 'not available'})`);
    (e.edits || []).forEach((x) => out.push(`Corrected${x.text ? ` (${x.text})` : ''}: ${x.comment}`));
    if (e.comment) out.push(`Comment: ${e.comment}`);
    return out;
  }
  const hasComment = (e) => entryNotes(e).some((n) => !/^(Historic|External)/.test(n));

  // The work and rest changes on one day, with times on the base-zone clock. With `opts.fix`,
  // entries the driver can still correct get a Correct button.
  function changes(a, dayIdx, opts = {}) {
    const dayStart = epochAt(a.d.zone, a.day0 + dayIdx, 0);
    const dayEnd = epochAt(a.d.zone, a.day0 + dayIdx + 1, 0);
    const rows = a.d.events.filter((e) => e.t >= dayStart && e.t < dayEnd);
    const optionNotes = (a.d.optionLog || []).map((h) => ({ t: h.t, text: `Work option changed to ${RULESETS[h.ruleset].name}` }));
    const removed = (a.d.removed || []).map((e) => ({ t: e.t, text: `Entry removed: start ${e.type === 'W' ? 'work' : 'rest'} at ${wall(a.d.zone, e.t).text}, ${entryLoc(e)}. Driver's comment: ${e.removeComment}` }));
    const placeText = (p) => (p && p[0] ? `${p[0]} ${p[1]}`.trim() + (p[2] != null ? ` (${p[2].toFixed(5)}, ${p[3].toFixed(5)})` : '') : 'location not available');
    const checks = [];
    (a.d.cvChecks || []).forEach((c) => {
      checks.push({ t: c.t, text: `Compliance check: Compliance View opened at ${placeText(c.place)}`, check: true });
      if (c.end) checks.push({ t: c.end, text: `Compliance check ended: Compliance View closed after ${hm(Math.max(1, Math.round((c.end - c.t) / 60000)))}`, check: true });
    });
    const notes = (a.d.coLog || []).concat(optionNotes, a.d.notes || [], removed, checks).filter((n) => n.t >= dayStart && n.t < dayEnd).map((n) => ({ ...n, note: true }));
    if (!rows.length && !notes.length) return '<p class="empty">No work or rest changes on this day.</p>';
    const all = rows.concat(notes).sort((x, y) => x.t - y.t);
    const label = { W: 'Start work', R: 'Start rest' };
    const fix = opts.fix || (() => false);
    return `<div class="scroll"><table class="changes"><thead><tr><th>Time</th><th>Change</th><th>Location</th><th>Odometer</th><th>${rows.some((e) => e.co) ? 'Vehicle, co-driver' : 'Vehicle'}</th>${opts.fix ? '<th><span class="vh">Correct</span></th>' : ''}</tr></thead><tbody>
      ${all.map((e) => e.note ? `<tr class="c-N${e.check ? ' c-check' : ''}"><td class="t">${esc(wall(a.d.zone, e.t).text)}</td><td colspan="${opts.fix ? 5 : 4}">${esc(e.text)}</td></tr>` : `<tr class="c-${e.type}${e.origin && e.origin !== 'EWD' ? ' c-hist' : ''}"><td class="t">${esc(wall(a.d.zone, e.t).text)}</td><td>${label[e.type]}${e.co ? `<small class="co co-m">with ${esc(e.co)}</small>` : ''}</td><td>${esc(entryLoc(e))}${entryNotes(e).map((n) => `<small class="note">${esc(n)}</small>`).join('')}</td><td class="num">${e.odo != null ? `${Number(e.odo).toLocaleString('en-AU')} km` : '—'}</td><td>${esc(e.rego || '')}${e.co ? `<small class="co">with ${esc(e.co)}</small>` : ''}</td>${opts.fix ? `<td>${fix(e) ? `<button type="button" class="link" data-fix="${esc(e.id)}">Correct</button>` : ''}</td>` : ''}</tr>`).join('')}
    </tbody></table></div>`;
  }

  // A drawn route map (the real app would use map tiles): the last 24 hours of travel, solid
  // while on work and dashed while resting as the vehicle moved (two-up), and where the driver is now.
  function map(a, width) {
    const since = a.now - 24 * 3600000;
    const placed = a.d.events.filter((e) => e.place && e.place[2] != null);
    const ev = placed.filter((e) => e.t >= since);
    const before = placed.filter((e) => e.t < since).pop();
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

  // Faults the driver can report: those the app can't detect itself (EWD Standards s 9(1)(b)), and a
  // lost, stolen or destroyed phone.
  // Vehicle defects the driver reports (not part of the work diary, so not in the Compliance View).
  const DEFECT_PARTS = ['Brakes', 'Tyres and wheels', 'Lights and indicators', 'Steering and suspension', 'Coupling and towing', 'Load restraint', 'Mirrors, windscreen and wipers', 'Engine, leaks and fluids', 'Body, doors and cabin', 'Gauges and warning lights', 'Other'];
  const DEFECT_LEVELS = {
    minor: "Minor: OK to drive, fix when convenient (e.g. a windscreen chip that doesn't affect vision)",
    major: 'Needs fixing soon: OK to drive with care',
    unsafe: "Unsafe: don't drive until it's fixed",
  };
  // ---- Live GPS (the phone test version) ------------------------------------------------------

  // Towns to name a GPS position after, so no location goes to an outside service. The driver can
  // reword the location after each change.
  const TOWNS = (`QLD Brisbane -27.47 153.03|QLD Gold Coast -28.02 153.40|QLD Ipswich -27.61 152.76|QLD Toowoomba -27.56 151.95|QLD Caboolture -27.08 152.95|QLD Maroochydore -26.65 153.09|QLD Caloundra -26.80 153.13|QLD Nambour -26.63 152.96|QLD Logan -27.64 153.11|QLD Beaudesert -27.99 153.00|QLD Gatton -27.56 152.28|QLD Gympie -26.19 152.66|QLD Maryborough -25.54 152.70|QLD Hervey Bay -25.29 152.84|QLD Bundaberg -24.87 152.35|QLD Childers -25.24 152.28|QLD Gin Gin -24.99 151.95|QLD Gladstone -23.84 151.25|QLD Biloela -24.40 150.51|QLD Rockhampton -23.38 150.51|QLD Yeppoon -23.13 150.74|QLD Mackay -21.14 149.19|QLD Proserpine -20.40 148.58|QLD Bowen -20.01 148.25|QLD Townsville -19.26 146.82|QLD Ingham -18.65 146.16|QLD Cairns -16.92 145.77|QLD Charters Towers -20.08 146.26|QLD Mount Isa -20.73 139.49|QLD Cloncurry -20.71 140.51|QLD Longreach -23.44 144.25|QLD Emerald -23.53 148.16|QLD Moranbah -22.00 148.05|QLD Roma -26.57 148.79|QLD Miles -26.66 150.18|QLD Chinchilla -26.74 150.63|QLD Dalby -27.18 151.26|QLD Kingaroy -26.54 151.84|QLD Warwick -28.22 152.03|QLD Stanthorpe -28.65 151.93|QLD Goondiwindi -28.55 150.31|QLD St George -28.04 148.58|QLD Charleville -26.40 146.24|`
    + `NSW Sydney -33.87 151.21|NSW Penrith -33.75 150.69|NSW Campbelltown -34.07 150.82|NSW Newcastle -32.93 151.78|NSW Gosford -33.43 151.34|NSW Wollongong -34.42 150.89|NSW Nowra -34.88 150.60|NSW Bega -36.67 149.84|NSW Cooma -36.24 149.12|NSW Queanbeyan -35.35 149.23|NSW Goulburn -34.75 149.72|NSW Yass -34.84 148.91|NSW Gundagai -35.07 148.10|NSW Tarcutta -35.28 147.74|NSW Holbrook -35.73 147.32|NSW Albury -36.08 146.92|NSW Wagga Wagga -35.12 147.37|NSW Narrandera -34.75 146.55|NSW Griffith -34.29 146.04|NSW Hay -34.51 144.84|NSW Deniliquin -35.53 144.96|NSW West Wyalong -33.92 147.21|NSW Forbes -33.38 148.01|NSW Parkes -33.14 148.17|NSW Orange -33.28 149.10|NSW Bathurst -33.42 149.58|NSW Lithgow -33.48 150.16|NSW Mudgee -32.59 149.59|NSW Wellington -32.56 148.94|NSW Dubbo -32.25 148.60|NSW Gilgandra -31.71 148.66|NSW Coonabarabran -31.27 149.28|NSW Narrabri -30.33 149.78|NSW Moree -29.47 149.84|NSW Gunnedah -30.98 150.25|NSW Tamworth -31.09 150.93|NSW Armidale -30.51 151.67|NSW Glen Innes -29.74 151.74|NSW Inverell -29.78 151.11|NSW Tenterfield -29.05 152.02|NSW Muswellbrook -32.27 150.89|NSW Scone -32.05 150.87|NSW Singleton -32.57 151.17|NSW Taree -31.90 152.46|NSW Port Macquarie -31.43 152.91|NSW Kempsey -31.08 152.84|NSW Coffs Harbour -30.30 153.11|NSW Grafton -29.69 152.93|NSW Ballina -28.87 153.56|NSW Lismore -28.81 153.28|NSW Tweed Heads -28.18 153.54|NSW Cobar -31.50 145.84|NSW Bourke -30.09 145.94|NSW Broken Hill -31.95 141.47|ACT Canberra -35.28 149.13|`
    + `VIC Melbourne -37.81 144.96|VIC Dandenong -37.99 145.21|VIC Geelong -38.15 144.36|VIC Ballarat -37.56 143.85|VIC Bendigo -36.76 144.28|VIC Seymour -37.03 145.14|VIC Euroa -36.75 145.57|VIC Benalla -36.55 145.98|VIC Shepparton -36.38 145.40|VIC Wangaratta -36.36 146.31|VIC Wodonga -36.12 146.89|VIC Echuca -36.13 144.75|VIC Swan Hill -35.34 143.55|VIC Mildura -34.19 142.16|VIC Horsham -36.71 142.20|VIC Ararat -37.28 142.93|VIC Warrnambool -38.38 142.48|VIC Traralgon -38.20 146.54|VIC Sale -38.11 147.07|VIC Bairnsdale -37.83 147.61|`
    + `SA Adelaide -34.93 138.60|SA Murray Bridge -35.12 139.27|SA Tailem Bend -35.25 139.45|SA Bordertown -36.31 140.77|SA Mount Gambier -37.83 140.78|SA Renmark -34.18 140.75|SA Port Pirie -33.19 138.02|SA Port Augusta -32.49 137.77|SA Whyalla -33.03 137.58|SA Ceduna -32.13 133.68|SA Coober Pedy -29.01 134.75|`
    + `WA Perth -31.95 115.86|WA Northam -31.65 116.67|WA Bunbury -33.33 115.64|WA Albany -35.02 117.88|WA Esperance -33.86 121.89|WA Norseman -32.20 121.78|WA Kalgoorlie -30.75 121.47|WA Geraldton -28.77 114.61|WA Carnarvon -24.88 113.66|WA Newman -23.36 119.73|WA Karratha -20.74 116.85|WA Port Hedland -20.31 118.60|WA Broome -17.96 122.24|`
    + `NT Darwin -12.46 130.84|NT Katherine -14.47 132.26|NT Tennant Creek -19.65 134.19|NT Alice Springs -23.70 133.88|TAS Hobart -42.88 147.33|TAS Launceston -41.43 147.14|TAS Devonport -41.18 146.35|TAS Burnie -41.05 145.91`)
    .split('|').map((x) => { const m = /^(\w+) (.+) (-?[\d.]+) (-?[\d.]+)$/.exec(x); return [m[2], m[1], +m[3], +m[4]]; });
  function kmBetween(la1, lo1, la2, lo2) {
    const r = Math.PI / 180;
    const a = Math.sin(((la2 - la1) * r) / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(((lo2 - lo1) * r) / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(a));
  }
  // "Gympie" when in town, else "18 km NW of Gympie", with the town's state.
  function nameFor(lat, lon) {
    let best = null;
    let bd = Infinity;
    TOWNS.forEach((t) => { const d = kmBetween(lat, lon, t[2], t[3]); if (d < bd) { bd = d; best = t; } });
    if (!best) return ['', '', lat, lon];
    if (bd < 3) return [best[0], best[1], lat, lon];
    const ang = (Math.atan2((lon - best[3]) * Math.cos((lat * Math.PI) / 180), lat - best[2]) * 180) / Math.PI;
    const dir = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((ang + 360) % 360) / 45) % 8];
    return [`${Math.round(bd)} km ${dir} of ${best[0]}`, best[1], lat, lon];
  }

  // Notes added to a defect report afterwards, by the driver or the record keeper.
  const defectNotes = (zone, x) => ((x.notes || []).length ? `<ul class="df-notes">${x.notes.map((n) => `<li><small>${esc(when(zone, n.t))} · ${esc(n.by)}</small> ${esc(n.text || '')}${n.photos ? ` <small>(${n.photos} photo${n.photos === 1 ? '' : 's'} added)</small>` : ''}</li>`).join('')}</ul>` : '');

  // The pre-start (daily) check: the common heavy vehicle checks, grouped as a driver walks round.
  const PRESTART = [
    ['Cabin', ['Seatbelts', 'Horn', 'Mirrors', 'Windscreen', 'Wipers and washers', 'Gauges and warning lights', 'Steering free play', 'Fire extinguisher', 'First aid kit']],
    ['Lights', ['Headlights (high and low beam)', 'Indicators and hazard lights', 'Brake lights', 'Clearance and marker lights', 'Reflectors']],
    ['Brakes and air', ['Service brakes', 'Park brake', 'Air pressure builds and holds', 'No air leaks', 'Trailer brakes']],
    ['Wheels and tyres', ['Tyre tread, damage and pressure', 'Wheel nuts tight, no rust trails', 'Rims and hubs']],
    ['Engine', ['Engine oil level', 'Coolant level', 'No fuel, oil or coolant leaks', 'Belts and hoses', 'Exhaust']],
    ['Coupling and trailer', ['Fifth wheel or turntable locked', 'Kingpin and jaws', 'Air and electrical lines', 'Safety chains', 'Landing legs up']],
    ['Load', ['Load restraint (straps, chains, gates)', 'Doors and curtains secure', 'Load within mass and dimension limits']],
    ['Body', ['Mudflaps', 'Body and chassis damage', 'Number plates clean and visible']],
  ];
  const PRESTART_ITEMS = PRESTART.flatMap(([g, items]) => items.map((it) => ({ key: `${g}|${it}`, group: g, item: it })));
  const PRESTART_HOURS = 12; // asked again after this long, or on another vehicle
  const MAX_PHOTOS = 3;
  // Photos are made smaller on the phone before they're kept and sent.
  function readPhoto(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, 900 / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k);
        c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.6));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not a photo.')); };
      img.src = url;
    });
  }
  const photoStrip = (photos, removeAttr) => (photos && photos.length ? `<div class="ph-strip">${photos.map((src, i) => `<span class="ph"><img src="${src}" alt="Defect photo ${i + 1}" data-photo="${i}">${removeAttr ? `<button type="button" class="ph-x" ${removeAttr}="${i}" aria-label="Remove photo ${i + 1}">×</button>` : ''}</span>`).join('')}</div>` : '');
  const photoInput = (id, n) => (n < MAX_PHOTOS ? `<label class="ph-add">Add a photo<input type="file" accept="image/*" capture="environment" id="${id}" hidden></label>` : `<small>Up to ${MAX_PHOTOS} photos.</small>`);

  const FAULT_KINDS = {
    power: 'Power supply failure',
    equipment: 'Communications or display equipment failure',
    lost: 'Phone lost, stolen or destroyed',
    other: 'Something else is not working',
  };
  // What to do when the diary isn't working: drivers' and record keepers' guides (NHVR, 2018 and 2021).
  const FAULT_STEPS = [
    'Tell your record keeper within 2 business days. Sending this report tells them.',
    'Your record keeper tells the NHVR, also within 2 business days.',
    'If the app cannot keep your diary, keep supplementary records or use a written work diary until it is working again.',
    'Keep making entries in the app if it still lets you: they are kept on the phone and sent when it can.',
  ];
  // Communications (EWD Standards s 9(1)(a)(iv), (c), s 19(3)): data that hasn't gone is retried every
  // 15 minutes, and after the first try and three retries it's a communications failure.
  const RETRY_MIN = 15;
  const COMMS_FAIL_MIN = 4 * RETRY_MIN;

  function mountDriver(root, opts = {}) {
    let view = TODAY;
    // 'setup' | 'vehicle' | 'settings' | 'codriver' | 'menu' | 'confirm' | 'add' | 'fix:<id>' |
    // 'twoup' | 'signout' | 'fault' | 'privacy'
    let sheetOpen = null;
    let follow = true;
    let touchedAt = 0;
    let scrollX = null;
    let lastA = null;
    let armed = null; // { act, until }: the first of the two taps a change needs
    let armTimer = 0;
    let pendingCo = null; // { co, apply(me) }: a two-up arrangement waiting on the declaration
    let afterConfirm = null; // what to do once the record is confirmed (sign out, or start a period)
    let confirmWhy = '';
    let sheetMsg = '';
    let simSpeed = 0;
    let gpsOn = true;
    // The phone test version reads the phone's own GPS.
    const live = !!opts.live;
    let fix = null; // { lat, lon, acc, kmh, t }
    let gpsMsg = live ? 'Waiting for GPS…' : '';
    let liveKm = 0; // GPS distance since the last change, for the odometer
    let lastTrack = null;
    if (live) {
      gpsOn = false;
      if (clockOffset) setClock(0);
      if (!navigator.geolocation) gpsMsg = 'This browser has no GPS. Type locations in.';
      else navigator.geolocation.watchPosition((p) => {
        const c = p.coords;
        const t = Date.now();
        let kmh = c.speed != null && c.speed >= 0 ? c.speed * 3.6 : null;
        if (fix && c.accuracy <= 60) {
          const d = kmBetween(fix.lat, fix.lon, c.latitude, c.longitude);
          if (kmh == null) kmh = t > fix.t ? (d / ((t - fix.t) / 3600000)) : 0;
          if (d > Math.max(0.015, c.accuracy / 1000)) liveKm += d;
        }
        fix = { lat: c.latitude, lon: c.longitude, acc: c.accuracy, kmh: Math.max(0, kmh || 0), t };
        gpsOn = true;
        gpsMsg = '';
        // A breadcrumb now and then for the manager's map: every 2 minutes while moving, and
        // every 15 minutes when stopped.
        const moving = fix.kmh > REST_LOCK_KMH;
        if (!lastTrack || t - lastTrack.t > (moving ? 120000 : 900000)) {
          const me = loadMe();
          if (me && complete(me)) {
            lastTrack = { t, lat: +fix.lat.toFixed(5), lon: +fix.lon.toFixed(5), kmh: Math.round(fix.kmh) };
            me.track = [...(me.track || []), lastTrack].filter((x) => t - x.t < 28 * 86400000);
            saveMe(me, { touch: false });
          }
        }
      }, (err) => {
        gpsOn = false;
        gpsMsg = err.code === 1 ? 'GPS is off for this page. Allow location for this site in the browser, then reload.' : 'No GPS fix yet. Type locations in if it doesn\'t come.';
      }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
      // Keep the screen on while the app is open.
      let lock = null;
      const wake = async () => { try { if (document.visibilityState === 'visible' && navigator.wakeLock) lock = await navigator.wakeLock.request('screen'); } catch (e) { lock = null; } };
      document.addEventListener('visibilitychange', wake);
      wake();
      setInterval(() => { if (fix && Date.now() - fix.t > 60000) { gpsOn = false; gpsMsg = 'GPS signal lost.'; } }, 5000);
    }
    const readings = [];
    let movingShown = false;
    let movePrompted = false;
    function addReading(v) {
      const t = Date.now();
      readings.push({ t, v });
      while (readings.length && readings[0].t < t - SPEED_WINDOW_S * 1000) readings.shift();
    }
    function gpsReading() {
      if (live) return fix && Date.now() - fix.t < 15000 ? fix.kmh : 0;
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
      if (live) return fix ? `GPS ±${Math.round(fix.acc)} m · ${Math.round(lastSpeed())} km/h now · ${SPEED_WINDOW_S}-second average ${Math.round(avgSpeed())} km/h` : gpsMsg;
      return `Last GPS reading ${Math.round(lastSpeed())} km/h · ${SPEED_WINDOW_S}-second average ${Math.round(avgSpeed())} km/h`;
    }
    const fired = new Set();
    let alarmEl = null;
    let beepTimer = 0;

    // ---- Details, sign-in and the record's state ----

    const complete = (me) => !!(me && me.name && me.licence && me.licence.no && me.dob && me.pin && me.base && me.recordLocation && me.consent);
    const startOfToday = (me) => epochAt(me.zone, wall(me.zone, nowMs()).day, 0);
    const confirmedTo = (me) => me.confirmedTo || 0;
    const unconfirmed = (me) => me.events.filter((e) => e.t >= confirmedTo(me) && (e.origin || 'EWD') === 'EWD');
    // Confirmation is due at the end of each day, and before a new period once entries are more
    // than 24 hours old (EWD Standards s 14(3)).
    const dueDays = (me) => {
      const sot = startOfToday(me);
      const days = new Set(unconfirmed(me).filter((e) => e.t < sot).map((e) => wall(me.zone, e.t).day));
      return [...days].sort();
    };
    const overdue = (me) => unconfirmed(me).some((e) => nowMs() - e.t > 24 * 3600000);
    const canFix = (me) => (e) => (e.origin || 'EWD') === 'EWD' && e.t >= confirmedTo(me);

    function note(me, text, t = nowMs()) {
      me.notes = [...(me.notes || []), { t, text }];
    }

    // Data goes to the record keeper (through the provider's server) on every change and every
    // 15 minutes, when there is a connection (EWD Standards s 19, 20).
    function sync(me) {
      if (live && !!(me.sync || {}).offline !== !navigator.onLine) {
        me.sync = { ...(me.sync || {}), offline: !navigator.onLine, offlineSince: navigator.onLine ? null : nowMs() };
        saveMe(me, { touch: false });
      }
      const s = me.sync || {};
      if (s.offline) return;
      const dirty = (me.updated || 0) > (s.lastSent || 0);
      if (dirty || nowMs() - (s.lastSent || 0) >= RETRY_MIN * 60000) {
        me.sync = { ...s, lastSent: nowMs() };
        saveMe(me, { touch: false });
      }
    }
    function commsState(me) {
      const s = me.sync || {};
      const dirty = (me.updated || 0) > (s.lastSent || 0);
      if (!s.offline) return null;
      const since = Math.max(s.lastSent || 0, s.offlineSince || 0);
      const mins = (nowMs() - since) / 60000;
      if (!dirty && mins < 24 * 60) return { level: 'info', text: `No connection. Everything up to ${wall(me.zone, s.lastSent || since).text} has been sent.` };
      if (mins >= 24 * 60) return { level: 'critical', text: `Critical communications failure: no connection for over 24 hours. Your entries are kept on the phone and you can keep making them. Tell your record keeper.` };
      if (mins >= COMMS_FAIL_MIN) return { level: 'warn', text: `Communications failure: your entries since ${wall(me.zone, since).text} haven't reached your record keeper. They are kept on the phone and the app tries again every ${RETRY_MIN} minutes. You can keep making entries.` };
      return { level: 'info', text: `Not sent yet: no connection. Trying again every ${RETRY_MIN} minutes.` };
    }
    // Faults the app finds itself (EWD Standards s 9(1)(a)): the clock set back before the last
    // entry (tamper), and the phone failing to keep the diary (memory).
    function detectFaults(me) {
      const lastMade = Math.max(0, ...me.events.map((e) => e.created || e.t));
      const out = [];
      if (nowMs() < lastMade - 60000) out.push({ kind: 'tamper', text: `The phone's clock is behind your last entry (made at ${when(me.zone, lastMade)}). Check the date and time settings. This has been recorded.` });
      if (storageFailed) out.push({ kind: 'memory', text: 'The phone could not save your diary. Free up storage, and keep supplementary records until it saves again.' });
      if (!gpsOn) out.push({ kind: 'gps', text: 'GPS is not available. Type in where you are for each change.' });
      out.forEach((f) => {
        if (f.kind === 'gps') return;
        const seen = (me.faults || []).some((x) => x.kind === f.kind && nowMs() - x.t < 3600000);
        if (!seen) {
          me.faults = [...(me.faults || []), { t: nowMs(), kind: f.kind, text: f.text, auto: true }];
          saveMe(me);
        }
      });
      return out;
    }

    // ---- Forms ----

    function setupForm(me, mode) {
      const first = mode === 'setup';
      const finish = mode === 'complete';
      const full = mode !== 'vehicle';
      const lic = (me && me.licence) || {};
      return `<form class="sheet-form" id="drv-form" novalidate>
        <h2>${first ? 'Welcome' : finish ? 'Finish your details' : mode === 'vehicle' ? 'Change vehicle' : 'My details'}</h2>
        ${first ? '<p>Enter your details once. Your licence details make your unique driver identifier, which keeps your diary with you if you change apps.</p>' : ''}
        ${finish ? '<p>The EWD Standards need your licence details, date of birth, base and record location, and a PIN to sign in.</p>' : ''}
        ${full ? `<fieldset><legend>You</legend>
          <label>Name, as on your driver licence<input id="f-name" required maxlength="60" value="${esc(me && me.name)}" autocomplete="name"></label>
          <div class="two"><label>Licence number<input id="f-lic" required maxlength="12" value="${esc(lic.no)}" autocapitalize="characters" autocomplete="off"></label>
          <label>Licence state<select id="f-lic-state">${STATES.concat('OTH').map((x) => `<option${x === (lic.state || 'QLD') ? ' selected' : ''}>${x}</option>`).join('')}</select></label></div>
          <label>Date of birth<input id="f-dob" type="date" required value="${esc(me && me.dob)}" max="${dayDate(wall('QLD', nowMs()).day - 365 * 16)}"></label>
          <p class="hint" id="f-udi">${udi(me) ? `Unique driver identifier: <b>${esc(udi(me))}</b>` : 'Your unique driver identifier shows here.'}</p>
          <label>Mobile number <small>so your manager can call you</small><input id="f-phone" type="tel" maxlength="16" value="${esc(me && me.phone)}" autocomplete="tel" inputmode="tel"></label>
          <div class="two"><label>${me && me.pin ? 'New PIN <small>blank keeps it</small>' : 'PIN to sign in'}<input id="f-pin" type="password" inputmode="numeric" pattern="[0-9]{4,6}" maxlength="6" autocomplete="new-password"${me && me.pin ? '' : ' required'}></label>
          <label>PIN again<input id="f-pin2" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password"></label></div>
        </fieldset>` : ''}
        <fieldset><legend>Vehicle and work</legend>
        <label>Vehicle registration<input id="f-rego" required maxlength="9" value="${esc(me && me.rego)}" autocapitalize="characters"></label>
        ${full ? `<label>Work and rest option<select id="f-option">${optionsHtml(me ? me.ruleset : 'standard-solo')}</select></label>
        <label id="f-acc-wrap"${me && optionKind(me.ruleset) !== 'Standard' ? '' : ' hidden'}>Accreditation number<input id="f-acc" maxlength="20" value="${esc(me && me.accreditation)}"></label>
        <label id="f-co-wrap"${me && RULESETS[me.ruleset].twoUp ? '' : ' hidden'}>Co-driver<select id="f-co">${coOptions(me)}</select></label>` : ''}
        </fieldset>
        ${full ? `<fieldset><legend>Base and records</legend>
        <label>Base time zone (state)<select id="f-zone">${statesHtml(me ? me.zone : 'QLD')}</select></label>
        <p class="hint">All times are recorded in your base time zone, even when you drive into another state.</p>
        <label>Driver base <small>town or depot you work from</small><input id="f-base" required maxlength="60" value="${esc(me && me.base)}"></label>
        <label>Record location <small>where your record keeper keeps your records</small><input id="f-recloc" required maxlength="100" value="${esc(me && me.recordLocation)}"></label>
        </fieldset>` : ''}
        ${first || finish ? `<fieldset><legend>Switching from a written diary</legend>
          <label class="check"><input type="checkbox" id="f-wwd"> I've been using a written work diary</label>
          <label id="f-wwd-wrap" hidden>Written work diary number <small>on its cover</small><input id="f-wwd-no" maxlength="12"></label>
          <p class="hint">Keep your written diary with you for 28 days. Make your last entry in it in 15-minute blocks; from here on time is counted to the minute.</p></fieldset>
          <label class="check"><input type="checkbox" id="f-consent" required> I agree to my licence details going to the app's provider to make my unique driver identifier, and to my diary going to my record keeper. <button type="button" class="link" id="f-privacy">How my information is used</button></label>` : ''}
        ${first && !live ? '<label class="check"><input type="checkbox" id="f-sample" checked> Start with four weeks of sample entries, to try it out</label>' : ''}
        <p class="form-msg" id="f-msg" role="alert"></p>
        <div class="form-buttons">${first || finish ? '' : '<button type="button" class="ghost" id="f-cancel">Cancel</button>'}<button type="submit" class="primary">${first ? 'Start' : 'Save'}</button></div>
      </form>`;
    }

    function fleetDrivers(me) {
      return linkPartner(live ? [] : sampleDrivers(nowMs()), me).filter((d) => !me || d.name !== me.name);
    }
    function coOptions(me) {
      const cur = me && me.coDriver ? me.coDriver.id : '';
      return `<option value="">Not chosen yet</option>${fleetDrivers(me).map((d) => `<option value="${esc(d.id)}"${d.id === cur ? ' selected' : ''}>${esc(d.name)}</option>`).join('')}`;
    }
    function partnerSwitch(me) {
      const d = fleetDrivers(me).find((x) => x.id === me.coDriver.id);
      return d && !RULESETS[d.ruleset].twoUp ? (TWO_UP_OF[d.ruleset] || 'standard-two-up') : null;
    }
    // The co-driver's details the two-up declaration and Compliance View show (s 27(1)(h)).
    function coDetails(me, id) {
      const d = fleetDrivers(me).find((x) => x.id === id);
      if (!d) return null;
      return { id: d.id, name: d.name, licence: d.licence, option: optionKind(d.ruleset), ruleset: d.ruleset };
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
        <p>Choose the driver you're working two-up with. You make the two-up declaration, then they get a request to confirm on their phone.</p>
        <ul class="co-list">${items}</ul>
        <div class="form-buttons">${cur ? '<button type="button" class="ghost" id="co-clear">No co-driver</button>' : ''}<button type="button" class="ghost" id="f-cancel">Cancel</button></div></div>`;
    }

    const declText = (lines) => lines.map((l) => (Array.isArray(l) ? `<ul>${l.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : `<p>${esc(l)}</p>`)).join('');
    const pinField = (id, label = 'Your PIN, to sign this') => `<label>${label}<input id="${id}" type="password" inputmode="numeric" maxlength="6" autocomplete="current-password" required></label>`;

    function twoUpSheet(me) {
      const c = pendingCo.co;
      return `<form class="sheet-form" id="tu-form"><h2>Two-up declaration</h2>
        <dl class="kv"><dt>Your co-driver</dt><dd>${esc(c.name)}</dd><dt>Their licence</dt><dd>${esc(c.licence ? `${c.licence.state} ${c.licence.no}` : 'not given')}</dd><dt>Their work and rest option</dt><dd>${esc(c.option || '')}</dd></dl>
        <div class="decl">${declText(window.EWDKit.DECLARATIONS.twoUp(me.name))}</div>
        ${pinField('tu-pin')}
        <p class="form-msg" role="alert">${esc(sheetMsg)}</p>
        <div class="form-buttons"><button type="button" class="ghost" id="f-cancel">Cancel</button><button type="submit" class="primary">Submit declaration</button></div></form>`;
    }

    function confirmSheet(me) {
      const a = analyse(me, nowMs());
      const from = Math.max(confirmedTo(me), a.slotEpoch(0));
      const d0 = wall(me.zone, from).day;
      const days = [];
      for (let d = d0; d <= wall(me.zone, nowMs()).day; d++) {
        const idx = d - a.day0;
        if (idx < 0) continue;
        let w = 0;
        const end = idx === TODAY ? a.nowSlot + 1 : (idx + 1) * SPD;
        for (let i = idx * SPD; i < end; i++) if (a.slots[i] === 'W') w++;
        const n = unconfirmed(me).filter((e) => wall(me.zone, e.t).day === d).length;
        days.push(`<li><b>${esc(idx === TODAY ? 'Today, so far' : dayName(d))}</b> · work ${hm(w)} · rest ${hm(end - idx * SPD - w)} · ${n} entr${n === 1 ? 'y' : 'ies'}</li>`);
      }
      return `<form class="sheet-form" id="cf-form"><h2>Confirm your record</h2>
        ${confirmWhy ? `<p class="form-note">${esc(confirmWhy)}</p>` : ''}
        <p>Entries from ${esc(when(me.zone, from))} to now:</p><ul class="cf-days">${days.join('')}</ul>
        <p class="small">Check them on your sheet and in your changes. To fix something, cancel and use Correct on that entry.</p>
        <div class="decl">${declText(window.EWDKit.DECLARATIONS.confirm())}</div>
        ${pinField('cf-pin')}
        <p class="form-msg" role="alert">${esc(sheetMsg)}</p>
        <div class="form-buttons"><button type="button" class="ghost" id="f-cancel">Correct something first</button><button type="submit" class="primary">Submit my record</button></div></form>`;
    }

    const localInput = (me, t) => `${dayDate(wall(me.zone, t).day)}T${wall(me.zone, t).text}`;
    function fromLocal(me, v) {
      const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v || '');
      if (!m) return null;
      return epochAt(me.zone, Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000, +m[4] * 60 + +m[5]);
    }

    function addSheet(me) {
      const last = me.events[me.events.length - 1];
      return `<form class="sheet-form" id="add-form"><h2>Add a missed entry</h2>
        <p>For a change you didn't record at the time. It goes in your record marked as added afterwards. Times are on ${esc(me.zone)} time.</p>
        <div class="seg" role="radiogroup" aria-label="Change"><label><input type="radio" name="add-type" value="W" checked> Start work</label><label><input type="radio" name="add-type" value="R"> Start rest</label></div>
        <label>When<input id="add-t" type="datetime-local" required min="${localInput(me, Math.max(confirmedTo(me), epochAt(me.zone, wall(me.zone, nowMs()).day - TODAY, 0)))}" max="${localInput(me, nowMs())}"></label>
        <label>Where<input id="add-loc" required maxlength="60" value="${esc(last ? entryLoc(last) : '')}"></label>
        <label>Odometer (km)<input id="add-odo" inputmode="numeric" maxlength="8" value="${last && last.odo != null ? last.odo : ''}"></label>
        <label>Comment <small>why it was missed</small><input id="add-comment" maxlength="200"></label>
        <p class="form-msg" role="alert">${esc(sheetMsg)}</p>
        <div class="form-buttons"><button type="button" class="ghost" id="f-cancel">Cancel</button><button type="submit" class="primary">Add entry</button></div></form>`;
    }

    function fixSheet(me, id) {
      const e = me.events.find((x) => x.id === id);
      if (!e) return '<p>That entry is no longer there.</p>';
      return `<form class="sheet-form" id="fix-form"><h2>Correct an entry</h2>
        <p>Start ${e.type === 'W' ? 'work' : 'rest'} at ${esc(when(me.zone, e.t))}, ${esc(entryLoc(e))}. The entry as it was stays in your record with your comment.</p>
        <label>When<input id="fix-t" type="datetime-local" required value="${localInput(me, e.t)}"></label>
        <label>Where<input id="fix-loc" required maxlength="60" value="${esc(entryLoc(e))}"></label>
        <label>Odometer (km)<input id="fix-odo" inputmode="numeric" maxlength="8" value="${e.odo != null ? e.odo : ''}"></label>
        <label>Comment <small>needed for every correction</small><input id="fix-comment" required maxlength="200"></label>
        <label class="check"><input type="checkbox" id="fix-remove"> Remove this entry: it was made by mistake</label>
        <p class="form-msg" role="alert">${esc(sheetMsg)}</p>
        <div class="form-buttons"><button type="button" class="ghost" id="f-cancel">Cancel</button><button type="submit" class="primary">Save correction</button></div></form>`;
    }

    function signOutSheet(me) {
      const a = lastA;
      const onWork = a && a.state === 'W';
      const needs = unconfirmed(me).length > 0;
      return `<form class="sheet-form" id="so-form"><h2>Sign out</h2>
        <fieldset class="radios">
          ${onWork ? `<label><input type="radio" name="so" value="rest"${restLocked('R') ? ' disabled' : ' checked'}> Start rest, then sign out${restLocked('R') ? ' <small>(stop the vehicle first)</small>' : ''}</label>` : ''}
          <label><input type="radio" name="so" value="keep"${onWork && !restLocked('R') ? '' : ' checked'}> Stay on ${onWork ? 'work' : 'rest'} and sign out</label>
          ${needs ? '<label><input type="radio" name="so" value="confirm"> Confirm my record, then sign out</label>' : ''}
        </fieldset>
        <p class="small">Your entries go to your record keeper when you sign out${me.sync && me.sync.offline ? ', as soon as there is a connection' : ''}.</p>
        <div class="form-buttons"><button type="button" class="ghost" id="f-cancel">Cancel</button><button type="submit" class="primary">Sign out</button></div></form>`;
    }

    function faultSheet() {
      return `<form class="sheet-form" id="fault-form"><h2>Report a fault</h2>
        <fieldset class="radios">${Object.entries(FAULT_KINDS).map(([k, t], i) => `<label><input type="radio" name="fault" value="${k}"${i ? '' : ' checked'}> ${esc(t)}</label>`).join('')}</fieldset>
        <label>What happened<textarea id="fault-text" rows="3" maxlength="400"></textarea></label>
        <ol class="steps">${FAULT_STEPS.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
        <div class="form-buttons"><button type="button" class="ghost" id="f-cancel">Cancel</button><button type="submit" class="primary">Send report</button></div></form>`;
    }

    // Photos picked in an open form, kept here so a redraw doesn't lose them.
    let draftPhotos = [];
    // The pre-start check being filled in: { rego, odo, items: { key: { state, severity, note, photos } } }.
    let ps = null;

    function defectSheet(me) {
      const mine = (me.defects || []).slice().reverse().slice(0, 8);
      return `<form class="sheet-form" id="defect-form"><h2>Report a vehicle defect</h2>
        <label>Vehicle<input id="df-rego" required maxlength="10" value="${esc(me.rego)}"></label>
        <label>What part<select id="df-part">${DEFECT_PARTS.map((x) => `<option>${esc(x)}</option>`).join('')}</select></label>
        <fieldset class="radios"><legend>How serious</legend>${Object.entries(DEFECT_LEVELS).map(([k, t], i) => `<label><input type="radio" name="df-level" value="${k}"${i === 0 ? ' checked' : ''}> ${esc(t)}</label>`).join('')}</fieldset>
        <label>What's wrong<textarea id="df-text" rows="3" maxlength="400" required placeholder="e.g. Inner rear tyre on the trailer losing pressure"></textarea></label>
        <div class="ph-field"><span>Photos</span>${photoStrip(draftPhotos, 'data-ph-x')}${photoInput('df-photo', draftPhotos.length)}</div>
        <p class="small">The time, your location and the odometer are added, and your record keeper gets it straight away, with the photos.</p>
        <p class="form-msg" role="alert">${esc(sheetMsg)}</p>
        <div class="form-buttons"><button type="button" class="ghost" id="f-cancel">Cancel</button><button type="submit" class="primary">Send report</button></div>
        ${mine.length ? `<h3>Your reports</h3><ul class="df-list">${mine.map((x) => `<li><b>${esc(x.rego)} · ${esc(x.part)}</b> <span class="df-${x.severity}">${esc(DEFECT_LEVELS[x.severity].split(':')[0])}</span><small>${esc(when(me.zone, x.t))}${x.prestart ? ' · pre-start check' : ''} · ${x.status === 'fixed' ? `fixed ${esc(when(me.zone, x.fixedAt))}${x.fixNote ? `: ${esc(x.fixNote)}` : ''}` : 'open'}</small><p>${esc(x.text)}</p>${photoStrip(x.photos)}${defectNotes(me.zone, x)}${x.status === 'fixed' ? '' : `<button type="button" class="link" data-df-note="${esc(x.id)}">Add a note or photo</button>`}</li>`).join('')}</ul>` : ''}
      </form>`;
    }

    // Everything the phone would send to the record keeper's server: the driver's details, every
    // entry, check, defect (with photos), fault and note, and the breadcrumbs for the map. The PIN
    // and display settings stay on the phone; an officer's email address is never sent (s 33).
    function payload(me) {
      const strip = (x) => { const { pin, display, coNote, coInvite, ...rest } = x; return rest; };
      const r = strip(me);
      return {
        sentAt: iso(me.zone, nowMs()),
        system: { ...window.EWDKit.SYSTEM, device: window.EWDKit.device.text(), os: window.EWDKit.device.os },
        driver: { name: r.name, licence: r.licence, dob: r.dob, udi: udi(me), phone: r.phone, base: r.base, baseTimeZone: r.zone, recordLocation: r.recordLocation, vehicle: r.rego, option: optionText(me), accreditation: r.accreditation, coDriver: r.coDriver, switchedFromWrittenDiary: r.wwd },
        entries: (r.events || []).map((e) => ({ ...e, time: iso(me.zone, e.t), entryTimestamp: iso(me.zone, e.created || e.t) })),
        removedEntries: r.removed || [],
        confirmations: r.confirmations || [], confirmedTo: r.confirmedTo ? iso(me.zone, r.confirmedTo) : null,
        complianceChecks: (r.cvChecks || []).map((c) => ({ ...c, start: iso(me.zone, c.t), end: c.end ? iso(me.zone, c.end) : null })),
        officerAnnotations: r.annotations || [],
        reports: (r.reports || []).map(({ to, ...x }) => x),
        preStartChecks: r.prestarts || [],
        defects: r.defects || [],
        faults: r.faults || [],
        notes: (r.notes || []).concat(r.coLog || [], (r.optionLog || []).map((h) => ({ t: h.t, text: `Work option changed to ${h.ruleset}` }))),
        locationTrack: r.track || [],
      };
    }
    function sentSheet(me) {
      const p = payload(me);
      const z = me.zone;
      const kb = (str) => Math.round(str.length * 0.75 / 1024);
      const readable = JSON.stringify(p, (k, v) => (typeof v === 'string' && v.startsWith('data:image') ? `[photo, ${kb(v)} KB]` : v), 2);
      const rows = (list, cols) => (list.length ? `<div class="scroll"><table class="changes"><tbody>${list.map((x) => `<tr>${cols.map((c) => `<td>${c(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="small">None.</p>');
      const placeTxt = (pl) => (pl && pl[0] ? esc(`${pl[0]} ${pl[1]}`) + (pl[2] != null ? ` <small>${pl[2].toFixed(5)}, ${pl[3].toFixed(5)}</small>` : '') : '<small>no GPS</small>');
      return `<div class="sheet-form sent"><h2>What the manager would get</h2>
        <p class="small">In the real app this goes to your record keeper's server as it happens (or when the phone gets signal back). Here it stays on this phone. ${me.sync && me.sync.lastSent ? `Last "sent" ${esc(when(z, me.sync.lastSent))}.` : ''}</p>
        <h3>Driver and phone</h3><dl class="kv"><dt>Driver</dt><dd>${esc(me.name)} · ${esc(udi(me))}</dd><dt>Vehicle</dt><dd>${esc(me.rego)} · ${esc(optionText(me))}</dd><dt>Base</dt><dd>${esc(me.base)} · ${esc(z)} time</dd><dt>Phone</dt><dd>${esc(p.system.device)} · ${esc(p.system.os)}</dd></dl>
        <h3>Work and rest entries (${p.entries.length})</h3>
        ${rows((me.events || []).slice().reverse(), [(e) => esc(when(z, e.t)), (e) => (e.type === 'W' ? 'Work' : 'Rest'), (e) => `${esc(entryLoc(e))}${e.place && e.place[2] != null ? ` <small>${e.place[2].toFixed(5)}, ${e.place[3].toFixed(5)}</small>` : ''}`, (e) => (e.odo != null ? `${e.odo} km` : '—'), (e) => esc(entryNotes(e).join('; ')) || ''])}
        <h3>Compliance checks (${p.complianceChecks.length})</h3>
        ${rows((me.cvChecks || []).slice().reverse(), [(c) => esc(when(z, c.t)), (c) => placeTxt(c.place), (c) => (c.end ? `ended ${esc(wall(z, c.end).text)}` : 'open now')])}
        <h3>Pre-start checks (${p.preStartChecks.length})</h3>
        ${rows((me.prestarts || []).slice().reverse(), [(x) => esc(when(z, x.t)), (x) => esc(x.rego), (x) => (x.method === 'other' ? 'done another way' : `${(x.defects || []).length} defect(s)`)])}
        <h3>Defects (${p.defects.length})</h3>
        ${(me.defects || []).length ? `<ul class="df-list">${me.defects.slice().reverse().map((x) => `<li><b>${esc(x.rego)} · ${esc(x.part)}</b> <span class="df-${x.severity}">${esc(DEFECT_LEVELS[x.severity].split(':')[0])}</span><small>${esc(when(z, x.t))} · ${placeTxt(x.place)} · ${x.status}</small><p>${esc(x.text)}</p>${photoStrip(x.photos)}${defectNotes(z, x)}</li>`).join('')}</ul>` : '<p class="small">None.</p>'}
        <h3>Faults (${p.faults.length})</h3>
        ${rows((me.faults || []).slice().reverse(), [(f) => esc(when(z, f.t)), (f) => esc(f.text)])}
        <h3>Location track (${p.locationTrack.length} points)</h3>
        <p class="small">A position every 2 minutes while moving and every 15 minutes when stopped, for the manager's map.${p.locationTrack.length ? ` From ${esc(when(z, p.locationTrack[0].t))} to ${esc(when(z, p.locationTrack[p.locationTrack.length - 1].t))}.` : ''}</p>
        <details><summary>The data itself (JSON, ${Math.round(JSON.stringify(p).length / 1024)} KB)</summary><pre class="json">${esc(readable)}</pre></details>
        <div class="form-buttons stack"><button type="button" class="primary" id="sent-dl">Save it as a file</button>${navigator.share ? '<button type="button" class="ghost" id="sent-share">Share it (email, messages…)</button>' : ''}<button type="button" class="ghost" id="f-cancel">Close</button></div></div>`;
    }

    function noteSheet(me, id) {
      const x = (me.defects || []).find((v) => v.id === id);
      if (!x) return '<div class="sheet-form"><p>That report has gone.</p><div class="form-buttons"><button type="button" class="ghost" id="f-cancel">Close</button></div></div>';
      return `<form class="sheet-form" id="dfnote-form"><h2>Add to a defect report</h2>
        <p><b>${esc(x.rego)} · ${esc(x.part)}</b><br><small>${esc(when(me.zone, x.t))}: ${esc(x.text)}</small></p>
        <label>Note<textarea id="dn-text" rows="3" maxlength="400" placeholder="e.g. Getting worse; now losing pressure within an hour"></textarea></label>
        <div class="ph-field"><span>Photos</span>${photoStrip(draftPhotos, 'data-ph-x')}${photoInput('df-photo', (x.photos || []).length + draftPhotos.length)}</div>
        <p class="form-msg" role="alert">${esc(sheetMsg)}</p>
        <div class="form-buttons"><button type="button" class="ghost" id="f-cancel">Cancel</button><button type="submit" class="primary">Send</button></div></form>`;
    }

    function prestartDue(me) {
      if (me.prestartOff) return false;
      return !(me.prestarts || []).some((p) => p.rego === me.rego && nowMs() - p.t < PRESTART_HOURS * 3600000);
    }

    function prestartSheet(me) {
      if (!ps || ps.rego !== me.rego) ps = { rego: me.rego, items: {} };
      const done = PRESTART_ITEMS.filter((it) => ps.items[it.key] && ps.items[it.key].state).length;
      const row = (it) => {
        const v = ps.items[it.key] || {};
        const k = esc(it.key);
        return `<li class="ps-item${v.state === 'defect' ? ' ps-bad' : v.state === 'ok' ? ' ps-ok' : ''}">
          <div class="ps-line"><span>${esc(it.item)}</span><span class="ps-btns"><button type="button" data-ps="${k}" data-v="ok" aria-pressed="${v.state === 'ok'}">OK</button><button type="button" data-ps="${k}" data-v="defect" aria-pressed="${v.state === 'defect'}">Defect</button></span></div>
          ${v.state === 'defect' ? `<div class="ps-defect">
            <div class="seg ps-sev" role="group" aria-label="How serious">${Object.entries(DEFECT_LEVELS).map(([lv, t]) => `<button type="button" data-ps-sev="${k}" data-v="${lv}" aria-pressed="${(v.severity || 'minor') === lv}" title="${esc(t)}">${esc(t.split(':')[0])}</button>`).join('')}</div>
            <small>${esc(DEFECT_LEVELS[v.severity || 'minor'].split(': ')[1])}</small>
            <label>Note<textarea data-ps-note="${k}" id="psn-${PRESTART_ITEMS.indexOf(it)}" rows="2" maxlength="400" placeholder="What's wrong">${esc(v.note || '')}</textarea></label>
            <div class="ph-field">${photoStrip(v.photos, `data-ps-phx-${PRESTART_ITEMS.indexOf(it)}`)}${(v.photos || []).length < MAX_PHOTOS ? `<label class="ph-add">Add a photo<input type="file" accept="image/*" capture="environment" data-ps-photo="${k}" hidden></label>` : ''}</div>
          </div>` : ''}
        </li>`;
      };
      return `<form class="sheet-form prestart" id="ps-form"><h2>Pre-start check · ${esc(me.rego)}</h2>
        <p class="small">Mark each item OK or Defect. For a defect, say how serious, add a note and photos. Your record keeper gets the check and any defects straight away.</p>
        ${PRESTART.map(([g, items]) => `<fieldset class="ps-group"><legend>${esc(g)}</legend><ul>${items.map((it) => row(PRESTART_ITEMS.find((x) => x.key === `${g}|${it}`))).join('')}</ul></fieldset>`).join('')}
        <p class="ps-count">${done} of ${PRESTART_ITEMS.length} checked</p>
        <button type="button" class="ghost" id="ps-rest-ok"${done === PRESTART_ITEMS.length ? ' disabled' : ''}>Mark the rest OK</button>
        <p class="form-msg" role="alert">${esc(sheetMsg)}</p>
        <div class="form-buttons"><button type="button" class="ghost" id="f-cancel">Later</button><button type="submit" class="primary">Submit check</button></div></form>`;
    }

    function prestartSkipSheet(me) {
      return `<div class="sheet-form"><h2>Pre-start check another way</h2>
        <p>If you do your pre-start check on paper or in another app, the app can stop asking. Your record keeper sees that you chose this.</p>
        <p class="small">You can still report a defect at any time from the menu, with notes and photos.</p>
        <div class="form-buttons stack"><button type="button" class="primary" data-skip="once">I've done it another way today</button><button type="button" class="ghost" data-skip="always">I always do it another way: stop asking</button><button type="button" class="ghost" id="f-cancel">Cancel</button></div></div>`;
    }

    function privacySheet() {
      return `<div class="sheet-form"><h2>How your information is used</h2>
        <p>This app is an electronic work diary. It records your work and rest changes with the time, the GPS location and the place name, the odometer and the vehicle, against your unique driver identifier.</p>
        <ul><li>Your record keeper gets your diary at least once a day, and keeps it for 3 years.</li>
        <li>The app's provider stores it in Australia, and passes your last 28 days to another approved EWD provider when you sign in to their app.</li>
        <li>An authorised officer can see it in the Compliance View at the roadside, and can email a report of it to themselves. Their email address isn't shown to you or your record keeper.</li>
        <li>Only fatigue-management information shows in the Compliance View.</li></ul>
        <p class="small">EWD Privacy Policy (NHVR, 2018). This mock-up keeps everything in this browser only.</p>
        <div class="form-buttons"><button type="button" class="primary" id="f-cancel">Close</button></div></div>`;
    }

    function menuSheet(me) {
      const night = me.display === 'night';
      return `<div class="sheet-form menu"><h2>Menu</h2><ul class="menu-list">
        <li><button type="button" data-go="cv">${window.EWDKit.ICONS.compliance} Compliance View <small>for an authorised officer</small></button></li>
        <li><button type="button" data-go="add">Add a missed entry</button></li>
        <li><button type="button" data-go="confirm"${unconfirmed(me).length ? '' : ' disabled'}>Confirm my record${unconfirmed(me).length ? '' : ' <small>nothing to confirm</small>'}</button></li>
        <li><button type="button" data-go="vehicle">Change vehicle</button></li>
        <li><button type="button" data-go="settings">My details and work option</button></li>
        <li><button type="button" data-go="prestart">Pre-start check${me.prestartOff ? ' <small>done another way; tap to do it here</small>' : ''}</button></li>
        <li><button type="button" data-go="defect">Report a vehicle defect</button></li>
        <li><button type="button" data-go="fault">Report a fault with this app or phone</button></li>
        <li><button type="button" data-go="display">Display: ${night ? 'night (dark)' : 'day (bright)'} <small>tap to switch</small></button></li>
        <li><button type="button" data-go="privacy">How my information is used</button></li>
        <li><button type="button" data-go="signout">Sign out</button></li>
      </ul><div class="form-buttons"><button type="button" class="ghost" id="f-cancel">Close</button></div></div>`;
    }

    function signInScreen(me) {
      return `<form class="sheet-form signin" id="si-form"><h2>Sign in</h2>
        <p><b>${esc(me.name)}</b><br><small>Licence ${esc(me.licence.state)} ${esc(me.licence.no)} · ${esc(udi(me))}</small></p>
        ${pinField('si-pin', 'PIN')}
        <p class="form-msg" role="alert">${esc(sheetMsg)}</p>
        <div class="form-buttons"><button type="submit" class="primary">Sign in</button></div>
        <p class="small">Signing in loads your last 28 days, including entries from other approved EWDs you have used. Only you can make entries in your diary.</p>
        <p class="small"><button type="button" class="link" id="si-reset">Not you? Start again</button></p></form>`;
    }

    // ---- Drawing ----

    // The screen is redrawn every 30 seconds and whenever the record changes. Whatever the driver
    // has typed or picked in a form since the last redraw is put back, with the cursor, so a
    // redraw never loses it. A form that saves clears this, so the saved values show; one that
    // stops with a message (a missing date of birth, say) keeps everything typed so far.
    const edited = new Set();
    let submitted = 0;
    const keepable = (el) => el.id && el.type !== 'file' && el.closest('form');
    root.addEventListener('input', (e) => { if (keepable(e.target)) edited.add(e.target.id); });
    root.addEventListener('change', (e) => { if (keepable(e.target)) edited.add(e.target.id); });
    root.addEventListener('submit', () => { submitted = Date.now(); }, true);
    // Runs before the redraw (added below): the record changed straight after a form was sent.
    window.addEventListener('fleet-change', () => { if (Date.now() - submitted < 2000) { edited.clear(); submitted = 0; } });
    // Typing, or a date picker open: the timed redraw waits rather than pull the field away.
    const typing = () => { const el = document.activeElement; return !!(el && root.contains(el) && el.matches('input:not([type=checkbox]):not([type=radio]):not([type=button]), textarea, select')); };
    function render(reuse) {
      const kept = [...edited].map((id) => root.querySelector(`#${CSS.escape(id)}`)).filter(Boolean)
        .map((el) => ({ id: el.id, value: el.value, checked: el.checked }));
      const active = document.activeElement && root.contains(document.activeElement) ? document.activeElement : null;
      const focus = active && active.id ? { id: active.id, start: active.selectionStart, end: active.selectionEnd } : null;
      draw(reuse);
      edited.clear();
      kept.forEach((k) => {
        const el = root.querySelector(`#${CSS.escape(k.id)}`);
        if (!el) return;
        if (el.type === 'checkbox' || el.type === 'radio') el.checked = k.checked;
        else el.value = k.value;
        edited.add(k.id);
        // Let the form update what depends on it (the driver identifier, option fields).
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      });
      if (focus) {
        const el = root.querySelector(`#${CSS.escape(focus.id)}`);
        if (el && el !== document.activeElement) {
          el.focus({ preventScroll: true });
          try { if (focus.start != null) el.setSelectionRange(focus.start, focus.end); } catch (e) { /* not a text field */ }
        }
      }
    }

    function draw(reuse) {
      const me = loadMe();
      const wrap = (html) => `<div class="drv${me && me.display === 'night' ? ' night' : ''}">${html}</div>`;
      if (!complete(me)) {
        root.innerHTML = wrap(setupForm(me, me ? 'complete' : 'setup'));
        bindForm(me);
        return;
      }
      if (!me.signedIn) {
        hideAlarm();
        root.innerHTML = wrap(signInScreen(me));
        bindSignIn(me);
        return;
      }
      if (sheetOpen) {
        const kind = sheetOpen.split(':')[0];
        const html = {
          setup: () => setupForm(me, 'settings'), vehicle: () => setupForm(me, 'vehicle'), settings: () => setupForm(me, 'settings'),
          codriver: () => coPicker(me), menu: () => menuSheet(me), confirm: () => confirmSheet(me), add: () => addSheet(me),
          fix: () => fixSheet(me, sheetOpen.slice(4)), twoup: () => twoUpSheet(me), signout: () => signOutSheet(me),
          fault: () => faultSheet(me), defect: () => defectSheet(me), privacy: () => privacySheet(me),
          sent: () => sentSheet(me), dfnote: () => noteSheet(me, sheetOpen.slice(7)), prestart: () => prestartSheet(me), psskip: () => prestartSkipSheet(me),
        }[kind];
        if (html) {
          root.innerHTML = wrap(html());
          bindSheet(me, kind);
          return;
        }
        sheetOpen = null;
      }
      sync(me);
      const a = reuse === true && lastA ? lastA : analyse(me, nowMs());
      lastA = a;
      const old = root.querySelector('.strip-scroll');
      if (old) scrollX = old.scrollLeft;
      if (!follow && nowMs() - touchedAt > 120000) follow = true;
      if (follow) view = TODAY;
      const stripW = Math.max(200, Math.min(448, (root.clientWidth || 390)) - 32 - 44);
      const px = stripW / (6 * SPH);
      let dayWork = 0;
      for (let q = 0; q < SPD; q++) if (a.slots[view * SPD + q] === 'W') dayWork++;
      const twoUp = RULESETS[me.ruleset].twoUp;
      const moving = trackMove();
      if (moving && a.state === 'R' && !twoUp && !movePrompted) {
        movePrompted = true;
        beep(true);
        if (navigator.vibrate) try { navigator.vibrate([300, 150, 300]); } catch (e) { /* not allowed yet */ }
      }
      if (!moving) movePrompted = false;
      const today = breachesOn(a, TODAY);
      const toStop = a.state === 'W' && a.stretch.stopEpoch ? Math.ceil((a.stretch.stopEpoch - nowMs()) / 60000) : null;
      const comms = commsState(me);
      const faults = detectFaults(me);
      const due = dueDays(me);
      const lastEv = me.events[me.events.length - 1];
      const detailsOpen = lastEv && !lastEv.detailsDone && (lastEv.origin || 'EWD') === 'EWD' && nowMs() - (lastEv.created || lastEv.t) < 15 * 60000;
      const sent = me.sync && me.sync.lastSent;
      const mgrNote = (me.mgrNotes || []).filter((n) => !n.seen);
      root.innerHTML = wrap(`
        <header class="drv-top">
          <div><h1>${esc(me.name)}</h1><p class="sub">Licence ${esc(me.licence.state)} ${esc(me.licence.no)} · ${esc(me.zone)} time</p><p class="sub">${esc(optionText(me))}</p></div>
          <button class="chip" id="d-vehicle" type="button" aria-label="Change vehicle">${esc(me.rego)}</button>
          <button class="icon cv-btn" id="d-cv" type="button" aria-label="Compliance View" title="Compliance View">${window.EWDKit.ICONS.compliance}</button>
          <button class="icon" id="d-menu" type="button" aria-label="Menu">⋯</button>
        </header>
        <p class="sync${comms ? ` sync-${comms.level}` : ''}" role="status">${comms ? esc(comms.text) : sent ? `Sent to your record keeper at ${esc(wall(me.zone, sent).text)}` : 'Not sent yet'}</p>
        ${faults.map((f) => `<div class="fault" role="alert">${esc(f.text)}</div>`).join('')}
        ${mgrNote.map((n) => `<div class="mgr-note"><p><b>From ${esc(n.from)}:</b> ${esc(n.text)}</p><button type="button" class="link" data-seen="${n.t}">OK</button></div>`).join('')}
        ${due.length ? `<div class="confirm-due"><p><b>Confirm your record</b> for ${due.map((d) => esc(dayName(d))).join(', ')}.</p><button type="button" class="primary" id="d-confirm">Confirm</button></div>` : ''}
        ${me.coInvite ? inviteCard(me.coInvite.name, me.coInvite.rego, RULESETS[me.ruleset].twoUp ? null : (TWO_UP_OF[me.ruleset] || 'standard-two-up'), 'inv') : ''}
        ${prestartDue(me) ? `<div class="ps-due"><p><b>Pre-start check</b> for ${esc(me.rego)}</p><div class="ps-due-btns"><button type="button" class="primary" id="d-ps">Start check</button><button type="button" class="link" id="d-ps-skip">I do my pre-start another way</button></div></div>` : ''}
        ${(me.defects || []).filter((x) => x.status !== 'fixed' && x.rego === me.rego).map((x) => `<p class="df-banner df-${x.severity}">Open defect on ${esc(x.rego)}: ${esc(x.part)}. ${x.severity === 'unsafe' ? "Don't drive until it's fixed." : x.severity === 'major' ? 'OK to drive with care; needs fixing soon.' : 'OK to drive.'}</p>`).join('')}
        ${me.coNote ? `<p class="co-note">${esc(me.coNote)} <button type="button" class="link" id="d-co-note">OK</button></p>` : ''}
        ${twoUp ? `<button type="button" class="co-row${coConfirmed(me) ? '' : me.coDriver ? ' wait' : ' none'}" id="d-co"><span class="co-who">${coConfirmed(me) ? `Two-up with <b>${esc(me.coDriver.name)}</b>` : me.coDriver ? `Waiting for <b>${esc(me.coDriver.name)}</b> to confirm` : '<b>Choose your co-driver</b>'}</span><span class="co-go">Change ›</span></button>` : ''}
        <p class="status s-${a.state}">${esc(stateText(a))}</p>
        ${moving && a.state === 'R' && !twoUp ? `<div class="move-prompt" role="alert"><p><b>Moving at <span class="d-speed">${Math.round(avgSpeed())}</span> km/h while on rest.</b> A solo driver in a moving vehicle is working.</p><button type="button" class="primary" id="d-move-work">Start work now</button></div>`
          : moving ? `<p class="moving">Moving at <span class="d-speed">${Math.round(avgSpeed())}</span> km/h${a.state === 'R' ? ' · resting in the berth' : ''}</p>` : ''}
        <div class="btns">${bigButton('W', 'Work', 'work', a)}${bigButton('R', 'Rest', 'rest', a)}</div>
        <p class="tap-hint">Tap twice to change</p>
        ${detailsOpen ? detailsCard(me, lastEv) : ''}
        ${toStop != null ? `<p class="next${toStop <= 30 ? ' soon' : ''}">${a.stretch.over || toStop <= 0 ? 'Over a limit: rest now.' : `Rest needed in ${hm(toStop)}, by ${esc(wall(me.zone, a.stretch.stopEpoch).text)}.`}</p>` : ''}
        ${zoneNote(a) ? `<p class="zone">${zoneNote(a)}</p>` : ''}
        ${today.length ? `<div class="alert"><b>${today.length} potential breach${today.length === 1 ? '' : 'es'} today</b>${today.slice(0, 2).map((b) => `<p>${esc(b.message)}</p>`).join('')}</div>` : ''}
        <div class="day-nav"><button type="button" class="icon" id="d-prev" ${view <= 0 ? 'disabled' : ''} aria-label="Day before">‹</button>
          <div class="day-title"><h2>${view === TODAY ? 'Today' : esc(dayName(a.day0 + view))}</h2><small>Work ${hm(dayWork * SLOT_MIN)} this day</small></div>
          <button type="button" class="icon" id="d-next" ${view >= TODAY ? 'disabled' : ''} aria-label="Day after">›</button></div>
        ${strip(a, px)}
        <div class="strip-foot"><span>Drag the sheet to look back</span>${follow ? '' : '<button type="button" class="link" id="d-now">Back to now</button>'}</div>
        ${changes(a, view, { fix: canFix(me) })}
        <p class="add-line"><button type="button" class="link" id="d-add">Add a missed entry</button></p>
        ${live ? `<div class="demo live"><h3>Phone test</h3>
          <p class="gps" id="d-gps">${esc(speedText())}</p>
          <p>Your record stays on this phone. Keep this page open with the screen on; tap Work or Rest before you set off and after you stop, not while driving.</p>
          <button type="button" class="primary" id="d-sent">What the manager would get</button>
          <button type="button" class="ghost" id="d-mgr">See it in the manager's app</button>
        </div>
        <p class="foot">Phone test version. <button type="button" class="link" id="d-reset">Delete this record and start again</button></p>` : `<div class="demo"><h3>Mock-up controls</h3>
          <p>A real app reads the speed from the phone's GPS. Here the readings are simulated, with the odd GPS jump while stopped. Rest locks when the ${SPEED_WINDOW_S}-second average is over ${REST_LOCK_KMH} km/h.</p>
          <div class="seg" role="group" aria-label="Simulated speed">${[[0, 'Stopped'], [4, 'Walking'], [15, '15 km/h'], [100, '100 km/h']].map(([v, t]) => `<button type="button" data-speed="${v}" aria-pressed="${simSpeed === v}">${t}</button>`).join('')}</div>
          <p class="gps" id="d-gps">${speedText()}</p>
          <div class="seg" role="group" aria-label="Phone signal"><button type="button" data-signal="on" aria-pressed="${!(me.sync && me.sync.offline)}">Signal</button><button type="button" data-signal="off" aria-pressed="${!!(me.sync && me.sync.offline)}">No signal</button></div>
          <div class="seg" role="group" aria-label="GPS"><button type="button" data-gps="on" aria-pressed="${gpsOn}">GPS on</button><button type="button" data-gps="off" aria-pressed="${!gpsOn}">GPS lost</button></div>
          <button type="button" class="ghost" id="d-skip" ${toStop != null && toStop >= 5 ? '' : 'disabled'}>Skip to next rest alarm</button>
          <button type="button" class="ghost" id="d-tamper">Set the phone's clock back an hour</button>
          <h3>Co-driver requests</h3>
          ${twoUp && me.coDriver && me.coDriver.status === 'pending' ? `<p>On ${esc(me.coDriver.name)}'s phone:</p>${inviteCard(me.name, me.rego, partnerSwitch(me), 'sim')}` : `<p>See the request a co-driver gets, as if another driver chose you.</p><button type="button" class="ghost" id="d-invite"${me.coInvite ? ' disabled' : ''}>Get a co-driver request</button>`}
          ${clockOffset ? `<p>The clock is ${hm(Math.abs(clockOffset) / 60000)} ${clockOffset > 0 ? 'ahead' : 'behind'}. <button type="button" class="link" id="d-clock">Back to the real time</button></p>` : '<p>Start work to try the alarms.</p>'}
        </div>
        <p class="foot">Locations are simulated in this mock-up. <button type="button" class="link" id="d-reset">Start again</button></p>`}`);
      bindMain(me, a, px, stripW, moving);
      checkAlarms();
    }

    // Straight after a change: the location (which the driver can reword), the odometer and a
    // comment (EWD Standards s 7(1)(a), s 8, s 13(2)).
    function detailsCard(me, e) {
      return `<form class="details-card" id="d-details">
        <p><b>${e.type === 'W' ? 'Start work' : 'Start rest'} at ${esc(wall(me.zone, e.t).text)}</b> · check the details</p>
        <label>Location${e.place && e.place[2] != null ? ' <small>from GPS; change it if it can be clearer</small>' : ' <small>GPS not available: type where you are</small>'}<input id="dd-loc" maxlength="60" value="${esc(e.place && e.place[2] != null ? entryLoc(e) : (e.loc || ''))}" required></label>
        <div class="two"><label>Odometer (km)<input id="dd-odo" inputmode="numeric" maxlength="8" value="${e.odo != null ? e.odo : ''}"></label>
        <label>Comment<input id="dd-comment" maxlength="200" value="${esc(e.comment || '')}"></label></div>
        <div class="form-buttons"><button type="submit" class="primary">Save details</button></div></form>`;
    }

    // ---- Binding ----

    const on = (sel, fn) => { const el = root.querySelector(sel); if (el) el.addEventListener('click', fn); };
    const val = (sel) => { const x = root.querySelector(sel); return x ? x.value.trim() : ''; };
    const close = () => { sheetOpen = null; sheetMsg = ''; render(); };

    function bindSignIn(me) {
      root.querySelector('#si-form').addEventListener('submit', (e) => {
        e.preventDefault();
        if (pinHash(val('#si-pin')) !== me.pin) { sheetMsg = 'That PIN is not right.'; render(); return; }
        sheetMsg = '';
        me.signedIn = true;
        me.signedInAt = nowMs();
        saveMe(me);
      });
      on('#si-reset', () => { sheetMsg = ''; setClock(0); saveMe(null); });
    }

    function bindSheet(me, kind) {
      on('#f-cancel', () => {
        if (kind === 'confirm') afterConfirm = null;
        if (kind === 'twoup') pendingCo = null;
        close();
      });
      if (['setup', 'vehicle', 'settings'].includes(kind)) { bindForm(me); return; }
      if (kind === 'codriver') {
        root.querySelectorAll('[data-co]').forEach((b) => b.addEventListener('click', () => {
          const c = coDetails(me, b.dataset.co);
          pendingCo = { co: c, apply: (m) => saveWithPair(m, { ...m, coDriver: { id: c.id, name: c.name, status: 'pending', at: nowMs() } }) };
          sheetOpen = 'twoup';
          render();
        }));
        on('#co-clear', () => { sheetOpen = null; saveWithPair(me, { ...me, coDriver: null }); });
        return;
      }
      if (kind === 'menu') {
        root.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => {
          const go = b.dataset.go;
          if (go === 'cv') { sheetOpen = null; render(); openCV(); return; }
          if (go === 'display') { me.display = me.display === 'night' ? 'day' : 'night'; saveMe(me, { touch: false }); return; }
          if (go === 'confirm') { confirmWhy = ''; afterConfirm = null; }
          if (go === 'prestart' && me.prestartOff) { me.prestartOff = false; saveMe(me, { touch: false }); }
          if (go === 'defect') draftPhotos = [];
          sheetOpen = go;
          render();
        }));
        return;
      }
      if (kind === 'twoup') {
        root.querySelector('#tu-form').addEventListener('submit', (e) => {
          e.preventDefault();
          if (pinHash(val('#tu-pin')) !== me.pin) { sheetMsg = 'That PIN is not right.'; render(); return; }
          const p = pendingCo;
          pendingCo = null;
          sheetOpen = null;
          sheetMsg = '';
          me.declarations = [...(me.declarations || []), { t: nowMs(), kind: 'two-up', co: p.co.name }];
          note(me, `Two-up declaration made, with ${p.co.name} (licence ${p.co.licence ? `${p.co.licence.state} ${p.co.licence.no}` : 'not given'})`);
          p.apply(me);
        });
        return;
      }
      if (kind === 'confirm') {
        root.querySelector('#cf-form').addEventListener('submit', (e) => {
          e.preventDefault();
          if (pinHash(val('#cf-pin')) !== me.pin) { sheetMsg = 'That PIN is not right.'; render(); return; }
          const t = nowMs();
          me.confirmedTo = t;
          me.confirmations = [...(me.confirmations || []), { at: t }];
          sheetOpen = null;
          sheetMsg = '';
          confirmWhy = '';
          const then = afterConfirm;
          afterConfirm = null;
          saveMe(me);
          if (then) then();
        });
        return;
      }
      if (kind === 'add') {
        root.querySelector('#add-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const type = root.querySelector('[name=add-type]:checked').value;
          const t = fromLocal(me, val('#add-t'));
          const err = checkTime(me, t, null);
          if (err) { sheetMsg = err; render(); return; }
          const before = me.events.filter((x) => x.t < t).pop();
          if ((before ? before.type : 'R') === type) { sheetMsg = `You were already on ${type === 'W' ? 'work' : 'rest'} then.`; render(); return; }
          if (!val('#add-loc')) { sheetMsg = 'Say where you were.'; render(); return; }
          const odo = val('#add-odo') ? Math.round(+val('#add-odo').replace(/\D/g, '')) : null;
          const ev = { id: newId(), t, type, place: before ? before.place : null, loc: val('#add-loc'), odo, rego: me.rego, created: nowMs(), origin: 'EWD', added: true, addedText: when(me.zone, nowMs()), detailsDone: true };
          if (val('#add-comment')) ev.comment = val('#add-comment');
          if (RULESETS[me.ruleset].twoUp && coConfirmed(me)) ev.co = me.coDriver.name;
          me.events = me.events.concat(ev).sort((x, y) => x.t - y.t);
          sheetOpen = null;
          sheetMsg = '';
          saveMe(me);
        });
        return;
      }
      if (kind === 'fix') {
        const id = sheetOpen.slice(4);
        const f = root.querySelector('#fix-form');
        if (!f) return;
        f.addEventListener('submit', (e) => {
          e.preventDefault();
          const ev = me.events.find((x) => x.id === id);
          const comment = val('#fix-comment');
          if (!comment) { sheetMsg = 'A comment is needed for every correction.'; render(); return; }
          if (!canFix(me)(ev)) { sheetMsg = 'This entry has been confirmed and cannot be changed.'; render(); return; }
          if (root.querySelector('#fix-remove').checked) {
            me.events = me.events.filter((x) => x.id !== id);
            me.removed = [...(me.removed || []), { ...ev, removedAt: nowMs(), removeComment: comment }];
          } else {
            const t = fromLocal(me, val('#fix-t'));
            const err = checkTime(me, t, id);
            if (err) { sheetMsg = err; render(); return; }
            const odo = val('#fix-odo') ? Math.round(+val('#fix-odo').replace(/\D/g, '')) : null;
            const was = { t: ev.t, loc: entryLoc(ev), odo: ev.odo };
            const parts = [];
            if (t !== ev.t) parts.push(`time was ${wall(me.zone, ev.t).text}`);
            if (val('#fix-loc') !== entryLoc(ev)) parts.push(`location was ${entryLoc(ev)}`);
            if (odo !== ev.odo) parts.push(`odometer was ${ev.odo != null ? ev.odo : 'blank'}`);
            if (!parts.length) { sheetMsg = 'Nothing has changed.'; render(); return; }
            ev.edits = [...(ev.edits || []), { at: nowMs(), comment, from: was, text: parts.join(', ') }];
            ev.t = t;
            ev.loc = val('#fix-loc');
            ev.odo = odo;
            me.events.sort((x, y) => x.t - y.t);
          }
          sheetOpen = null;
          sheetMsg = '';
          saveMe(me);
        });
        return;
      }
      if (kind === 'signout') {
        root.querySelector('#so-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const v = (root.querySelector('[name=so]:checked') || {}).value;
          const out = () => {
            const m = loadMe();
            m.signedIn = false;
            sync(m);
            sheetOpen = null;
            hideAlarm();
            saveMe(m, { touch: false });
          };
          if (v === 'rest') { change('R'); out(); return; }
          if (v === 'confirm') { afterConfirm = out; confirmWhy = 'Confirm your record, then you are signed out.'; sheetOpen = 'confirm'; render(); return; }
          out();
        });
        return;
      }
      // Photos: picked, made smaller, and kept with the form until it's sent.
      const bindPhoto = (input, add) => {
        if (!input) return;
        input.addEventListener('change', async () => {
          const f = input.files && input.files[0];
          if (!f) return;
          try { add(await readPhoto(f)); sheetMsg = ''; } catch (err) { sheetMsg = err.message; }
          render();
        });
      };
      if (kind === 'defect' || kind === 'dfnote') {
        bindPhoto(root.querySelector('#df-photo'), (src) => draftPhotos.push(src));
        root.querySelectorAll('[data-ph-x]').forEach((b) => b.addEventListener('click', () => { draftPhotos.splice(+b.dataset.phX, 1); render(); }));
        root.querySelectorAll('[data-df-note]').forEach((b) => b.addEventListener('click', () => { draftPhotos = []; sheetMsg = ''; sheetOpen = `dfnote:${b.dataset.dfNote}`; render(); }));
      }
      if (kind === 'defect') {
        root.querySelector('#defect-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const last = me.events[me.events.length - 1];
          const severity = root.querySelector('[name=df-level]:checked').value;
          const rego = val('#df-rego').toUpperCase();
          me.defects = [...(me.defects || []), { id: newId(), t: nowMs(), rego, part: val('#df-part'), severity, text: val('#df-text'), photos: draftPhotos, notes: [], place: herePlace(me), odo: last && last.odo != null ? last.odo : null, status: 'open' }];
          me.coNote = severity === 'unsafe' ? `Defect report sent to your record keeper. Don't drive ${rego} until it's fixed.` : 'Defect report sent to your record keeper.';
          draftPhotos = [];
          sheetOpen = null;
          saveMe(me);
          if (storageFailed) me.coNote = 'The phone is out of room for photos: the report was not kept. Try fewer photos.';
        });
      }
      if (kind === 'dfnote') {
        root.querySelector('#dfnote-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const id = sheetOpen.slice(7);
          const text = val('#dn-text');
          if (!text && !draftPhotos.length) { sheetMsg = 'Add a note or a photo.'; render(); return; }
          me.defects = (me.defects || []).map((x) => (x.id === id ? { ...x, photos: (x.photos || []).concat(draftPhotos), notes: [...(x.notes || []), { t: nowMs(), by: me.name, text, photos: draftPhotos.length }] } : x));
          draftPhotos = [];
          me.coNote = 'Sent to your record keeper.';
          sheetOpen = 'defect';
          saveMe(me);
        });
      }
      if (kind === 'prestart') {
        const set = (key, patch) => { ps.items[key] = { ...(ps.items[key] || {}), ...patch }; };
        root.querySelectorAll('[data-ps]').forEach((b) => b.addEventListener('click', () => { set(b.dataset.ps, { state: b.dataset.v }); render(); }));
        root.querySelectorAll('[data-ps-sev]').forEach((b) => b.addEventListener('click', () => { set(b.dataset.psSev, { severity: b.dataset.v }); render(); }));
        root.querySelectorAll('[data-ps-note]').forEach((t) => t.addEventListener('input', () => set(t.dataset.psNote, { note: t.value })));
        root.querySelectorAll('[data-ps-photo]').forEach((inp) => bindPhoto(inp, (src) => { const k = inp.dataset.psPhoto; set(k, { photos: [...((ps.items[k] || {}).photos || []), src] }); }));
        PRESTART_ITEMS.forEach((it, i) => root.querySelectorAll(`[data-ps-phx-${i}]`).forEach((b) => b.addEventListener('click', () => {
          const ph = [...(ps.items[it.key].photos || [])];
          ph.splice(+b.getAttribute(`data-ps-phx-${i}`), 1);
          set(it.key, { photos: ph });
          render();
        })));
        on('#ps-rest-ok', () => { PRESTART_ITEMS.forEach((it) => { if (!(ps.items[it.key] || {}).state) set(it.key, { state: 'ok' }); }); render(); });
        root.querySelector('#ps-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const left = PRESTART_ITEMS.filter((it) => !(ps.items[it.key] || {}).state);
          if (left.length) { sheetMsg = `Check every item: ${left.length} left, starting with ${left[0].item}.`; render(); return; }
          const bad = PRESTART_ITEMS.filter((it) => ps.items[it.key].state === 'defect');
          const noNote = bad.find((it) => !(ps.items[it.key].note || '').trim());
          if (noNote) { sheetMsg = `Add a note for the defect: ${noNote.item}.`; render(); return; }
          const last = me.events[me.events.length - 1];
          const t = nowMs();
          const place = herePlace(me);
          const odo = last && last.odo != null ? last.odo : null;
          const id = newId();
          const defects = bad.map((it) => {
            const v = ps.items[it.key];
            return { id: newId(), t, rego: me.rego, part: `${it.group}: ${it.item}`, severity: v.severity || 'minor', text: v.note.trim(), photos: v.photos || [], notes: [], place, odo, status: 'open', prestart: id };
          });
          me.defects = [...(me.defects || []), ...defects];
          me.prestarts = [...(me.prestarts || []), { id, t, rego: me.rego, place, odo, method: 'app', items: PRESTART_ITEMS.length, defects: defects.map((x) => x.id) }];
          me.coNote = defects.some((x) => x.severity === 'unsafe') ? `Pre-start check sent. Don't drive ${me.rego} until the unsafe defect is fixed.` : `Pre-start check sent to your record keeper${defects.length ? ` with ${defects.length} defect${defects.length === 1 ? '' : 's'}` : ': all OK'}.`;
          ps = null;
          sheetMsg = '';
          sheetOpen = null;
          saveMe(me);
        });
      }
      if (kind === 'sent') {
        const file = () => {
          const name = `fleet-diary-${udi(me) || 'driver'}-${iso(me.zone, nowMs()).slice(0, 16).replace(/[-:T]/g, '')}.json`;
          return new File([JSON.stringify(payload(me), null, 2)], name, { type: 'application/json' });
        };
        on('#sent-dl', () => {
          const f = file();
          const url = URL.createObjectURL(f);
          const link = document.createElement('a');
          link.href = url;
          link.download = f.name;
          document.body.append(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 60000);
        });
        on('#sent-share', async () => {
          const f = file();
          try {
            if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f], title: 'Fleet diary test data' });
            else await navigator.share({ title: 'Fleet diary test data', text: JSON.stringify(payload(me)) });
          } catch (e) { /* cancelled */ }
        });
      }
      if (kind === 'psskip') {
        root.querySelectorAll('[data-skip]').forEach((b) => b.addEventListener('click', () => {
          const always = b.dataset.skip === 'always';
          me.prestarts = [...(me.prestarts || []), { id: newId(), t: nowMs(), rego: me.rego, place: herePlace(me), method: 'other', always }];
          if (always) me.prestartOff = true;
          me.coNote = always ? 'The app will stop asking for a pre-start check. Turn it back on from the menu.' : 'Noted: pre-start check done another way.';
          sheetOpen = null;
          saveMe(me);
        }));
      }
      if (kind === 'fault') {
        root.querySelector('#fault-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const k = root.querySelector('[name=fault]:checked').value;
          me.faults = [...(me.faults || []), { t: nowMs(), kind: k, text: `${FAULT_KINDS[k]}${val('#fault-text') ? `: ${val('#fault-text')}` : ''}`, reported: true }];
          me.coNote = 'Fault report sent to your record keeper.';
          sheetOpen = null;
          saveMe(me);
        });
      }
    }

    // A time for an added or corrected entry: not in the future, not before the record or in a
    // confirmed period, not on another entry's minute, and (for a correction) not past the entries
    // either side, so entries never overlap (EWD Standards s 14(1)(a)).
    function checkTime(me, t, id) {
      if (t == null) return 'Enter the date and time.';
      if (t > nowMs()) return 'That time is in the future.';
      if (t < confirmedTo(me)) return `Your record is confirmed up to ${when(me.zone, confirmedTo(me))}, and can't be changed before then.`;
      if (t < epochAt(me.zone, wall(me.zone, nowMs()).day - TODAY, 0)) return 'That is before the 28 days the diary holds.';
      const others = me.events.filter((x) => x.id !== id);
      if (others.some((x) => Math.floor(x.t / 60000) === Math.floor(t / 60000))) return 'There is already an entry at that minute.';
      if (id) {
        const i = me.events.findIndex((x) => x.id === id);
        const prev = me.events[i - 1];
        const next = me.events[i + 1];
        if ((prev && t <= prev.t) || (next && t >= next.t)) return `A corrected time has to stay between the entries either side${prev ? ` (${wall(me.zone, prev.t).text}` : ' ('}${next ? ` to ${wall(me.zone, next.t).text})` : ' to now)'}. To move it further, remove it and add a missed entry.`;
      }
      return '';
    }

    function bindMain(me, a, px, stripW, moving) {
      root.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => tap(b.dataset.act, a)));
      movingShown = moving;
      on('#d-move-work', () => { movePrompted = false; change('W'); });
      on('#d-cv', openCV);
      on('#d-menu', () => { sheetOpen = 'menu'; render(); });
      on('#d-confirm', () => { confirmWhy = ''; afterConfirm = null; sheetOpen = 'confirm'; render(); });
      on('#d-add', () => { sheetOpen = 'add'; render(); });
      root.querySelectorAll('[data-fix]').forEach((b) => b.addEventListener('click', () => { sheetOpen = `fix:${b.dataset.fix}`; render(); }));
      root.querySelectorAll('[data-seen]').forEach((b) => b.addEventListener('click', () => {
        me.mgrNotes = (me.mgrNotes || []).map((n) => (String(n.t) === b.dataset.seen ? { ...n, seen: nowMs() } : n));
        saveMe(me, { touch: false });
      }));
      const det = root.querySelector('#d-details');
      if (det) det.addEventListener('submit', (e) => {
        e.preventDefault();
        const ev = me.events[me.events.length - 1];
        const loc = val('#dd-loc');
        if (!loc) return;
        ev.loc = loc;
        ev.odo = val('#dd-odo') ? Math.round(+val('#dd-odo').replace(/\D/g, '')) : null;
        ev.comment = val('#dd-comment') || undefined;
        ev.detailsDone = true;
        saveMe(me);
      });
      on('#sim-yes', () => saveWithPair(me, { ...me, coDriver: { ...me.coDriver, status: 'confirmed', at: nowMs() } }));
      on('#sim-no', () => saveMe({ ...me, coDriver: null, coNote: `${me.coDriver.name} declined your co-driver request.` }));
      on('#d-co-note', () => saveMe({ ...me, coNote: null }, { touch: false }));
      on('#d-ps', () => { sheetMsg = ''; sheetOpen = 'prestart'; render(); });
      on('#d-ps-skip', () => { sheetOpen = 'psskip'; render(); });
      on('#d-invite', () => {
        unlockAudio();
        const d = fleetDrivers(me).find((x) => !me.coDriver || x.id !== me.coDriver.id);
        saveMe({ ...me, coInvite: { id: d.id, name: d.name, rego: d.rego } }, { touch: false });
        const card = root.querySelector('.invite');
        if (card) card.scrollIntoView({ block: 'center', behavior: 'smooth' });
        beep(false);
        if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
      });
      on('#inv-yes', () => {
        const inv = me.coInvite;
        const c = coDetails(me, inv.id) || { id: inv.id, name: inv.name };
        pendingCo = {
          co: c,
          apply: (m) => {
            const ruleset = RULESETS[m.ruleset].twoUp ? m.ruleset : (TWO_UP_OF[m.ruleset] || 'standard-two-up');
            saveWithPair(m, { ...withOption(m, ruleset, nowMs()), rego: inv.rego, coInvite: null, coNote: null, coDriver: { id: inv.id, name: inv.name, status: 'confirmed', at: nowMs() } });
          },
        };
        sheetOpen = 'twoup';
        render();
      });
      on('#inv-no', () => saveMe({ ...me, coInvite: null }, { touch: false }));
      root.querySelectorAll('[data-speed]').forEach((b) => b.addEventListener('click', () => { simSpeed = +b.dataset.speed; render(true); }));
      root.querySelectorAll('[data-signal]').forEach((b) => b.addEventListener('click', () => {
        const off = b.dataset.signal === 'off';
        const s = me.sync || {};
        if (off === !!s.offline) return;
        me.sync = off ? { ...s, offline: true, offlineSince: nowMs() } : { ...s, offline: false, offlineSince: null };
        saveMe(me, { touch: false });
      }));
      root.querySelectorAll('[data-gps]').forEach((b) => b.addEventListener('click', () => { gpsOn = b.dataset.gps === 'on'; render(true); }));
      on('#d-skip', () => skipToAlarm());
      on('#d-tamper', () => { setClock(clockOffset - 3600000); window.dispatchEvent(new Event('fleet-change')); });
      on('#d-clock', () => {
        // Changes made in the skipped-ahead time haven't happened yet, so they go.
        const real = Date.now();
        me.events = me.events.filter((e) => e.t <= real);
        me.coLog = (me.coLog || []).filter((n) => n.t <= real);
        me.notes = (me.notes || []).filter((n) => n.t <= real);
        if (me.confirmedTo > real) me.confirmedTo = real;
        if (me.optionLog) {
          const first = optionHistory(me)[0].ruleset;
          me.optionLog = me.optionLog.filter((h) => h.t <= real);
          if (me.optionLog.length && !me.optionLog[0].from) me.optionLog[0].from = first;
          me.ruleset = me.optionLog.length ? me.optionLog[me.optionLog.length - 1].ruleset : first;
        }
        if (me.coDriver && me.coDriver.at > real) me.coDriver = null;
        setClock(0);
        fired.clear();
        hideAlarm();
        saveMe(me);
      });
      on('#d-vehicle', () => { sheetOpen = 'vehicle'; render(); });
      on('#d-co', () => { sheetOpen = 'codriver'; render(); });
      const sc = root.querySelector('.strip-scroll');
      const nowX = (a.nowSlot + 1) * px;
      sc.scrollLeft = follow || scrollX == null ? nowX - stripW * 0.8 : scrollX;
      const toDay = (d) => {
        follow = false;
        touchedAt = nowMs();
        view = d;
        sc.scrollLeft = (d * SPD + SPD / 2) * px - stripW / 2;
        render(true);
      };
      on('#d-prev', () => toDay(view - 1));
      on('#d-next', () => toDay(view + 1));
      on('#d-now', () => { follow = true; render(true); });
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
      let drag = null;
      sc.addEventListener('pointerdown', (e) => {
        touched();
        if (e.pointerType !== 'mouse') return;
        drag = { x: e.clientX, left: sc.scrollLeft };
        sc.setPointerCapture(e.pointerId);
        sc.classList.add('dragging');
      });
      sc.addEventListener('pointermove', (e) => { if (drag) sc.scrollLeft = drag.left - (e.clientX - drag.x); });
      const endDrag = () => { drag = null; sc.classList.remove('dragging'); };
      sc.addEventListener('pointerup', endDrag);
      sc.addEventListener('pointercancel', endDrag);
      let settle = 0;
      sc.addEventListener('scroll', () => {
        clearTimeout(settle);
        settle = setTimeout(() => {
          if (follow) return;
          const mid = Math.floor((sc.scrollLeft + stripW / 2) / px / SPD);
          const d = Math.max(0, Math.min(TODAY, mid));
          if (d !== view) { view = d; render(true); }
        }, 150);
      });
      on('#d-reset', () => {
        if (live && !window.confirm('Delete the whole record on this phone and start again?')) return;
        setClock(0); fired.clear(); hideAlarm(); saveMe(null);
      });
      on('#d-sent', () => { sheetOpen = 'sent'; render(); });
      on('#d-mgr', () => window.dispatchEvent(new Event('fleet-show-manager')));
    }

    // The Compliance View, for an authorised officer (EWD Standards s 16, Part 4). It covers the app
    // until the driver signs back out of it with their PIN.
    // Where the phone is now (the simulated GPS position), or blank with no GPS.
    function herePlace(me) {
      if (live) return gpsOn && fix ? nameFor(+fix.lat.toFixed(5), +fix.lon.toFixed(5)) : ['', '', null, null];
      if (!gpsOn) return ['', '', null, null];
      const p = analyse(me, nowMs()).pos;
      return [p[0], p[1], p[2], p[3]];
    }

    // Opening the Compliance View is a compliance check: when and where it starts and ends goes to
    // the record keeper, who gets an alert.
    function openCV() {
      const me = loadMe();
      if (!me || !window.FleetCV) return;
      hideAlarm();
      const co = coConfirmed(me) ? linkPartner(sampleDrivers(nowMs()), me).find((d) => d.id === me.coDriver.id) : null;
      const check = { id: newId(), t: nowMs(), place: herePlace(me), rego: me.rego };
      me.cvChecks = [...(me.cvChecks || []), check];
      saveMe(me);
      window.FleetCV.open({
        host: opts.host || document.body, inHost: !!opts.host, co,
        onExit: () => {
          const m = loadMe();
          if (m) {
            m.cvChecks = (m.cvChecks || []).map((c) => (c.id === check.id ? { ...c, end: nowMs(), endPlace: herePlace(m) } : c));
            saveMe(m);
          }
          render();
        },
      });
    }

    // ---- Two taps to change, and no REST while moving ----

    let movingFromRest = null;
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
      const on2 = a.state === act;
      const locked = restLocked(act) && !on2;
      const arm = armed && armed.act === act && armed.until > Date.now();
      const sub = locked ? 'Stop the vehicle first' : arm ? 'Tap again to confirm' : act === 'R' && !on2 && trackMove() && berthReturn() ? 'Back to the berth' : '';
      return `<button type="button" class="big ${cls}${on2 ? ' on' : ''}${arm ? ' armed' : ''}" data-act="${act}"${locked ? ' disabled' : ''}${on2 ? ' aria-pressed="true"' : ''}>${label}${sub ? `<small>${sub}</small>` : ''}</button>`;
    }

    function tap(act, a) {
      unlockAudio();
      if (a.state === act || restLocked(act)) return;
      if (armed && armed.act === act && armed.until > Date.now()) {
        armed = null;
        clearTimeout(armTimer);
        const me = loadMe();
        // Entries more than 24 hours old have to be confirmed before a new period starts.
        if (overdue(me)) {
          confirmWhy = `Your entries from more than 24 hours ago need confirming before you start ${act === 'W' ? 'work' : 'rest'}.`;
          afterConfirm = () => change(act);
          sheetOpen = 'confirm';
          render();
          return;
        }
        if (act === 'R') hideAlarm();
        change(act);
        return;
      }
      armed = { act, until: Date.now() + 3000 };
      clearTimeout(armTimer);
      armTimer = setTimeout(() => { armed = null; render(true); }, 3000);
      render(true);
    }

    // ---- Alarms ----

    function showAlarm(big, colour, small = 'Tap to stop the alarm', onStop) {
      hideAlarm();
      const host = opts.host || document.body;
      alarmEl = document.createElement('div');
      alarmEl.className = `alarm alarm-${colour}${opts.host ? ' in-host' : ''}`;
      alarmEl.setAttribute('role', 'alertdialog');
      alarmEl.setAttribute('aria-live', 'assertive');
      alarmEl.innerHTML = `<button type="button" class="alarm-msg"><span class="alarm-big">${esc(big)}</span><span class="alarm-small">${esc(small)}</span></button>`;
      alarmEl.addEventListener('click', () => { hideAlarm(); if (onStop) onStop(); });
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

    // The alarm for the most urgent step passed, once per step, while the driver is on work; and
    // once when a potential breach happens (EWD Standards s 13(5)(d), s 15(1)(a)).
    function checkAlarms() {
      const a = lastA;
      if (!a || a.state !== 'W' || !a.stretch.stopEpoch || document.querySelector('.cv')) { if (!a || a.state !== 'W') hideAlarm(); return; }
      const left = (a.stretch.stopEpoch - nowMs()) / 60000;
      if (left <= 0 || a.stretch.over) {
        const key = `over:${a.stretch.stopEpoch}`;
        if (fired.has(key)) return;
        fired.add(key);
        showAlarm('Over a limit: rest now', 'red', 'Tap to stop the alarm. This is a potential breach.');
        return;
      }
      const passed = ALARMS.filter(([m]) => left <= m);
      if (!passed.length) return;
      const [m, colour] = passed[passed.length - 1];
      const key = `${a.stretch.stopEpoch}:${m}`;
      if (fired.has(key)) return;
      passed.forEach(([x]) => fired.add(`${a.stretch.stopEpoch}:${x}`));
      const mins = Math.max(1, Math.ceil(left));
      const stop = a.stretch.stopEpoch;
      showAlarm(`${mins} minute${mins === 1 ? '' : 's'} until next rest`, colour, 'Tap to stop the alarm', () => {
        const me = loadMe();
        if (me) saveMe({ ...me, alarmSeen: { stop, minutes: mins, t: nowMs() } }, { touch: false });
      });
    }

    function skipToAlarm() {
      unlockAudio();
      const a = lastA;
      if (!a || a.state !== 'W' || !a.stretch.stopEpoch) return;
      const left = a.stretch.stopEpoch - nowMs();
      const step = ALARMS.find(([m]) => left > m * 60000);
      if (!step) return;
      setClock(clockOffset + left - step[0] * 60000 + 2000);
      window.dispatchEvent(new Event('fleet-change'));
    }

    // A work or rest change, made now, where the GPS says the vehicle is (simulated: after a stretch
    // of work the driver has reached the next stop), with the odometer from the vehicle.
    function change(type) {
      const me = loadMe();
      const last = me.events[me.events.length - 1];
      if (last && last.type === type) return;
      const route = ROUTES[me.route] || ROUTES.bruce;
      let place = last && last.place && last.place[2] != null ? last.place : route[0];
      if (last && last.type === 'W') place = nextStop(me.events, me.route);
      let odo = last && last.odo != null ? Math.round(last.odo + (last.type === 'W' ? roadKm(last.place, place) : 0)) : 412000;
      if (live) { place = herePlace(me); odo = last && last.odo != null ? Math.round(last.odo + liveKm) : null; liveKm = 0; }
      if (!gpsOn) place = ['', '', null, null];
      const co = RULESETS[me.ruleset].twoUp && coConfirmed(me) ? me.coDriver.name : undefined;
      me.events.push({ id: newId(), t: nowMs(), type, place, odo, rego: me.rego, co, created: nowMs(), origin: 'EWD' });
      saveMe(me);
    }

    function bindForm(me) {
      const form = root.querySelector('#drv-form');
      on('#f-cancel', close);
      on('#f-privacy', () => {
        const box = document.createElement('div');
        box.innerHTML = privacySheet();
        box.querySelector('#f-cancel').addEventListener('click', () => box.remove());
        box.className = 'privacy-pop';
        root.querySelector('.drv').prepend(box);
      });
      const opt = root.querySelector('#f-option');
      const coWrap = root.querySelector('#f-co-wrap');
      const accWrap = root.querySelector('#f-acc-wrap');
      if (opt) opt.addEventListener('change', () => {
        if (coWrap) coWrap.hidden = !RULESETS[opt.value].twoUp;
        if (accWrap) accWrap.hidden = optionKind(opt.value) === 'Standard';
      });
      const wwd = root.querySelector('#f-wwd');
      if (wwd) wwd.addEventListener('change', () => { root.querySelector('#f-wwd-wrap').hidden = !wwd.checked; });
      const showUdi = () => {
        const u = udi({ licence: { no: val('#f-lic'), state: val('#f-lic-state') }, dob: val('#f-dob') });
        const el = root.querySelector('#f-udi');
        if (el) el.innerHTML = u ? `Unique driver identifier: <b>${esc(u)}</b>` : 'Your unique driver identifier shows here.';
      };
      ['#f-lic', '#f-lic-state', '#f-dob'].forEach((s) => { const el = root.querySelector(s); if (el) el.addEventListener('input', showUdi); });
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const msg = (t) => { root.querySelector('#f-msg').textContent = t; };
        const has = (id) => !!root.querySelector(id);
        const mode = has('#f-name') ? (me && complete(me) ? 'settings' : 'first') : 'vehicle';
        if (mode !== 'vehicle') {
          if (!val('#f-name')) return msg('Enter your name as it is on your licence.');
          if (val('#f-lic').replace(/[^A-Za-z0-9]/g, '').length < 5) return msg('Enter your driver licence number.');
          if (!/^\d{4}-\d{2}-\d{2}$/.test(val('#f-dob'))) return msg('Enter your date of birth.');
          if (!val('#f-base')) return msg('Enter your driver base.');
          if (!val('#f-recloc')) return msg('Enter your record location.');
          const pin = val('#f-pin');
          if ((pin || !(me && me.pin)) && !/^\d{4,6}$/.test(pin)) return msg('Choose a PIN of 4 to 6 digits.');
          if (pin && pin !== val('#f-pin2')) return msg('The two PINs are not the same.');
          if (has('#f-consent') && !root.querySelector('#f-consent').checked) return msg('Your agreement is needed to use the diary.');
        }
        if (!val('#f-rego')) return msg('Enter the vehicle registration.');
        const next = me ? { ...me } : { id: 'me', route: 'bruce', events: [] };
        const t = nowMs();
        const changed = (k, v, text) => {
          if (me && me[k] && me[k] !== v) note(next, text);
        };
        const rego = val('#f-rego').toUpperCase().replace(/\s+/g, '');
        if (me && me.rego && me.rego !== rego) note(next, `Vehicle changed to ${rego}`);
        next.rego = rego;
        if (mode !== 'vehicle') {
          next.name = val('#f-name');
          next.phone = val('#f-phone').replace(/[^\d +()-]/g, '');
          const lic = { no: val('#f-lic').toUpperCase(), state: val('#f-lic-state') };
          if (me && me.licence && (me.licence.no !== lic.no || me.licence.state !== lic.state)) note(next, 'Driver licence details changed');
          next.licence = lic;
          next.dob = val('#f-dob');
          if (val('#f-pin')) next.pin = pinHash(val('#f-pin'));
          changed('base', val('#f-base'), `Driver base changed to ${val('#f-base')}`);
          next.base = val('#f-base');
          changed('recordLocation', val('#f-recloc'), `Record location changed to ${val('#f-recloc')}`);
          next.recordLocation = val('#f-recloc');
          if (me) {
            const o = withOption(me, val('#f-option'), t);
            next.ruleset = o.ruleset;
            next.optionLog = o.optionLog;
          } else next.ruleset = val('#f-option');
          const acc = optionKind(next.ruleset) === 'Standard' ? '' : val('#f-acc');
          if (me && (me.accreditation || '') !== acc && acc) note(next, `Accreditation number changed to ${acc}`);
          next.accreditation = acc;
          if (me && me.zone && me.zone !== val('#f-zone')) note(next, `Base time zone changed to ${val('#f-zone')}`);
          next.zone = val('#f-zone');
          if (has('#f-consent')) next.consent = { at: t };
          if (has('#f-wwd') && root.querySelector('#f-wwd').checked) {
            note(next, `Changed from written work diary${val('#f-wwd-no') ? ` no. ${val('#f-wwd-no')}` : ''} to this electronic work diary`, t);
          }
        }
        let newCo = null;
        if (has('#f-co')) {
          const id = RULESETS[next.ruleset].twoUp ? val('#f-co') : '';
          const same = me && me.coDriver && me.coDriver.id === id;
          if (!id) next.coDriver = null;
          else if (!same) newCo = coDetails(next, id);
        }
        if (!me) {
          if (has('#f-sample') && root.querySelector('#f-sample').checked) {
            next.events = sampleEvents(next.zone, 'bruce', PATTERNS.day, t, { rego: next.rego, daysOff: [1, 2], todayPattern: [[6, 10.5]] });
            next.confirmedTo = epochAt(next.zone, wall(next.zone, t).day, 0);
          }
          next.signedIn = true;
          next.signedInAt = t;
          next.sync = { lastSent: 0 };
        } else if (!me.signedIn && !complete(me)) {
          next.signedIn = true;
        }
        sheetOpen = null;
        if (me) saveWithPair(me, next);
        else saveMe(next);
        if (newCo) {
          const saved = loadMe();
          pendingCo = { co: newCo, apply: (m) => saveWithPair(m, { ...m, coDriver: { id: newCo.id, name: newCo.name, status: 'pending', at: nowMs() } }) };
          sheetOpen = 'twoup';
          render(saved);
        }
      });
    }

    render();
    window.addEventListener('fleet-change', render);
    window.addEventListener('storage', (e) => { if (e.key === STORE) render(); });
    setInterval(() => { if (!sheetOpen && !document.querySelector('.cv') && !typing()) render(); }, 30000);
    setInterval(() => { if (!sheetOpen) checkAlarms(); }, 5000);
    setInterval(() => {
      addReading(gpsReading());
      trackMove();
      if (sheetOpen || !lastA) return;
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
    let brRange = 7; // days of breaches shown: 1 (today), 7 or 29 (the whole record)

    // Escalation: if the manager hasn't acknowledged a rest warning within `delay` minutes, the
    // supervisor gets a text. Simulated here; a real build sends it from the server through an
    // SMS service, so it goes even when nobody has the console open.
    const MGR = `${KEY}-manager`;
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
    const dfWaiting = new Map(); // notice key -> { since, defectId, name, rego, phone, zone, x }: unsafe defect, not acknowledged
    function defectSms(w) {
      const x = w.x;
      const where = x.place && x.place[0] ? `near ${x.place[0]} ${x.place[1]}` : 'location not available';
      return `Unsafe defect not acknowledged: ${w.name} reported ${x.part.toLowerCase()} on ${x.rego} at ${wall(w.zone, x.t).text} ${w.zone} time, ${where}: "${x.text}". The driver has been told not to drive it.`
        + (w.phone ? ` Driver's phone ${w.phone}.` : '');
    }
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
      // Unsafe defects: the same delay, then a text to the supervisor.
      dfWaiting.forEach((w, key) => {
        if (w.texted || now - w.since < settings.delay * 60000) return;
        w.texted = now;
        texts.push({ t: now, to: settings.supName, phone: settings.supPhone, body: defectSms(w), key, zone: w.zone });
        sent = true;
      });
      if (sent) {
        if (noticeEl) showNotices();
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

    // Entries the record keeper made from a written work diary, for the sample drivers. (This
    // device's driver keeps them in their own record, so they show in the Compliance View too.)
    // Defects the record keeper has marked fixed, for the sample drivers.
    const FIXES = `${KEY}-defect-fixes`;
    function loadFixes() {
      try { return JSON.parse(localStorage.getItem(FIXES) || '{}') || {}; } catch (e) { return {}; }
    }
    function markFixed(d, id, note) {
      dfWaiting.forEach((w, k) => { if (w.defectId === id) dfWaiting.delete(k); });
      const fix = { status: 'fixed', fixedAt: nowMs(), fixNote: note };
      if (d.device) {
        const me = loadMe();
        me.defects = (me.defects || []).map((x) => (x.id === id ? { ...x, ...fix } : x));
        saveMe(me, { touch: false });
        return;
      }
      const f = loadFixes();
      f[id] = { ...(f[id] || {}), ...fix };
      try { localStorage.setItem(FIXES, JSON.stringify(f)); } catch (e) { /* kept for this visit */ }
      render();
    }
    function addNote(d, id, text) {
      const note = { t: nowMs(), by: 'Record keeper', text };
      if (d.device) {
        const me = loadMe();
        me.defects = (me.defects || []).map((x) => (x.id === id ? { ...x, notes: [...(x.notes || []), note] } : x));
        saveMe(me, { touch: false });
        return;
      }
      const f = loadFixes();
      f[id] = { ...(f[id] || {}), notes: [...((f[id] || {}).notes || []), note] };
      try { localStorage.setItem(FIXES, JSON.stringify(f)); } catch (e) { /* kept for this visit */ }
      render();
    }

    // Alerts for the record keeper: a compliance check starting or ending on a driver's phone, and a
    // new vehicle defect. What's there when the console opens is taken as already seen.
    const seen = new Set();
    let primed = false;
    const notices = []; // { key, id, title, text, tone }, newest last
    let noticeEl = null;
    const placeName = (p) => (p && p[0] ? `${p[0]} ${p[1]}`.trim() : 'location not available');
    function findNotices(list) {
      const fresh = [];
      list.forEach(({ d }) => {
        (d.cvChecks || []).forEach((c) => {
          const k1 = `cv:${d.id}:${c.id}`;
          if (!seen.has(k1)) { seen.add(k1); fresh.push({ key: k1, id: d.id, tone: 'check', title: 'Compliance check', text: `${d.name}'s phone was put in the Compliance View at ${wall(d.zone, c.t).text} ${d.zone} time, at ${placeName(c.place)}. An authorised officer is checking their diary.` }); }
          const k2 = `${k1}:end`;
          if (c.end && !seen.has(k2)) { seen.add(k2); fresh.push({ key: k2, id: d.id, tone: 'done', title: 'Compliance check ended', text: `${d.name}'s phone left the Compliance View at ${wall(d.zone, c.end).text} ${d.zone} time, after ${hm(Math.max(1, Math.round((c.end - c.t) / 60000)))}.` }); }
        });
        (d.prestarts || []).forEach((p) => {
          const k = `ps:${d.id}:${p.id}`;
          if (seen.has(k)) return;
          seen.add(k);
          const found = (d.defects || []).filter((x) => x.prestart === p.id);
          const unsafe = found.filter((x) => x.severity === 'unsafe');
          if (primed && unsafe.length) dfWaiting.set(k, { since: nowMs(), defectId: unsafe[0].id, name: d.name, phone: d.phone, zone: d.zone, x: unsafe[0] });
          fresh.push({ key: k, id: d.id, tone: unsafe.length ? 'bad' : found.length ? 'defect' : 'done',
            title: `Pre-start check: ${p.rego}`,
            text: p.method === 'other' ? `${d.name} says they did the pre-start check another way${p.always ? ' (the app has stopped asking)' : ''}, at ${wall(d.zone, p.t).text}.`
              : `${d.name} did the pre-start check at ${wall(d.zone, p.t).text}, near ${placeName(p.place)}: ${found.length ? `${found.length} defect${found.length === 1 ? '' : 's'}${unsafe.length ? `, ${unsafe.length} unsafe` : ''} (${found.map((x) => x.part.split(': ').pop()).join(', ')})` : 'all OK'}.` });
          found.forEach((x) => seen.add(`df:${d.id}:${x.id}`));
        });
        (d.defects || []).forEach((x) => {
          const k = `df:${d.id}:${x.id}`;
          if (!seen.has(k) && primed && x.severity === 'unsafe' && x.status !== 'fixed') dfWaiting.set(k, { since: nowMs(), defectId: x.id, name: d.name, phone: d.phone, zone: d.zone, x });
          if (!seen.has(k)) { seen.add(k); fresh.push({ key: k, id: d.id, tone: x.severity === 'unsafe' ? 'bad' : 'defect', title: `Vehicle defect: ${x.rego}`, text: `${d.name} reported ${x.part.toLowerCase()} (${DEFECT_LEVELS[x.severity].split(':')[0].toLowerCase()}) at ${wall(d.zone, x.t).text}, near ${placeName(x.place)}: "${x.text}"` }); }
        });
      });
      if (!primed) { primed = true; return; }
      if (!fresh.length) return;
      notices.push(...fresh);
      beep(fresh.some((n) => n.tone === 'bad'));
      showNotices();
    }
    function showNotices() {
      if (!notices.length) { if (noticeEl) noticeEl.remove(); noticeEl = null; return; }
      if (!noticeEl) {
        noticeEl = document.createElement('div');
        noticeEl.className = `mgr-notices${opts.host ? ' in-host' : ''}`;
        noticeEl.setAttribute('role', 'alert');
        (opts.host || document.body).append(noticeEl);
      }
      const escLine = (n) => {
        const w = dfWaiting.get(n.key);
        if (!w) return '';
        if (w.texted) return `<p class="esc sent">Not acknowledged: texted ${esc(settings.supName)} at ${esc(wall(w.zone, w.texted).text)}.</p>`;
        const sec = Math.max(0, Math.ceil((w.since + settings.delay * 60000 - nowMs()) / 1000));
        return `<p class="esc">If this isn't acknowledged, ${esc(settings.supName)} gets a text in ${sec >= 60 ? `${Math.ceil(sec / 60)} min` : `${sec} s`}.</p>`;
      };
      noticeEl.innerHTML = notices.slice(-4).reverse().map((n) => `<div class="notice n-${n.tone}"><h3>${esc(n.title)}</h3><p>${esc(n.text)}</p>${escLine(n)}
        <div class="notice-btns"><button type="button" class="ghost" data-n-open="${esc(n.key)}">Open driver</button><button type="button" class="primary" data-n-ok="${esc(n.key)}">OK</button></div></div>`).join('')
        + (notices.length > 4 ? `<p class="notice-more">${notices.length - 4} more</p>` : '');
      // OK or Open driver acknowledges it, so no text goes to the supervisor.
      const drop = (key) => { dfWaiting.delete(key); const i = notices.findIndex((n) => n.key === key); if (i >= 0) notices.splice(i, 1); showNotices(); };
      noticeEl.querySelectorAll('[data-n-ok]').forEach((b) => b.addEventListener('click', () => drop(b.dataset.nOk)));
      noticeEl.querySelectorAll('[data-n-open]').forEach((b) => b.addEventListener('click', () => {
        const n = notices.find((x) => x.key === b.dataset.nOpen);
        drop(b.dataset.nOpen);
        if (!n) return;
        selected = n.id; view = TODAY; page = /^(df|ps):/.test(n.key) ? 'defects' : 'drivers'; root.dataset.detail = 'on'; rkOpen = '';
        render();
      }));
    }

    const HIST = `${KEY}-historic`;
    function loadHist() {
      try { return JSON.parse(localStorage.getItem(HIST) || '{}') || {}; } catch (e) { return {}; }
    }
    function saveHist(h) {
      try { localStorage.setItem(HIST, JSON.stringify(h)); } catch (e) { /* kept for this visit */ }
    }

    function drivers(now) {
      const me = loadMe();
      const hist = loadHist();
      const fixes = loadFixes();
      const list = linkPartner(opts.live ? [] : sampleDrivers(now), me)
        .map((d) => (hist[d.id] ? { ...d, events: d.events.concat(hist[d.id]).sort((x, y) => x.t - y.t) } : d))
        .map((d) => (d.defects ? { ...d, defects: d.defects.map((x) => (fixes[x.id] ? { ...x, ...fixes[x.id], notes: (x.notes || []).concat(fixes[x.id].notes || []) } : x)) } : d));
      if (me) {
        // The manager sees only what the phone has sent. With no signal, newer entries wait on the
        // phone until it reconnects (EWD Standards s 19(3)).
        const s = me.sync || {};
        const sent = (t) => !s.offline || t <= (s.lastSent || 0);
        const got = me.events.filter((e) => sent(e.created || e.t));
        const checks = (me.cvChecks || []).filter((c) => sent(c.t)).map((c) => (c.end && !sent(c.end) ? { ...c, end: undefined } : c));
        list.unshift({ ...me, events: got, cvChecks: checks, defects: (me.defects || []).filter((x) => sent(x.t)), prestarts: (me.prestarts || []).filter((x) => sent(x.t)), held: me.events.length - got.length, device: true });
      }
      return list;
    }

    // A form being filled in isn't redrawn by the regular refresh.
    let rkOpen = ''; // '' | 'hist' | 'note'
    const busy = () => !!rkOpen || settingsOpen;
    const ago = (t) => {
      const m = Math.max(0, Math.round((nowMs() - t) / 60000));
      return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${hm(m)} ago` : `${Math.floor(m / 1440)} days ago`;
    };
    const hasAppEntry = (d, from, to) => d.events.some((e) => (e.origin || 'EWD') === 'EWD' && e.t >= from && e.t < to);

    function download(name, bytes, type) {
      const url = URL.createObjectURL(new Blob([bytes], { type }));
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    // The record as a CSV file, for an authorised officer (EWD Standards s 36): every entry and
    // annotation, with the same fields as the Compliance View's table.
    function recordCsv(d) {
      const q = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
      const hist = optionHistory(d);
      const optAt = (t) => hist.filter((h) => h.t <= t).pop() || hist[0];
      const rows = [['Unique driver identifier', 'Driver name', 'Licence', 'Activity', 'Time', 'Location', 'Latitude', 'Longitude', 'Odometer (km)', 'Vehicle registration', 'Co-driver', 'Work and rest option', 'Origin', 'Comments', 'Entry timestamp']];
      const lic = d.licence ? `${d.licence.no} (${d.licence.state})` : '';
      d.events.forEach((e) => rows.push([udi(d), d.name, lic, e.type === 'W' ? 'Work' : 'Rest', iso(d.zone, e.t), entryLoc(e),
        e.place && e.place[2] != null ? e.place[2].toFixed(6) : '', e.place && e.place[3] != null ? e.place[3].toFixed(6) : '',
        e.odo != null ? e.odo : '', e.rego || '', e.co || '', optionText(d, optAt(e.t).ruleset), e.origin || 'EWD', entryNotes(e).filter((n) => !/^(Historic|External):/.test(n)).join('; '), iso(d.zone, e.created || e.t)]));
      (window.FleetCV ? window.FleetCV.annotationsFor(d) : []).forEach((n) => rows.push([udi(d), d.name, lic, 'Authorised officer annotation', iso(d.zone, n.flag), n.location || '', '', '', '', '', '', '', 'EWD', `Intercepted ${iso(d.zone, n.intercept)}: ${n.text || ''}`, iso(d.zone, n.created)]));
      return `${rows.map((r) => r.map(q).join(',')).join('\r\n')}\r\n`;
    }

    // What the record keeper sees and does with a driver's record: their details, when the phone
    // last sent data, faults, exports for an authorised officer, entries from a written work diary,
    // and a note to the driver about an error (the record keeper can't change the driver's entries).
    let rkFor = '';
    function recordKeeping(x) {
      const d = x.d;
      // A form closes when another driver or day is shown.
      if (rkFor !== `${d.id}:${view}`) { rkFor = `${d.id}:${view}`; rkOpen = ''; }
      const s = d.sync || {};
      const dayFrom = epochAt(d.zone, x.day0 + view, 0);
      const dayTo = epochAt(d.zone, x.day0 + view + 1, 0);
      const lastApp = d.events.filter((e) => (e.origin || 'EWD') === 'EWD').pop();
      const canHist = view < TODAY && !hasAppEntry(d, dayFrom, dayTo) && (!lastApp || dayTo <= lastApp.t);
      const row = (k, v) => (v ? `<dt>${esc(k)}</dt><dd>${v}</dd>` : '');
      const faults = (d.faults || []).slice().reverse();
      const notes = (d.mgrNotes || []).slice().reverse();
      return `<section class="rk" aria-label="Record keeping">
        <h3>Record keeping</h3>
        <dl class="rk-dl">
          ${row('Licence', d.licence ? `${esc(d.licence.no)} (${esc(d.licence.state)})` : '')}
          ${row('Unique driver identifier', esc(udi(d)))}
          ${row('Base and time zone', `${esc(d.base || '')} · ${esc(d.zone)} time`)}
          ${row('Record location', esc(d.recordLocation || ''))}
          ${row('Work and rest option', esc(optionText(d)))}
          ${row('Last data received', s.lastSent ? `${esc(when(d.zone, s.lastSent))} (${esc(ago(s.lastSent))})${d.held ? ` · <b class="warn">The phone has no signal: ${d.held} newer entr${d.held === 1 ? 'y is' : 'ies are'} waiting on it</b>` : ''}` : 'Nothing yet')}
          ${row('Confirmed by the driver up to', d.confirmedTo ? esc(when(d.zone, d.confirmedTo)) : 'Not confirmed yet')}
        </dl>
        ${faults.length ? `<div class="rk-faults"><h4>Faults reported by the app or the driver</h4><ul>${faults.map((f) => `<li><small>${esc(when(d.zone, f.t))}${f.reported ? ' · reported by the driver' : ' · found by the app'}</small> ${esc(f.text)}</li>`).join('')}</ul>
          <p class="sub">If the phone has malfunctioned, or been lost or stolen, the driver tells you within 2 business days, and you tell the NHVR within 2 business days. Meanwhile the driver keeps supplementary records or a written work diary.</p></div>` : ''}
        ${(d.cvChecks || []).length ? `<div class="rk-checks"><h4>Compliance checks</h4><ul>${(d.cvChecks || []).slice().reverse().map((c) => `<li><b>${esc(when(d.zone, c.t))}</b> at ${esc(placeName(c.place))}${c.place && c.place[2] != null ? ` <small>(${c.place[2].toFixed(5)}, ${c.place[3].toFixed(5)})</small>` : ''} · ${c.end ? `ended ${esc(wall(d.zone, c.end).text)}, ${esc(hm(Math.max(1, Math.round((c.end - c.t) / 60000))))}` : '<span class="chk">in the Compliance View now</span>'}</li>`).join('')}</ul></div>` : ''}
        ${(d.prestarts || []).length ? `<div class="rk-checks"><h4>Pre-start checks</h4><ul>${(d.prestarts || []).slice().reverse().slice(0, 10).map((p) => `<li><b>${esc(when(d.zone, p.t))}</b> · ${esc(p.rego)} · ${p.method === 'other' ? `done another way${p.always ? ' (the app has stopped asking)' : ''}` : `${p.items} items, ${(p.defects || []).length ? `${p.defects.length} defect${p.defects.length === 1 ? '' : 's'}` : 'all OK'}`}${p.place && p.place[0] ? ` · ${esc(placeName(p.place))}` : ''}</li>`).join('')}</ul></div>` : ''}
        ${(d.defects || []).length ? `<div class="rk-defects"><h4>Vehicle defects reported</h4><ul class="df-rows">${(d.defects || []).slice().reverse().map((x) => defectRow(d, x)).join('')}</ul></div>` : ''}
        <div class="rk-btns">
          <button type="button" class="ghost" id="rk-pdf">Report for an authorised officer (PDF)</button>
          <button type="button" class="ghost" id="rk-csv">Entries and annotations (CSV)</button>
        </div>
        <p class="sub">Exports cover the last 28 days held in this mock-up. A real build keeps each driver's record on the server for 3 years and exports any part of it.</p>
        ${canHist ? (rkOpen === 'hist' ? `<form class="rk-form" id="rk-hist">
            <h4>Add an entry from a written work diary · ${esc(dayName(x.day0 + view))}</h4>
            <p class="sub">For days the driver used a written work diary. It shows as "Historic" everywhere. You can't make or change other entries.</p>
            <div class="rk-grid">
              <label>Change<select id="h-type"><option value="W">Start work</option><option value="R">Start rest</option></select></label>
              <label>Time (${esc(d.zone)})<input id="h-time" type="time" required></label>
              <label>Location<input id="h-loc" required maxlength="60"></label>
              <label>Odometer (km)<input id="h-odo" type="number" min="0" step="1" inputmode="numeric"></label>
              <label>Vehicle<input id="h-rego" maxlength="10" value="${esc(d.rego || '')}"></label>
              <label>Written diary page<input id="h-ref" maxlength="40" placeholder="e.g. book 12, page 34"></label>
            </div>
            <p class="form-msg" role="alert"></p>
            <div class="rk-btns"><button type="submit" class="primary">Add entry</button><button type="button" class="ghost" id="rk-cancel">Done</button></div>
          </form>` : '<button type="button" class="link" id="rk-hist-open">Add entries from a written work diary for this day</button>') : ''}
        ${d.device ? (rkOpen === 'note' ? `<form class="rk-form" id="rk-note">
            <h4>Tell ${esc(firstName(d))} about an error in their record</h4>
            <label>Message<textarea id="rk-note-text" required maxlength="300" rows="3" placeholder="e.g. Your rest at 14:05 Tuesday looks like it should be work. Please correct it with a comment."></textarea></label>
            <div class="rk-btns"><button type="submit" class="primary">Send</button><button type="button" class="ghost" id="rk-cancel">Cancel</button></div>
          </form>` : `<button type="button" class="link" id="rk-note-open">Tell ${esc(firstName(d))} about an error in their record</button>`) : ''}
        ${notes.length ? `<ul class="rk-notes">${notes.map((n) => `<li><small>${esc(when(d.zone, n.t))} · ${n.seen ? `seen ${esc(when(d.zone, n.seen))}` : 'not seen yet'}</small> ${esc(n.text)}</li>`).join('')}</ul>` : ''}
      </section>`;
    }

    function bindRecordKeeping(x) {
      const d = x.d;
      const on = (sel, fn, ev = 'click') => { const el = root.querySelector(sel); if (el) el.addEventListener(ev, fn); };
      on('#rk-pdf', () => {
        const made = window.FleetCV.makeReport(d, x, { title: 'Electronic Work Diary - Record Keeper Export', note: 'Exported by the record keeper for an authorised officer.' });
        download(made.file.replace(/\.zip$/, '.pdf'), made.pdf, 'application/pdf');
      });
      on('#rk-csv', () => {
        const stamp = iso(d.zone, nowMs()).slice(0, 16).replace(/[-:T]/g, '');
        download(`${(udi(d) || d.id).replace(/[^A-Za-z0-9-]/g, '')}-${stamp}.csv`, recordCsv(d), 'text/csv');
      });
      on('#rk-hist-open', () => { rkOpen = 'hist'; render(); });
      on('#rk-note-open', () => { rkOpen = 'note'; render(); });
      on('#rk-cancel', () => { rkOpen = ''; render(); });
      on('#rk-note', (e) => {
        e.preventDefault();
        const text = root.querySelector('#rk-note-text').value.trim();
        const me = loadMe();
        if (!text || !me) return;
        me.mgrNotes = [...(me.mgrNotes || []), { t: nowMs(), text, from: 'Your record keeper' }];
        rkOpen = '';
        saveMe(me, { touch: false });
      }, 'submit');
      on('#rk-hist', (e) => {
        e.preventDefault();
        const f = e.target;
        const msg = (t) => { f.querySelector('.form-msg').textContent = t; };
        const [hh, mm] = root.querySelector('#h-time').value.split(':').map(Number);
        const t = epochAt(d.zone, x.day0 + view, hh * 60 + mm);
        if (d.events.some((v) => Math.abs(v.t - t) < 60000)) return msg('There is already an entry at that time.');
        const odoV = root.querySelector('#h-odo').value;
        const ref = root.querySelector('#h-ref').value.trim();
        const ev = { id: newId(), t, type: root.querySelector('#h-type').value, place: null, loc: root.querySelector('#h-loc').value.trim(),
          odo: odoV === '' ? null : Math.round(+odoV), rego: root.querySelector('#h-rego').value.trim().toUpperCase(),
          created: nowMs(), origin: 'Historic', comment: ref ? `Written work diary ${ref}` : '' };
        if (d.device) {
          const me = loadMe();
          me.events = [...me.events, ev].sort((p, q) => p.t - q.t);
          saveMe(me);
        } else {
          const h = loadHist();
          h[d.id] = [...(h[d.id] || []), ev];
          saveHist(h);
        }
        render();
        const again = root.querySelector('#h-time');
        if (again) again.focus();
      }, 'submit');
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
      const rangeName = { 1: 'today', 7: 'in the last 7 days', 29: 'in the last 28 days and today' }[brRange];
      return `<section class="mgr-page">
        <header class="page-head"><div><h2>Breaches</h2><p class="sub">All drivers, ${rangeName}. Times are in each driver's base time zone.</p></div>
          <div class="seg" role="group" aria-label="Period">${[[1, 'Today'], [7, '7 days'], [29, '28 days']].map(([v, t]) => `<button type="button" data-range="${v}" aria-pressed="${brRange === v}">${t}</button>`).join('')}</div></header>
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

    // Vehicle defects reported by drivers, open first, newest first. The record keeper marks each one
    // fixed, with a note, and the driver sees that on their phone.
    let fixing = '';
    let noting = '';
    function defectRow(d, x) {
      return `<li class="df-row df-${x.severity}${x.status === 'fixed' ? ' df-fixed' : ''}">
        <div class="df-main"><b>${esc(x.rego)} · ${esc(x.part)}</b> <span class="df-tag df-${x.severity}">${esc(DEFECT_LEVELS[x.severity].split(':')[0])}</span>
          <p>${esc(x.text)}</p>
          <small>${esc(when(d.zone, x.t))} ${esc(d.zone)} time · ${esc(placeName(x.place))}${x.odo != null ? ` · ${Number(x.odo).toLocaleString('en-AU')} km` : ''} · reported by <button type="button" class="link" data-open="${esc(d.id)}">${esc(d.name)}</button></small>
          ${photoStrip(x.photos)}
          ${defectNotes(d.zone, x)}
          ${x.status === 'fixed' ? `<small class="df-done">Fixed ${esc(when(d.zone, x.fixedAt))}${x.fixNote ? `: ${esc(x.fixNote)}` : ''}</small>` : ''}
          ${noting === x.id ? `<form class="df-fix" data-note-form="${esc(x.id)}" data-driver="${esc(d.id)}"><label>Note${d.device ? ' <small>the driver sees it</small>' : ''}<input class="df-note-text" required maxlength="200"></label><div class="rk-btns"><button type="submit" class="primary">Add note</button><button type="button" class="ghost" data-fix-cancel>Cancel</button></div></form>` : `<button type="button" class="link" data-note-open="${esc(x.id)}">Add a note</button>`}</div>
        ${x.status === 'fixed' ? '' : fixing === x.id ? `<form class="df-fix" data-fix-form="${esc(x.id)}" data-driver="${esc(d.id)}"><label>What was done<input class="df-note" required maxlength="120"></label><div class="rk-btns"><button type="submit" class="primary">Mark fixed</button><button type="button" class="ghost" data-fix-cancel>Cancel</button></div></form>` : `<button type="button" class="ghost" data-fix-open="${esc(x.id)}">Mark fixed</button>`}
      </li>`;
    }
    function defectsPage(list) {
      const all = [];
      list.forEach(({ d }) => (d.defects || []).forEach((x) => all.push({ d, x })));
      const open = all.filter((r) => r.x.status !== 'fixed').sort((p, q) => q.x.t - p.x.t);
      const done = all.filter((r) => r.x.status === 'fixed').sort((p, q) => q.x.t - p.x.t);
      return `<section class="mgr-page">
        <header class="page-head"><div><h2>Vehicle defects</h2><p class="sub">Reported by drivers from the app. ${open.length ? `${open.length} open.` : 'None open.'} Defects aren't part of the work diary, so they don't show in the Compliance View.</p></div></header>
        <h3>Pre-start checks in the last ${PRESTART_HOURS} hours</h3>
        <ul class="ps-sum">${list.map(({ d }) => {
          const p = (d.prestarts || []).filter((v) => nowMs() - v.t < PRESTART_HOURS * 3600000).pop();
          const n = p && p.defects ? p.defects.length : 0;
          return `<li class="${!p ? 'ps-none' : n ? 'ps-found' : 'ps-fine'}"><button type="button" class="link" data-open="${esc(d.id)}">${esc(d.name)}</button> <small>${esc(d.rego)}</small>
            <span>${!p ? 'No pre-start check' : p.method === 'other' ? `Done another way${p.always ? ' (always)' : ''} · ${esc(wall(d.zone, p.t).text)}` : `${esc(wall(d.zone, p.t).text)} · ${n ? `${n} defect${n === 1 ? '' : 's'}` : 'all OK'}`}</span></li>`;
        }).join('')}</ul>
        <h3>Open defects</h3>
        ${open.length ? `<ul class="df-rows">${open.map((r) => defectRow(r.d, r.x)).join('')}</ul>` : '<p class="empty">No open defects.</p>'}
        ${done.length ? `<h3>Fixed</h3><ul class="df-rows">${done.map((r) => defectRow(r.d, r.x)).join('')}</ul>` : ''}
      </section>`;
    }
    function bindDefects(list) {
      root.querySelectorAll('[data-fix-open]').forEach((b) => b.addEventListener('click', () => { fixing = b.dataset.fixOpen; noting = ''; rkOpen = 'fix'; render(); const i = root.querySelector('.df-note'); if (i) i.focus(); }));
      root.querySelectorAll('[data-fix-cancel]').forEach((b) => b.addEventListener('click', () => { fixing = ''; noting = ''; rkOpen = ''; render(); }));
      root.querySelectorAll('[data-note-open]').forEach((b) => b.addEventListener('click', () => { noting = b.dataset.noteOpen; fixing = ''; rkOpen = 'note-df'; render(); const i = root.querySelector('.df-note-text'); if (i) i.focus(); }));
      root.querySelectorAll('[data-note-form]').forEach((f) => f.addEventListener('submit', (e) => {
        e.preventDefault();
        const x = list.find((r) => r.d.id === f.dataset.driver);
        const text = f.querySelector('.df-note-text').value.trim();
        noting = '';
        rkOpen = '';
        if (x && text) addNote(x.d, f.dataset.noteForm, text);
      }));
      // A photo opens full size; a click closes it.
      root.querySelectorAll('.df-row img[data-photo]').forEach((img) => img.addEventListener('click', () => {
        const v = document.createElement('div');
        v.className = `photo-view${opts.host ? ' in-host' : ''}`;
        v.innerHTML = `<img src="${img.src}" alt="${esc(img.alt)}"><p>Click to close</p>`;
        v.addEventListener('click', () => v.remove());
        (opts.host || document.body).append(v);
      }));
      root.querySelectorAll('[data-fix-form]').forEach((f) => f.addEventListener('submit', (e) => {
        e.preventDefault();
        const x = list.find((r) => r.d.id === f.dataset.driver);
        const note = f.querySelector('.df-note').value.trim();
        fixing = '';
        rkOpen = '';
        if (x) markFixed(x.d, f.dataset.fixForm, note);
      }));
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
      findNotices(list);
      if (!selected || !list.some((x) => x.d.id === selected)) selected = list[0].d.id;
      const cur = list.find((x) => x.d.id === selected);
      const a = cur.a;
      const items = list.map(({ d, a: x }) => {
        const n = breachesOn(x, TODAY).length;
        return `<li><button type="button" class="drv-item${d.id === selected ? ' sel' : ''}" data-id="${esc(d.id)}">
          <span class="dot s-${x.state}"></span>
          <span class="who"><b>${esc(d.name)}</b>${d.device ? ' <em>this device</em>' : ''}<small>${esc(d.rego)} · ${esc(x.pos[0])} ${esc(x.pos[1])}</small></span>
          <span class="what"><small>${esc(stateText(x).split(' since')[0])}</small>${(d.cvChecks || []).some((c) => !c.end) ? '<span class="chk">Compliance check now</span>' : ''}${(d.defects || []).some((v) => v.status !== 'fixed' && v.severity === 'unsafe') ? '<span class="bad">Unsafe defect</span>' : ''}${n ? `<span class="bad">${n} breach${n === 1 ? '' : 'es'}</span>` : ''}${(() => {
            const left = minsLeft({ d, a: x });
            return left != null && left > 0 && left <= 30 ? `<span class="due${left <= 15 ? ' red' : ''}">Rest in ${Math.ceil(left)}m</span>` : '';
          })()}</span>
        </button></li>`;
      }).join('');
      const brWeek = list.reduce((n, { a: x }) => n + x.result.breaches.filter((b) => Math.floor((b.slots.length ? Math.min(...b.slots) : b.start) / SPD) > TODAY - 7).length, 0);
      const soonN = list.reduce((n, { a: x }) => n + limitsAhead(x).filter((l) => isComingUp(x, l)).length, 0);
      const openDf = list.reduce((n, { d }) => n + (d.defects || []).filter((v) => v.status !== 'fixed').length, 0);
      const tabs = `<nav class="mgr-tabs" aria-label="Manager pages">${[['drivers', 'Drivers', ''], ['breaches', 'Breaches', brWeek ? `<span class="tab-n">${brWeek}</span>` : ''], ['soon', 'Coming up', soonN ? `<span class="tab-n warn">${soonN}</span>` : ''], ['defects', 'Defects', openDf ? `<span class="tab-n warn">${openDf}</span>` : '']].map(([k, t, n]) => `<button type="button" data-page="${k}"${page === k ? ' aria-current="page"' : ''}>${t}${n}</button>`).join('')}</nav>`;
      if (page !== 'drivers') {
        root.innerHTML = `<div class="mgr-wrap">${tabs}${page === 'breaches' ? breachesPage(list) : page === 'defects' ? defectsPage(list) : soonPage(list)}</div>`;
        bindCommon(list);
        bindDefects(list);
        root.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => { brRange = +b.dataset.range; render(); }));
        checkAlarms();
        return;
      }
      root.innerHTML = `<div class="mgr-wrap">${tabs}<div class="mgr${root.dataset.detail === 'on' ? ' show-detail' : ''}">
        <aside class="mgr-list"><h1>Drivers</h1><p class="sub">${list.length} using the app · updates live</p><ul>${items}</ul>
          <div class="esc-box">
            <div class="esc-head"><h3>If a rest warning or unsafe defect isn't acknowledged</h3><button type="button" class="link" id="m-esc-edit">${settingsOpen ? 'Close' : 'Change'}</button></div>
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
            <div class="mgr-head-side"><p class="status s-${a.state}">${esc(stateText(a))}</p>
              ${window.FleetCV ? `<button type="button" class="ghost cv-open" id="m-cv" title="What an NHVR authorised officer sees">${window.EWDKit.ICONS.compliance} Compliance View</button>` : ''}</div></header>
          ${zoneNote(a) ? `<p class="zone">${zoneNote(a)}</p>` : ''}
          ${rings(a)}
          ${map(a, mapWidth())}
          <div class="day-nav"><button type="button" class="icon" id="m-prev" ${view <= 0 ? 'disabled' : ''} aria-label="Day before">‹</button>
            <h3>${view === TODAY ? 'Today' : esc(dayName(a.day0 + view))} · ${esc(a.d.zone)} time</h3>
            <button type="button" class="icon" id="m-next" ${view >= TODAY ? 'disabled' : ''} aria-label="Day after">›</button></div>
          ${window.FleetCV ? `<div class="mgr-sheet">${window.FleetCV.sheetHtml(a.d, a, view)}</div>` : sheet(a, view)}
          ${breachesOn(a, view).length ? `<ul class="breaches">${breachesOn(a, view).map((b) => `<li>${esc(b.message)}</li>`).join('')}</ul>` : ''}
          ${changes(a, view)}
          ${recordKeeping(a)}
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
      bindRecordKeeping(a);
      bindDefects(list);
      const cvBtn = root.querySelector('#m-cv');
      if (cvBtn) cvBtn.addEventListener('click', () => {
        const id = a.d.id;
        const now = () => drivers(nowMs());
        const partner = a.d.coDriver && coConfirmed(a.d) ? now().find((x) => x.id === a.d.coDriver.id) : null;
        window.FleetCV.open({
          host: opts.host || document.body, inHost: !!opts.host, office: true,
          record: () => now().find((x) => x.id === id) || a.d, co: partner || null, onExit: () => render(),
        });
      });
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
    // Redraw when the record changes, unless a form is being filled in; then once it's closed.
    let stale = false;
    const refresh = () => { if (busy()) stale = true; else { stale = false; render(); } };
    window.addEventListener('fleet-change', () => { if (rkOpen === 'note') rkOpen = ''; refresh(); });
    window.addEventListener('storage', (e) => { if (e.key === STORE) refresh(); });
    let resizing = 0;
    window.addEventListener('resize', () => { clearTimeout(resizing); resizing = setTimeout(refresh, 200); });
    setInterval(refresh, 30000);
    setInterval(() => { if (stale && !busy()) refresh(); }, 1000);
    setInterval(checkAlarms, 5000);
    // Keep the countdown to the supervisor's text current while the alarm shows.
    setInterval(() => { if (alarmEl) fillAlarm(); if (noticeEl && [...dfWaiting.values()].some((w) => !w.texted)) showNotices(); }, 1000);
  }

  window.Fleet = {
    mountDriver, mountManager, analyse, sampleDrivers,
    // For the Compliance View and report (compliance.js).
    lib: {
      esc, wall, epochAt, iso, when, dayName, dayDate, hm, analyse, RULESETS, SPD, TODAY, SLOT_MIN, ZONES,
      optionKind, optionText, optionHistory, udi, entryLoc, entryNotes, hasComment, shownToOfficer,
      loadMe, saveMe, nowMs, pinHash,
    },
  };
})();
