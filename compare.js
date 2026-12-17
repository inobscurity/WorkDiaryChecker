// Two drivers: draw two drivers' work diaries, or load them from exports, on the same daily sheets
// (Driver 1 in blue, Driver 2 in orange), with the times they differ shaded, each driver's places
// and odometer readings, and each driver's breaches as found by the main checker. Each driver can
// be exported as a normal checker file, or both together in one file. Kept in this browser
// separately from the page's own entries, which are never touched.
(() => {
  const E = window.EWD;
  const SPD = E.SLOTS_PER_DAY;
  const SLOT_MIN = (24 * 60) / SPD;
  const EXPORT_APP = 'Work Diary Checker';
  const BOTH_KIND = 'two-drivers';
  const MAX_SHEETS = 28;
  const SVG = 'http://www.w3.org/2000/svg';
  const STORE = /\/test\//.test(location.pathname) ? 'ewd-checker-test-two-drivers' : 'ewd-checker-two-drivers';
  const WHO = ['a', 'b'];
  const TITLE = { a: 'Driver 1', b: 'Driver 2' };
  const SHORT = { a: 'D1', b: 'D2' };

  // Each driver's entries, as the main checker keeps them (null: none yet), and whose line a tap
  // or drag on the sheets draws.
  const drivers = { a: null, b: null };
  let drawing = 'a';
  // Each driver's entries as checked and laid out by day, worked out again after each change.
  let view = { a: null, b: null };

  const $ = (sel) => document.querySelector(sel);
  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function svgEl(tag, attrs) {
    const node = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  }

  // Dates as day numbers, so the two drivers line up by date.
  const dayNo = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000); };
  const dayText = (n) => new Date(n * 86400000).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const clock = (slot) => { const m = slot * SLOT_MIN; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
  const hm = (slots) => { const m = slots * SLOT_MIN; const h = Math.floor(m / 60); return h && m % 60 ? `${h}h ${m % 60}m` : h ? `${h}h` : `${m % 60}m`; };
  const nameOf = (which) => (drivers[which] && String(drivers[which].driver || '').trim()) || TITLE[which];
  const longName = (which) => (drivers[which] && String(drivers[which].driver || '').trim() ? `${TITLE[which]} (${nameOf(which)})` : TITLE[which]);

  // ---- Keeping the two drivers ----

  function save() {
    try { localStorage.setItem(STORE, JSON.stringify({ a: drivers.a, b: drivers.b, drawing })); } catch (e) { /* no storage: kept until the page closes */ }
  }
  function restore() {
    try {
      const v = JSON.parse(localStorage.getItem(STORE));
      if (!v) return;
      for (const which of WHO) if (v[which]) drivers[which] = cleaned(v[which]);
      if (WHO.includes(v.drawing)) drawing = v.drawing;
    } catch (e) { /* nothing kept */ }
  }
  // Entries made safe and up to date by the main checker, as an import would be.
  function cleaned(entries) {
    const checked = window.checkExport ? window.checkExport(entries) : null;
    return checked ? checked.entries : null;
  }

  // ---- Reading each driver for the sheets ----

  // One driver laid out by day: { days: Map(dayNo -> { page, slots, marks, breach, breaches }),
  // first, last, count, under }. Checked by the main checker itself (app.js), exactly as if the
  // entries were imported: its own work options, accreditation hours, personal use and work before
  // its sheets. The sheets shown are those in use: the day before when it's shown, the three
  // sheets and any extra.
  function readDriver(entries) {
    const checked = window.checkExport(entries);
    if (!checked) return null;
    const s = checked.entries;
    const slots = s.slots;
    const from = checked.from;
    const to = checked.to;
    // Page 1 is the first sheet; page 0 the day before it.
    const start = dayNo(s.startDate) - 1;
    // The places and odometer readings, as the printout shows them: only at a work/rest change,
    // and where work runs up to midnight, at 24:00 on that day's sheet rather than 00:00 on the next.
    const changes = s.changes || {};
    const clean = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
    const end = to * SPD;
    const endsAtMidnight = (p) => { const next = (p + 1) * SPD; return slots[next - 1] === 'W' && (next >= end || slots[next] !== 'W'); };
    // The work/rest changes on a page: [q, label], with q === SPD for a stop at midnight.
    const changesOn = (p) => {
      const out = [];
      const base = p * SPD;
      for (let q = 0; q < SPD; q++) {
        const i = base + q;
        if (q === 0 && p > 0 && endsAtMidnight(p - 1)) continue;
        if (slots[i] !== (i > 0 ? slots[i - 1] : null)) out.push([q, slots[i] === 'W' ? 'Start work' : 'Start rest']);
      }
      if (endsAtMidnight(p)) out.push([SPD, 'Start rest']);
      return out;
    };
    const breaches = checked.result.breaches;
    const inBreach = new Set();
    breaches.forEach((br) => br.slots.forEach((i) => inBreach.add(i)));
    const days = new Map();
    for (let p = from; p < to; p++) {
      const base = p * SPD;
      const changeList = changesOn(p);
      const marks = changeList.map(([q]) => {
        const c = changes[base + q] || {};
        return { q, place: clean(c.location, 60), odometer: clean(c.odometer, 20) };
      }).filter((m) => m.place || m.odometer);
      const breach = new Set();
      for (let q = 0; q < SPD; q++) if (inBreach.has(base + q)) breach.add(q);
      days.set(start + p, {
        page: p, slots: slots.slice(base, base + SPD), pair: (s.pair || []).slice(base, base + SPD).map((v) => (v ? 1 : 0)), changes: changeList, marks, breach,
        breaches: breaches.filter((br) => br.slots.length && Math.floor(br.slots[0] / SPD) === p),
      });
    }
    return { days, first: start + from, last: start + to - 1, count: breaches.length, under: checked.under.replace(/^under /, ''), severityLabel: checked.severityLabel };
  }

  // ---- The daily sheet ----

  // Draws both drivers on one sheet's graph: a work row and a rest row, Driver 1's line just above
  // Driver 2's, each in red where it's in breach, with the times they differ shaded.
  function drawGraph(svg, a, b, breachA, breachB) {
    svg.replaceChildren();
    for (let q = 0; q < SPD; q++) {
      if (a && b && a[q] !== b[q]) svg.append(svgEl('rect', { x: q * 10, y: 0, width: 10, height: 120, class: 'cmp-diff' }));
    }
    svg.append(svgEl('line', { x1: 0, y1: 60, x2: 960, y2: 60, class: 'cmp-grid' }));
    for (let h = 0; h <= 24; h++) svg.append(svgEl('line', { x1: h * 40, y1: 0, x2: h * 40, y2: 120, class: h % 6 ? 'cmp-grid' : 'cmp-grid cmp-grid-6' }));
    const line = (slots, workY, restY, cls) => {
      if (!slots) return;
      let d = '';
      for (let q = 0; q < SPD; q++) {
        const y = slots[q] === 'W' ? workY : restY;
        d += q === 0 ? `M0 ${y}` : `V${y}`;
        d += `H${(q + 1) * 10}`;
      }
      svg.append(svgEl('path', { d, class: `cmp-line ${cls}` }));
    };
    line(b, 36, 96, 'cmp-b');
    line(a, 24, 84, 'cmp-a');
    // Work that breaks a limit in red, as on the main sheets, with the stroke up into it and
    // down out of it.
    const red = (slots, breach, workY, restY) => {
      if (!slots || !breach) return;
      for (let q = 0; q < SPD; q++) {
        if (slots[q] !== 'W' || !breach.has(q)) continue;
        svg.append(svgEl('line', { x1: q * 10, y1: workY, x2: q * 10 + 10, y2: workY, class: 'cmp-line cmp-breach' }));
        if (q > 0 && slots[q - 1] !== 'W') svg.append(svgEl('line', { x1: q * 10, y1: workY, x2: q * 10, y2: restY, class: 'cmp-line cmp-breach' }));
        if (q < SPD - 1 && slots[q + 1] !== 'W') svg.append(svgEl('line', { x1: q * 10 + 10, y1: workY, x2: q * 10 + 10, y2: restY, class: 'cmp-line cmp-breach' }));
      }
    };
    red(b, breachB, 36, 96);
    red(a, breachA, 24, 84);
  }

  // Tap or drag along the Work row or the Rest row to draw the chosen driver's line, as on the
  // main sheets. The line redraws as you go; the checks run again when you let go.
  function makeDrawable(svg, n) {
    let paint = null;
    let last = null;
    const slotAt = (e) => {
      const r = svg.getBoundingClientRect();
      return { q: Math.max(0, Math.min(SPD - 1, Math.floor(((e.clientX - r.left) / r.width) * SPD))), row: e.clientY - r.top < r.height / 2 ? 'W' : 'R' };
    };
    const day = () => view[drawing] && view[drawing].days.get(n);
    const set = (q0, q1) => {
      const d = day();
      const entries = drivers[drawing];
      for (let q = Math.min(q0, q1); q <= Math.max(q0, q1); q++) {
        entries.slots[d.page * SPD + q] = paint;
        d.slots[q] = paint;
      }
      const other = drawing === 'a' ? 'b' : 'a';
      const o = view[other] && view[other].days.get(n);
      const mine = d.slots;
      drawGraph(svg, drawing === 'a' ? mine : o && o.slots, drawing === 'b' ? mine : o && o.slots, null, null);
    };
    svg.addEventListener('pointerdown', (e) => {
      if (!day() || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault();
      const at = slotAt(e);
      paint = at.row;
      last = at.q;
      svg.setPointerCapture(e.pointerId);
      set(at.q, at.q);
    });
    svg.addEventListener('pointermove', (e) => {
      if (paint == null) return;
      const at = slotAt(e);
      if (at.q === last) return;
      set(last, at.q);
      last = at.q;
    });
    const finish = () => {
      if (paint == null) return;
      paint = null;
      save();
      render();
    };
    svg.addEventListener('pointerup', finish);
    svg.addEventListener('pointercancel', finish);
  }

  // A TWO-UP line: ticks every 15 minutes, the line where two-up driving is marked, and an
  // upright bar where each stretch starts and ends.
  function drawPair(svg, pair) {
    svg.replaceChildren();
    for (let q = 0; q <= SPD; q++) {
      const len = q % 4 === 0 ? 9 : q % 2 === 0 ? 6 : 4;
      svg.append(svgEl('line', { x1: q * 10, y1: 20 - len, x2: q * 10, y2: 20, class: 'cmp-grid' }));
    }
    for (let q = 0; q < SPD; q++) {
      if (!pair[q]) continue;
      svg.append(svgEl('line', { x1: q * 10, y1: 10, x2: q * 10 + 10, y2: 10, class: 'cmp-pair-pen' }));
      if (!(q > 0 && pair[q - 1])) svg.append(svgEl('line', { x1: q * 10, y1: 2, x2: q * 10, y2: 18, class: 'cmp-pair-pen' }));
      if (!(q < SPD - 1 && pair[q + 1])) svg.append(svgEl('line', { x1: q * 10 + 10, y1: 2, x2: q * 10 + 10, y2: 18, class: 'cmp-pair-pen' }));
    }
  }

  function makePairDrawable(svg, n) {
    let mark = null;
    let last = null;
    const qAt = (e) => {
      const r = svg.getBoundingClientRect();
      return Math.max(0, Math.min(SPD - 1, Math.floor(((e.clientX - r.left) / r.width) * SPD)));
    };
    const day = () => view[drawing] && view[drawing].days.get(n);
    const set = (q0, q1) => {
      const d = day();
      const entries = drivers[drawing];
      if (!Array.isArray(entries.pair)) entries.pair = new Array(entries.slots.length).fill(0);
      for (let q = Math.min(q0, q1); q <= Math.max(q0, q1); q++) {
        entries.pair[d.page * SPD + q] = mark;
        d.pair[q] = mark;
      }
      drawPair(svg, d.pair);
    };
    svg.addEventListener('pointerdown', (e) => {
      if (!day() || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault();
      const q = qAt(e);
      mark = day().pair[q] ? 0 : 1;
      last = q;
      svg.setPointerCapture(e.pointerId);
      set(q, q);
    });
    svg.addEventListener('pointermove', (e) => {
      if (mark == null) return;
      const q = qAt(e);
      if (q === last) return;
      set(last, q);
      last = q;
    });
    const finish = () => {
      if (mark == null) return;
      mark = null;
      save();
      render();
    };
    svg.addEventListener('pointerup', finish);
    svg.addEventListener('pointercancel', finish);
  }

  // The odometer readings and places for both drivers above the graph, as on the printout:
  // Driver 1's in blue and Driver 2's in orange, side by side where they differ at the same time,
  // and once, in black, where both have the same.
  function markRows(n) {
    const same = (x, y) => x.trim().toLowerCase() === y.trim().toLowerCase();
    const out = [];
    for (const [field, label] of [['odometer', 'Odometer'], ['place', 'Place']]) {
      const at = new Map();
      for (const which of WHO) {
        const day = view[which] && view[which].days.get(n);
        if (!day) continue;
        for (const m of day.marks) if (m[field]) at.set(m.q, { ...at.get(m.q), [which]: m[field] });
      }
      if (!at.size) continue;
      const row = el('div', `cmp-marks cmp-marks-${field}`);
      const put = (q, value, cls) => {
        const mark = el('span', `cmp-mark ${cls}${q === SPD ? ' cmp-mark-end' : ''}`, value);
        mark.style.left = `${(q / SPD) * 100}%`;
        mark.title = `${q === SPD ? '24:00' : clock(q)}: ${value}`;
        row.append(mark);
      };
      for (const [q, v] of [...at.entries()].sort((x, y) => x[0] - y[0])) {
        if (v.a && v.b && same(v.a, v.b)) put(q, v.a, 'cmp-mark-both');
        else if (v.a && v.b) { put(q, v.a, 'cmp-mark-a cmp-mark-left'); put(q, v.b, 'cmp-mark-b cmp-mark-right'); }
        else put(q, v.a || v.b, v.a ? 'cmp-mark-a' : 'cmp-mark-b');
      }
      out.push(el('span', 'cmp-mark-label', label), row);
    }
    return out;
  }

  // The chosen driver's work/rest changes on a sheet, with the place and odometer at each, as in
  // the main sheets' table. Typing keeps them straight away; the sheet's marks update when you
  // leave the box.
  function changesTable(n, refreshMarks) {
    const day = view[drawing] && view[drawing].days.get(n);
    const entries = drivers[drawing];
    if (!day) return null;
    const wrap = el('div', `cmp-changes cmp-changes-${drawing}`);
    wrap.append(el('h4', null, `${longName(drawing)}: places and odometer`));
    if (!day.changes.length) {
      wrap.append(el('p', 'cmp-muted', 'Changes appear here as you draw on the graph.'));
      return wrap;
    }
    const table = el('table', 'cmp-changes-table');
    const head = el('tr');
    for (const h of ['Time', 'Change', 'Place', 'Odometer']) head.append(el('th', null, h));
    table.append(head);
    for (const [q, label] of day.changes) {
      const i = day.page * SPD + q;
      const tr = el('tr');
      tr.append(el('td', 'time', q === SPD ? '24:00' : clock(q)), el('td', null, label));
      for (const field of ['location', 'odometer']) {
        const td = el('td');
        const input = el('input', 'change-input');
        input.maxLength = field === 'location' ? 60 : 20;
        input.value = (entries.changes[i] && entries.changes[i][field]) || '';
        input.setAttribute('aria-label', `${field === 'location' ? 'Place' : 'Odometer'} at ${q === SPD ? '24:00' : clock(q)}`);
        if (field === 'odometer') input.inputMode = 'numeric';
        input.addEventListener('input', () => {
          entries.changes[i] = { ...entries.changes[i], [field]: input.value };
          save();
        });
        input.addEventListener('change', () => {
          view[drawing] = readDriver(entries);
          refreshMarks();
        });
        td.append(input);
        tr.append(td);
      }
      table.append(tr);
    }
    const scroll = el('div', 'table-scroll');
    scroll.append(table);
    wrap.append(scroll);
    return wrap;
  }

  // The times on one day where the two differ: "05:00–06:30: Driver 1 work, Driver 2 rest".
  function differences(a, b) {
    const out = [];
    let q = 0;
    while (q < SPD) {
      if (a[q] === b[q]) { q++; continue; }
      const start = q;
      const kind = a[q];
      while (q < SPD && a[q] !== b[q] && a[q] === kind) q++;
      out.push(`${clock(start)}–${q === SPD ? '24:00' : clock(q)}: ${longName('a')} ${kind === 'W' ? 'work' : 'rest'}, ${longName('b')} ${kind === 'W' ? 'rest' : 'work'} (${hm(q - start)})`);
    }
    return out;
  }

  function sheetFor(n) {
    const dayA = view.a && view.a.days.get(n);
    const dayB = view.b && view.b.days.get(n);
    const da = dayA && dayA.slots;
    const db = dayB && dayB.slots;
    const sheet = el('section', 'cmp-sheet');
    const title = el('div', 'cmp-sheet-head');
    const total = (d) => (d ? hm(d.filter((v) => v === 'W').length) : '—');
    title.append(el('h3', null, dayText(n)), el('span', 'cmp-totals', `Work: ${SHORT.a} ${total(da)} · ${SHORT.b} ${total(db)}`));
    sheet.append(title);
    // Every hour along the top, as on the main sheets.
    const labels = el('div', 'cmp-hours');
    for (let h = 0; h <= 24; h++) {
      const t = el('span', h % 12 === 0 ? 'cmp-hour-word' : null, h === 0 || h === 24 ? 'Mid' : h === 12 ? 'Noon' : String(h % 12));
      t.style.left = `${(h / 24) * 100}%`;
      if (h % 3) t.classList.add('cmp-hour-odd');
      if (h === 0) t.classList.add('cmp-hour-first');
      if (h === 24) t.classList.add('cmp-hour-last');
      labels.append(t);
    }
    const body = el('div', 'cmp-body');
    const marks = el('div', 'cmp-marks-area');
    marks.append(...markRows(n));
    const rows = el('div', 'cmp-rows');
    rows.append(el('span', null, 'Work'), el('span', null, 'Rest'));
    const svg = svgEl('svg', { viewBox: '0 0 960 120', preserveAspectRatio: 'none', class: 'cmp-graph', role: 'img' });
    const canDraw = !!(view[drawing] && view[drawing].days.get(n));
    if (canDraw) {
      svg.classList.add('cmp-graph-draw', `cmp-graph-draw-${drawing}`);
      svg.setAttribute('aria-label', `Draw ${longName(drawing)}'s work and rest for ${dayText(n)}`);
      makeDrawable(svg, n);
    }
    drawGraph(svg, da, db, dayA && dayA.breach, dayB && dayB.breach);
    body.append(marks, rows, svg);
    // The TWO-UP line for each driver, in their colour, as on the main sheets. The chosen
    // driver's can be drawn: drag from an empty part to mark two-up driving, from a marked part
    // to rub it out.
    for (const [which, day] of [['a', dayA], ['b', dayB]]) {
      if (!day) continue;
      const strip = svgEl('svg', { viewBox: '0 0 960 20', preserveAspectRatio: 'none', class: `cmp-pair cmp-pair-${which}` });
      drawPair(strip, day.pair);
      if (which === drawing) {
        strip.classList.add('cmp-pair-draw', `cmp-graph-draw-${which}`);
        strip.setAttribute('aria-label', `Draw ${longName(which)}'s two-up driving for ${dayText(n)}`);
        makePairDrawable(strip, n);
      }
      body.append(el('span', `cmp-pair-label cmp-mark-${which}`, `${SHORT[which]} TWO-UP`), strip);
    }
    // The BREACH line for each driver, as on the main sheets: a red block under every 15 minutes
    // in breach.
    for (const [which, day] of [['a', dayA], ['b', dayB]]) {
      if (!day) continue;
      const strip = svgEl('svg', { viewBox: '0 0 960 10', preserveAspectRatio: 'none', class: 'cmp-strip' });
      for (let q = 0; q < SPD; q++) {
        if (!day.breach.has(q) || (q > 0 && day.breach.has(q - 1))) continue;
        let e = q;
        while (e < SPD && day.breach.has(e)) e++;
        strip.append(svgEl('rect', { x: q * 10, y: 0, width: (e - q) * 10, height: 10, class: 'cmp-strip-block' }));
      }
      body.append(el('span', 'cmp-strip-label', `${SHORT[which]} BREACH`), strip);
    }
    sheet.append(labels, body);
    const found = [['a', dayA], ['b', dayB]].flatMap(([which, day]) => (day ? day.breaches.map((br) => [which, br]) : []));
    if (found.length) {
      const list = el('ul', 'cmp-breaches');
      for (const [which, br] of found) {
        const li = el('li');
        li.append(el('span', `cmp-swatch cmp-swatch-${which}`), el('b', null, `${TITLE[which]} `),
          el('span', `severity${br.severity ? ` sev-${br.severity}` : ''}`, view[which].severityLabel(br)),
          el('strong', null, ` ${br.ruleLabel}: `), document.createTextNode(br.message));
        list.append(li);
      }
      sheet.append(el('h4', 'cmp-breaches-title', `Breaches found on this sheet (${found.length})`), list);
    }
    if (da && db) {
      const diffs = differences(da, db);
      if (!diffs.length) sheet.append(el('p', 'cmp-same', 'Both drivers the same all day.'));
      else {
        const list = el('ul', 'cmp-diffs');
        for (const t of diffs) list.append(el('li', null, t));
        sheet.append(list);
      }
    } else if (view.a && view.b) sheet.append(el('p', 'cmp-note', `Only ${longName(da ? 'a' : 'b')} has a sheet for this day.`));
    const table = changesTable(n, () => marks.replaceChildren(...markRows(n)));
    if (table) sheet.append(table);
    else sheet.append(el('p', 'cmp-note cmp-no-draw', `${longName(drawing)} has no sheet for this day: change their first sheet's date or number of sheets to draw here.`));
    return sheet;
  }

  // ---- The page ----

  function render() {
    view = { a: drivers.a ? readDriver(drivers.a) : null, b: drivers.b ? readDriver(drivers.b) : null };
    renderPanels();
    const out = $('#cmp-result');
    out.replaceChildren();
    if (!view.a && !view.b) return;
    const head = el('div', 'cmp-key');
    for (const which of WHO) {
      const d = view[which];
      const item = el('div', `cmp-key-item cmp-key-${which}`);
      item.append(el('span', `cmp-swatch cmp-swatch-${which}`), el('b', null, TITLE[which]));
      if (d) item.append(el('span', null, ` ${nameOf(which) === TITLE[which] ? '' : `${nameOf(which)} · `}${dayText(d.first)} to ${dayText(d.last)} · ${d.under} · ${d.count ? `${d.count} breach${d.count === 1 ? '' : 'es'}` : 'no breaches'}`));
      else item.append(el('span', 'cmp-muted', ' no sheets yet'));
      head.append(item);
    }
    out.append(head);
    const firsts = WHO.filter((w) => view[w]).map((w) => view[w].first);
    const lasts = WHO.filter((w) => view[w]).map((w) => view[w].last);
    for (let n = Math.min(...firsts); n <= Math.max(...lasts); n++) out.append(sheetFor(n));
  }

  // Each driver's details: name, first sheet, number of sheets and work option, and their buttons.
  function renderPanels() {
    for (const which of WHO) {
      const panel = $(`#cmp-panel-${which}`);
      if (!panel) continue;
      const entries = drivers[which];
      panel.querySelector('.cmp-details').hidden = !entries;
      panel.querySelector('.cmp-start').hidden = !!entries;
      panel.querySelector('.cmp-export').disabled = !entries;
      panel.querySelector('.cmp-remove').hidden = !entries;
      if (!entries) continue;
      const field = (name) => panel.querySelector(`[data-field="${name}"]`);
      if (document.activeElement !== field('driver')) field('driver').value = entries.driver || '';
      field('startDate').value = entries.startDate;
      field('sheets').value = String(3 + (entries.extraSheets || 0));
      const option = field('ruleset');
      option.replaceChildren(...Object.entries(E.RULESETS).map(([id, rs]) => {
        const o = el('option', null, rs.name);
        o.value = id;
        return o;
      }));
      option.value = entries.ruleset;
    }
    for (const radio of document.querySelectorAll('input[name="cmp-drawing"]')) {
      radio.checked = radio.value === drawing;
      radio.disabled = !drivers[radio.value];
    }
    $('#cmp-export-both').disabled = !(drivers.a && drivers.b);
  }

  function download(file, name) {
    const blob = new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' });
    const link = el('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }
  const fileName = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'driver';

  // A file chosen for a driver: a normal export fills that driver; a "both drivers" file fills both.
  function pick(which, file) {
    const msg = $(`#cmp-msg-${which}`);
    msg.textContent = '';
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { msg.textContent = 'That file is too big to be an export.'; return; }
    const reader = new FileReader();
    reader.onload = () => {
      let data;
      try { data = JSON.parse(String(reader.result)); } catch (e) { msg.textContent = "This isn't an export file (it couldn't be read)."; return; }
      if (data && data.app === EXPORT_APP && data.kind === BOTH_KIND && data.drivers && typeof data.drivers === 'object') {
        const a = data.drivers.a ? cleaned(data.drivers.a) : null;
        const b = data.drivers.b ? cleaned(data.drivers.b) : null;
        if (!a && !b) { msg.textContent = "This file's drivers couldn't be read."; return; }
        drivers.a = a;
        drivers.b = b;
        drawing = a ? 'a' : 'b';
        msg.textContent = `Loaded both drivers from ${file.name}`;
      } else if (data && data.app === EXPORT_APP && data.entries && typeof data.entries === 'object') {
        const entries = cleaned(data.entries);
        if (!entries) { msg.textContent = "This export couldn't be read: it may be from a newer or damaged copy of the checker."; return; }
        drivers[which] = entries;
        if (!drivers[drawing]) drawing = which;
        msg.textContent = `Loaded ${file.name}`;
      } else { msg.textContent = "This isn't an export from the Work Diary Checker."; return; }
      save();
      render();
      $(`#cmp-file-${which}`).value = '';
    };
    reader.onerror = () => { msg.textContent = "The file couldn't be read."; };
    reader.readAsText(file);
  }

  function start() {
    restore();
    for (const which of WHO) {
      const panel = $(`#cmp-panel-${which}`);
      if (!panel) continue;
      const input = $(`#cmp-file-${which}`);
      input.addEventListener('change', () => pick(which, input.files[0]));
      // A new driver starts with blank sheets on the other driver's dates, so they line up.
      panel.querySelector('.cmp-blank').addEventListener('click', () => {
        const entries = window.blankEntries();
        const other = drivers[which === 'a' ? 'b' : 'a'];
        if (other) { entries.startDate = other.startDate; entries.extraSheets = other.extraSheets; }
        drivers[which] = entries;
        drawing = which;
        $(`#cmp-msg-${which}`).textContent = '';
        save();
        render();
      });
      panel.querySelector('.cmp-export').addEventListener('click', () => {
        const entries = drivers[which];
        if (!entries) return;
        download({ app: EXPORT_APP, format: 1, exported: new Date().toISOString(), entries }, `work-diary-${fileName(entries.driver || TITLE[which])}-${entries.startDate}.json`);
        $(`#cmp-msg-${which}`).textContent = 'Saved. It can be imported on the main sheets, or loaded here again.';
      });
      const remove = panel.querySelector('.cmp-remove');
      remove.addEventListener('click', () => {
        if (remove.dataset.armed !== '1') {
          remove.dataset.armed = '1';
          remove.textContent = 'Tap again to remove';
          setTimeout(() => { remove.dataset.armed = ''; remove.textContent = `Remove ${TITLE[which]}`; }, 3000);
          return;
        }
        remove.dataset.armed = '';
        remove.textContent = `Remove ${TITLE[which]}`;
        drivers[which] = null;
        if (drawing === which && drivers[which === 'a' ? 'b' : 'a']) drawing = which === 'a' ? 'b' : 'a';
        $(`#cmp-msg-${which}`).textContent = '';
        save();
        render();
      });
      const field = (name) => panel.querySelector(`[data-field="${name}"]`);
      field('driver').addEventListener('input', () => { drivers[which].driver = field('driver').value.slice(0, 60); save(); });
      field('driver').addEventListener('change', render);
      field('startDate').addEventListener('change', () => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(field('startDate').value)) return;
        drivers[which].startDate = field('startDate').value;
        save();
        render();
      });
      field('sheets').addEventListener('change', () => { drivers[which].extraSheets = Number(field('sheets').value) - 3; save(); render(); });
      field('ruleset').addEventListener('change', () => { drivers[which].ruleset = field('ruleset').value; save(); render(); });
      const sheets = field('sheets');
      for (let k = 3; k <= MAX_SHEETS; k++) { const o = el('option', null, `${k} sheets`); o.value = String(k); sheets.append(o); }
    }
    for (const radio of document.querySelectorAll('input[name="cmp-drawing"]')) {
      radio.addEventListener('change', () => { if (radio.checked) { drawing = radio.value; save(); render(); } });
    }
    $('#cmp-export-both').addEventListener('click', () => {
      if (!drivers.a || !drivers.b) return;
      download({ app: EXPORT_APP, kind: BOTH_KIND, format: 1, exported: new Date().toISOString(), drivers: { a: drivers.a, b: drivers.b } },
        `two-drivers-${fileName(nameOf('a'))}-${fileName(nameOf('b'))}-${drivers.a.startDate}.json`);
      $('#cmp-msg-both').textContent = 'Saved both drivers in one file. Load it under Driver 1 or Driver 2 to bring both back.';
    });
    $('#cmp-clear').addEventListener('click', () => {
      const button = $('#cmp-clear');
      if (button.dataset.armed !== '1') {
        button.dataset.armed = '1';
        button.textContent = 'Tap again to clear both';
        setTimeout(() => { button.dataset.armed = ''; button.textContent = 'Clear both drivers'; }, 3000);
        return;
      }
      button.dataset.armed = '';
      button.textContent = 'Clear both drivers';
      clearComparison();
    });
    // Prints just the two drivers' sheets: the page's own printout (its diary sheets) is left out.
    $('#cmp-print').addEventListener('click', () => {
      const root = document.documentElement;
      root.classList.add('printing-compare');
      const done = () => { root.classList.remove('printing-compare'); window.removeEventListener('afterprint', done); };
      window.addEventListener('afterprint', done);
      window.print();
      // Some phones don't say when printing is over; the print has its copy of the page by now.
      setTimeout(done, 1000);
    });
    render();
  }
  function clearComparison() {
    drivers.a = null;
    drivers.b = null;
    drawing = 'a';
    for (const which of [...WHO, 'both']) {
      const msg = $(`#cmp-msg-${which}`);
      if (msg) msg.textContent = '';
    }
    try { localStorage.removeItem(STORE); } catch (e) { /* nothing kept */ }
    render();
  }
  // Clear all on the page clears the two drivers too.
  window.clearComparison = clearComparison;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
