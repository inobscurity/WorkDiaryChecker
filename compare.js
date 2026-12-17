// Compare two exports: loads two files made with Export and draws both diaries on the same daily
// sheets, Diary A in blue and Diary B in orange, with the times they differ shaded. The files are
// only read in the browser: nothing is saved, and the entries on this page aren't touched.
(() => {
  const E = window.EWD;
  const SPD = E.SLOTS_PER_DAY;
  const SLOT_MIN = (24 * 60) / SPD;
  const EXPORT_APP = 'Work Diary Checker';
  const SVG = 'http://www.w3.org/2000/svg';
  const loaded = { a: null, b: null };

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

  // Dates as day numbers, so the two diaries line up by date.
  const dayNo = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000); };
  const isoOf = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
  const dayText = (n) => new Date(n * 86400000).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const clock = (slot) => { const m = slot * SLOT_MIN; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
  const hm = (slots) => { const m = slots * SLOT_MIN; const h = Math.floor(m / 60); return h && m % 60 ? `${h}h ${m % 60}m` : h ? `${h}h` : `${m % 60}m`; };

  // An export, read into { name, days: Map(dayNo -> { slots, marks, breach, breaches }), first,
  // last, check, under }. It is checked by the main checker itself (app.js), exactly as it would
  // be if it were imported: its own work options, accreditation hours, personal use and work
  // before its sheets. Only the sheets in use are shown: the day before when it's shown, the
  // three sheets and any extra.
  function readExport(text, fileName) {
    let file;
    try { file = JSON.parse(text); } catch (e) { throw new Error("This isn't an export file (it couldn't be read)."); }
    if (!file || file.app !== EXPORT_APP || !file.entries || typeof file.entries !== 'object') throw new Error("This isn't an export from the Work Diary Checker.");
    const checked = window.checkExport ? window.checkExport(file.entries) : null;
    if (!checked) throw new Error("This export couldn't be read: it may be from a newer or damaged copy of the checker.");
    const s = checked.entries;
    const slots = s.slots;
    const from = checked.from;
    const to = checked.to;
    // Page 1 is the first sheet; page 0 the day before it.
    const start = dayNo(s.startDate) - 1;
    // The places and odometer readings, as the printout shows them: only at a work/rest change
    // (entries left behind after the graph was edited aren't shown), and where work runs up to
    // midnight, at 24:00 on that day's sheet rather than at 00:00 on the next.
    const changes = s.changes && typeof s.changes === 'object' ? s.changes : {};
    const clean = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
    const end = to * SPD;
    const endsAtMidnight = (p) => { const next = (p + 1) * SPD; return slots[next - 1] === 'W' && (next >= end || slots[next] !== 'W'); };
    const marksOn = (p) => {
      const marks = [];
      const base = p * SPD;
      const midnightBefore = p > 0 && endsAtMidnight(p - 1);
      for (let q = midnightBefore ? 1 : 0; q <= SPD; q++) {
        if (q === SPD && !endsAtMidnight(p)) break;
        if (q < SPD) {
          const i = base + q;
          const prev = i > 0 ? slots[i - 1] : null;
          if (slots[i] === prev) continue;
        }
        const c = changes[base + q];
        if (!c || typeof c !== 'object') continue;
        const place = clean(c.location, 60);
        const odometer = clean(c.odometer, 20);
        if (place || odometer) marks.push({ q, place, odometer });
      }
      return marks;
    };
    // Where each diary breaks a limit, as on the main sheets: the 15 minutes in breach, and the
    // breaches listed on the sheet where they start.
    const breaches = checked.result.breaches;
    const inBreach = new Set();
    breaches.forEach((br) => br.slots.forEach((i) => inBreach.add(i)));
    const days = new Map();
    for (let p = from; p < to; p++) {
      const breach = new Set();
      for (let q = 0; q < SPD; q++) if (inBreach.has(p * SPD + q)) breach.add(q);
      days.set(start + p, {
        slots: slots.slice(p * SPD, (p + 1) * SPD), marks: marksOn(p), breach,
        breaches: breaches.filter((br) => br.slots.length && Math.floor(br.slots[0] / SPD) === p),
      });
    }
    const name = String(s.driver || '').trim().slice(0, 60) || fileName.replace(/\.json$/i, '').slice(0, 60);
    return { name, days, first: start + from, last: start + to - 1, count: breaches.length, under: checked.under.replace(/^under /, ''), severityLabel: checked.severityLabel };
  }

  // One daily sheet with both diaries: a work row and a rest row, A's line just above B's, each in
  // red where it's in breach.
  function sheetGraph(a, b, breachA, breachB) {
    const svg = svgEl('svg', { viewBox: '0 0 960 120', preserveAspectRatio: 'none', class: 'cmp-graph', role: 'img' });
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
    return svg;
  }

  // The times on one day where the two differ: "05:00–06:30: A work, B rest".
  function differences(a, b) {
    const out = [];
    let q = 0;
    while (q < SPD) {
      if (a[q] === b[q]) { q++; continue; }
      const start = q;
      const kind = a[q];
      while (q < SPD && a[q] !== b[q] && a[q] === kind) q++;
      out.push(`${clock(start)}–${q === SPD ? '24:00' : clock(q)}: ${names.a} ${kind === 'W' ? 'work' : 'rest'}, ${names.b} ${kind === 'W' ? 'rest' : 'work'} (${hm(q - start)})`);
    }
    return out;
  }

  let names = { a: 'A', b: 'B' };

  function render() {
    const out = $('#cmp-result');
    out.replaceChildren();
    const a = loaded.a;
    const b = loaded.b;
    if (!a && !b) return;
    names = { a: a ? `A (${a.name})` : 'A', b: b ? `B (${b.name})` : 'B' };

    const head = el('div', 'cmp-key');
    for (const [k, d] of [['a', a], ['b', b]]) {
      const item = el('div', `cmp-key-item cmp-key-${k}`);
      item.append(el('span', `cmp-swatch cmp-swatch-${k}`), el('b', null, k === 'a' ? 'Diary A' : 'Diary B'));
      if (d) {
        const n = d.count;
        item.append(el('span', null, ` ${d.name} · ${dayText(d.first)} to ${dayText(d.last)} · ${d.under} · ${n ? `${n} breach${n === 1 ? '' : 'es'}` : 'no breaches'}`));
      } else item.append(el('span', 'cmp-muted', ' not loaded yet'));
      head.append(item);
    }
    out.append(head);
    if (!a || !b) return;

    const first = Math.min(a.first, b.first);
    const last = Math.max(a.last, b.last);
    const sheets = [];
    for (let n = first; n <= last; n++) {
      const dayA = a.days.get(n) || null;
      const dayB = b.days.get(n) || null;
      const da = dayA && dayA.slots;
      const db = dayB && dayB.slots;
      const wa = da ? da.filter((v) => v === 'W').length : 0;
      const wb = db ? db.filter((v) => v === 'W').length : 0;
      const diffs = da && db ? differences(da, db) : [];
      const sheet = el('section', 'cmp-sheet');
      const title = el('div', 'cmp-sheet-head');
      title.append(el('h3', null, dayText(n)), el('span', 'cmp-totals', `Work: A ${da ? hm(wa) : '—'} · B ${db ? hm(wb) : '—'}`));
      sheet.append(title);
      const labels = el('div', 'cmp-hours');
      for (const h of [0, 6, 12, 18, 24]) labels.append(el('span', null, h === 0 ? 'Mid' : h === 12 ? 'Noon' : h === 24 ? 'Mid' : String(h % 12)));
      const body = el('div', 'cmp-body');
      const rows = el('div', 'cmp-rows');
      rows.append(el('span', null, 'Work'), el('span', null, 'Rest'));
      // The odometer readings and places for both diaries above the graph, as on the printout:
      // A's in blue and B's in orange, side by side where they differ at the same time, and once,
      // in black, where both have the same.
      const same = (x, y) => x.trim().toLowerCase() === y.trim().toLowerCase();
      const markRow = (field, label) => {
        const at = new Map();
        for (const [which, day] of [['a', dayA], ['b', dayB]]) {
          if (!day) continue;
          for (const m of day.marks) if (m[field]) at.set(m.q, { ...at.get(m.q), [which]: m[field] });
        }
        if (!at.size) return [];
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
        return [el('span', 'cmp-mark-label', label), row];
      };
      body.append(...markRow('odometer', 'Odometer'), ...markRow('place', 'Place'), rows, sheetGraph(da, db, dayA && dayA.breach, dayB && dayB.breach));
      // The BREACH line for each diary, as on the main sheets: a red block under every 15 minutes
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
        body.append(el('span', 'cmp-strip-label', `${which.toUpperCase()} BREACH`), strip);
      }
      sheet.append(labels, body);
      const found = [['a', dayA], ['b', dayB]].flatMap(([which, day]) => (day ? day.breaches.map((br) => [which, br]) : []));
      if (found.length) {
        const list = el('ul', 'cmp-breaches');
        for (const [which, br] of found) {
          const li = el('li');
          const d = which === 'a' ? a : b;
          li.append(el('span', `cmp-swatch cmp-swatch-${which}`), el('b', null, `${which.toUpperCase()} `),
            el('span', `severity${br.severity ? ` sev-${br.severity}` : ''}`, d.severityLabel(br)),
            el('strong', null, ` ${br.ruleLabel}: `), document.createTextNode(br.message));
          list.append(li);
        }
        sheet.append(el('h4', 'cmp-breaches-title', `Breaches found on this sheet (${found.length})`), list);
      }
      if (!da || !db) sheet.append(el('p', 'cmp-note', `Only in ${da ? names.a : names.b}: the other diary has no sheet for this day.`));
      else if (!diffs.length) sheet.append(el('p', 'cmp-same', 'The same in both.'));
      else {
        const list = el('ul', 'cmp-diffs');
        for (const t of diffs) list.append(el('li', null, t));
        sheet.append(list);
      }
      sheets.push(sheet);
    }
    out.append(...sheets);
  }

  function pick(which, file) {
    const msg = $(`#cmp-msg-${which}`);
    msg.textContent = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { msg.textContent = 'That file is too big to be an export.'; return; }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        loaded[which] = readExport(String(reader.result), file.name);
        msg.textContent = `Loaded ${file.name}`;
      } catch (e) {
        loaded[which] = null;
        msg.textContent = e.message;
      }
      render();
    };
    reader.onerror = () => { msg.textContent = "The file couldn't be read."; };
    reader.readAsText(file);
  }

  function start() {
    for (const which of ['a', 'b']) {
      const input = $(`#cmp-file-${which}`);
      if (input) input.addEventListener('change', () => pick(which, input.files[0]));
    }
    const clear = $('#cmp-clear');
    if (clear) clear.addEventListener('click', clearComparison);
    // Prints just the comparison: the page's own printout (the diary sheets) is left out.
    const print = $('#cmp-print');
    if (print) print.addEventListener('click', () => {
      const root = document.documentElement;
      root.classList.add('printing-compare');
      const done = () => { root.classList.remove('printing-compare'); window.removeEventListener('afterprint', done); };
      window.addEventListener('afterprint', done);
      window.print();
      // Some phones don't say when printing is over; the print has its copy of the page by now.
      setTimeout(done, 1000);
    });
  }
  function clearComparison() {
    loaded.a = null;
    loaded.b = null;
    for (const which of ['a', 'b']) {
      const input = $(`#cmp-file-${which}`);
      const msg = $(`#cmp-msg-${which}`);
      if (input) input.value = '';
      if (msg) msg.textContent = '';
    }
    render();
  }
  // Clear all on the page clears the comparison too.
  window.clearComparison = clearComparison;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
