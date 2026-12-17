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

  // Each sheet is laid out like the main sheets (app.js buildSheet): the DAILY SHEET heading, the
  // boxes for the date and names, and the 24-hour graph with its hour numbers, row names and total
  // hours. Both drivers are on it: Driver 1's line in blue just above the middle of the WORK and
  // REST rows, Driver 2's in orange just below, each with their own TWO-UP and BREACH lines.
  const HOURS = ['Mid', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11',
    'Noon', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'];
  // Height of the WORK and REST rows in the line drawing (each row is 40 units).
  const ROW = 40;
  const LINE_Y = { a: 16, b: 24 };

  // Total hours as on the main sheets: 12, 10.5, 7.25.
  const hours = (slots) => { const h = (slots * SLOT_MIN) / 60; return Number.isInteger(h) ? String(h) : h.toFixed(2).replace(/0$/, ''); };

  // Both drivers' lines over the WORK and REST rows, red where in breach, with the times they
  // differ shaded.
  function drawLines(svg, a, b, breachA, breachB) {
    svg.replaceChildren();
    for (let q = 0; q < SPD; q++) {
      if (a && b && a[q] !== b[q]) svg.append(svgEl('rect', { x: q * 10, y: 0, width: 10, height: ROW * 2, class: 'cmp-diff' }));
    }
    const line = (slots, breach, which) => {
      if (!slots) return;
      const workY = LINE_Y[which];
      const restY = ROW + LINE_Y[which];
      let d = '';
      for (let q = 0; q < SPD; q++) {
        const y = slots[q] === 'W' ? workY : restY;
        d += q === 0 ? `M0 ${y}` : `V${y}`;
        d += `H${(q + 1) * 10}`;
      }
      svg.append(svgEl('path', { d, class: `cmp-line cmp-${which}` }));
      if (!breach) return;
      // Work that breaks a limit in red, as on the main sheets.
      for (let q = 0; q < SPD; q++) {
        if (slots[q] !== 'W' || !breach.has(q)) continue;
        svg.append(svgEl('line', { x1: q * 10, y1: workY, x2: q * 10 + 10, y2: workY, class: 'cmp-line cmp-breach' }));
        if (q > 0 && slots[q - 1] !== 'W') svg.append(svgEl('line', { x1: q * 10, y1: workY, x2: q * 10, y2: restY, class: 'cmp-line cmp-breach' }));
        if (q < SPD - 1 && slots[q + 1] !== 'W') svg.append(svgEl('line', { x1: q * 10 + 10, y1: workY, x2: q * 10 + 10, y2: restY, class: 'cmp-line cmp-breach' }));
      }
    };
    line(b, breachB, 'b');
    line(a, breachA, 'a');
  }

  // A TWO-UP row's boxes, as on the main sheets: the line where two-up driving is marked, with an
  // upright bar where each stretch starts and ends.
  function showPair(cells, pair) {
    cells.forEach((c, q) => {
      const on = !!pair[q];
      c.classList.toggle('on', on);
      c.classList.toggle('t-start', on && !(q > 0 && pair[q - 1]));
      c.classList.toggle('t-end', on && !(q < SPD - 1 && pair[q + 1]));
    });
  }

  // The odometer readings or places for both drivers, written upright on the line of each change
  // as on the printout: Driver 1's in blue and Driver 2's in orange, side by side where they differ
  // at the same time, and once, in black, where both have the same. Null when neither has any.
  function markRow(n, field) {
    const same = (x, y) => x.trim().toLowerCase() === y.trim().toLowerCase();
    const at = new Map();
    for (const which of WHO) {
      const day = view[which] && view[which].days.get(n);
      if (!day) continue;
      for (const m of day.marks) if (m[field]) at.set(m.q, { ...at.get(m.q), [which]: m[field] });
    }
    if (!at.size) return null;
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
    return row;
  }

  // Tap or drag on the sheet, as on the main sheets: along the WORK or REST row to draw the chosen
  // driver's line (the row under the finger decides), and along their TWO-UP line to mark two-up
  // driving (from an empty box it draws, from a marked box it rubs out). The sheet redraws as you
  // go; the checks run again when you let go.
  function attachDrawing(grid, n, rows, svg) {
    let drag = null;
    const day = () => view[drawing] && view[drawing].days.get(n);
    const slotAt = (x) => {
      const first = rows.W[0].getBoundingClientRect();
      const last = rows.W[SPD - 1].getBoundingClientRect();
      return Math.max(0, Math.min(SPD - 1, Math.floor(((x - first.left) / (last.right - first.left)) * SPD)));
    };
    const rowAt = (y) => {
      const w = rows.W[0].getBoundingClientRect();
      const r = rows.R[0].getBoundingClientRect();
      if (y >= w.top && y < w.bottom) return 'W';
      if (y >= r.top && y < r.bottom) return 'R';
      return null;
    };
    const set = (q0, q1) => {
      const d = day();
      const entries = drivers[drawing];
      for (let q = Math.min(q0, q1); q <= Math.max(q0, q1); q++) {
        if (drag.pair != null) {
          if (!Array.isArray(entries.pair)) entries.pair = new Array(entries.slots.length).fill(0);
          entries.pair[d.page * SPD + q] = drag.pair;
          d.pair[q] = drag.pair;
        } else {
          entries.slots[d.page * SPD + q] = drag.row;
          d.slots[q] = drag.row;
        }
      }
      if (drag.pair != null) showPair(rows[`T${drawing}`], d.pair);
      else {
        const other = view[drawing === 'a' ? 'b' : 'a'];
        const o = other && other.days.get(n);
        drawLines(svg, drawing === 'a' ? d.slots : o && o.slots, drawing === 'b' ? d.slots : o && o.slots, null, null);
      }
    };
    grid.addEventListener('pointerdown', (e) => {
      const cell = e.target.closest('.cell');
      if (!cell || !day() || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const row = cell.dataset.row;
      if (row === 'X' || (row === 'T' && cell.dataset.who !== drawing)) return;
      e.preventDefault();
      const q = Number(cell.dataset.q);
      drag = row === 'T' ? { last: q, pair: day().pair[q] ? 0 : 1 } : { last: q, row };
      grid.setPointerCapture(e.pointerId);
      set(q, q);
    });
    grid.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const q = slotAt(e.clientX);
      if (drag.pair == null) {
        const row = rowAt(e.clientY);
        if (row && row !== drag.row) { drag.row = row; set(q, q); drag.last = q; return; }
      }
      if (q === drag.last) return;
      set(drag.last, q);
      drag.last = q;
    });
    const finish = () => {
      if (!drag) return;
      drag = null;
      save();
      render();
    };
    grid.addEventListener('pointerup', finish);
    grid.addEventListener('pointercancel', finish);
  }

  // The chosen driver's rest and work changes on a sheet, with the place and odometer at each, as
  // in the main sheets' table. Typing keeps them straight away; the marks above the graph update
  // when you leave the box.
  function changesTable(n, refreshMarks) {
    const day = view[drawing] && view[drawing].days.get(n);
    const entries = drivers[drawing];
    if (!day) return null;
    const wrap = el('div', `changes cmp-changes cmp-changes-${drawing}`);
    wrap.append(el('h3', null, `${longName(drawing)}: rest / work changes`));
    const table = el('table');
    const head = el('tr');
    for (const h of ['Time', 'Change', 'Location', 'Odometer']) head.append(el('th', null, h));
    const thead = el('thead');
    thead.append(head);
    const body = el('tbody');
    table.append(thead, body);
    if (!day.changes.length) {
      const tr = el('tr', 'empty');
      const td = el('td', null, 'Changes appear here as you mark time on the graph.');
      td.colSpan = 4;
      tr.append(td);
      body.append(tr);
    }
    for (const [q, label] of day.changes) {
      const i = day.page * SPD + q;
      const tr = el('tr');
      tr.append(el('td', 'time', q === SPD ? '24:00' : clock(q)), el('td', null, label));
      for (const field of ['location', 'odometer']) {
        const td = el('td');
        const input = el('input', 'change-input');
        input.maxLength = field === 'location' ? 60 : 20;
        input.value = (entries.changes[i] && entries.changes[i][field]) || '';
        input.setAttribute('aria-label', `${field === 'location' ? 'Location' : 'Odometer'} at ${q === SPD ? '24:00' : clock(q)}`);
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
      body.append(tr);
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
    const days = { a: view.a && view.a.days.get(n), b: view.b && view.b.days.get(n) };
    const found = WHO.flatMap((which) => (days[which] ? days[which].breaches.map((br) => [which, br]) : []));
    const sheet = el('article', `sheet cmp-sheet${found.length ? ' has-breach' : ''}`);
    sheet.setAttribute('aria-label', `Daily sheet for both drivers, ${dayText(n)}`);
    const head = el('div', 'sheet-head');
    head.append(el('div', 'sheet-title', 'DAILY SHEET'), el('div', 'sheet-no', dayText(n)));
    sheet.append(head);

    // The boxes at the top of the page: the date, and each driver's name and work option.
    const meta = el('div', 'sheet-meta');
    const box = (label, value, cls) => {
      const b = el('div', `meta-box${cls ? ` ${cls}` : ''}`);
      b.append(el('span', 'meta-label', label), el('span', 'meta-value', value));
      meta.append(b);
    };
    box('Date', new Date(n * 86400000).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }));
    for (const which of WHO) {
      const has = drivers[which] && String(drivers[which].driver || '').trim();
      box(`${TITLE[which]}'s name`, has ? nameOf(which) : '—', `cmp-box-${which}`);
    }
    for (const which of WHO) box(`${TITLE[which]}'s work option`, view[which] ? view[which].under : '—', `cmp-box-${which}`);
    sheet.append(meta);

    // The 24-hour graph. Every box is placed on its own row and column of the grid.
    const scroll = el('div', 'grid-scroll');
    const grid = el('div', 'grid cmp-sheet-grid');
    const heights = [];
    const place = (node, row, col, span) => {
      node.style.gridRow = String(row);
      node.style.gridColumn = span ? `${col} / span ${span}` : String(col);
      grid.append(node);
      return node;
    };
    heights.push('24px');
    place(el('div', 'corner'), 1, 1);
    HOURS.forEach((label, h) => {
      const cell = el('div', 'hour', label);
      if (h === 23) cell.append(el('span', 'hour-end', 'Mid'));
      place(cell, 1, 2 + h * 4, 4);
    });
    place(el('div', 'total-head', 'Total hours'), 1, 98);

    // The odometer readings and places above the graph, as on the printout.
    const markSlots = {};
    for (const [field, label, height] of [['odometer', 'ODOMETER', 'auto'], ['place', 'PLACE', 'auto']]) {
      const row = markRow(n, field);
      if (!row) continue;
      heights.push(height);
      const r = heights.length;
      place(el('div', 'row-label cmp-row-mark', label), r, 1);
      markSlots[field] = place(row, r, 2, SPD);
    }

    const rows = {};
    const totals = (r, cls, values) => {
      const t = place(el('div', `total ${cls}`), r, 98);
      for (const [which, v] of values) t.append(el('span', `cmp-total-${which}`, v));
      return t;
    };
    const cellRow = (r, row, cls, label, labelCls, who) => {
      place(el('div', `row-label row-${row}${labelCls ? ` ${labelCls}` : ''}`, label), r, 1);
      const cells = [];
      for (let q = 0; q < SPD; q++) {
        const c = el('div', `cell row-${row}${q % 4 === 0 ? ' hour-start' : ''}${q % 4 === 2 ? ' half' : ''}${cls ? ` ${cls}` : ''}`);
        c.dataset.row = row;
        c.dataset.q = q;
        if (who) c.dataset.who = who;
        c.title = `${clock(q)}–${q === SPD - 1 ? '24:00' : clock(q + 1)}`;
        cells.push(place(c, r, 2 + q));
      }
      return cells;
    };
    const count = (which, test) => (days[which] ? days[which].slots.filter(test).length : null);
    const present = WHO.filter((which) => days[which]);
    heights.push('40px', '40px');
    const rW = heights.length - 1;
    rows.W = cellRow(rW, 'W', null, 'WORK');
    totals(rW, 'row-W', present.map((which) => [which, hours(count(which, (v) => v === 'W'))]));
    rows.R = cellRow(rW + 1, 'R', null, 'REST');
    totals(rW + 1, 'row-R', present.map((which) => [which, hours(count(which, (v) => v !== 'W'))]));
    const svg = svgEl('svg', { viewBox: `0 0 960 ${ROW * 2}`, preserveAspectRatio: 'none', class: 'cmp-lines', 'aria-hidden': 'true' });
    svg.style.gridRow = `${rW} / span 2`;
    svg.style.gridColumn = `2 / span ${SPD}`;
    grid.append(svg);
    drawLines(svg, days.a && days.a.slots, days.b && days.b.slots, days.a && days.a.breach, days.b && days.b.breach);
    for (const which of present) {
      heights.push('28px');
      const r = heights.length;
      const label = el('span');
      label.append(el('span', 'cmp-row-who', SHORT[which]), document.createTextNode('TWO-UP'));
      const cells = cellRow(r, 'T', `cmp-T-${which}${which === drawing ? ' cmp-T-draw' : ''}`, null, `cmp-label-${which}`, which);
      grid.querySelector(`.row-label.cmp-label-${which}`).append(label);
      rows[`T${which}`] = cells;
      showPair(cells, days[which].pair);
      const paired = days[which].pair.filter(Boolean).length;
      totals(r, 'row-T', [[which, paired ? hours(paired) : '']]);
    }
    for (const which of present) {
      heights.push('20px');
      const r = heights.length;
      const cells = cellRow(r, 'X', null, `${SHORT[which]} BREACH`);
      cells.forEach((c, q) => c.classList.toggle('on', days[which].breach.has(q)));
      const own = days[which].breaches.length;
      totals(r, 'row-X', [[which, own ? String(own) : '']]);
    }
    grid.style.gridTemplateRows = heights.join(' ');
    const canDraw = !!days[drawing];
    grid.classList.toggle('cmp-sheet-draw', canDraw);
    grid.classList.add(`cmp-sheet-draw-${drawing}`);
    if (canDraw) attachDrawing(grid, n, rows, svg);
    scroll.append(grid);
    sheet.append(scroll);

    // The chosen driver's changes, then how the two differ, then the breaches, as on the main sheets.
    const refreshMarks = () => {
      for (const field of ['odometer', 'place']) {
        if (!markSlots[field]) { render(); return; }
        const row = markRow(n, field);
        if (!row) { render(); return; }
        markSlots[field].replaceChildren(...row.childNodes);
      }
    };
    const table = changesTable(n, refreshMarks);
    if (table) sheet.append(table);
    const notes = el('div', 'sheet-notes cmp-notes');
    if (!table) notes.append(el('p', 'cmp-note cmp-no-draw', `${longName(drawing)} has no sheet for this day: change their first sheet's date or number of sheets to draw here.`));
    if (days.a && days.b) {
      const diffs = differences(days.a.slots, days.b.slots);
      if (!diffs.length) notes.append(el('p', 'cmp-same', 'Both drivers the same all day.'));
      else {
        notes.append(el('h3', 'cmp-notes-title', 'Where the two differ (shaded)'));
        const list = el('ul', 'cmp-diffs');
        for (const t of diffs) list.append(el('li', null, t));
        notes.append(list);
      }
    } else if (view.a && view.b) notes.append(el('p', 'cmp-note', `Only ${longName(days.a ? 'a' : 'b')} has a sheet for this day.`));
    if (notes.childNodes.length) sheet.append(notes);
    const breaches = el('div', 'sheet-breaches');
    if (found.length) {
      const list = el('ul');
      for (const [which, br] of found) {
        const li = el('li', 'cmp-breach-item');
        li.append(el('span', `cmp-swatch cmp-swatch-${which}`), el('b', null, `${TITLE[which]} `),
          el('span', `severity${br.severity ? ` sev-${br.severity}` : ''}`, view[which].severityLabel(br)),
          el('strong', null, `${br.ruleLabel}: `), document.createTextNode(br.message));
        list.append(li);
      }
      breaches.append(el('h3', null, `Breaches found on this sheet (${found.length})`), list);
    }
    sheet.append(breaches);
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
  // Loads a file: under a driver ('a' or 'b'), a normal export fills that driver and a
  // both-drivers file fills both; with 'both' (the Load both drivers button) only a
  // both-drivers file is taken.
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
        if (which === 'both') { msg.textContent = 'This file has one driver in it. Load it with Load an export under Driver 1 or Driver 2.'; $('#cmp-file-both').value = ''; return; }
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
      // Blank sheets start for both drivers at once (any driver who has none yet), on the same
      // dates: the other driver's dates if they already have sheets, so they line up.
      panel.querySelector('.cmp-blank').addEventListener('click', () => {
        const other = drivers[which === 'a' ? 'b' : 'a'];
        for (const w of WHO) {
          if (drivers[w]) continue;
          const entries = window.blankEntries();
          if (other) { entries.startDate = other.startDate; entries.extraSheets = other.extraSheets; }
          drivers[w] = entries;
          $(`#cmp-msg-${w}`).textContent = '';
        }
        drawing = which;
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
      $('#cmp-msg-both').textContent = 'Saved both drivers in one file. Use Load both drivers from one file to bring both back.';
    });
    // Load both drivers from one file made with Export both. It replaces both drivers, so when
    // either has sheets it asks for a second tap first.
    const loadBoth = $('#cmp-load-both');
    const bothInput = $('#cmp-file-both');
    const LOAD_BOTH = 'Load both drivers from one file';
    bothInput.addEventListener('change', () => pick('both', bothInput.files[0]));
    loadBoth.addEventListener('click', () => {
      if ((drivers.a || drivers.b) && loadBoth.dataset.armed !== '1') {
        loadBoth.dataset.armed = '1';
        loadBoth.textContent = 'Tap again: replaces both drivers';
        setTimeout(() => { loadBoth.dataset.armed = ''; loadBoth.textContent = LOAD_BOTH; }, 3000);
        return;
      }
      loadBoth.dataset.armed = '';
      loadBoth.textContent = LOAD_BOTH;
      bothInput.click();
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
