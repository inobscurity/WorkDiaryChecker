(function () {
  'use strict';

  const { RULESETS, SLOTS_PER_DAY, SLOT_MINUTES, H, check, plan, earliestStart, nextRests, priorKey, describeRule, formatDuration, formatPeriod } = window.EWD;

  // ---- Alternative Compliance Hours (ACH) ---------------------------------------------------
  //
  // From 1 August 2026 new accreditations use Alternative Compliance Hours: the work and rest
  // limits are on each operator's ACA-Fatigue certificate (its "table of hours"). The driver types
  // them into the table under "Your accreditation hours" and picks "ACH — your accreditation
  // hours". The boxes start with BFM's hours, as the NHVR's templated tables are based on BFM.
  // Risk categories, including the escalated thresholds, come from Schedule 2 of the regulation,
  // as they do for BFM. Kept here rather than in rules.js, which is shared with Mercury.
  const ACH_ID = 'ach-solo';
  const ACH2_ID = 'ach-two-up';
  const ACH_DEFAULTS = {
    s1p: 6.25, s1w: 6, s2p: 9, s2w: 8.5, s3p: 12, s3w: 11,
    d1w: 14, d1r: 7,
    w7ln: 36, w7w: '',
    d14w: 144, d14r24: 2, d14n: 4, d14c: true,
    b84: 84,
    // Two-up table, starting with BFM's two-up hours.
    t24w: 14, t82p: 82, t82r: 10, t7w: 70, t7r24: 1, t7b: 24, t14w: 140, t14n: 4, t14c: false,
    // Whether the table is ACH (accreditation from 1 August 2026) or AFM (an accreditation granted
    // before then, which stays in force until it expires: 2025 Amendment Act, s 761).
    kind: 'ach',
  };
  // Allowed range for each box, in hours (or a count). Blank means no limit for that row.
  const ACH_LIMITS = {
    s1p: [0.25, 24], s1w: [0.25, 24], s2p: [0.25, 24], s2w: [0.25, 24], s3p: [0.25, 24], s3w: [0.25, 24],
    d1w: [0.25, 24], d1r: [0.25, 24], w7ln: [0, 168], w7w: [0.25, 168],
    d14w: [0.25, 336], d14r24: [0, 4], d14n: [0, 14], b84: [0.25, 336],
    t24w: [0.25, 24], t82p: [1, 168], t82r: [0.25, 72], t7w: [0.25, 168], t7r24: [0, 2], t7b: [0, 168],
    t14w: [0.25, 336], t14n: [0, 14],
  };
  const ACH_COUNTS = new Set(['d14r24', 'd14n', 't7r24', 't14n']);
  const ACH_RISK_DAY = [H(0.75), H(1.25), H(1.5)];
  const ACH_RISK_WEEKS = [H(1.5), H(2.5), H(3)];
  const DAY_SLOTS = (n) => n * SLOTS_PER_DAY;

  // Cleans a saved or imported table: numbers in range, on quarter hours (whole numbers for
  // counts), or blank. Anything else falls back to the starting value.
  function cleanAch(raw) {
    const out = { ...ACH_DEFAULTS };
    if (!raw || typeof raw !== 'object') return out;
    for (const [key, [lo, hi]] of Object.entries(ACH_LIMITS)) {
      const v = raw[key];
      if (v === '' || v === null) { out[key] = ''; continue; }
      const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,3}(\.\d{1,2})?$/.test(v.trim()) ? Number(v) : NaN;
      const count = ACH_COUNTS.has(key);
      if (Number.isFinite(n) && n >= lo && n <= hi && (count ? Number.isInteger(n) : Number.isInteger(n * 4))) out[key] = n;
    }
    out.d14c = raw.d14c !== false;
    out.t14c = raw.t14c === true;
    out.kind = raw.kind === 'afm' ? 'afm' : 'ach';
    return out;
  }

  function achRules(a) {
    const rules = [];
    const minutesText = (m) => (m === 15 ? '15 continuous minutes rest' : `${m} minutes rest in blocks of 15 continuous minutes`);
    for (const [p, w, n] of [['s1p', 's1w', 1], ['s2p', 's2w', 2], ['s3p', 's3w', 3]]) {
      if (a[p] === '' || a[w] === '' || a[w] >= a[p]) continue;
      rules.push({ id: `ach-short${n}`, period: H(a[p]), relevantRest: 1, maxWork: H(a[w]), workRisk: ACH_RISK_DAY,
        restText: minutesText(Math.round((a[p] - a[w]) * 60)) });
    }
    if (a.d1w !== '' || a.d1r !== '') {
      const r = { id: 'ach-24h', period: H(24), relevantRest: a.d1r !== '' ? H(a.d1r) : 1, workRisk: ACH_RISK_DAY,
        escalated: { maxWork: H(15.5), restLength: H(7) }, restText: 'No limit has been set' };
      if (a.d1w !== '') r.maxWork = H(a.d1w);
      if (a.d1r !== '') {
        r.restBlocks = { length: H(a.d1r), count: 1 };
        r.restText = `${a.d1r} continuous hours stationary rest`;
      }
      rules.push(r);
    }
    if (a.w7ln !== '' || a.w7w !== '') {
      const r = { id: 'ach-7d', period: DAY_SLOTS(7), relevantRest: H(24), workRisk: ACH_RISK_WEEKS, restText: 'No limit has been set' };
      const parts = [];
      if (a.w7w !== '') { r.maxWork = H(a.w7w); parts.push(`Max ${a.w7w} hours work`); }
      if (a.w7ln !== '') { r.maxLongNight = H(a.w7ln); parts.push(`Max ${a.w7ln} hours long/night work`); }
      r.workText = parts.join(', ');
      rules.push(r);
    }
    {
      const r = { id: 'ach-14d', period: DAY_SLOTS(14), relevantRest: H(24), workRisk: ACH_RISK_WEEKS,
        escalated: { maxWork: H(154), nightRest30: true } };
      const rest = [];
      if (a.d14w !== '') r.maxWork = H(a.d14w);
      if (a.d14r24) {
        r.restBlocks = { length: H(24), count: a.d14r24 };
        rest.push(a.d14r24 === 1 ? '24 continuous hours stationary rest' : `${a.d14r24} blocks of 24 continuous hours stationary rest`);
      }
      if (a.d14n) {
        const consecutive = a.d14c && a.d14n >= 2;
        r.nightRests = { count: a.d14n, consecutive };
        rest.push(`${a.d14n} night rest break${a.d14n === 1 ? '' : 's'}${consecutive ? ', 2 of them on consecutive days' : ''}`);
      }
      if (!rest.length) r.relevantRest = H(24);
      r.restText = rest.length ? rest.join(', and ') : 'No limit has been set';
      if (r.maxWork == null) r.workText = 'Max 154 hours work (escalated risk threshold)';
      if (r.maxWork == null) r.maxWork = H(154);
      rules.push(r);
    }
    if (a.b84 !== '') {
      rules.push({ id: 'ach-between', label: 'Between 24-hour rest breaks', period: DAY_SLOTS(7), betweenRests: { rest: H(24), maxWork: H(a.b84) },
        workRisk: ACH_RISK_WEEKS, workText: `Max ${a.b84} hours work`, restText: '24 continuous hours stationary rest' });
    }
    rules.push({ id: 'ach-28d', period: DAY_SLOTS(28), relevantRest: H(24), maxWork: H(288), escalated: { maxWork: H(288) },
      workText: 'Max 288 hours work (escalated risk threshold)', restText: 'No limit has been set',
      riskNote: 'Any work over 288 hours is an escalated risk breach: up to 30m over is substantial, up to 1h over is severe, more is critical.' });
    return rules;
  }

  // The two-up table: the same shape as BFM two-up.
  function achRules2(a) {
    const rules = [];
    if (a.t24w !== '') {
      rules.push({ id: 'ach2-24h', period: H(24), relevantRest: 1, maxWork: H(a.t24w), workRisk: ACH_RISK_DAY,
        escalated: { maxWork: H(15.5) }, restText: 'No limit has been set' });
    }
    if (a.t82p !== '' && a.t82r !== '' && a.t82r < a.t82p) {
      rules.push({ id: 'ach2-long', period: H(a.t82p), relevantRest: H(a.t82r), restBlocks: { length: H(a.t82r), count: 1 },
        restText: `${a.t82r} continuous hours stationary rest` });
    }
    {
      const r = { id: 'ach2-7d', period: DAY_SLOTS(7), relevantRest: H(24), workRisk: ACH_RISK_WEEKS };
      const rest = [];
      if (a.t7w !== '') r.maxWork = H(a.t7w);
      if (a.t7r24) {
        r.restBlocks = { length: H(24), count: a.t7r24 };
        rest.push(a.t7r24 === 1 ? '24 continuous hours stationary rest' : `${a.t7r24} blocks of 24 continuous hours stationary rest`);
      }
      if (a.t7b) {
        r.restInBlocks = { block: H(7), total: H(a.t7b) };
        rest.push(`another ${a.t7b} hours stationary rest in blocks of at least 7 continuous hours`);
      }
      r.restText = rest.length ? rest.join(', and ') : 'No limit has been set';
      if (r.maxWork != null || rest.length) rules.push(r);
    }
    {
      const r = { id: 'ach2-14d', period: DAY_SLOTS(14), relevantNight: true, workRisk: ACH_RISK_WEEKS,
        escalated: { maxWork: H(154), nightRest30: true }, maxWork: a.t14w !== '' ? H(a.t14w) : H(154) };
      if (a.t14w === '') r.workText = 'Max 154 hours work (escalated risk threshold)';
      if (a.t14n) {
        const consecutive = a.t14c && a.t14n >= 2;
        r.nightRests = { count: a.t14n, consecutive };
        r.restText = `${a.t14n} night rest break${a.t14n === 1 ? '' : 's'}${consecutive ? ', 2 of them on consecutive days' : ''}`;
      } else {
        r.relevantNight = false;
        r.relevantRest = H(24);
        r.restText = 'No limit has been set';
      }
      rules.push(r);
    }
    rules.push({ id: 'ach2-28d', period: DAY_SLOTS(28), relevantRest: H(24), maxWork: H(288), escalated: { maxWork: H(288) },
      workText: 'Max 288 hours work (escalated risk threshold)', restText: 'No limit has been set',
      riskNote: 'Any work over 288 hours is an escalated risk breach: up to 30m over is substantial, up to 1h over is severe, more is critical.' });
    return rules;
  }

  RULESETS[ACH_ID] = {
    name: 'ACH — your accreditation hours (solo)',
    option: 'ach',
    source: 'the table of hours on your ACA-Fatigue certificate, as entered under "Your accreditation hours". Risk categories from the Heavy Vehicle (Fatigue Management) National Regulation, Schedule 2',
    alternative: true,
    rules: achRules(ACH_DEFAULTS),
  };
  RULESETS[ACH2_ID] = {
    name: 'ACH — your accreditation hours (two-up)',
    option: 'ach',
    source: '',
    alternative: true,
    twoUp: true,
    rules: achRules2(ACH_DEFAULTS),
  };
  function setAch(a) {
    const kind = a.kind === 'afm' ? 'AFM' : 'ACH';
    const where = a.kind === 'afm'
      ? 'the AFM hours on your accreditation certificate'
      : 'the table of hours on your ACA-Fatigue certificate';
    for (const [id, rules, suffix, table] of [[ACH_ID, achRules(a), ' (solo)', 'solo'], [ACH2_ID, achRules2(a), ' (two-up)', 'two-up']]) {
      const rs = RULESETS[id];
      rs.rules = rules;
      rs.option = a.kind === 'afm' ? 'afm' : 'ach';
      // The Personal Use Notice covers AFM (solo), not ACH.
      rs.personalUse = a.kind === 'afm' && id === ACH_ID;
      rs.name = `${kind} — your accreditation hours${suffix}`;
      rs.source = `${where}, as entered in the ${table} table under "Your accreditation hours". Risk categories from the Heavy Vehicle (Fatigue Management) National Regulation, Schedule 2`;
      // The work option lists show the name.
      document.querySelectorAll(`option[value="${id}"]`).forEach((o) => { o.textContent = rs.name; });
    }
  }

  // Up to 29 days are kept: an optional "day before" sheet (page 0), the three main daily
  // sheets (pages 1 to 3), and up to 25 extra sheets for the days after (pages 4 to 28), so up
  // to 28 sheets in all: the longest period the rules count. While
  // the day before is hidden it is all rest, which is how time before the sheets is counted.
  // Extra sheets that aren't in use are left out of the checks altogether.
  const MAIN_SHEETS = 3;
  const MAX_EXTRA = 25;
  const PAGES = 1 + MAIN_SHEETS + MAX_EXTRA;
  const FIRST = 1;
  const N = PAGES * SLOTS_PER_DAY;

  function extraSheets() {
    const n = Number(state.extraSheets);
    return Number.isInteger(n) && n >= 0 && n <= MAX_EXTRA ? n : 0;
  }

  // The daily sheets in use, by page: 1, 2, 3 and any extra ones.
  function sheetPages() {
    return Array.from({ length: MAIN_SHEETS + extraSheets() }, (_, k) => FIRST + k);
  }

  // The end of the record the checks use: the end of the last sheet in use.
  function recordEnd() {
    return (FIRST + MAIN_SHEETS + extraSheets()) * SLOTS_PER_DAY;
  }

  // The sheets as the checks see them: up to the end of the last sheet in use.
  function recordSlots() {
    return state.slots.slice(0, recordEnd());
  }
  // The earlier-work totals cover the days before the sheets. With the first 1, 2 or 3 sheets
  // on the page (the driver's choice, 1 by default) they make up the 7, 14 or 28 days. The day
  // before counts as the first sheet when it is shown.
  function priorSheets() {
    return 1;
  }

  // The page of the first sheet counted: the day before when shown, otherwise the first sheet.
  function firstCounted() {
    return state.showDayBefore ? 0 : FIRST;
  }

  function priorOpts() {
    return { priorStart: firstCounted() * SLOTS_PER_DAY, priorThrough: priorSheets() };
  }

  const SHEET_NAMES = ['the day before', 'the first sheet', 'the middle sheet', 'the last sheet'];

  // Where the periods end, e.g. "the middle sheet".
  function priorEndName() {
    return SHEET_NAMES[firstCounted() + priorSheets() - 1];
  }

  // The sheets counted, e.g. "the day before and the first sheet".
  function sheetsText() {
    const names = SHEET_NAMES.slice(firstCounted(), firstCounted() + priorSheets());
    return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  }
  // The test version keeps its own entries, so trying ideas can't change the live app's.
  const STORAGE_KEY = 'ewd-checker-test-v1';
  const HOUR_LABELS = ['Mid', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11',
    'Noon', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'];
  // The boxes on a diary daily sheet.
  const HOURS_OPTIONS = [['standard', 'Standard'], ['standard-bus', 'Standard Bus'], ['bfm', 'BFM'],
    ['afm', 'AFM'], ['ach', 'ACH'], ['exemption', 'Exemption hours (for this 24hr period only)']];
  const TWO_UP_OPTIONS = [['standard', 'Standard'], ['bfm', 'BFM'], ['afm', 'AFM'], ['ach', 'ACH'], ['exemption', 'Exemption hours']];
  const ZONES = ['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA'].map((z) => [z, z]);
  const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

  // What is kept for each daily sheet, besides the time.
  function blankPage() {
    return {
      rego: '', diaryNo: '', zone: '', checkTime: '', comments: '',
      twoUp: '', twoUpLicence: '', twoUpIssued: '', twoUpDiary: '', twoUpOption: '',
      // The work option for this sheet, or '' to carry on with the one before.
      option: '',
      // Personal use under the Personal Use Notice 2026: start and end, as HH:MM (24:00 allowed).
      personalFrom: '', personalTo: '',
    };
  }

  // The work option in force on a page: its own, or the one carried on from the sheet before,
  // starting from the work option at the top.
  function optionFor(p) {
    let id = state.ruleset;
    for (let k = 0; k <= p && k < state.pages.length; k++) {
      // A hidden day before plays no part.
      if (k < FIRST && !state.showDayBefore) continue;
      if (RULESETS[state.pages[k].option]) id = state.pages[k].option;
    }
    return id;
  }

  // Runs of sheets on the same work option, for the checks.
  function optionSegments() {
    const out = [];
    const pages = recordEnd() / SLOTS_PER_DAY;
    for (let p = 0; p < pages; p++) {
      // A hidden day before is all rest; it goes with the first sheet so it adds no change.
      const id = p < FIRST && !state.showDayBefore ? optionFor(FIRST) : optionFor(p);
      const last = out[out.length - 1];
      if (last && last.rulesetId === id) last.to = (p + 1) * SLOTS_PER_DAY;
      else out.push({ from: p * SLOTS_PER_DAY, to: (p + 1) * SLOTS_PER_DAY, rulesetId: id });
    }
    return out;
  }

  function mixedOptions() {
    return optionSegments().some((g) => g.rulesetId !== state.ruleset);
  }

  // The work option for the totals and answers about before the sheets: the first sheet counted.
  function startRuleset() {
    return optionFor(firstCounted());
  }

  // "under Standard Hours — solo driver", or the options used when the sheets differ.
  function underText() {
    const ids = [...new Set(optionSegments().map((g) => g.rulesetId))];
    return ids.length === 1 ? `under ${RULESETS[ids[0]].name}` : `across ${ids.length} work options`;
  }

  const $ = (sel, root = document) => root.querySelector(sel);

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function isoDate(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function addDays(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    return isoDate(new Date(y, m - 1, d + n));
  }

  // The first sheet is today unless the driver picks another date; the others follow it.
  function firstDateISO() {
    return isoDate(new Date());
  }

  function defaultState() {
    return {
      ruleset: 'standard-solo',
      startDate: firstDateISO(),
      dateChosen: false,
      driver: '',
      licence: '',
      pages: Array.from({ length: PAGES }, blankPage),
      // The TWO-UP line: 1 where the driver marked two-up driving.
      pair: new Array(N).fill(0),
      slots: new Array(N).fill('R'),
      changes: {},
      // Start of "Your next limits": null for the time now, or { date, time } the driver picked.
      planFrom: null,
      // Earlier work typed in for the longer periods, as entered, keyed by rule (e.g. work-7).
      prior: {},
      // Answers about rest before the sheets, as entered.
      history: { lastRestDay: '', lastRestTime: '', workSince: '', nights: {}, nightBefore: '', longRests: {} },
      showDayBefore: false,
      // How many sheets go with the work-before totals to make up 7, 14 and 28 days.
      priorSheets: 1,
      // Whether the driver picked the number of sheets to include, rather than the default.
      priorChosen: false,
      // Extra sheets after the main three, 0 to 4.
      extraSheets: 0,
      // The table of hours for ACH, as entered under "Your accreditation hours".
      ach: { ...ACH_DEFAULTS },
    };
  }

  // Keeps only what the app knows, each of the right kind and size, from a save or an imported
  // file. Anything else is dropped, so a file from anywhere can't put unexpected data in.
  // Work options that have been taken out, and what entries saved with them use now. There is no
  // separate two-up bus option: two-up bus drivers work to the two-up table (Table 3).
  const RETIRED_OPTIONS = { 'standard-bus-two-up': 'standard-two-up' };
  const currentOption = (id) => RETIRED_OPTIONS[id] || id;

  function cleanSaved(raw) {
    if (raw && typeof raw === 'object') raw = { ...raw, ruleset: currentOption(raw.ruleset) };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' && Number.isFinite(v) ? String(v).slice(0, max) : '');
    const iso = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
    const hhmm = (v) => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : '');
    const oneOf = (v, items) => (items.some(([value]) => value === v) ? v : '');
    const sizes = [3, 4, 8, 15, PAGES].map((d) => d * SLOTS_PER_DAY); // older saves held 3, 4, 8 or 15 days
    if (!RULESETS[raw.ruleset] || !Array.isArray(raw.slots) || !sizes.includes(raw.slots.length)) return null;
    const out = {
      ruleset: raw.ruleset,
      startDate: iso(raw.startDate) || firstDateISO(),
      dateChosen: raw.dateChosen === true,
      driver: str(raw.driver, 60),
      licence: str(raw.licence, 20),
      slots: raw.slots.map((v) => (v === 'W' ? 'W' : 'R')),
      pair: Array.isArray(raw.pair) && raw.pair.length === raw.slots.length ? raw.pair.map((v) => (v ? 1 : 0)) : undefined,
      showDayBefore: raw.showDayBefore === true,
      priorSheets: [1, 2, 3].includes(raw.priorSheets) ? raw.priorSheets : 1,
      priorChosen: raw.priorChosen === true,
      extraSheets: Number.isInteger(raw.extraSheets) && raw.extraSheets >= 0 && raw.extraSheets <= MAX_EXTRA ? raw.extraSheets : 0,
      example: raw.example === true,
      ach: cleanAch(raw.ach),
    };
    if (Array.isArray(raw.pages)) {
      out.pages = raw.pages.slice(0, PAGES).map((pg) => {
        const page = blankPage();
        if (!pg || typeof pg !== 'object') return page;
        for (const key of Object.keys(page)) page[key] = str(pg[key], 200);
        page.zone = oneOf(page.zone, ZONES);
        page.twoUpIssued = oneOf(page.twoUpIssued, ZONES);
        page.twoUpOption = oneOf(page.twoUpOption, TWO_UP_OPTIONS);
        page.option = RULESETS[currentOption(page.option)] ? currentOption(page.option) : '';
        const quarter = (v) => (/^(([01]\d|2[0-3]):(00|15|30|45)|24:00)$/.test(v) ? v : '');
        page.personalFrom = quarter(page.personalFrom);
        page.personalTo = quarter(page.personalTo);
        return page;
      });
    }
    out.changes = {};
    if (raw.changes && typeof raw.changes === 'object') {
      for (const [key, value] of Object.entries(raw.changes)) {
        const i = Number(key);
        if (!Number.isInteger(i) || i < 0 || i >= raw.slots.length || !value || typeof value !== 'object') continue;
        out.changes[i] = { location: str(value.location, 60), odometer: str(value.odometer, 20) };
      }
    }
    out.planFrom = raw.planFrom && iso(raw.planFrom.date) && hhmm(raw.planFrom.time)
      ? { date: raw.planFrom.date, time: raw.planFrom.time } : null;
    out.prior = {};
    if (raw.prior && typeof raw.prior === 'object') {
      for (const [key, value] of Object.entries(raw.prior)) if (/^(work|longnight)-\d{1,2}$/.test(key)) out.prior[key] = str(value, 10);
    }
    const h = raw.history && typeof raw.history === 'object' ? raw.history : {};
    out.history = {
      lastRestDay: iso(h.lastRestDay), lastRestTime: hhmm(h.lastRestTime), workSince: str(h.workSince, 10),
      nightBefore: ['yes', 'no'].includes(h.nightBefore) ? h.nightBefore : '', nights: {}, longRests: {},
    };
    if (h.nights && typeof h.nights === 'object') {
      for (const [key, value] of Object.entries(h.nights)) {
        if (!/^night-\d{1,2}$/.test(key) || !value || typeof value !== 'object') continue;
        out.history.nights[key] = { count: /^\d{1,2}$/.test(String(value.count)) ? String(value.count) : '', consecutive: value.consecutive === true };
      }
    }
    if (h.longRests && typeof h.longRests === 'object') {
      for (const [key, value] of Object.entries(h.longRests)) if (/^long-\d{1,2}$/.test(key) && /^\d{1,2}$/.test(String(value))) out.history.longRests[key] = String(value);
    }
    return out;
  }

  function load() {
    try {
      return fromSaved(cleanSaved(JSON.parse(localStorage.getItem(STORAGE_KEY))));
    } catch (e) {
      return null;
    }
  }

  // Brings a cleaned save up to date with the current layout of sheets.
  function fromSaved(saved) {
    try {
      if (!saved) return null;
      // Saves from before the day-before sheet held three days: move them along by one.
      if (saved.slots.length === 3 * SLOTS_PER_DAY) {
        saved.slots = new Array(SLOTS_PER_DAY).fill('R').concat(saved.slots);
        saved.pages = [blankPage()].concat(saved.pages || []);
        saved.changes = Object.fromEntries(Object.entries(saved.changes || {})
          .map(([i, v]) => [String(Number(i) + SLOTS_PER_DAY), v]));
      }
      // Older saves held four, eight or fifteen days: add the days after, as rest.
      if ([4, 8, 15].some((d) => saved.slots.length === d * SLOTS_PER_DAY)) {
        saved.slots = saved.slots.concat(new Array(N - saved.slots.length).fill('R'));
        if (Array.isArray(saved.pair)) saved.pair = saved.pair.concat(new Array(N - saved.pair.length).fill(0));
      }
      if (saved.slots.length !== N) return null;
      const state = { ...defaultState(), ...saved };
      state.history = { ...defaultState().history, ...(saved.history || {}) };
      // Every block is work or rest. Older saves had unmarked blocks, which count as rest.
      state.slots = state.slots.map((v) => (v === 'W' ? 'W' : 'R'));
      while (state.pages.length < PAGES) state.pages.push(blankPage());
      state.pages = state.pages.map((pg) => ({ ...blankPage(), ...pg }));
      if (!Array.isArray(state.pair) || state.pair.length !== N) state.pair = new Array(N).fill(0);
      if (!state.dateChosen) state.startDate = firstDateISO();
      // The default is now 1 sheet (ending today, on the first sheet). Saves that never picked
      // a number held the old default of 2.
      state.priorSheets = 1;
      // The day before is no longer shown on its own. A save that showed it gets it as a first
      // sheet, keeping its entries and dates, while there's room for another sheet.
      if (state.showDayBefore) {
        if (state.extraSheets < MAX_EXTRA && state.slots.slice(0, FIRST * SLOTS_PER_DAY).includes('W')) shiftLater(state);
        state.showDayBefore = false;
      }
      return state;
    } catch (e) {
      return null;
    }
  }

  // Moves every entry along a page, so it keeps its date, and adds a sheet at the start. What was
  // on the day before (page 0) becomes the new first sheet.
  function shiftLater(st) {
    const D = SLOTS_PER_DAY;
    st.slots = new Array(D).fill('R').concat(st.slots.slice(0, N - D));
    st.pair = new Array(D).fill(0).concat(st.pair.slice(0, N - D));
    const pages = [blankPage()].concat(st.pages.slice(0, PAGES - 1));
    st.pages.splice(0, st.pages.length, ...pages);
    st.changes = Object.fromEntries(Object.entries(st.changes || {})
      .map(([i, v]) => [Number(i) + D, v]).filter(([i]) => i < N).map(([i, v]) => [String(i), v]));
    st.startDate = addDays(st.startDate, -1);
    st.dateChosen = true;
    st.showDayBefore = false;
    st.extraSheets = Math.min(MAX_EXTRA, (st.extraSheets || 0) + 1);
  }

  // ---- Export and import --------------------------------------------------------------------
  //
  // Export saves everything on screen to a file; Import loads such a file back, replacing what
  // is on screen once the driver confirms. Handy for training sheets used again and again.

  const EXPORT_APP = 'Work Diary Checker';

  function exportEntries() {
    const file = { app: EXPORT_APP, format: 1, exported: new Date().toISOString(), entries: state };
    const blob = new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' });
    const a = el('a');
    a.href = URL.createObjectURL(blob);
    a.download = `work-diary-${state.startDate}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    ioStatus(`Saved as ${a.download}. Use Import to load it again.`, 'good');
  }

  function ioStatus(text, kind, actions) {
    const box = $('#io-status');
    box.className = `io-status ${kind || ''}`;
    box.replaceChildren(el('span', null, text), ...(actions || []));
    box.hidden = !text;
  }

  async function importFile(file) {
    if (!file) return;
    const fail = () => ioStatus(`"${file.name}" isn't a Work Diary Checker export, so nothing was changed.`, 'bad');
    if (file.size > 2 * 1024 * 1024) return fail();
    let parsed;
    try {
      parsed = JSON.parse(await file.text());
    } catch (e) {
      return fail();
    }
    const entries = parsed && parsed.app === EXPORT_APP ? fromSaved(cleanSaved({ ...parsed.entries, dateChosen: true })) : null;
    if (!entries) return fail();
    const yes = el('button', 'io-yes', 'Load it');
    yes.type = 'button';
    yes.addEventListener('click', () => {
      state = entries;
      save();
      location.reload();
    });
    const cancel = el('button', 'io-no', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', () => ioStatus(''));
    const days = 3 + (entries.extraSheets || 0);
    ioStatus(`Load "${file.name}" (${days} sheets from ${formatDate(new Date(`${entries.startDate}T00:00`))}, ${RULESETS[entries.ruleset].name})? It replaces what's on screen.`, 'ask', [yes, cancel]);
  }

  function buildImportExport() {
    $('#export').addEventListener('click', exportEntries);
    const input = $('#import-file');
    $('#import').addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      importFile(input.files[0]);
      input.value = '';
    });
  }

  // Whether printed sheets carry the red BREACH line. A choice for this device, kept apart from
  // the entries so loading someone else's file doesn't change it.
  const PRINT_BREACHES_KEY = `${STORAGE_KEY}-print-breaches`;
  function breachLineWanted() {
    try {
      return localStorage.getItem(PRINT_BREACHES_KEY) !== 'no';
    } catch (e) {
      return true;
    }
  }

  function buildPrintOption() {
    const box = $('#print-breaches');
    if (!box) return;
    box.checked = breachLineWanted();
    box.addEventListener('change', () => {
      try {
        localStorage.setItem(PRINT_BREACHES_KEY, box.checked ? 'yes' : 'no');
      } catch (e) {
        // Without storage the choice lasts until the page is closed.
      }
    });
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      // Storage can be unavailable (private mode); the checker still works without it.
    }
  }

  const saved = load();
  let state = saved || defaultState();
  state.ach = cleanAch(state.ach);
  setAch(state.ach);
  let result = null;
  // Which breach each marked slot belongs to, and the breach picked to explain (by key).
  let breachAt = new Map();
  let selectedKey = null;

  // ---- Dates and times ----------------------------------------------------------------------

  // The date of page p. state.startDate is the first daily sheet's date (page 1).
  function pageDate(p) {
    const [y, m, d] = (state.startDate || firstDateISO()).split('-').map(Number);
    return new Date(y, m - 1, d + p - FIRST);
  }

  // The lines of the graph, top to bottom: work, stationary rest, rest that isn't stationary.
  // A block's value is the line it is drawn on.
  const LINES = ['W', 'R'];

  // Made once: toLocaleDateString builds a new formatter on every call, and the sheets label
  // every 15-minute block with its date, so redrawing while dragging was slow.
  const DATE_LONG = new Intl.DateTimeFormat('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const DATE_SHORT = new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
  function formatDate(date, long) {
    return (long ? DATE_LONG : DATE_SHORT).format(date);
  }

  function clock(i) {
    const minutes = (((i % SLOTS_PER_DAY) + SLOTS_PER_DAY) % SLOTS_PER_DAY) * SLOT_MINUTES;
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  }

  // The date of each sheet, worked out once per sheet rather than once per block.
  let dayLabels = { start: null, labels: new Map() };
  function dayLabel(p) {
    const start = state.startDate || firstDateISO();
    if (dayLabels.start !== start) dayLabels = { start, labels: new Map() };
    if (!dayLabels.labels.has(p)) dayLabels.labels.set(p, formatDate(pageDate(p)));
    return dayLabels.labels.get(p);
  }

  function fmtTime(i) {
    return `${dayLabel(Math.floor(i / SLOTS_PER_DAY))} ${clock(i)}`;
  }

  // The 15-minute block the time now falls in, or -1 when today is not on the sheets.
  function nowIndex() {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const day = Math.round((today - pageDate(0)) / 86400000);
    if (day < 0 || day >= FIRST + MAIN_SHEETS + extraSheets()) return -1;
    return day * SLOTS_PER_DAY + Math.floor((now.getHours() * 60 + now.getMinutes()) / SLOT_MINUTES);
  }

  function slotDate(i) {
    const d = pageDate(Math.floor(i / SLOTS_PER_DAY));
    d.setMinutes((i % SLOTS_PER_DAY) * SLOT_MINUTES);
    return d;
  }

  // ---- Building the sheets ------------------------------------------------------------------

  const sheets = [];

  function buildControls() {
    // Up to 25 extra sheets after the main three (28 in all), all checked and printed together.
    const extra = $('#extra-sheets');
    for (let k = 0; k <= MAX_EXTRA; k++) {
      const opt = el('option', null, `${MAIN_SHEETS + k} sheets`);
      opt.value = String(k);
      extra.append(opt);
    }
    extra.value = String(extraSheets());
    extra.addEventListener('change', () => {
      state.extraSheets = Number(extra.value);
      syncDayBeforeToggle();
      update(true);
    });

    const select = $('#ruleset');
    for (const [id, rs] of Object.entries(RULESETS)) {
      const opt = el('option', null, rs.name);
      opt.value = id;
      select.append(opt);
    }
    select.value = state.ruleset;
    select.addEventListener('change', () => {
      state.ruleset = select.value;
      update(true);
    });

    for (const [id, kind] of [['driver', 'name'], ['licence', 'licence']]) {
      const input = $(`#${id}`);
      input.value = state[id];
      input.addEventListener('input', () => {
        state[id] = input.value;
        update(true);
      });
      attachCheck(input, kind, (v) => {
        state[id] = v;
        update(true);
      });
    }

    watchFirstDate($('#middle-date'));

    confirmButton($('#example'), 'Replace entries?', () => state.slots.includes('W'), loadExample);
    confirmButton($('#clear'), 'Tap again to clear', () => true, () => {
      // Back to a fresh start: today as the first sheet, the time now for the plan, no day
      // before, no driver details, empty sheets, no comparison, and the sections as on opening.
      resetFolds();
      if (window.clearComparison) window.clearComparison();
      const fresh = defaultState();
      state.driver = '';
      state.licence = '';
      $('#driver').value = '';
      $('#licence').value = '';
      $('#driver').recheck();
      $('#licence').recheck();
      state.slots = fresh.slots;
      state.changes = {};
      state.prior = {};
      state.history = fresh.history;
      state.startDate = fresh.startDate;
      state.dateChosen = false;
      state.planFrom = null;
      state.showDayBefore = false;
      state.pages = fresh.pages;
      state.pair = fresh.pair;
      state.example = false;
      clearEarlierBoxes();
      syncDayBeforeToggle();
      update(true);
    });
    const print = $('#print');
    if (print) {
      print.addEventListener('click', () => {
        buildPrintSheets();
        window.print();
      });
    }
    window.addEventListener('beforeprint', buildPrintSheets);
  }

  // Asks for a second tap instead of a dialog, so it also works where dialogs are blocked.
  // The first sheet's date can be set at the top or on the sheet itself; the other sheets
  // follow on from it (and the day before, when shown, is the day before it).
  function setFirstDate(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return;
    state.startDate = iso;
    state.dateChosen = iso !== isoDate(new Date());
    update(true);
  }

  function watchFirstDate(input) {
    input.value = state.startDate;
    // Some phone browsers only send "change" when the picker closes, others only "input".
    const pick = () => {
      if (input.value && input.value !== state.startDate) setFirstDate(input.value);
    };
    input.addEventListener('input', pick);
    input.addEventListener('change', pick);
  }

  function syncFirstDate() {
    const iso = state.startDate;
    document.querySelectorAll('.middle-date-input').forEach((input) => {
      if (document.activeElement !== input) input.value = iso;
    });
    const today = $('#middle-today');
    if (today) today.hidden = iso === isoDate(new Date());
  }

  function confirmButton(button, question, needsConfirm, action) {
    let label = button.textContent;
    let timer = 0;
    const reset = () => {
      clearTimeout(timer);
      timer = 0;
      button.textContent = label;
      button.classList.remove('confirming');
    };
    button.addEventListener('click', () => {
      if (timer || !needsConfirm()) {
        reset();
        action();
        return;
      }
      label = button.textContent;
      button.textContent = question;
      button.classList.add('confirming');
      timer = setTimeout(reset, 4000);
    });
  }

  // ---- Checking what the driver types ----------------------------------------------------------
  //
  // Each check takes the text (tidied, if the check tidies) and returns '' when it's fine, or what
  // to fix. An empty box is always fine. When the driver leaves a box, text that passes is tidied:
  // capitals and no spaces for licence numbers, number plates and diary numbers, and 05:45 for a
  // time typed as 545.

  // Work diary numbers, like QCD 755011: letters and digits with at least one digit, one hyphen
  // at most, spaces between groups, up to 20 characters in all. Older diaries differ, so the
  // check is broad.
  const diaryOk = (t) => t.length >= 4 && t.length <= 20 && /\d/.test(t) &&
    /^[A-Z0-9]+(?:[ -][A-Z0-9]+)*$/.test(t) && (t.match(/-/g) || []).length <= 1;
  const diaryTidy = (t) => t.trim().toUpperCase().replace(/\s+/g, ' ').replace(/ ?- ?/g, '-');
  const DIARY_HELP = 'A work diary number is letters and digits (one hyphen or spaces are fine), up to 20 characters, like QCD 755011.';
  const squash = (t) => t.replace(/[\s-]/g, '').toUpperCase();

  const CHECKS = {
    name: {
      // Letters and numbers (e.g. "Driver 2" for training sheets), with spaces, hyphens,
      // apostrophes and full stops.
      check: (t) => (/^[\p{L}\p{N}][\p{L}\p{N} .'’-]{1,59}$/u.test(t) ? '' : 'Use letters and numbers (spaces, hyphens and apostrophes are fine), 2 to 60 characters.'),
    },
    // Any state's format: from 4 to 10 letters and digits, with at least one digit.
    licence: {
      tidy: squash,
      check: (t) => (/^(?=.*\d)[A-Z0-9]{4,10}$/.test(t) ? '' : 'An Australian licence number is 4 to 10 letters and digits, with at least one digit.'),
    },
    plate: {
      tidy: squash,
      check: (t) => (/^[A-Z0-9]{2,9}$/.test(t) ? '' : 'A number plate is 2 to 9 letters and digits.'),
    },
    diary: {
      tidy: diaryTidy,
      check: (t) => (diaryOk(t) ? '' : DIARY_HELP),
    },
    // The diary number, then the page number after a slash, a comma, "page" or "p".
    diaryPage: {
      tidy: (t) => {
        const m = t.trim().toUpperCase().match(/^(.+?)\s*(?:\/|,|\bP(?:AGE)?\.?)\s*(\d{1,3})$/);
        return m ? `${diaryTidy(m[1])} / ${m[2]}` : diaryTidy(t);
      },
      check: (t) => {
        const m = t.match(/^(.+) \/ (\d{1,3})$/);
        if (!m || Number(m[2]) < 1) return 'Enter the work diary number, then a slash and the page number, like QCD 755011 / 23.';
        return diaryOk(m[1]) ? '' : DIARY_HELP;
      },
    },
    time: {
      tidy: (t) => {
        const v = t.trim().replace('.', ':');
        if (/^\d{3,4}$/.test(v)) return `${v.slice(0, -2).padStart(2, '0')}:${v.slice(-2)}`;
        if (/^\d:\d\d$/.test(v)) return `0${v}`;
        return v;
      },
      check: (t) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? '' : 'Enter a 24-hour time, like 05:45.'),
    },
    place: {
      tidy: (t) => t.trim().replace(/\s+/g, ' '),
      check: (t) => (/^[\p{L}\d][\p{L}\d .,'’()&\/#-]{1,59}$/u.test(t) ? '' : 'Use letters and numbers for the place, 2 to 60 characters.'),
    },
    odometer: {
      tidy: (t) => t.replace(/[\s,]/g, ''),
      check: (t) => (/^\d{1,7}$/.test(t) ? '' : 'Enter the odometer reading in whole kilometres, digits only.'),
    },
    comments: {
      check: (t) => (t.length <= 200 ? '' : `Keep comments to 200 characters (now ${t.length}).`),
    },
    hoursSince: {
      check: (t) => (QUARTER_HOURS.test(t) && Number(t) <= 28 * 24 ? '' : `${QUARTER_HELP}. Round up to the next quarter hour.`),
    },
  };

  // Checks a box as the driver types, and shows what to fix under it. `keep` saves tidied text.
  function attachCheck(input, kind, keep) {
    const rule = CHECKS[kind];
    const note = el('span', 'field-error');
    note.hidden = true;
    input.after(note);
    input.dataset.check = kind;
    const run = () => {
      const raw = input.value;
      const message = raw.trim() ? rule.check(rule.tidy ? rule.tidy(raw) : raw.trim()) : '';
      input.classList.toggle('invalid', !!message);
      input.setAttribute('aria-invalid', String(!!message));
      note.textContent = message;
      note.hidden = !message;
      return !message;
    };
    input.addEventListener('input', run);
    input.addEventListener('blur', () => {
      if (!rule.tidy || !input.value.trim() || !run()) return;
      const tidied = rule.tidy(input.value);
      if (tidied !== input.value) {
        input.value = tidied;
        if (keep) keep(tidied);
      }
    });
    input.recheck = run;
    run();
    return input;
  }

  // Odometer readings should go up through the sheets. A lower one is flagged as a warning
  // (it may be a change of vehicle, which belongs in the comments).
  function checkOdometerOrder() {
    const inputs = [...document.querySelectorAll('#sheets .change-input[data-check="odometer"]')]
      .sort((a, b) => Number(a.dataset.slot) - Number(b.dataset.slot));
    let prev = null;
    for (const input of inputs) {
      const warn = input.parentElement.querySelector('.field-warning');
      const value = input.value.trim();
      let message = '';
      if (value && !input.classList.contains('invalid')) {
        const km = Number(CHECKS.odometer.tidy(value));
        if (prev && km < prev.km) message = `Lower than the reading at ${fmtTime(prev.slot)} (${prev.km}). Check it, or note a change of vehicle in the comments.`;
        prev = { km, slot: Number(input.dataset.slot) };
      }
      warn.textContent = message;
      warn.hidden = !message;
    }
  }

  // A line at the top of the summary when boxes need fixing.
  function showInputIssues() {
    const box = $('#summary');
    let line = $('#input-issues');
    const count = invalidCount();
    if (!count) {
      if (line) line.remove();
      return;
    }
    if (!line) {
      line = el('p', 'input-issues');
      line.id = 'input-issues';
    }
    line.textContent = `${count} ${count === 1 ? 'entry needs' : 'entries need'} fixing: ${count === 1 ? "it's" : "they're"} marked in red.`;
    box.prepend(line);
  }

  // How many boxes need fixing, across the page.
  function invalidCount() {
    return document.querySelectorAll('input.invalid, .earlier-field.invalid').length;
  }

  // A row of tick boxes like those on a diary sheet. With onPick the boxes can be tapped; without
  // it they only show what is ticked.
  function tickGroup(items, isOn, onPick) {
    const wrap = el('span', 'ticks');
    const boxes = items.map(([value, label]) => {
      const b = el(onPick ? 'button' : 'span', 'tick-item');
      if (onPick) {
        b.type = 'button';
        b.addEventListener('click', () => onPick(value));
      }
      b.dataset.value = value;
      b.append(el('span', 'tick'), document.createTextNode(label));
      return b;
    });
    wrap.append(...boxes);
    wrap.sync = () => boxes.forEach((b) => {
      const on = isOn(b.dataset.value);
      b.classList.toggle('ticked', on);
      b.firstChild.textContent = on ? '✕' : '';
      if (onPick) b.setAttribute('aria-pressed', String(on));
    });
    wrap.sync();
    return wrap;
  }

  // ---- Printed sheets -----------------------------------------------------------------------
  //
  // Each daily sheet prints on its own landscape page, laid out like a National Driver Work
  // Diary daily sheet. They are built fresh just before printing.

  const SVG = 'http://www.w3.org/2000/svg';

  function svgEl(tag, attrs) {
    const node = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  }

  // Ticks along a row of the graph: an hour line, a longer tick at the half hour, short ticks at
  // the quarters, from the top and bottom edges of the row.
  function drawTicks(svg, top, height) {
    for (let q = 0; q <= SLOTS_PER_DAY; q++) {
      const x = q * 10;
      if (q % 4 === 0) {
        svg.append(svgEl('line', { x1: x, y1: top, x2: x, y2: top + height, class: 'g-hour' }));
      } else {
        const len = height * (q % 2 === 0 ? 0.32 : 0.18);
        svg.append(svgEl('line', { x1: x, y1: top, x2: x, y2: top + len, class: 'g-tick' }));
        svg.append(svgEl('line', { x1: x, y1: top + height - len, x2: x, y2: top + height, class: 'g-tick' }));
      }
    }
  }

  function printBoxes(items, isOn, cls) {
    const wrap = el('span', `pb ${cls || ''}`);
    for (const [value, label] of items) {
      const item = el('span', `pb-item${isOn(value) ? ' on' : ''}`);
      item.append(el('span', 'pb-box', isOn(value) ? '✕' : ''), document.createTextNode(label));
      wrap.append(item);
    }
    return wrap;
  }

  function printField(label, value, cls) {
    const f = el('div', `pf ${cls || ''}`);
    f.append(el('span', 'pf-label', label), el('span', 'pf-value', value || ''));
    return f;
  }

  function printSheet(p) {
    const pg = state.pages[p];
    const date = pageDate(p);
    const base = p * SLOTS_PER_DAY;
    const ps = el('section', 'ps');

    const top = el('div', 'ps-top');
    const title = el('div', 'ps-title');
    title.append(el('div', 'ps-h1', 'NATIONAL DRIVER WORK DIARY DAILY SHEET'));
    top.append(el('div', 'ps-origin', 'A copy printed from Work Diary Checker. It is not a work diary.'), title,
      el('div', 'ps-wdno', `WORK DIARY NO. ${pg.diaryNo || ''}`));
    ps.append(top, el('div', 'ps-band', 'DRIVER IDENTIFICATION'));

    const ident = el('div', 'ps-ident');
    const day = el('div', 'pf pf-day');
    day.append(el('span', 'pf-label', 'Day (optional):'));
    const days = el('span', 'ps-days');
    WEEKDAYS.forEach((d, k) => days.append(el('span', `ps-dayname${k === date.getDay() ? ' on' : ''}`, d)));
    day.append(days);
    const hours = el('div', 'pf pf-hours');
    hours.append(el('span', 'pf-label', 'Driver Hours Option'), printBoxes(HOURS_OPTIONS, (v) => RULESETS[optionFor(p)].option === v, 'pb-hours'));
    const zone = el('div', 'pf pf-zone');
    zone.append(el('span', 'pf-label', 'Time Zone: State/Territory (driver base)'), printBoxes(ZONES, (v) => pg.zone === v, 'pb-cells'));
    ident.append(
      printField("Driver's Name:", state.driver, 'pf-name'),
      printField('Date:', date.toLocaleDateString('en-AU', { day: '2-digit', month: '2-digit', year: 'numeric' }), 'pf-date'),
      day, hours,
      printField('Time of daily check (if required):', pg.checkTime, 'pf-check'),
      printField('Licence No:', state.licence, 'pf-licence'),
      printField('Number Plate:', pg.rego, 'pf-plate'),
      zone
    );
    ps.append(ident);

    // Details of activities: comments, odometer readings and places in the hour of each change,
    // the TWO-UP line, and the work and rest graph.
    const acts = el('div', 'ps-acts');
    acts.append(el('div', 'ps-side', 'DETAILS OF ACTIVITIES FOR THIS DAY'));
    const rows = el('div', 'ps-rows');
    const label = (text, small) => {
      const l = el('div', 'ps-label');
      l.append(el('strong', null, text));
      if (small) l.append(el('small', null, small));
      return l;
    };
    rows.append(label('Number Plate Change and Comments', '(optional) (e.g. delays, authorised officer notes)'),
      el('div', 'ps-comments', pg.comments || ''));
    const odo = el('div', 'ps-hours ps-odo');
    const place = el('div', 'ps-hours ps-place');
    for (let h = 0; h < 24; h++) {
      odo.append(el('div', 'ps-col'));
      place.append(el('div', 'ps-col'));
    }
    // Each place name prints upright on the line of its work/rest change, with the odometer
    // reading on the same line above it.
    const mark = (row, text, q) => {
      const m = el('span', 'ps-mark', text);
      m.style.left = `${(q / SLOTS_PER_DAY) * 100}%`;
      if (q === SLOTS_PER_DAY) m.classList.add('ps-mark-end');
      row.append(m);
    };
    const midnightBefore = p > 0 && endsAtMidnight(p - 1);
    for (let q = midnightBefore ? 1 : 0; q <= SLOTS_PER_DAY; q++) {
      // The place at midnight goes on the sheet where the work stopped, at 24:00.
      if (q === SLOTS_PER_DAY && !endsAtMidnight(p)) break;
      // Only print a place or odometer where the screen's changes table shows a change. Entries
      // left behind after the graph was edited stay saved but aren't printed.
      if (q < SLOTS_PER_DAY) {
        const i = base + q;
        const v = state.slots[i];
        const prev = i > 0 ? state.slots[i - 1] : null;
        if (!((v && v !== prev) || (!v && prev && q > 0))) continue;
      }
      const c = state.changes[base + q];
      if (!c) continue;
      if (c.odometer) mark(odo, c.odometer, q);
      if (c.location) mark(place, c.location, q);
    }
    rows.append(label('ODOMETER READING'), odo, el('div', 'ps-calc ps-calc-top', 'Space to calculate work and rest hours (optional)'));
    rows.append(label('NAME OF PLACE AT WORK AND REST CHANGE', '(e.g. rest area, truck stop, suburb or town)'), place);

    const pairSvg = svgEl('svg', { viewBox: '0 0 960 20', preserveAspectRatio: 'none', class: 'ps-svg ps-pair' });
    for (let q = 0; q <= SLOTS_PER_DAY; q++) {
      const len = q % 4 === 0 ? 9 : q % 2 === 0 ? 6 : 4;
      pairSvg.append(svgEl('line', { x1: q * 10, y1: 20 - len, x2: q * 10, y2: 20, class: 'g-tick' }));
    }
    for (let q = 0; q < SLOTS_PER_DAY; q++) {
      if (!state.pair[base + q]) continue;
      pairSvg.append(svgEl('line', { x1: q * 10, y1: 10, x2: q * 10 + 10, y2: 10, class: 'g-pen' }));
      if (!(base + q > 0 && state.pair[base + q - 1])) pairSvg.append(svgEl('line', { x1: q * 10, y1: 0, x2: q * 10, y2: 20, class: 'g-pen' }));
      if (!(base + q < N - 1 && state.pair[base + q + 1])) pairSvg.append(svgEl('line', { x1: q * 10 + 10, y1: 0, x2: q * 10 + 10, y2: 20, class: 'g-pen' }));
    }
    rows.append(label('TWO-UP'), pairSvg);

    const axis = () => {
      const a = el('div', 'ps-axis');
      for (let h = 0; h <= 24; h++) {
        const t = el('span', h % 12 === 0 ? 'ps-axis-word' : null, h === 0 || h === 24 ? 'midnight' : h === 12 ? 'midday' : String(h % 12));
        t.style.left = `${(h / 24) * 100}%`;
        a.append(t);
      }
      return a;
    };
    rows.append(el('div', 'ps-label ps-blank'), axis(), el('div', 'ps-calc ps-calc-small', 'Calculate totals (optional)'));

    let work = 0;
    let rest = 0;
    for (let q = 0; q < SLOTS_PER_DAY; q++) (state.slots[base + q] === 'W' ? work++ : rest++);
    const graph = svgEl('svg', { viewBox: '0 0 960 100', preserveAspectRatio: 'none', class: 'ps-svg ps-graph' });
    // Night hours shaded, as on the diary sheet.
    graph.append(svgEl('rect', { x: 0, y: 0, width: 320, height: 100, class: 'g-night' }));
    graph.append(svgEl('rect', { x: 880, y: 0, width: 80, height: 100, class: 'g-night' }));
    drawTicks(graph, 0, 50);
    drawTicks(graph, 50, 50);
    graph.append(svgEl('line', { x1: 0, y1: 50, x2: 960, y2: 50, class: 'g-hour' }));
    let d = '';
    let prevY = null;
    for (let q = 0; q < SLOTS_PER_DAY; q++) {
      const y = state.slots[base + q] === 'W' ? 25 : 75;
      d += prevY == null ? `M0 ${y}` : y !== prevY ? ` L${q * 10} ${prevY} L${q * 10} ${y}` : '';
      prevY = y;
    }
    d += ` L960 ${prevY}`;
    if (endsAtMidnight(p)) d += ' L960 75';
    graph.append(svgEl('path', { d, class: 'g-pen g-line' }));
    // Work that breaks a limit in red, as on screen, including the stroke up into it and down
    // out of it.
    for (let q = 0; q < SLOTS_PER_DAY; q++) {
      const i = base + q;
      if (state.slots[i] !== 'W' || !breachAt.has(i)) continue;
      graph.append(svgEl('line', { x1: q * 10, y1: 25, x2: q * 10 + 10, y2: 25, class: 'g-pen g-breach' }));
      if (q > 0 && state.slots[i - 1] !== 'W') graph.append(svgEl('line', { x1: q * 10, y1: 25, x2: q * 10, y2: 75, class: 'g-pen g-breach' }));
      if ((q < SLOTS_PER_DAY - 1 ? state.slots[i + 1] !== 'W' : endsAtMidnight(p))) graph.append(svgEl('line', { x1: q * 10 + 10, y1: 25, x2: q * 10 + 10, y2: 75, class: 'g-pen g-breach' }));
    }
    const graphWrap = el('div', 'ps-graph-wrap');
    graphWrap.append(graph);
    rows.append(label('MY WORK'), graphWrap, printField('Total Work:', formatHours(work), 'ps-total'));
    rows.append(label('MY REST'), printField('Total Rest:', formatHours(rest), 'ps-total'));
    // The BREACH line, as on screen: a red block under every 15 minutes marked in breach, so a
    // breach stands out at a glance.
    const strip = svgEl('svg', { viewBox: '0 0 960 10', preserveAspectRatio: 'none', class: 'ps-svg ps-breach-strip' });
    for (let q = 0; q < SLOTS_PER_DAY; q++) {
      if (!breachAt.has(base + q) || (q > 0 && breachAt.has(base + q - 1))) continue;
      let e = q;
      while (e < SLOTS_PER_DAY && breachAt.has(base + e)) e++;
      strip.append(svgEl('rect', { x: q * 10, y: 0, width: (e - q) * 10, height: 10, class: 'g-breach-block' }));
    }
    const breachLabel = label('BREACH');
    breachLabel.classList.add('ps-label-breach');
    // The tick box next to Print chooses whether the BREACH line prints. The work line is red
    // where it's in breach either way.
    const box = $('#print-breaches');
    const showBreaches = box ? box.checked : breachLineWanted();
    if (showBreaches) rows.append(breachLabel, strip, el('div', 'ps-breach-end'));
    else rows.classList.add('ps-rows-no-breach');
    rows.append(el('div', 'ps-label ps-blank'), axis());
    acts.append(rows);
    ps.append(acts);

    const bottom = el('div', 'ps-bottom');
    const sign = el('div', 'ps-sign');
    sign.append(el('div', 'pf-label', "Driver's Signature:"),
      el('div', 'ps-small', 'To the best of my knowledge and belief the information I have recorded on this daily sheet is true and correct'),
      el('div', 'ps-signbox'),
      el('div', 'ps-must', 'YOU MUST SIGN THIS SHEET BEFORE STARTING A NEW DAILY SHEET'));
    const pairId = el('div', 'ps-pairid');
    const pairGrid = el('div', 'ps-pairgrid');
    const pairHours = el('div', 'pf');
    pairHours.append(el('span', 'pf-label', 'Two-up Driver Hours Option'), printBoxes(TWO_UP_OPTIONS, (v) => pg.twoUpOption === v, 'pb-small'));
    const issued = el('div', 'pf');
    issued.append(el('span', 'pf-label', "Two-up Driver's Licence Issued:"), printBoxes(ZONES, (v) => pg.twoUpIssued === v, 'pb-cells pb-small'));
    pairGrid.append(
      printField("Two-up Driver's Name:", pg.twoUp),
      printField("Two-up Driver's Licence No:", pg.twoUpLicence),
      pairHours,
      printField("Two-up Driver's Work Diary & Page No:", pg.twoUpDiary),
      issued,
      printField("Two-up Driver's Signature:", '')
    );
    pairId.append(el('div', 'ps-band', 'TWO-UP DRIVER IDENTIFICATION'), pairGrid);
    bottom.append(sign, pairId);
    ps.append(bottom);
    return ps;
  }

  // The first printed page: every breach with its date and time, in the order they happened,
  // in the rounded red box with coloured risk badges used on screen. The time is when the
  // limit was first broken (the first block marked red). A breach that comes only from the
  // totals entered for before the sheets has no time on the sheets, so it is listed first, with
  // its period.
  function printBreaches(pages) {
    const page = el('section', 'pr');
    const list = result.breaches
      .map((b) => ({ b, at: b.slots.length ? Math.min(...b.slots) : null }))
      .sort((x, y) => (x.at == null ? -Infinity : x.at) - (y.at == null ? -Infinity : y.at) || (x.b.start || 0) - (y.b.start || 0));
    const box = el('div', `pr-box ${list.length ? 'bad' : 'good'}`);
    box.append(el('p', 'pr-title', list.length
      ? `${list.length} breach${list.length === 1 ? '' : 'es'} found ${underText()}, in the order they happened`
      : `No breaches found ${underText()}`));
    const facts = [
      `Driver: ${state.driver || '—'}`,
      `Licence no.: ${state.licence || '—'}`,
      `Sheets: ${formatDate(pageDate(pages[0]))} to ${formatDate(pageDate(pages[pages.length - 1]))}`,
      `Printed: ${new Date().toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' })}`,
    ];
    box.append(el('p', 'pr-facts', facts.join('   ·   ')));
    if (list.length) {
      const ul = el('ul', 'pr-list');
      for (const { b, at } of list) {
        const [from, to] = breachWindow(b);
        const when = at == null
          ? `Before the sheets (${fmtTime(from)} to ${fmtTime(to)})`
          : `${formatDate(pageDate(Math.floor(at / SLOTS_PER_DAY)))} ${clock(at)}`;
        const li = el('li', 'pr-item');
        li.append(el('span', `severity${b.severity ? ` sev-${b.severity}` : ''}`, severityLabel(b)),
          el('span', 'pr-when', when), el('strong', null, `${b.ruleLabel}: `), document.createTextNode(b.message));
        ul.append(li);
      }
      box.append(ul);
    }
    page.append(box);
    page.append(el('p', 'pr-note', 'Each time is when the limit was first broken, as marked in red on the sheets that follow. This is a guide only; check the current requirements with the NHVR.'));
    return page;
  }

  function buildPrintSheets() {
    const wrap = $('#print-sheets');
    if (!wrap) return;
    const pages = state.showDayBefore ? [0, ...sheetPages()] : sheetPages();
    wrap.replaceChildren(printBreaches(pages), ...pages.map(printSheet));
  }

  function buildSheet(p) {
    const sheet = el('article', `sheet${p < FIRST ? ' sheet-before' : ''}`);
    sheet.setAttribute('aria-label', p < FIRST ? 'The day before' : `Daily sheet ${p}`);

    const head = el('div', 'sheet-head');
    head.append(
      el('div', 'sheet-title', p < FIRST ? 'THE DAY BEFORE' : 'DAILY SHEET'),
      el('div', 'sheet-no', p < FIRST ? 'Optional' : `No. ${String(p).padStart(4, '0')}`)
    );
    sheet.append(head);

    // Details panel, laid out like the boxes at the top of a diary page.
    const meta = el('div', 'sheet-meta');
    const box = (label, content) => {
      const b = el('div', 'meta-box');
      b.append(el('span', 'meta-label', label), content);
      meta.append(b);
      return b;
    };
    // Fields kept for this sheet, shown from the state on every full render.
    const syncers = [];
    const field = (key, placeholder, inputMode, kind) => {
      const input = el('input', 'meta-input');
      input.placeholder = placeholder || '';
      if (inputMode) input.inputMode = inputMode;
      input.autocomplete = 'off';
      input.addEventListener('input', () => {
        state.pages[p][key] = input.value;
        save();
      });
      // The check is attached once the box is on the page, so its note sits under it.
      if (kind) queueMicrotask(() => attachCheck(input, kind, (v) => { state.pages[p][key] = v; save(); }));
      syncers.push(() => {
        if (document.activeElement !== input) input.value = state.pages[p][key] || '';
        if (input.recheck) input.recheck();
      });
      return input;
    };
    // A row of tick boxes for one choice; tapping the ticked box again clears it.
    const pick = (key, items, after) => {
      const group = tickGroup(items, (v) => state.pages[p][key] === v, (v) => {
        state.pages[p][key] = state.pages[p][key] === v ? '' : v;
        if (after) after(state.pages[p][key]);
        update(true);
      });
      syncers.push(group.sync);
      return group;
    };

    const date = el('span', 'meta-value');
    const driver = el('span', 'meta-value');
    const licence = el('span', 'meta-value');
    const options = tickGroup(HOURS_OPTIONS, (v) => RULESETS[optionFor(p)].option === v);
    options.classList.add('hours-options');
    syncers.push(options.sync);
    const dateBox = box('Date', date);
    if (p === FIRST) {
      // The first sheet's date is changeable here; the other sheets follow on from it.
      const edit = el('span', 'date-edit');
      const input = el('input', 'middle-date-input meta-date');
      input.type = 'date';
      input.setAttribute('aria-label', 'Change the date of the first sheet');
      watchFirstDate(input);
      const today = el('button', 'date-today', 'Today');
      today.type = 'button';
      today.id = 'middle-today';
      today.addEventListener('click', () => setFirstDate(isoDate(new Date())));
      edit.append(input, today);
      dateBox.append(edit);
      dateBox.classList.add('meta-box-date');
    }
    box("Driver's name", driver);
    box('Licence no.', licence);
    const rego = field('rego', 'e.g. XQ12AB', null, 'plate');
    box('Number plate', rego);
    box('Work diary no.', field('diaryNo', 'e.g. QCD 755011', null, 'diary'));
    // The time zone is only recorded on the sheet; it doesn't change any times or checks. Picking
    // one fills it in on the other sheets that have none.
    box('Time zone: state/territory (driver base)', pick('zone', ZONES, (zone) => {
      if (zone) state.pages.forEach((pg) => { if (!pg.zone) pg.zone = zone; });
    })).classList.add('meta-box-wide');
    // The work option for this sheet: carry on with the one before, or change it here.
    const optionSelect = el('select', 'sheet-option');
    optionSelect.setAttribute('aria-label', 'Work option for this sheet');
    const carry = el('option');
    carry.value = '';
    optionSelect.append(carry);
    for (const [id, rs] of Object.entries(RULESETS)) {
      const opt = el('option', null, rs.name);
      opt.value = id;
      optionSelect.append(opt);
    }
    optionSelect.addEventListener('change', () => {
      state.pages[p].option = optionSelect.value;
      update(true);
    });
    const optionNote = el('span', 'sheet-option-note');
    syncers.push(() => {
      const firstShown = p <= firstCounted();
      const before = firstShown ? state.ruleset : optionFor(p - 1);
      carry.textContent = `${firstShown ? 'As at the top' : 'Same as before'}: ${RULESETS[before].name}`;
      optionSelect.value = state.pages[p].option || '';
      const changed = !firstShown && optionFor(p) !== optionFor(p - 1);
      optionNote.textContent = changed ? `Changed from ${RULESETS[optionFor(p - 1)].name}` : '';
      optionNote.hidden = !changed;
      sheet.classList.toggle('option-changed', changed);
    });
    const optionWrap = el('span', 'sheet-option-wrap');
    optionWrap.append(optionSelect, optionNote);
    box('Work option for this sheet', optionWrap).classList.add('meta-box-wide', 'meta-box-option');
    box('Driver hours option', options).classList.add('meta-box-wide');
    box('Time of daily check (if required)', field('checkTime', 'e.g. 05:45', 'numeric', 'time'));
    sheet.append(meta);

    // The 24-hour graph: hour numbers, a WORK line, a REST line and a line for breaches.
    const scroll = el('div', 'grid-scroll');
    const grid = el('div', 'grid');
    grid.append(el('div', 'corner'));
    HOUR_LABELS.forEach((label, h) => {
      const cell = el('div', 'hour', label);
      if (h === 23) cell.append(el('span', 'hour-end', 'Mid'));
      cell.style.gridColumn = `${2 + h * 4} / span 4`;
      grid.append(cell);
    });
    grid.append(el('div', 'total-head', 'Total hours'));

    const cells = { W: [], R: [], T: [], X: [] };
    const totals = {};
    for (const [row, label] of [['W', 'WORK'], ['R', 'REST'], ['T', 'TWO-UP'], ['X', 'BREACH']]) {
      grid.append(el('div', `row-label row-${row}`, label));
      for (let q = 0; q < SLOTS_PER_DAY; q++) {
        const cell = el('div', `cell row-${row}${q % 4 === 0 ? ' hour-start' : ''}${q % 4 === 2 ? ' half' : ''}`);
        const i = p * SLOTS_PER_DAY + q;
        cell.dataset.i = i;
        cell.dataset.row = row;
        cells[row].push(cell);
        grid.append(cell);
      }
      totals[row] = el('div', `total row-${row}`);
      grid.append(totals[row]);
    }
    scroll.append(grid);
    sheet.append(scroll);
    attachPainting(grid);


    // Rest and work changes, like the table under the graph in the diary.
    const changesWrap = el('div', 'changes');
    changesWrap.append(el('h3', null, 'Rest / work changes'));
    const changesTable = el('table');
    changesTable.innerHTML = '<thead><tr><th>Time</th><th>Change</th><th>Location</th><th>Odometer</th></tr></thead>';
    const changesBody = el('tbody');
    changesTable.append(changesBody);
    const changesScroll = el('div', 'table-scroll');
    changesScroll.append(changesTable);
    changesWrap.append(changesScroll);
    sheet.append(changesWrap);

    const notes = el('div', 'sheet-notes');
    const comments = el('label', 'notes-field');
    const commentsInput = field('comments', 'e.g. delays, authorised officer notes', null, 'comments');
    commentsInput.addEventListener('change', () => { if (state.pages[p].personalFrom) update(true); });
    comments.append(el('span', 'meta-label', 'Number plate change and comments (optional)'), commentsInput);
    notes.append(comments);
    // Personal use: up to 1 hour that doesn't count toward the work limits (see personalUse()).
    const pu = el('div', 'personal-use');
    const puTimes = (key, first, last, label) => {
      const sel = el('select', 'personal-time');
      sel.setAttribute('aria-label', label);
      const none = el('option', null, '—');
      none.value = '';
      sel.append(none);
      for (let k = first; k <= last; k++) {
        const t = k === SLOTS_PER_DAY ? '24:00' : clock(k);
        const o = el('option', null, t);
        o.value = t;
        sel.append(o);
      }
      sel.addEventListener('change', () => {
        state.pages[p][key] = sel.value;
        save();
        update(true);
      });
      syncers.push(() => { sel.value = state.pages[p][key] || ''; });
      return sel;
    };
    const puRow = el('div', 'personal-row');
    puRow.append(el('span', 'meta-label', 'Personal use (optional)'), document.createTextNode(' From '),
      puTimes('personalFrom', 0, SLOTS_PER_DAY - 1, 'Personal use start'), document.createTextNode(' to '),
      puTimes('personalTo', 1, SLOTS_PER_DAY, 'Personal use end'));
    const puStatus = el('p', 'personal-status');
    syncers.push(() => {
      const v = personal.byPage[p];
      puStatus.hidden = !v;
      puStatus.textContent = v ? v.text : '';
      puStatus.classList.toggle('bad', !!v && !v.ok);
    });
    pu.append(puRow, el('p', 'personal-help', 'Up to 1 hour of private, non-commercial use, unladen and not towing, that doesn\'t count toward the work limits (solo drivers under Standard Hours, Standard Bus Hours, BFM or AFM). Mark it as work on the graph, enter the times here, and write "Personal Use", the place, the times and the end odometer in the comments.'), puStatus);
    notes.append(pu);
    sheet.append(notes);

    // Two-up driver identification, as at the foot of a diary daily sheet.
    const pair = el('div', 'two-up-id');
    pair.append(el('div', 'two-up-title', 'TWO-UP DRIVER IDENTIFICATION'));
    const pairGrid = el('div', 'sheet-meta two-up-meta');
    const pairBox = (label, content) => {
      const b = el('div', 'meta-box');
      b.append(el('span', 'meta-label', label), content);
      pairGrid.append(b);
      return b;
    };
    pairBox("Two-up driver's name", field('twoUp', 'Optional', null, 'name'));
    pairBox("Two-up driver's licence no.", field('twoUpLicence', 'Optional', null, 'licence'));
    pairBox('Two-up driver hours option', pick('twoUpOption', TWO_UP_OPTIONS)).classList.add('meta-box-wide');
    pairBox("Two-up driver's work diary & page no.", field('twoUpDiary', 'e.g. QCD 755008 / 23', null, 'diaryPage'));
    pairBox("Two-up driver's licence issued", pick('twoUpIssued', ZONES)).classList.add('meta-box-wide');
    pair.append(pairGrid);
    sheet.append(pair);

    const breaches = el('div', 'sheet-breaches');
    sheet.append(breaches);

    $('#sheets').append(sheet);
    sheets.push({ sheet, date, driver, licence, cells, totals, changesBody, breaches, sync: () => syncers.forEach((f) => f()) });
  }

  // ---- Entering time ------------------------------------------------------------------------

  let drag = null;

  function cellAt(x, y, grid) {
    const target = document.elementFromPoint(x, y);
    const cell = target && target.closest('.cell');
    return cell && grid.contains(cell) ? cell : null;
  }

  function attachPainting(grid) {
    grid.addEventListener('pointerdown', (e) => {
      const cell = e.target.closest('.cell');
      if (!cell || cell.dataset.row === 'X' || e.button > 0) return;
      e.preventDefault();
      const i = Number(cell.dataset.i);
      if (cell.dataset.row === 'T') {
        // The TWO-UP line: dragging from an empty box draws, from a marked box rubs out.
        drag = { grid, last: i, pair: state.pair[i] ? 0 : 1 };
        paintPair(i, i);
      } else {
        drag = { grid, last: i };
        paint(i, i, cell.dataset.row);
      }
      grid.setPointerCapture(e.pointerId);
    });
    // The row under the finger decides: the WORK row marks work, the REST row marks rest.
    grid.addEventListener('pointermove', (e) => {
      if (!drag || drag.grid !== grid) return;
      const cell = cellAt(e.clientX, e.clientY, grid);
      if (!cell || cell.dataset.row === 'X') return;
      const i = Number(cell.dataset.i);
      if (drag.pair != null) {
        paintPair(Math.min(i, drag.last), Math.max(i, drag.last));
      } else if (cell.dataset.row !== 'T') {
        paint(Math.min(i, drag.last), Math.max(i, drag.last), cell.dataset.row);
      } else {
        return;
      }
      drag.last = i;
    });
    const end = () => {
      if (!drag) return;
      drag = null;
      update(true);
    };
    grid.addEventListener('pointerup', end);
    grid.addEventListener('pointercancel', end);
    grid.addEventListener('lostpointercapture', end);

    // Tapping a red BREACH bar explains it; tapping it again closes the explanation.
    grid.addEventListener('click', (e) => {
      const cell = e.target.closest('.cell.row-X');
      if (!cell) return;
      const n = breachAt.get(Number(cell.dataset.i));
      if (n == null) return;
      const b = result.breaches[n];
      selectBreach(selectedKey === breachKey(b) ? null : b);
    });
  }

  function paintPair(from, to) {
    for (let i = from; i <= to; i++) state.pair[i] = drag.pair;
    update(false);
  }

  function paint(from, to, value) {
    let changed = false;
    for (let i = from; i <= to; i++) {
      if (state.slots[i] !== value) changed = true;
      state.slots[i] = value;
    }
    if (!changed) return;
    state.example = false;
    update(false);
  }

  // ---- The day before -----------------------------------------------------------------------

  let syncDayBeforeToggle = () => {};

  // Only needed when work ran overnight into the first sheet: with its times, every rule is
  // checked across that midnight. Removing it clears its entries, so nothing hidden is counted.
  function buildDayBeforeToggle() {
    const bar = el('div', 'day-before-bar');
    const button = el('button', 'day-before-toggle');
    button.type = 'button';
    button.id = 'day-before-toggle';
    const note = el('span', 'day-before-note');
    const add = el('button', 'day-before-toggle', 'Add a sheet before');
    add.type = 'button';
    add.id = 'add-before';
    add.addEventListener('click', addSheetBefore);
    bar.append(add, button, note);
    $('#sheets').prepend(bar);
    button.textContent = 'Delete the first sheet';
    syncDayBeforeToggle = () => {
      add.disabled = extraSheets() >= MAX_EXTRA;
      add.title = add.disabled ? `${MAIN_SHEETS + MAX_EXTRA} sheets is the most` : 'Adds a sheet for the day before the first sheet';
      button.hidden = extraSheets() <= 0;
      note.textContent = button.hidden
        ? 'Add a sheet before if you worked on the day before the first sheet. Without it, time before the first sheet counts as rest.'
        : 'Deleting the first sheet removes its entries. The other sheets keep their dates.';
    };
    const first = () => state.slots.slice(FIRST * SLOTS_PER_DAY, (FIRST + 1) * SLOTS_PER_DAY);
    confirmButton(button, 'Tap again to delete it', () => first().includes('W')
      || Object.values(state.pages[FIRST]).some((v) => v), deleteFirstSheet);
    syncDayBeforeToggle();
  }

  // Adds a sheet for the day before the first sheet. Every entry moves along a page so it keeps
  // its date, and the first date goes back a day. Entries on the day before become the new
  // first sheet. The last page has to be free, so there can't already be 28 sheets.
  function addSheetBefore() {
    if (extraSheets() >= MAX_EXTRA) return;
    shiftLater(state);
    save();
    location.reload();
  }

  // Removes the first sheet. Every other entry moves back a page so it keeps its date, and the
  // first date goes forward a day.
  function deleteFirstSheet() {
    if (extraSheets() <= 0) return;
    const D = SLOTS_PER_DAY;
    const from = (FIRST + 1) * D;
    state.slots = new Array(FIRST * D).fill('R').concat(state.slots.slice(from), new Array(D).fill('R'));
    state.pair = new Array(FIRST * D).fill(0).concat(state.pair.slice(from), new Array(D).fill(0));
    const pages = [blankPage()].concat(state.pages.slice(FIRST + 1), [blankPage()]);
    state.pages.splice(0, state.pages.length, ...pages);
    state.changes = Object.fromEntries(Object.entries(state.changes)
      .filter(([i]) => Number(i) >= from).map(([i, v]) => [String(Number(i) - D), v]));
    state.startDate = addDays(state.startDate, 1);
    state.dateChosen = true;
    state.extraSheets = extraSheets() - 1;
    save();
    location.reload();
  }

  // ---- Example ------------------------------------------------------------------------------

  function loadExample() {
    const slots = new Array(N).fill('R');
    const set = (day, from, to, v) => {
      for (let i = day * SLOTS_PER_DAY + H(from); i < day * SLOTS_PER_DAY + H(to); i++) slots[i] = v;
    };
    const days = [
      [[0, 5, 'R'], [5, 10.75, 'W'], [10.75, 11.25, 'R'], [11.25, 15.5, 'W'], [15.5, 16, 'R'], [16, 18, 'W'], [18, 24, 'R']],
      [[0, 3, 'R'], [3, 8, 'W'], [8, 8.5, 'R'], [8.5, 13, 'W'], [13, 13.25, 'R'], [13.25, 17.75, 'W'], [17.75, 23, 'R'], [23, 24, 'W']],
      [[0, 4, 'W'], [4, 4.5, 'R'], [4.5, 9, 'W'], [9, 18, 'R'], [18, 21, 'W'], [21, 24, 'R']],
    ];
    days.forEach((entries, d) => entries.forEach(([from, to, v]) => set(d + FIRST, from, to, v)));
    state.slots = slots;
    state.changes = {};
    state.prior = {};
    state.history = defaultState().history;
    state.example = true;
    clearEarlierBoxes();
    update(true);
    $('#sheets-section').open = true;
  }

  // ---- Rendering ----------------------------------------------------------------------------

  let pendingFrame = 0;

  // full: also rebuild the change tables and save. Painting skips that until the drag ends.
  function update(full) {
    if (full) {
      cancelAnimationFrame(pendingFrame);
      pendingFrame = 0;
      render(true);
      save();
    } else if (!pendingFrame) {
      pendingFrame = requestAnimationFrame(() => {
        pendingFrame = 0;
        render(false);
      });
    }
  }

  // ---- Personal use (National Heavy Vehicle Work and Rest Hours Exemption (Personal Use)
  // Notice 2026 (No.1)) ------------------------------------------------------------------------
  //
  // A solo driver under Standard Hours (Schedule 1, Table 1), BFM or AFM may use the vehicle for a
  // private, non-commercial activity for up to 1 extra hour, in one continuous period, without it
  // counting toward maximum work time (ss 7, 8, 10, 11). Rest requirements are not exempted. Under
  // BFM and AFM it must be during 24 continuous hours of stationary rest; never in the first hour
  // or last 3 hours of a 24-hour rest (ss 10(5), 11(5)); not in consecutive 24-hour periods (s 12);
  // and it must be recorded in the sheet's comments (s 13). The vehicle must not be loaded or
  // towing (s 14), which the checker can't see. The driver marks the time as work on the graph
  // and enters it on the sheet. If a condition isn't met, the time counts as work as usual.
  let personal = { byPage: {} };

  // The personal use entered on the sheets, checked with the shared rules (rules.js).
  function personalBlocks() {
    const blocks = [];
    const toSlot = (t) => { const [h, m] = t.split(':').map(Number); return (h * 60 + m) / SLOT_MINUTES; };
    for (let p = 0; p < PAGES; p++) {
      const pg = state.pages[p];
      if (!pg.personalFrom || !pg.personalTo) continue;
      if (p < FIRST && !state.showDayBefore) continue;
      const base = p * SLOTS_PER_DAY;
      blocks.push({ from: base + toSlot(pg.personalFrom), to: base + toSlot(pg.personalTo), rulesetId: optionFor(p),
        recorded: /personal use/i.test(pg.comments || ''), page: p, when: `${pg.personalFrom} to ${pg.personalTo}` });
    }
    return blocks;
  }

  function checkWithPersonalUse(slots, opts) {
    const blocks = personalBlocks().filter((b) => b.from < slots.length);
    const out = window.EWD.checkPersonal(slots, state.ruleset, opts, blocks);
    personal = { byPage: {} };
    for (const r of out.personal.results) {
      const { page, when } = r.block;
      personal.byPage[page] = r.ok
        ? { ok: true, text: `Personal use ${when}: not counted toward the maximum work limits (Personal Use Notice 2026)${r.inRest ? ', and taken within a 24-hour stationary rest' : '. Rest limits still count it as work'}. The vehicle must not be carrying a load or towing.` }
        : { ok: false, text: `Personal use ${when} isn't left out of the work limits: ${r.reason === 'nowork' ? 'no work is marked on the graph in that time. Mark the personal use as work on the graph.' : r.reason === 'record' ? 'write "Personal Use" in this sheet\'s comments, with the location, the start and end times, and the odometer at the end (Personal Use Notice s 13).' : window.EWD.PERSONAL_REASONS[r.reason]} It counts as work.` };
    }
    return out.result;
  }

  function render(full) {
    result = checkWithPersonalUse(recordSlots(), { fmtTime, prior: priorSlots(), history: historyOpts(), ...priorOpts(), segments: optionSegments() });
    for (const v of Object.values(personal.byPage)) if (!v.ok) result.notes.push(v.text);
    const ruleset = RULESETS[state.ruleset];
    const breachSlots = new Map();
    result.breaches.forEach((b, n) => b.slots.forEach((i) => breachSlots.set(i, n)));
    breachAt = breachSlots;

    sheets.forEach((s, p) => {
      const base = p * SLOTS_PER_DAY;
      let work = 0;
      let rest = 0;
      for (let q = 0; q < SLOTS_PER_DAY; q++) {
        const i = base + q;
        const v = state.slots[i];
        const prev = i > 0 ? state.slots[i - 1] : null;
        if (v === 'W') work++;
        else rest++;
        const line = LINES.indexOf(v);
        const before = prev == null ? line : LINES.indexOf(prev);
        LINES.forEach((row, r) => {
          const c = s.cells[row][q];
          const on = r === line;
          c.classList.toggle('on', on);
          // Where the line steps to another line, a vertical pen stroke at the left edge of this
          // block: half on the line it leaves, half on the line it reaches, and right through the
          // middle line if it jumps over one.
          c.classList.toggle('arrive-up', on && before < line);
          c.classList.toggle('arrive-down', on && before > line);
          c.classList.toggle('leave-up', !on && r === before && line < before);
          c.classList.toggle('leave-down', !on && r === before && line > before);
          c.classList.toggle('pass', !on && r > Math.min(before, line) && r < Math.max(before, line));
          c.classList.toggle('breach', on && row === 'W' && breachSlots.has(i));
          // Work that stops at midnight: a stroke down to the REST line at the end of the sheet.
          c.classList.toggle('end-down', q === SLOTS_PER_DAY - 1 && endsAtMidnight(p));
          c.classList.toggle('longnight', on && row === 'W' && result.longNight.has(i));
          c.title = `${fmtTime(i)}–${clock(i + 1)}`;
        });
        // TWO-UP line, with an upright bar where each stretch starts and ends.
        const pair = !!state.pair[i];
        const tc = s.cells.T[q];
        tc.classList.toggle('on', pair);
        tc.classList.toggle('t-start', pair && !(i > 0 && state.pair[i - 1]));
        tc.classList.toggle('t-end', pair && !(i < N - 1 && state.pair[i + 1]));
        tc.title = `${fmtTime(i)}–${clock(i + 1)} two-up`;
        const x = s.cells.X[q];
        const n = breachSlots.get(i);
        x.classList.toggle('on', n != null);
        x.title = n != null ? result.breaches[n].message : '';
      }
      s.totals.W.textContent = formatHours(work);
      s.totals.R.textContent = formatHours(rest);
      let paired = 0;
      for (let q = 0; q < SLOTS_PER_DAY; q++) if (state.pair[base + q]) paired++;
      s.totals.T.textContent = paired ? formatHours(paired) : '';
      const pageBreaches = result.breaches.filter((b) => Math.floor(b.slots[0] / SLOTS_PER_DAY) === p);
      s.totals.X.textContent = pageBreaches.length ? String(pageBreaches.length) : '';
      s.sheet.classList.toggle('has-breach', pageBreaches.length > 0);

      if (!full) return;
      s.sheet.hidden = (p < FIRST && !state.showDayBefore) || p * SLOTS_PER_DAY >= recordEnd();
      s.date.textContent = formatDate(pageDate(p), true);
      if (p === FIRST) syncFirstDate();
      s.driver.textContent = state.driver || '—';
      s.licence.textContent = state.licence || '—';
      s.sync();
      renderChanges(s, p);
      renderSheetBreaches(s, pageBreaches);
    });

    if (full) {
      renderEarlier();
      renderRestBefore();
      renderSummary();
      renderLimits(ruleset);
      renderPlanner();
      queueNextRests();
      buildPrintSheets();
      checkOdometerOrder();
      // Checks on boxes added in this render are attached just after it, so count then.
      queueMicrotask(showInputIssues);
    }
    markNow();
    applySelection();
  }

  // ---- Time now and next limits -------------------------------------------------------------

  function markNow() {
    const now = nowIndex();
    const start = planStart();
    const picked = start.custom ? start.from : -1;
    sheets.forEach((s, p) => {
      for (const row of ['W', 'R', 'X']) {
        s.cells[row].forEach((c, q) => {
          c.classList.toggle('now', p * SLOTS_PER_DAY + q === now);
          c.classList.toggle('plan-start', p * SLOTS_PER_DAY + q === picked);
        });
      }
    });
  }

  // Where "Your next limits" starts: the day and time the driver picked, or the time now.
  function planStart() {
    if (state.planFrom) {
      const day = sheetPages().find((p) => isoDate(pageDate(p)) === state.planFrom.date);
      const [hh, mm] = String(state.planFrom.time).split(':').map(Number);
      if (day != null && Number.isInteger(hh) && Number.isInteger(mm)) {
        return { from: day * SLOTS_PER_DAY + Math.floor((hh * 60 + mm) / SLOT_MINUTES), custom: true };
      }
    }
    return { from: nowIndex(), custom: false };
  }

  // A dropdown of times rather than the browser's time picker, which some phone browsers only
  // report changes from when it closes, and draws differently everywhere.
  function buildPlanControls() {
    const day = $('#plan-day');
    const time = $('#plan-time');
    for (let q = 0; q < SLOTS_PER_DAY; q++) {
      const opt = el('option', null, clock(q));
      opt.value = clock(q);
      time.append(opt);
    }
    const pick = () => {
      state.planFrom = { date: day.value, time: time.value };
      update(true);
    };
    for (const select of [day, time]) select.addEventListener('change', pick);

    const step = (delta) => {
      const { from } = planStart();
      const start = from >= 0 ? from : FIRST * SLOTS_PER_DAY;
      const i = Math.min(recordEnd() - 1, Math.max(FIRST * SLOTS_PER_DAY, start + delta));
      state.planFrom = { date: isoDate(pageDate(Math.floor(i / SLOTS_PER_DAY))), time: clock(i) };
      update(true);
    };
    $('#plan-earlier').addEventListener('click', () => step(-1));
    $('#plan-later').addEventListener('click', () => step(1));

    $('#plan-now').addEventListener('click', () => {
      state.planFrom = null;
      update(true);
    });
  }

  // Keeps the day and time pickers showing where the plan starts.
  function syncPlanControls(from, custom) {
    const day = $('#plan-day');
    const time = $('#plan-time');
    const todayIso = isoDate(new Date());
    day.replaceChildren(...sheetPages().map((p) => {
      const iso = isoDate(pageDate(p));
      const opt = el('option', null, `${formatDate(pageDate(p))}${iso === todayIso ? ' (today)' : ''}`);
      opt.value = iso;
      return opt;
    }));
    const page = from >= FIRST * SLOTS_PER_DAY ? Math.floor(from / SLOTS_PER_DAY) : FIRST;
    day.value = isoDate(pageDate(page));
    if (from >= 0 && document.activeElement !== time) time.value = clock(from);
    const now = $('#plan-now');
    now.setAttribute('aria-pressed', String(!custom));
    now.classList.toggle('active', !custom);
  }

  function planAction(item, custom) {
    const { rule, kind } = item;
    const d = describeRule(rule);
    if (item.overNow) {
      return [custom ? 'Rest first' : 'Rest now', `You are over this limit${custom ? ' at that time' : ''}. ${d.period}: ${d.work.toLowerCase()}.`];
    }
    if (kind === 'rest' || kind === 'night') return ['Start your rest', `${d.period}: ${d.rest}.`];
    if (kind === 'longnight') return ['Long/night work limit', `${d.period}: ${d.work.toLowerCase()}.`];
    if (kind === 'between') return ['Stop for a 24-hour rest', `${d.period}: ${d.work.toLowerCase()}.`];
    if (rule.period < H(24)) return ['Take a break', `${d.period}: ${d.work.toLowerCase()}. ${d.rest} resets it.`];
    if (rule.period === H(24)) return ['Stop work for the day', `${d.period}: ${d.work.toLowerCase()}.`];
    return ['Weekly work limit', `${d.period}: ${d.work.toLowerCase()}.`];
  }

  function renderPlanner() {
    const lead = $('#planner-lead');
    const list = $('#planner-list');
    const { from, custom } = planStart();
    syncPlanControls(from, custom);
    if (from < 0) {
      lead.textContent = "Today isn't on the sheets. Pick a start day and time above, or set the first sheet to today's date.";
      list.replaceChildren();
      return;
    }
    const now = new Date();
    const working = state.slots[from] === 'W';
    if (custom) {
      lead.textContent = `From ${fmtTime(from)}${working ? ', where you are marked on work' : ''}, if you work without a break:`;
    } else {
      const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      lead.textContent = `It's ${time}${working ? ' and you are on work' : ''}. If you work from now without a break:`;
    }
    const startPage = Math.floor(from / SLOTS_PER_DAY);
    const duration = (minutes) => (minutes < 60
      ? `${minutes} min`
      : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`);
    // From the time now, count down; from a picked time, say how long after the start.
    const whenText = (i, base) => {
      const page = Math.floor(i / SLOTS_PER_DAY);
      const left = custom
        ? `after ${duration((i - base) * SLOT_MINUTES)}`
        : `in ${duration(Math.max(0, Math.round((slotDate(i) - now) / 60000)))}`;
      return `${page !== startPage ? `${formatDate(pageDate(page))} · ` : ''}${left}`;
    };
    const row = (cls, time, sub, action, detail) => {
      const li = el('li', `plan-item ${cls}`);
      const when = el('div', 'plan-when');
      when.append(el('strong', 'plan-time', time));
      if (sub) when.append(el('span', 'plan-left', sub));
      const text = el('div', 'plan-text');
      text.append(el('strong', null, action), el('span', null, detail));
      li.append(when, text);
      return li;
    };

    let slots = recordSlots();
    let base = from;
    const opts = { prior: priorSlots(), history: historyOpts(), ...priorOpts(), segments: optionSegments() };
    const planRuleset = optionFor(Math.floor(from / SLOTS_PER_DAY));
    let items = plan(slots, planRuleset, from, opts);
    const rows = [];

    // If no more work is allowed at the start time, say when it is, then plan from there.
    if (items.length && items[0].stopAt === from) {
      const blocker = items[0];
      const d = describeRule(blocker.rule);
      const limit = blocker.kind === 'rest' || blocker.kind === 'night' ? d.rest : d.work.toLowerCase();
      const reason = `${d.period}: ${limit}.`;
      const resume = earliestStart(slots, planRuleset, from, opts);
      if (resume < 0) {
        rows.push(row('over first', custom ? clock(from) : 'Now', '', blocker.overNow ? 'Over the limit: rest' : 'Rest',
          `No more work is allowed before the end of the last sheet. ${reason}`));
        list.replaceChildren(...rows);
        return;
      }
      const day = Math.floor(resume / SLOTS_PER_DAY) !== startPage ? ` on ${formatDate(pageDate(Math.floor(resume / SLOTS_PER_DAY)))}` : '';
      rows.push(row('over first', clock(resume), whenText(resume, from),
        blocker.overNow ? `Over the limit: rest until ${clock(resume)}` : `Rest until ${clock(resume)}`,
        `You can't start work again until ${clock(resume)}${day}. ${reason}`));
      slots = slots.map((v, i) => (i >= from && i < resume ? 'R' : v));
      base = resume;
      items = plan(slots, optionFor(Math.floor(resume / SLOTS_PER_DAY)), resume, opts);
      if (items.length) rows.push(el('li', 'plan-then', `Then, if you work from ${clock(resume)} without a break:`));
    }

    if (!rows.length && !items.length) {
      list.replaceChildren(el('li', 'plan-item plan-clear', 'No limit is reached before the end of the last sheet.'));
      return;
    }
    items.forEach((item, k) => {
      const [action, detail] = planAction(item, custom);
      const first = !rows.length && k === 0;
      rows.push(item.overNow
        ? row(`over${first ? ' first' : ''}`, custom ? clock(base) : 'Now', '', action, detail)
        : row(first ? 'first' : '', clock(item.stopAt), whenText(item.stopAt, base), action, detail));
    });
    list.replaceChildren(...rows);
  }

  // ---- The next rest breaks, after the sheets -------------------------------------------------

  // Worked out a moment after the last change, so dragging along a sheet stays quick.
  let nextRestsTimer = 0;
  function queueNextRests() {
    clearTimeout(nextRestsTimer);
    nextRestsTimer = setTimeout(renderNextRests, 250);
  }

  function renderNextRests() {
    const lead = $('#next-rests-lead');
    const list = $('#next-rests-list');
    // Counted from the end of the last work on the sheets (the last change from work to rest),
    // not the end of the last sheet: rest after it isn't counted as rest already taken.
    const slotsNow = recordSlots();
    const lastWork = slotsNow.lastIndexOf('W');
    const from = lastWork >= 0 ? lastWork + 1 : recordEnd();
    const sinceWork = lastWork >= 0;
    const lastPage = Math.floor((from - 1) / SLOTS_PER_DAY);
    const id = optionFor(lastPage);
    const opts = { prior: priorSlots(), history: historyOpts(), ...priorOpts(), segments: optionSegments() };
    const items = nextRests(recordSlots(), id, from, opts);
    const dayOf = (i) => formatDate(pageDate(Math.floor(i / SLOTS_PER_DAY)));
    const after = (i) => {
      const m = (i - from) * SLOT_MINUTES;
      if (m <= 0) return sinceWork ? 'when your last work ended' : 'when the sheets end';
      const d = Math.floor(m / 1440);
      const h = Math.floor((m % 1440) / 60);
      const min = m % 60;
      return `${[d && `${d} day${d === 1 ? '' : 's'}`, h && `${h}h`, min && `${min}m`].filter(Boolean).join(' ')} after ${sinceWork ? 'your last work' : 'the sheets end'}`;
    };
    lead.textContent = sinceWork
      ? `Your last work on the sheets ends at ${fmtTime(from)}. Working out from your entries up to then, under ${RULESETS[id].name}, if you work on without a break from that time:`
      : `The last sheet ends at ${fmtTime(from)}, with no work on the sheets. Working out under ${RULESETS[id].name}, if you work without a break after them:`;
    if (!items.length) {
      list.replaceChildren(el('li', 'plan-item plan-clear', 'This work option sets no rest breaks of 24 hours or longer.'));
      return;
    }
    const rows = items.map((it) => {
      const d = { ...describeRule(it.rule) };
      // A rule with both 24-hour rests and night rest breaks gets a row for each: name only the
      // part the row is about.
      if (it.rule.restBlocks && it.rule.nightRests) {
        const { length, count } = it.rule.restBlocks;
        const n = it.rule.nightRests;
        d.rest = it.need === 'night'
          ? `${n.count} night rest breaks${n.consecutive ? ', 2 of them on consecutive nights' : ''}`
          : `${count === 1 ? '' : `${count} blocks of `}${formatDuration(length).replace(/h$/, ' hours')} continuous stationary rest${/84 hours/.test(it.rule.restText) ? ', one taken after no more than 84 hours work' : ''}`;
      }
      const what = it.rule.betweenRests ? `${d.period}: ${d.work.replace(/^Max /, 'max ')}` : d.period;
      const li = el('li', 'plan-item');
      const when = el('div', 'plan-when');
      const text = el('div', 'plan-text');
      let detail;
      if (it.latest == null) {
        li.classList.add('plan-clear-row');
        when.append(el('strong', 'plan-time', '—'), el('span', 'plan-left', 'not due within 5 weeks'));
        detail = `${d.rest}. Your entries already meet this for at least five weeks after the sheets.`;
      } else {
        const keepOn = it.onRest && it.latest === from;
        const length = it.rule.betweenRests ? it.rule.betweenRests.rest : it.rule.restBlocks && it.need === 'rest' ? it.rule.restBlocks.length : 0;
        if (it.late || (it.latest === from && !it.onRest)) li.classList.add('over');
        else if (keepOn) li.classList.add('first');
        // A night rest break is 7 hours stationary rest between 10pm and 8am, so the latest
        // way to fit the next one is resting from 1am to 8am on the first night still possible.
        const night = it.need === 'night' ? Math.floor((it.latest - H(1) - 1) / SLOTS_PER_DAY) : 0;
        const shown = it.need === 'night' ? Math.max(from, (night + 1) * SLOTS_PER_DAY + H(1)) : it.latest;
        when.append(el('strong', 'plan-time', clock(shown)), el('span', 'plan-left', `${dayOf(shown)} · ${after(shown)}`));
        if (it.need === 'night') {
          detail = `${d.rest}. The next one has to be by the night of ${formatDate(pageDate(night))} into ${formatDate(pageDate(night + 1))}: at least 7 hours stationary rest between 10pm and 8am, so rest from 1am at the latest.`;
        } else if (it.late) {
          detail = sinceWork
            ? `${d.rest}. Overdue: it was due before your last work ended.`
            : `${d.rest}. Overdue: the sheets end without it, so rest as soon as they end.`;
        } else if (keepOn && length && it.restStart + length > from) {
          detail = `${d.rest}. You're on rest when the sheets end (since ${fmtTime(it.restStart)}): keep it going until at least ${fmtTime(it.restStart + length)}.`;
        } else if (keepOn) {
          detail = `${d.rest}. You're on rest when the sheets end (since ${fmtTime(it.restStart)}): keep resting until it's met.`;
        } else if (it.need === 'blocks') {
          detail = `${d.rest}. Start the next one by ${fmtTime(it.latest)}; this leaves no room to put the others off, so take them soon after.`;
        } else {
          detail = `${d.rest}. Start it by ${fmtTime(it.latest)} at the latest.`;
        }
      }
      text.append(el('strong', null, what), el('span', null, detail));
      li.append(when, text);
      return li;
    });
    list.replaceChildren(...rows);
  }

  // ---- Explaining a breach ------------------------------------------------------------------

  function breachKey(b) {
    return `${b.rulesetId || ''}|${b.ruleId}|${b.kind}|${b.start}`;
  }

  function breachWindow(b) {
    const start = b.start != null ? b.start : b.slots[0];
    const end = b.end != null ? b.end : b.slots[b.slots.length - 1] + 1;
    return [start, end];
  }

  function selectBreach(b, reveal) {
    selectedKey = b ? breachKey(b) : null;
    applySelection();
    if (b && reveal) {
      // The sheets fold away; open them to show the breach.
      $('#sheets-section').open = true;
      // A breach entirely before the sheets has no blocks of its own; show the first sheet.
      const i = b.slots.length ? b.slots[0] : FIRST * SLOTS_PER_DAY;
      const cell = sheets[Math.floor(i / SLOTS_PER_DAY)].cells.X[i % SLOTS_PER_DAY];
      cell.scrollIntoView({ block: 'center', inline: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  }

  function applySelection() {
    const n = selectedKey ? result.breaches.findIndex((b) => breachKey(b) === selectedKey) : -1;
    const b = n >= 0 ? result.breaches[n] : null;
    if (!b) selectedKey = null;
    const [from, to] = b ? breachWindow(b) : [-1, -1];
    const own = new Set(b ? b.slots : []);
    sheets.forEach((s, p) => {
      for (const row of ['W', 'R', 'X']) {
        s.cells[row].forEach((c, q) => {
          const i = p * SLOTS_PER_DAY + q;
          const inside = i >= from && i < to;
          c.classList.toggle('in-window', inside);
          c.classList.toggle('win-first', inside && i === from);
          c.classList.toggle('win-last', inside && i === to - 1);
          c.classList.toggle('selected', own.has(i));
        });
      }
    });
    document.querySelectorAll('.breach-item').forEach((li) => li.classList.toggle('selected', li.dataset.key === selectedKey));

    const panel = $('#breach-detail');
    panel.hidden = !b;
    document.body.classList.toggle('detail-open', !!b);
    if (!b) return;
    const rule = RULESETS[b.rulesetId || state.ruleset].rules.find((r) => r.id === b.ruleId);
    const d = rule ? describeRule(rule)
      : { work: 'After BFM (alternative compliance hours), a reset rest break of at least 48 continuous hours before driving under another work option', rest: '' };
    const tag = $('#detail-tag');
    tag.className = `severity${b.severity ? ` sev-${b.severity}` : ''}`;
    tag.textContent = severityLabel(b);
    $('#detail-title').textContent = b.ruleLabel;
    $('#detail-message').textContent = b.message;
    $('#detail-period').textContent = `${fmtTime(from)} to ${fmtTime(to)}`;
    $('#detail-limit').textContent = [d.work, d.rest].filter((t) => t && t !== '—').join('. ');
    $('#detail-count').textContent = `${n + 1} of ${result.breaches.length}`;
    $('#detail-prev').disabled = n === 0;
    $('#detail-next').disabled = n === result.breaches.length - 1;
  }

  function buildDetail() {
    $('#detail-close').addEventListener('click', () => selectBreach(null));
    const step = (delta) => {
      const n = result.breaches.findIndex((b) => breachKey(b) === selectedKey);
      const b = result.breaches[n + delta];
      if (b) selectBreach(b, true);
    };
    $('#detail-prev').addEventListener('click', () => step(-1));
    $('#detail-next').addEventListener('click', () => step(1));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && selectedKey) selectBreach(null);
    });
  }

  function formatHours(slots) {
    const hours = (slots * SLOT_MINUTES) / 60;
    return Number.isInteger(hours) ? String(hours) : hours.toFixed(2).replace(/0$/, '');
  }

  // Whether work on page p runs to midnight and stops there: the next sheet starts with rest,
  // or there is no next sheet. The change to rest is then shown at 24:00 on this sheet, with its
  // place and odometer, rather than at 00:00 on the next.
  function endsAtMidnight(p) {
    const next = (p + 1) * SLOTS_PER_DAY;
    return state.slots[next - 1] === 'W' && (next >= recordEnd() || state.slots[next] !== 'W');
  }

  function renderChanges(s, p) {
    const rows = [];
    for (let q = 0; q < SLOTS_PER_DAY; q++) {
      const i = p * SLOTS_PER_DAY + q;
      const v = state.slots[i];
      const prev = i > 0 ? state.slots[i - 1] : null;
      // A stop at midnight is on the sheet before, at 24:00.
      if (q === 0 && p > 0 && endsAtMidnight(p - 1)) continue;
      if (v && v !== prev) rows.push([i, v === 'W' ? 'Start work' : 'Start rest']);
      else if (!v && prev && q > 0) rows.push([i, prev === 'W' ? 'End work' : 'End rest']);
    }
    if (endsAtMidnight(p)) rows.push([(p + 1) * SLOTS_PER_DAY, 'Start rest', '24:00']);
    if (!rows.length) {
      const tr = el('tr', 'empty');
      const td = el('td', null, 'Changes appear here as you mark time on the graph.');
      td.colSpan = 4;
      tr.append(td);
      s.changesBody.replaceChildren(tr);
      return;
    }
    s.changesBody.replaceChildren(...rows.map(([i, label, time]) => {
      const tr = el('tr', label === 'Start work' ? 'to-work' : '');
      tr.append(el('td', 'time', time || clock(i)), el('td', null, label));
      for (const field of ['location', 'odometer']) {
        const td = el('td');
        const input = el('input', 'change-input');
        input.value = (state.changes[i] && state.changes[i][field]) || '';
        input.setAttribute('aria-label', `${field} at ${time || clock(i)}`);
        if (field === 'odometer') input.inputMode = 'numeric';
        input.dataset.slot = i;
        const keep = (v) => {
          state.changes[i] = { ...state.changes[i], [field]: v };
          save();
          if (field === 'odometer') checkOdometerOrder();
        };
        input.addEventListener('input', () => keep(input.value));
        td.append(input);
        attachCheck(input, field === 'odometer' ? 'odometer' : 'place', keep);
        if (field === 'odometer') {
          const warn = el('span', 'field-warning');
          warn.hidden = true;
          td.append(warn);
        }
        tr.append(td);
      }
      return tr;
    }));
  }

  function severityLabel(b) {
    return b.severity ? `${b.escalated ? 'escalated ' : ''}${b.severity} risk` : 'breach';
  }

  // Each breach in a list can be tapped to show it on the sheets.
  function breachItem(b) {
    const li = el('li', 'breach-item');
    li.dataset.key = breachKey(b);
    li.tabIndex = 0;
    li.setAttribute('role', 'button');
    const tag = el('span', `severity${b.severity ? ` sev-${b.severity}` : ''}`, severityLabel(b));
    li.append(tag, el('strong', null, `${b.ruleLabel}: `), document.createTextNode(b.message));
    const open = () => selectBreach(selectedKey === breachKey(b) ? null : b, true);
    li.addEventListener('click', open);
    li.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
    return li;
  }

  function renderSheetBreaches(s, list) {
    if (!list.length) {
      s.breaches.replaceChildren();
      return;
    }
    const ul = el('ul');
    ul.append(...list.map(breachItem));
    s.breaches.replaceChildren(el('h3', null, `Breaches found on this sheet (${list.length})`), ul);
  }

  const SUMMARY_SHOWN = 10;
  let summaryShowAll = false;

  function renderSummary() {
    const box = $('#summary');
    const hasWork = state.slots.includes('W');
    box.className = 'summary';
    // Nothing to report until work is marked: the box stays hidden.
    box.hidden = !hasWork && !result.breaches.length;
    if (box.hidden) {
      box.replaceChildren();
      return;
    }
    const count = result.breaches.length;
    box.classList.add(count ? 'bad' : 'good');
    const title = el('p', 'summary-title', count
      ? `${count} breach${count === 1 ? '' : 'es'} found ${underText()}`
      : `No breaches found ${underText()}`);
    const parts = [title];
    if (state.example) parts.push(el('p', 'facts', 'These are example entries. Clear all to enter your own.'));
    if (count) {
      // A long list would push the sheets far down the page (on a phone, dozens of screens), so
      // the first few show, with a button for the rest. Every breach is still red on its sheet
      // and listed under it.
      if (count <= SUMMARY_SHOWN) summaryShowAll = false;
      const ul = el('ul');
      ul.append(...(summaryShowAll ? result.breaches : result.breaches.slice(0, SUMMARY_SHOWN)).map(breachItem));
      parts.push(ul);
      if (count > SUMMARY_SHOWN) {
        const more = el('button', 'summary-more', summaryShowAll ? `Show the first ${SUMMARY_SHOWN} only` : `Show all ${count} breaches`);
        more.type = 'button';
        more.setAttribute('aria-expanded', String(summaryShowAll));
        more.addEventListener('click', () => {
          summaryShowAll = !summaryShowAll;
          renderSummary();
          applySelection();
          $('#summary .summary-more').focus();
        });
        parts.push(more);
      }
    }
    const total = state.slots.filter((v, i) => v === 'W' && i >= FIRST * SLOTS_PER_DAY && i < recordEnd()).length;
    const facts = [`Total work across the ${MAIN_SHEETS + extraSheets()} sheets: ${formatDuration(total)}.`];
    const before = state.slots.filter((v, i) => v === 'W' && i < FIRST * SLOTS_PER_DAY).length;
    if (before) facts.push(`Work on the day before: ${formatDuration(before)}.`);
    if (result.longNight.size) facts.push(`Long/night work: ${formatDuration(result.longNight.size)}.`);
    const prior = priorSlots();
    for (const rule of RULESETS[startRuleset()].rules) {
      const key = priorKey(rule);
      if (key && prior[key] != null) {
        const days = rule.period / SLOTS_PER_DAY;
        facts.push(`${rule.maxLongNight != null ? 'Long/night work' : 'Work'} in the ${days - priorSheets()} days before: ${formatDuration(prior[key])}, checked with ${sheetsText()} against the ${days}-day limit.`);
      }
    }
    parts.push(el('p', 'facts', facts.join(' ')));
    // Time before the sheets that wasn't entered is taken to have met the rules: one short line.
    const noPrior = priorRules().length && !Object.keys(prior).length;
    if (result.unchecked.length || noPrior) {
      parts.push(el('p', 'facts assumed', 'Work and rest before these sheets haven\'t been entered, so they\'re taken to have met the rules. To check the longer periods in full, enter them under "Work before these sheets".'));
    }
    if (result.notes.length) {
      const notes = el('ul', 'notes');
      notes.append(...result.notes.map((n) => el('li', null, n)));
      parts.push(notes);
    }
    box.replaceChildren(...parts);
  }

  // ---- Work before the sheets --------------------------------------------------------------

  // Hours as typed: "38", "38.5", "38,5" or "38:30". Work rounds up to the next 15 minutes, as in
  // a written work diary. Null for an empty box, NaN for something that isn't hours.
  // Whole hours only. Null for an empty box, NaN for anything else.
  // Hours in quarter hours: whole hours, or ending in .25, .5, .50 or .75. Null for an empty box,
  // NaN for anything else. Returned in 15-minute slots.
  const QUARTER_HOURS = /^(?:\d+(?:\.(?:25|5|50|75))?|\.(?:25|5|50|75))$/;
  const QUARTER_HELP = 'Enter hours in quarter hours, like 38, 38.25, 38.5 or 38.75';
  function parseHours(text, maxHours) {
    const t = String(text || '').trim();
    if (!t) return null;
    if (!QUARTER_HOURS.test(t) || Number(t) > maxHours) return NaN;
    return Math.round(Number(t) * (60 / SLOT_MINUTES));
  }

  // The rules of the current work option that take an earlier total.
  function priorRules() {
    return RULESETS[startRuleset()].rules.filter((rule) => priorKey(rule));
  }

  function priorSlots() {
    const out = {};
    for (const rule of priorRules()) {
      const key = priorKey(rule);
      const days = rule.period / SLOTS_PER_DAY - priorSheets();
      const slots = parseHours(state.prior[key], days * 24);
      if (slots != null && !Number.isNaN(slots)) out[key] = slots;
    }
    return out;
  }

  let earlierBuiltFor = '';

  // The boxes are only rebuilt when the work option or dates change, so reset them directly.
  function clearEarlierBoxes() {
    document.querySelectorAll('#earlier-fields input, #rest-fields input').forEach((input) => {
      input.value = '';
    });
    document.querySelectorAll('#rest-fields select').forEach((select) => {
      select.value = '';
    });
    document.querySelectorAll('#rest-fields input[type=checkbox]').forEach((box) => {
      box.checked = false;
    });
  }

  // ---- Rest before the sheets ---------------------------------------------------------------

  // Which questions the current work option needs.
  function restQuestions() {
    const rules = RULESETS[startRuleset()].rules;
    const days = (rule) => rule.period / SLOTS_PER_DAY;
    return {
      lastRest: rules.some((r) => (r.restBlocks && r.restBlocks.count === 1 && r.restBlocks.length >= H(24) &&
        r.period === 7 * SLOTS_PER_DAY) || r.betweenRests),
      workSince: rules.some((r) => r.betweenRests),
      nights: rules.filter((r) => r.nightRests && r.period >= 7 * SLOTS_PER_DAY),
      longRests: rules.filter((r) => r.restBlocks && r.restBlocks.count > 1 && r.restBlocks.length >= H(24)),
      days,
    };
  }

  // The answers in the form the rules engine takes. Blank answers are left out.
  function historyOpts() {
    const h = state.history;
    const q = restQuestions();
    const out = {};
    if (q.lastRest && h.lastRestDay && h.lastRestTime) {
      const day = Math.round((new Date(`${h.lastRestDay}T00:00`) - pageDate(0)) / 86400000);
      const [hh, mm] = h.lastRestTime.split(':').map(Number);
      out.lastLongRestEnd = day * SLOTS_PER_DAY + Math.floor((hh * 60 + mm) / SLOT_MINUTES);
    }
    if (q.workSince && out.lastLongRestEnd != null) {
      const since = parseHours(h.workSince, 28 * 24);
      if (since != null && !Number.isNaN(since)) out.workSinceLongRest = since;
    }
    const nights = {};
    for (const rule of q.nights) {
      const key = `night-${q.days(rule)}`;
      const a = h.nights[key];
      if (a && a.count !== '' && a.count != null) nights[key] = { count: Number(a.count), consecutive: !!a.consecutive };
    }
    if (Object.keys(nights).length) out.nights = nights;
    if (h.nightBefore) out.nightBefore = h.nightBefore === 'yes';
    // The night into the first sheet counted is never on the sheets: it is before them.
    out.dayBeforeRecorded = false;
    const longRests = {};
    for (const rule of q.longRests) {
      const key = `long-${q.days(rule)}`;
      if (h.longRests[key] !== '' && h.longRests[key] != null) longRests[key] = Number(h.longRests[key]);
    }
    if (Object.keys(longRests).length) out.longRests = longRests;
    return out;
  }

  function setHistory(change) {
    state.history = { ...state.history, ...change };
    update(true);
  }

  function selectOf(id, label, options, value, onChange) {
    const select = el('select');
    select.id = id;
    select.setAttribute('aria-label', label);
    select.append(...options.map(([v, text]) => {
      const opt = el('option', null, text);
      opt.value = v;
      return opt;
    }));
    select.value = value || '';
    select.addEventListener('change', () => onChange(select.value));
    return select;
  }

  let restBuiltFor = '';

  function renderRestBefore() {
    const q = restQuestions();
    const wrap = $('#rest-before');
    const fields = $('#rest-fields');
    const any = q.lastRest || q.nights.length || q.longRests.length;
    wrap.hidden = !any;
    const signature = `${startRuleset()}|${state.startDate}|${state.showDayBefore}|${priorSheets()}`;
    if (signature === restBuiltFor) {
      syncRestFields();
      return;
    }
    restBuiltFor = signature;
    const h = state.history;
    const out = [];
    const field = (labelText, help, ...controls) => {
      const f = el('div', 'earlier-field');
      f.append(el('span', 'earlier-label', labelText));
      if (help) f.append(el('span', 'earlier-dates', help));
      const row = el('span', 'earlier-input');
      row.append(...controls);
      f.append(row);
      return f;
    };

    if (q.lastRest) {
      // Any day from 4 weeks before the first sheet up to the first sheet.
      const days = [['', 'Not entered']];
      for (let p = FIRST - 27; p <= FIRST; p++) days.push([isoDate(pageDate(p)), formatDate(pageDate(p))]);
      const times = [['', '—']];
      for (let k = 0; k < SLOTS_PER_DAY; k++) times.push([clock(k), clock(k)]);
      out.push(field('When your last 24-hour rest ended', 'The end of your most recent 24 continuous hours of stationary rest before the sheets.',
        selectOf('rest-last-day', 'Day your last 24-hour rest ended', days, h.lastRestDay, (v) => setHistory({ lastRestDay: v, lastRestTime: h.lastRestTime || (v ? '06:00' : '') })),
        selectOf('rest-last-time', 'Time your last 24-hour rest ended', times, h.lastRestTime, (v) => setHistory({ lastRestTime: v }))));
    }
    if (q.workSince) {
      const input = el('input');
      input.id = 'rest-work-since';
      input.inputMode = 'numeric';
      input.autocomplete = 'off';
      input.placeholder = 'e.g. 40';
      input.value = h.workSince || '';
      input.addEventListener('input', () => setHistory({ workSince: input.value }));
      out.push(field(`Work since then, before ${SHEET_NAMES[firstCounted()]}`, 'For the 84 hours between 24-hour rests. Needs the date above. In quarter hours, rounded up.', input, el('span', null, 'hours')));
      attachCheck(input, 'hoursSince');
    }
    for (const rule of q.longRests) {
      const days = q.days(rule);
      const key = `long-${days}`;
      const before = days - priorSheets();
      const counts = [['', 'Not entered']];
      for (let c = 0; c <= rule.restBlocks.count; c++) counts.push([String(c), String(c)]);
      out.push(field(`24-hour rests in the ${before} days before`, `${formatDate(pageDate(firstCounted() - before))} to ${formatDate(pageDate(firstCounted() - 1))} · for the ${days}-day rule (${rule.restText.toLowerCase()})`,
        selectOf(`rest-${key}`, `24-hour rests in the ${before} days before`, counts, h.longRests[key] == null ? '' : String(h.longRests[key]),
          (v) => setHistory({ longRests: { ...state.history.longRests, [key]: v } }))));
    }
    for (const rule of q.nights) {
      const days = q.days(rule);
      const key = `night-${days}`;
      const before = days - priorSheets();
      const a = h.nights[key] || {};
      const counts = [['', 'Not entered']];
      for (let c = 0; c <= before; c++) counts.push([String(c), String(c)]);
      const controls = [selectOf(`rest-${key}`, `Night rest breaks in the ${before} days before`, counts, a.count == null ? '' : String(a.count),
        (v) => setHistory({ nights: { ...state.history.nights, [key]: { ...state.history.nights[key], count: v } } }))];
      if (rule.nightRests.consecutive) {
        const label = el('label', 'earlier-check');
        const box = el('input');
        box.type = 'checkbox';
        box.id = `rest-${key}-consecutive`;
        box.checked = !!a.consecutive;
        box.addEventListener('change', () => setHistory({ nights: { ...state.history.nights, [key]: { ...state.history.nights[key], consecutive: box.checked } } }));
        label.append(box, document.createTextNode(' 2 of them on consecutive nights'));
        controls.push(label);
      }
      out.push(field(`Night rest breaks in the ${before} days before`,
        `${formatDate(pageDate(firstCounted() - before))} to ${formatDate(pageDate(firstCounted() - 1))}, counting the night into ${SHEET_NAMES[firstCounted()]} · for the ${days}-day rule (${rule.restText.toLowerCase()})`,
        ...controls));
    }
    if (q.nights.some((r) => r.nightRests.consecutive)) {
      out.push(field(`Was the night into ${SHEET_NAMES[firstCounted()]} a night rest break?`, 'At least 7 hours stationary rest between 10pm and 8am. It can pair with a night rest break on the sheets.',
        selectOf('rest-night-before', 'Night into the first sheet', [['', 'Not entered'], ['yes', 'Yes'], ['no', 'No']], h.nightBefore,
          (v) => setHistory({ nightBefore: v }))));
    }
    fields.replaceChildren(...out);
  }

  // Shows the stored answers in the dropdowns, except one the driver is using right now.
  function syncRestFields() {
    const h = state.history;
    const set = (id, value) => {
      const node = document.getElementById(id);
      if (node && document.activeElement !== node) node.value = value == null ? '' : String(value);
    };
    set('rest-last-day', h.lastRestDay);
    set('rest-last-time', h.lastRestTime);
    for (const [key, a] of Object.entries(h.nights || {})) set(`rest-${key}`, a && a.count);
    for (const [key, v] of Object.entries(h.longRests || {})) set(`rest-${key}`, v);
    set('rest-night-before', h.nightBefore);
  }

  // How many sheets go with the totals: 1, 2 or 3. The days before change to suit.
  function syncPriorChoice() {
    const k = priorSheets();
    $('#prior-sheets-help').textContent = `The dates below plus ${sheetsText()} make up each period, ending with ${priorEndName()} (${formatDate(pageDate(firstCounted() + k - 1))}).`;
  }

  // Rebuilt only when the work option or dates change, so typing in a box keeps its focus.
  function renderEarlier() {
    const section = $('#earlier');
    const fields = $('#earlier-fields');
    const rules = priorRules();
    section.hidden = !rules.length;
    syncPriorChoice();
    const signature = `${startRuleset()}|${state.startDate}|${priorSheets()}|${state.showDayBefore}`;
    if (signature !== earlierBuiltFor) {
      earlierBuiltFor = signature;
      fields.replaceChildren(...rules.map((rule) => {
        const key = priorKey(rule);
        const days = rule.period / SLOTS_PER_DAY - priorSheets();
        const longNight = rule.maxLongNight != null;
        const d = describeRule(rule);
        const field = el('div', 'earlier-field');
        field.dataset.key = key;
        const id = `earlier-${key}`;
        const label = el('label', 'earlier-label', `${longNight ? 'Long/night work' : 'Work'} in the ${days} days before`);
        label.htmlFor = id;
        const dates = el('span', 'earlier-dates',
          `${formatDate(pageDate(firstCounted() - days))} to ${formatDate(pageDate(firstCounted() - 1))} · for the ${days + priorSheets()}-day limit, ending with ${priorEndName()} (${d.work.toLowerCase()})`);
        const row = el('span', 'earlier-input');
        const input = el('input');
        input.id = id;
        input.inputMode = 'numeric';
        input.autocomplete = 'off';
        input.placeholder = 'e.g. 38';
        input.value = state.prior[key] || '';
        input.addEventListener('input', () => {
          state.prior = { ...state.prior, [key]: input.value };
          update(true);
        });
        row.append(input, el('span', null, 'hours'));
        const error = el('span', 'earlier-error', `${QUARTER_HELP}, up to ${days * 24}. Round up to the next quarter hour.`);
        error.hidden = true;
        const warning = el('span', 'earlier-error earlier-warning');
        warning.hidden = true;
        field.append(label, dates, row, error, warning);
        if (longNight) {
          field.append(el('span', 'earlier-help', 'Long/night work is work between midnight and 6am, plus work over 12 hours in any 24 hours.'));
        }
        return field;
      }));
    }
    // Each total is only used for its own period, so they are never added together. A longer
    // period's days include the shorter one's, so its total can't be smaller.
    const totals = priorSlots();
    const workKeys = Object.keys(totals).filter((k) => k.startsWith('work-'))
      .sort((a, b) => Number(a.split('-')[1]) - Number(b.split('-')[1]));
    for (const field of fields.children) {
      const key = field.dataset.key;
      const rule = rules.find((r) => priorKey(r) === key);
      const days = rule.period / SLOTS_PER_DAY - priorSheets();
      const bad = Number.isNaN(parseHours(state.prior[key], days * 24));
      field.classList.toggle('invalid', bad);
      field.querySelector('.earlier-error').hidden = !bad;
      const warning = field.querySelector('.earlier-warning');
      const shorter = workKeys.filter((k) => k !== key && Number(k.split('-')[1]) < Number(key.split('-')[1]))
        .find((k) => totals[key] != null && totals[k] > totals[key]);
      warning.hidden = !shorter;
      if (shorter) {
        const shorterDays = Number(shorter.split("-")[1]) - priorSheets();
        warning.textContent = `These ${days} days include the ${shorterDays} days above (${formatDuration(totals[shorter])}), so this total should be at least that.`;
      }
    }
  }

  function limitRows(ruleset) {
    return ruleset.rules.map((rule) => {
      const d = describeRule(rule);
      const tr = el('tr');
      tr.append(el('td', null, d.period), el('td', null, d.work), el('td', null, d.rest), el('td', 'risk', d.risk));
      return tr;
    });
  }

  // The limits for the work option at the top, then any other options the sheets use.
  function renderLimits(ruleset) {
    const used = [...new Set(optionSegments().map((g) => g.rulesetId))].map((id) => RULESETS[id]);
    const all = [ruleset, ...used.filter((rs) => rs !== ruleset)];
    $('#limits-name').textContent = all.length > 1 ? all.map((rs) => rs.name).join(', ') : ruleset.name;
    $('#limits-source').textContent = ruleset.source;
    $('#caution-two-up').hidden = !all.some((rs) => rs.twoUp);
    $('#caution-alternative').hidden = !all.some((rs) => rs.alternative);
    $('#limits-body').replaceChildren(...limitRows(ruleset));
    $('#limits-more').replaceChildren(...all.slice(1).map((rs) => {
      const part = el('div', 'limits-part');
      const table = el('table');
      const head = el('thead');
      const tr = el('tr');
      for (const t of ['Time period', 'Maximum work', 'Minimum rest', 'Risk category if work is over']) tr.append(el('th', null, t));
      head.append(tr);
      const body = el('tbody');
      body.append(...limitRows(rs));
      table.append(head, body);
      const scroll = el('div', 'table-scroll');
      scroll.append(table);
      part.append(el('h3', 'limits-sub', rs.name), el('p', 'source', `Source: ${rs.source}.`), scroll);
      return part;
    }));
  }

  // For "Compare two exports" (compare.js): checks an export's entries exactly as this page would
  // if they were imported, including its own accreditation hours, personal use and the work
  // before its sheets, then puts this page's own entries back. Returns null if they can't be read.
  window.checkExport = (entries) => {
    const other = fromSaved(cleanSaved({ ...entries, dateChosen: true }));
    if (!other) return null;
    const keep = { state, personal };
    try {
      state = other;
      state.ach = cleanAch(state.ach);
      setAch(state.ach);
      const checked = checkWithPersonalUse(recordSlots(), { fmtTime, prior: priorSlots(), history: historyOpts(), ...priorOpts(), segments: optionSegments() });
      for (const v of Object.values(personal.byPage)) if (!v.ok) checked.notes.push(v.text);
      return { entries: other, result: checked, under: underText(), from: firstCounted(), to: recordEnd() / SLOTS_PER_DAY, severityLabel };
    } finally {
      state = keep.state;
      personal = keep.personal;
      setAch(state.ach);
    }
  };

  // A blank set of sheets for a new driver in "Two drivers" (compare.js): the first sheet today.
  window.blankEntries = () => ({ ...defaultState(), dateChosen: true });

  // Installed as an app, the page keeps working offline. Not available when opened as a file.
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  // The fold-away sections always start closed, including when the phone brings the page back
  // from memory (e.g. going back to it) with them left open.
  // On opening, only the work diary sheets are open; every other section is folded away.
  function resetFolds() {
    document.querySelectorAll('details.fold, details.limits').forEach((d) => { d.open = false; });
    $('#sheets-section').open = true;
    // The summary's long breach list goes back to its first few too.
    if (summaryShowAll) { summaryShowAll = false; renderSummary(); }
  }
  window.addEventListener('pageshow', resetFolds);

  // The navigation bar: each link opens its section (if it folds away) and scrolls to it.
  document.querySelectorAll('.page-nav a').forEach((link) => {
    link.addEventListener('click', (e) => {
      const smoothTop = !matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (link.getAttribute('href') === '#top') {
        e.preventDefault();
        window.scrollTo({ top: 0, behavior: smoothTop ? 'smooth' : 'auto' });
        return;
      }
      const target = document.querySelector(link.getAttribute('href'));
      if (!target) return;
      e.preventDefault();
      const fold = target.matches('details') ? target : target.querySelector(':scope > details');
      if (fold) fold.open = true;
      const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
      target.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
    });
  });

  // "Your accreditation hours": the ACH table of hours. Each box changes the ACH limits straight
  // away; a box left empty sets no limit for that row.
  function buildAch() {
    const box = $('#ach-table');
    if (!box) return;
    const inputs = {};
    const num = (key, label) => {
      const input = el('input', 'ach-input');
      input.type = 'text';
      input.inputMode = 'decimal';
      input.autocomplete = 'off';
      input.dataset.key = key;
      input.setAttribute('aria-label', label);
      inputs[key] = input;
      return input;
    };
    const row = (title, ...parts) => {
      const r = el('div', 'ach-row');
      const t = el('div', 'ach-period', title);
      const body = el('div', 'ach-limits');
      for (const part of parts) body.append(typeof part === 'string' ? document.createTextNode(part) : part);
      r.append(t, body);
      return r;
    };
    const consecutive = el('label', 'ach-check');
    const consecutiveBox = el('input');
    consecutiveBox.type = 'checkbox';
    consecutive.append(consecutiveBox, document.createTextNode(' 2 of them on consecutive days'));
    const kindGroup = el('span', 'ach-kind');
    const kindBoxes = {};
    for (const [value, text] of [['ach', 'ACH (accreditation from 1 August 2026)'], ['afm', 'AFM (accreditation granted before then)']]) {
      const l = el('label', 'ach-check');
      const r = el('input');
      r.type = 'radio';
      r.name = 'ach-kind';
      r.value = value;
      kindBoxes[value] = r;
      l.append(r, document.createTextNode(` ${text}`));
      kindGroup.append(l);
    }
    const consecutive2 = el('label', 'ach-check');
    const consecutiveBox2 = el('input');
    consecutiveBox2.type = 'checkbox';
    consecutive2.append(consecutiveBox2, document.createTextNode(' 2 of them on consecutive days'));
    box.replaceChildren(
      row('These hours are', kindGroup),
      el('h3', 'ach-sub', 'Solo driver'),
      row('Short periods',
        'In any ', num('s1p', 'First short period, hours'), ' hours, max ', num('s1w', 'First short period, maximum work hours'), ' hours work', el('br'),
        'In any ', num('s2p', 'Second short period, hours'), ' hours, max ', num('s2w', 'Second short period, maximum work hours'), ' hours work', el('br'),
        'In any ', num('s3p', 'Third short period, hours'), ' hours, max ', num('s3w', 'Third short period, maximum work hours'), ' hours work'),
      row('In any 24 hours', 'Max ', num('d1w', '24 hours, maximum work hours'), ' hours work, and ', num('d1r', '24 hours, continuous stationary rest hours'), ' continuous hours stationary rest'),
      row('In any 7 days', 'Max ', num('w7w', '7 days, maximum work hours'), ' hours work, and max ', num('w7ln', '7 days, maximum long/night work hours'), ' hours long/night work'),
      row('In any 14 days', 'Max ', num('d14w', '14 days, maximum work hours'), ' hours work, ', num('d14r24', '14 days, number of 24-hour rests'),
        ' blocks of 24 continuous hours stationary rest, and ', num('d14n', '14 days, number of night rest breaks'), ' night rest breaks', consecutive),
      row('Between 24-hour rests', 'Max ', num('b84', 'Maximum work hours between 24-hour rest breaks'), ' hours work'),
      el('h3', 'ach-sub', 'Two-up driver'),
      row('In any 24 hours', 'Max ', num('t24w', 'Two-up, 24 hours, maximum work hours'), ' hours work'),
      row('Longer period', 'In any ', num('t82p', 'Two-up, longer period, hours'), ' hours, ', num('t82r', 'Two-up, longer period, continuous stationary rest hours'), ' continuous hours stationary rest'),
      row('In any 7 days', 'Max ', num('t7w', 'Two-up, 7 days, maximum work hours'), ' hours work, ', num('t7r24', 'Two-up, 7 days, number of 24-hour rests'),
        ' blocks of 24 continuous hours stationary rest, and another ', num('t7b', 'Two-up, 7 days, rest hours in blocks of 7 hours'), ' hours stationary rest in blocks of at least 7 continuous hours'),
      row('In any 14 days', 'Max ', num('t14w', 'Two-up, 14 days, maximum work hours'), ' hours work, and ', num('t14n', 'Two-up, 14 days, number of night rest breaks'), ' night rest breaks', consecutive2),
    );
    const warn = $('#ach-warning');
    const show = () => {
      for (const [key, input] of Object.entries(inputs)) {
        if (document.activeElement !== input) input.value = state.ach[key] === '' ? '' : String(state.ach[key]);
      }
      consecutiveBox.checked = state.ach.d14c;
      consecutiveBox2.checked = state.ach.t14c;
      kindBoxes[state.ach.kind].checked = true;
      const outside = [];
      if (state.ach.d1w !== '' && state.ach.d1w > 15.5) outside.push('more than 15½ hours work in 24 hours');
      if (state.ach.d1r === '' || state.ach.d1r < 7) outside.push('less than 7 continuous hours stationary rest in 24 hours');
      if (state.ach.t24w !== '' && state.ach.t24w > 15.5) outside.push('more than 15½ hours work in 24 hours for a two-up driver');
      warn.hidden = !outside.length;
      warn.textContent = outside.length
        ? `Check your certificate: this table allows ${outside.join(' and ')}, which is outside the legislated outer limits for alternative compliance hours. Work beyond those limits is an escalated risk breach.`
        : '';
    };
    const apply = () => {
      setAch(state.ach);
      save();
      earlierBuiltFor = '';
      restBuiltFor = '';
      show();
      update(true);
    };
    for (const [key, input] of Object.entries(inputs)) {
      input.addEventListener('change', () => {
        const v = input.value.trim();
        const cleaned = cleanAch({ ...state.ach, [key]: v === '' ? '' : v });
        const ok = v === '' || cleaned[key] === Number(v);
        input.classList.toggle('invalid', !ok);
        input.title = ok ? '' : 'Enter hours in quarter hours (.25, .5 or .75), or leave it empty for no limit';
        if (!ok) return;
        state.ach = cleaned;
        apply();
      });
    }
    for (const r of Object.values(kindBoxes)) {
      r.addEventListener('change', () => {
        if (!r.checked) return;
        state.ach = { ...state.ach, kind: r.value };
        apply();
      });
    }
    consecutiveBox.addEventListener('change', () => {
      state.ach = { ...state.ach, d14c: consecutiveBox.checked };
      apply();
    });
    consecutiveBox2.addEventListener('change', () => {
      state.ach = { ...state.ach, t14c: consecutiveBox2.checked };
      apply();
    });
    $('#ach-reset').addEventListener('click', () => {
      state.ach = { ...ACH_DEFAULTS };
      for (const input of Object.values(inputs)) { input.classList.remove('invalid'); input.title = ''; }
      apply();
    });
    for (const [button, id] of [['#ach-use', ACH_ID], ['#ach-use-two-up', ACH2_ID]]) {
      $(button).addEventListener('click', () => {
        state.ruleset = id;
        $('#ruleset').value = id;
        update(true);
        $('#ruleset').scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
    show();
  }

  buildControls();
  buildImportExport();
  buildAch();
  buildPrintOption();
  buildPlanControls();
  buildDetail();
  for (let p = 0; p < PAGES; p++) buildSheet(p);
  buildDayBeforeToggle();
  if (saved) update(true);
  else loadExample();

  // Keep the time now and the next limits current.
  const tick = () => {
    renderPlanner();
    markNow();
  };
  setInterval(tick, 30000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) tick();
  });
})();
