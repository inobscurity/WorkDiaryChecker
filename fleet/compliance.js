// Fleet mock-up: the Compliance View an authorised officer uses at the roadside (EWD Standards
// s 16 and Part 4), and the compliance report it emails (s 33-35). The record keeper's export
// (s 36) uses the same report. Loaded after fleet.js, as window.FleetCV.
//
// Sections, each behind a standard icon (s 26(2)):
//   graph    driver and EWD system details, and the 24-hour graphical summary, a day at a time
//            over 28 days (s 27-29)
//   changes  the work and rest changes, newest first (s 30)
//   aid      the investigation aid: potential non-compliance, newest first (s 31)
//   notes    authorised officer annotations, which can be added but not changed (s 32)
//   report   compliance report transfer by email, with its acknowledgement (s 33-35)
//   help     how to use the view
// It's read only apart from annotations (s 26(5)), and the driver's PIN closes it (s 26(6)).

(function () {
  'use strict';
  const K = window.EWDKit;
  const F = () => window.Fleet.lib;
  const DAY = 1440;

  // ---- One day of a record, ready to draw on screen or in the PDF ---------------------------------

  function optionAt(d, t) {
    const hist = F().optionHistory(d);
    let id = hist[0].ruleset;
    for (const h of hist) if (h.t <= t) id = h.ruleset;
    return id;
  }

  function dayModel(d, a, dayIdx) {
    const L = F();
    const base = dayIdx * L.SPD;
    const t0 = L.epochAt(d.zone, a.day0 + dayIdx, 0);
    const t1 = L.epochAt(d.zone, a.day0 + dayIdx + 1, 0);
    const first = d.events.length ? d.events[0].t : null;
    const minOf = (t) => Math.max(0, Math.min(DAY, Math.round((t - t0) / 60000)));
    // The record starts with the driver's first entry; before that the day is blank.
    const startMin = first == null || first >= t1 ? DAY : first <= t0 ? 0 : minOf(first);
    const endMin = dayIdx === L.TODAY ? a.nowSlot + 1 - base : DAY;
    const segs = [];
    let work = 0;
    let rest = 0;
    for (let m = startMin; m < endMin; m++) {
      const st = a.slots[base + m] === 'W' ? 'W' : 'R';
      if (st === 'W') work++; else rest++;
      const last = segs[segs.length - 1];
      if (last && last.state === st && last.to === m) last.to = m + 1;
      else segs.push({ from: m, to: m + 1, state: st });
    }
    const events = d.events.filter((e) => e.t >= t0 && e.t < t1);
    const notes = (d.optionLog || []).filter((h) => h.t >= t0 && h.t < t1).map((h) => minOf(h.t));
    const comments = events.filter(L.hasComment).map((e) => minOf(e.t)).concat(notes);
    const annots = annotationsFor(d).filter((n) => n.flag >= t0 && n.flag < t1).map((n) => ({ min: minOf(n.flag), n }));
    // Two-up: from each entry made with a co-driver to the next entry.
    const twoUp = [];
    const all = d.events;
    all.forEach((e, k) => {
      if (!e.co) return;
      const s = Math.max(e.t, t0);
      const end = Math.min(k + 1 < all.length ? all[k + 1].t : L.nowMs(), t1);
      if (end > s) twoUp.push([minOf(s), minOf(end)]);
    });
    // Potential non-compliance, as shown to officers: over 15 minutes.
    const bad = [];
    a.result.breaches.filter(L.shownToOfficer).forEach((b) => b.slots.forEach((i) => { if (i >= base && i < base + DAY) bad.push(i - base); }));
    bad.sort((x, y) => x - y);
    const badRuns = [];
    bad.forEach((m) => {
      const last = badRuns[badRuns.length - 1];
      if (last && m <= last[1]) last[1] = Math.max(last[1], m + 1);
      else badRuns.push([m, m + 1]);
    });
    const option = optionAt(d, Math.min(t1 - 1, L.nowMs()));
    return { dayIdx, day: a.day0 + dayIdx, t0, t1, startMin, endMin, segs, work, rest, events, comments, annots, twoUp, badRuns, option, hasData: startMin < endMin };
  }

  // ---- Annotations, kept with the driver's record ------------------------------------------------

  // This phone's driver keeps annotations and reports in their own record. Opened from the manager
  // app for another driver, they're kept in a shared store. (A real build keeps both on the server.)
  const SHARED = window.FLEET_LIVE ? 'fleet-live-cv' : 'fleet-mockup-cv';
  function loadShared() {
    try { return JSON.parse(localStorage.getItem(SHARED) || '{}') || {}; } catch (e) { return {}; }
  }
  function saveShared(v) {
    try { localStorage.setItem(SHARED, JSON.stringify(v)); } catch (e) { /* kept for this visit */ }
    window.dispatchEvent(new Event('fleet-change'));
  }
  const onDevice = (d) => { const me = F().loadMe(); return me && d.id === me.id ? me : null; };
  const listFor = (d, key) => (((onDevice(d) || {})[key]) || []).concat(loadShared()[key] || []).filter((x) => x.driver === d.id);
  function addTo(d, key, item, keepDays) {
    const fresh = (list) => (keepDays ? list.filter((x) => F().nowMs() - x.at < keepDays * 86400000) : list).concat(item);
    const me = onDevice(d);
    if (me) { me[key] = fresh(me[key] || []); F().saveMe(me, { touch: key === 'annotations' }); return; }
    const v = loadShared();
    v[key] = fresh(v[key] || []);
    saveShared(v);
  }
  const annotationsFor = (d) => listFor(d, 'annotations');
  const reportsFor = (d) => listFor(d, 'reports');
  // The driver's phone: this one for this phone's driver; the sample drivers have their own.
  const deviceOf = (d) => d.phoneDevice || { text: K.device.text(), os: K.device.os };

  // ---- The daily sheet (s 29), on screen ----------------------------------------------------------

  // Drawn 1000 wide: a 100-wide label column and 900 for 24 hours.
  const GX = 100;
  const GW = 900;
  const X = (m) => GX + (m / DAY) * GW;
  function sheetGraph(d, m, sel) {
    const L2 = F();
    const esc = L2.esc;
    const rows = { ann: [0, 24], com: [24, 48], loc: [48, 128], hrs: [128, 148], two: [148, 170], work: [170, 210], rest: [210, 250] };
    let g = '';
    // Row labels and lines.
    [['Annotations', 'ann'], ['Comments', 'com'], ['Location', 'loc'], ['2-up', 'two'], ['Work', 'work'], ['Rest', 'rest']].forEach(([t, k]) => {
      const [y0, y1] = rows[k];
      g += `<rect x="0" y="${y0}" width="1000" height="${y1 - y0}" class="cv-row"/><text x="6" y="${(y0 + y1) / 2 + 4}" class="cv-lab">${t}</text>`;
    });
    for (let h = 0; h <= 24; h++) {
      const x = X(h * 60);
      g += `<line x1="${x}" y1="0" x2="${x}" y2="250" class="cv-grid${h % 6 ? '' : ' cv-grid6'}"/>`;
      g += `<text x="${x}" y="${rows.hrs[0] + 15}" text-anchor="middle" class="cv-hr">${h}</text>`;
      if (h < 24) for (const q of [15, 30, 45]) g += `<line x1="${X(h * 60 + q)}" y1="${rows.work[0]}" x2="${X(h * 60 + q)}" y2="${rows.rest[1]}" class="cv-grid-q"/>`;
    }
    // Blank where there is no record (before the first entry, and the rest of today).
    if (m.startMin > 0) g += `<rect x="${X(0)}" y="${rows.two[0]}" width="${X(m.startMin) - X(0)}" height="${rows.rest[1] - rows.two[0]}" class="cv-none"/>`;
    if (m.endMin < DAY) g += `<rect x="${X(m.endMin)}" y="${rows.two[0]}" width="${X(DAY) - X(m.endMin)}" height="${rows.rest[1] - rows.two[0]}" class="cv-none"/>`;
    const yOf = (st) => (st === 'W' ? (rows.work[0] + rows.work[1]) / 2 : (rows.rest[0] + rows.rest[1]) / 2);
    let p = '';
    m.segs.forEach((s, k) => {
      p += k ? ` L${X(s.from)} ${yOf(m.segs[k - 1].state)} L${X(s.from)} ${yOf(s.state)}` : `M${X(s.from)} ${yOf(s.state)}`;
      p += ` L${X(s.to)} ${yOf(s.state)}`;
    });
    if (p) g += `<path d="${p}" class="cv-pen"/>`;
    // Dashed line through potential non-compliance (s 29(2)(n)).
    m.badRuns.forEach(([s0, s1]) => {
      for (const sg of m.segs) {
        const a0 = Math.max(s0, sg.from);
        const a1 = Math.min(s1, sg.to);
        if (a1 > a0) g += `<line x1="${X(a0)}" y1="${yOf(sg.state) - 7}" x2="${X(a1)}" y2="${yOf(sg.state) - 7}" class="cv-bad"/>`;
      }
    });
    m.twoUp.forEach(([s0, s1]) => { g += `<line x1="${X(s0)}" y1="${(rows.two[0] + rows.two[1]) / 2}" x2="${X(s1)}" y2="${(rows.two[0] + rows.two[1]) / 2}" class="cv-two"/>`; });
    m.comments.forEach((c) => { g += `<text x="${X(c)}" y="${rows.com[0] + 17}" text-anchor="middle" class="cv-star">★</text>`; });
    m.annots.forEach(({ min, n }) => { g += `<circle cx="${X(min)}" cy="${(rows.ann[0] + rows.ann[1]) / 2}" r="5" class="cv-dot" data-annot="${esc(n.created)}"/>`; });
    m.events.forEach((e) => {
      const x = X(Math.round((e.t - m.t0) / 60000));
      g += `<text transform="translate(${x + 4} ${rows.loc[1] - 4}) rotate(-90)" class="cv-loc">${esc(L2.entryLoc(e).slice(0, 18))}</text>`;
    });
    if (sel && sel.min != null) g += `<line x1="${X(sel.min)}" y1="0" x2="${X(sel.min)}" y2="250" class="cv-sel"/>`;
    return `<svg viewBox="0 0 1000 250" class="cv-graph" role="img" aria-label="Work and rest graph for ${esc(L2.dayName(m.day))}. Select a time to see the activity.">${g}</svg>`;
  }

  // The sheet's heading, graph and totals for one day, as shown in the Compliance View and to the
  // record keeper.
  function sheetHtml(d, a, dayIdx, sel) {
    const L = F();
    const esc = L.esc;
    const m = dayModel(d, a, dayIdx);
    const dev = deviceOf(d);
    const head = [['Driver Name', d.name], ['Licence', d.licence ? d.licence.no : ''], ['Registration', d.rego], ['Work Option', L.optionKind(m.option)], ['Date of Sheet', new Date(m.day * 86400000).toLocaleDateString('en-AU', { day: 'numeric', month: 'numeric', year: '2-digit', timeZone: 'UTC' })], ['Time Zone', d.zone], ['Device', dev.text], ['Operating system', dev.os]];
    return `<dl class="cv-head">${head.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      <div class="cv-graph-wrap">${sheetGraph(d, m, sel)}</div>
      ${m.hasData ? '' : '<p class="cv-empty">No information for this day.</p>'}
      <p class="cv-tot"><span>Total Work <b>${L.hm(m.work)}</b></span><span>Total Rest <b>${L.hm(m.rest)}</b></span></p>`;
  }

  // ---- The screen ----------------------------------------------------------------------------------

  function open({ host, inHost, co, onExit, record, office }) {
    const L = F();
    let tab = 'graph';
    let who = 'me';
    let day = L.TODAY;
    let sel = null; // { kind: 'entry', e } | { kind: 'annot', n }
    let annotAt = null; // flag time for a new annotation
    let asking = false; // asking the driver's PIN to exit
    let ack = null; // the acknowledgement of the last report sent
    let msg = '';
    const el = document.createElement('div');
    el.className = `cv${inHost ? ' in-host' : ''}`;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Compliance View');
    host.append(el);
    const timer = setInterval(() => { retryReports(); }, 60000);

    // `record` gives the driver's record as it is now (the manager app passes its own); `office` is
    // opened from the manager app, where the record keeper is already signed in, so no PIN to leave.
    const main = () => (record ? record() : L.loadMe());
    const rec = () => (who === 'co' && co ? co : main());
    const esc = L.esc;

    function details(d) {
      const two = d === co ? null : (co ? co : null);
      const kv = (rows) => `<dl class="cv-kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v || '—')}</dd>`).join('')}</dl>`;
      return `<section class="cv-details"><h3>Driver details</h3>
        ${kv([
          ['Driver name', d.name], ['Driver licence', d.licence ? `${d.licence.no} (${d.licence.state})` : ''], ['Unique driver identifier', L.udi(d)],
          ['Vehicle registration', d.rego], ['Driver base', d.base], ['Base time zone', `${d.zone} (${L.ZONES[d.zone]})`],
          ['Record location', d.recordLocation], ['Work and rest option', L.optionText(d)],
        ])}
        ${two ? `<h3>Two-up driver</h3>${kv([['Name', two.name], ['Licence number', two.licence ? two.licence.no : ''], ['State of issue', two.licence ? two.licence.state : ''], ['Work and rest option', L.optionKind(two.ruleset)]])}` : ''}
        <h3>EWD system</h3>
        ${kv([['Approval holder', K.SYSTEM.holder], ['System name', K.SYSTEM.name], ['Version', K.SYSTEM.version], ['Device make and model', deviceOf(d).text], ['Operating system', deviceOf(d).os]])}
      </section>`;
    }

    function graphTab(d, a) {
      const m = dayModel(d, a, day);
      return `${details(d)}
        <section class="cv-sheet"><div class="cv-day">
          <button type="button" class="cv-nav" data-day="-1" ${day <= 0 ? 'disabled' : ''} aria-label="Day before">${K.ICONS.left}</button>
          <h3>${esc(L.dayName(m.day))}${day === L.TODAY ? ' (today)' : ''}</h3>
          <button type="button" class="cv-nav" data-day="1" ${day >= L.TODAY ? 'disabled' : ''} aria-label="Day after">${K.ICONS.right}</button></div>
          ${sheetHtml(d, a, day, sel)}
          <p class="small">Select a time on the graph to see that activity. ★ marks an entry with a comment, correction, reworded location or option change; ● an annotation; a dashed line, potential non-compliance.</p>
          ${selection(d)}
          <div class="cv-actions"><button type="button" class="ghost" id="cv-add-annot">${K.ICONS.annotate} Add an annotation${sel && sel.min != null ? ` at ${minText(sel.min)}` : ''}</button></div>
        </section>`;
    }
    const minText = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

    function selection(d) {
      if (!sel) return '';
      if (sel.kind === 'annot') return `<div class="cv-pick"><h4>Annotation</h4>${annotTable([sel.n], d)}</div>`;
      if (sel.kind === 'entry' && sel.e) return `<div class="cv-pick"><h4>Activity</h4>${changesTable([sel.e], d)}</div>`;
      return '<div class="cv-pick"><p>No activity recorded at that time.</p></div>';
    }

    function changesTable(list, d) {
      return `<div class="cv-scroll"><table class="cv-table"><thead><tr><th>Activity</th><th>Time of Activity</th><th>Location</th><th>Odometer</th><th>Work and Rest Option</th><th>Comments</th><th>Origin</th><th>Entry Timestamp</th></tr></thead><tbody>
        ${list.map((e) => `<tr><td>${e.type === 'W' ? 'Work' : 'Rest'}</td><td>${esc(L.when(d.zone, e.t))}</td><td>${esc(L.entryLoc(e))}${e.place && e.place[2] != null ? `<small>${e.place[2].toFixed(6)}, ${e.place[3].toFixed(6)}</small>` : ''}</td><td>${e.odo != null ? `${e.odo} km` : '—'}</td>
          <td>${esc(optionLabel(d, optionAt(d, e.t)))}</td><td>${L.entryNotes(e).filter((n) => !/^(Historic|External)/.test(n)).map((n) => `<p>${esc(n)}</p>`).join('') || '—'}</td><td>${esc(originOf(e))}</td>
          <td>${esc(L.iso(d.zone, e.created || e.t))}${(e.edits || []).length ? `<small>Modified ${esc(L.iso(d.zone, e.edits[e.edits.length - 1].at))}</small>` : ''}</td></tr>`).join('')}
      </tbody></table></div>`;
    }
    const originOf = (e) => ({ Historic: 'Historic', External: 'External' }[e.origin] || 'EWD');
    const optionLabel = (d, id) => {
      const k = L.optionKind(id);
      return k === 'Standard' ? 'Standard' : `${k}${d.accreditation ? ` (${d.accreditation})` : ''}`;
    };

    function since28(d, a) { return L.epochAt(d.zone, a.day0, 0); }

    function changesTab(d, a) {
      const from = since28(d, a);
      const list = d.events.filter((e) => e.t >= from).slice().sort((x, y) => y.t - x.t);
      const removed = (d.removed || []).filter((e) => e.t >= from);
      return `<section><h3>Work and rest changes</h3><p class="small">Newest first, last 28 days. Times on ${esc(d.zone)} time.</p>
        ${list.length ? changesTable(list, d) : '<p class="cv-empty">No entries.</p>'}
        ${removed.length ? `<h4>Entries the driver removed</h4><ul class="cv-list">${removed.map((e) => `<li>${e.type === 'W' ? 'Work' : 'Rest'} at ${esc(L.when(d.zone, e.t))}, ${esc(L.entryLoc(e))}: removed ${esc(L.iso(d.zone, e.removedAt))}. Comment: ${esc(e.removeComment)}</li>`).join('')}</ul>` : ''}
      </section>`;
    }

    function aidRows(d, a) {
      const from = 0;
      return a.result.breaches.filter(L.shownToOfficer).filter((b) => b.slots.length && Math.max(...b.slots) >= from).map((b) => {
        const lastSlot = Math.max(...b.slots);
        return {
          t: a.slotEpoch(lastSlot + 1),
          option: optionLabel(d, b.rulesetId || optionAt(d, a.slotEpoch(lastSlot))),
          period: b.change ? 'Change of work and rest option' : (b.ruleLabel || ''),
          kind: ['rest', 'night'].includes(b.kind) || b.change ? 'Rest' : 'Work',
          level: b.severity ? b.severity[0].toUpperCase() + b.severity.slice(1) : '—',
          message: b.message,
        };
      }).sort((x, y) => y.t - x.t);
    }

    function aidTab(d, a) {
      const rows = aidRows(d, a);
      return `<section><h3>Investigation aid</h3>
        <p class="small">Potential non-compliance worked out from the entries against the rule sets for the options used, last 28 days, newest first. These are aids, not findings: check the entries. Amounts of 15 minutes or less aren't shown.</p>
        ${rows.length ? `<div class="cv-scroll"><table class="cv-table"><thead><tr><th>Time</th><th>Work and Rest Option</th><th>Period of Time</th><th>Work or Rest</th><th>Potential Non-Compliance Level</th></tr></thead><tbody>
          ${rows.map((r) => `<tr><td>${esc(L.when(d.zone, r.t))}</td><td>${esc(r.option)}</td><td>${esc(r.period)}<small>${esc(r.message)}</small></td><td>${r.kind}</td><td>${esc(r.level)}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="cv-empty">No potential non-compliance in the last 28 days.</p>'}</section>`;
    }

    function annotTable(list, d) {
      return `<div class="cv-scroll"><table class="cv-table cv-annot"><thead><tr><th>Annotation Flag</th><th>Time of Intercept</th><th>Location</th><th>Annotation</th><th>Created</th></tr></thead><tbody>
        ${list.map((n) => `<tr><td>${esc(L.when(d.zone, n.flag))}</td><td>${esc(L.when(d.zone, n.intercept))}</td><td>${esc(n.location)}</td><td>${esc(n.text)}</td><td>${esc(L.iso(d.zone, n.created))}</td></tr>`).join('')}
      </tbody></table></div>`;
    }

    const localInput = (d, t) => `${L.dayDate(L.wall(d.zone, t).day)}T${L.wall(d.zone, t).text}`;
    function fromLocal(d, v) {
      const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v || '');
      return m ? L.epochAt(d.zone, Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000, +m[4] * 60 + +m[5]) : null;
    }

    function notesTab(d, a) {
      const list = annotationsFor(d).slice().sort((x, y) => y.flag - x.flag);
      const flag = annotAt != null ? annotAt : L.nowMs();
      return `<section><h3>Authorised officer annotations</h3>
        <form class="cv-form" id="cv-annot"><h4>New annotation</h4>
          <div class="two"><label>Annotation flag <small>the time it refers to</small><input id="an-flag" type="datetime-local" required value="${localInput(d, flag)}" min="${localInput(d, since28(d, a))}" max="${localInput(d, L.nowMs())}"></label>
          <label>Time of intercept<input id="an-int" type="datetime-local" required value="${localInput(d, L.nowMs())}"></label></div>
          <label>Location of intercept<input id="an-loc" required maxlength="80" value="${esc(a.pos ? `${a.pos[0]} ${a.pos[1]}` : '')}"></label>
          <label>Annotation <small>for example your ID or badge number, and how long the driver was held</small><textarea id="an-text" required rows="3" maxlength="1000"></textarea></label>
          <p class="form-msg" role="alert">${esc(msg)}</p>
          <div class="form-buttons"><button type="submit" class="primary">Commit annotation</button></div>
          <p class="small">An annotation can't be changed once committed.</p></form>
        ${list.length ? annotTable(list, d) : '<p class="cv-empty">No annotations in the last 28 days.</p>'}</section>`;
    }

    function reportTab(d) {
      const sent = reportsFor(d).slice().reverse();
      return `<section><h3>Report transfer</h3>
        ${ack ? ackPanel(ack) : ''}
        <form class="cv-form" id="cv-report"><p>Email a report of this driver's last 28 days (as shown here, without the investigation aid) to yourself.</p>
          <label>Your email address<input id="rp-to" type="email" required autocomplete="off"></label>
          <label>Subject<input id="rp-subject" maxlength="120" value="EWD compliance report: ${esc(d.name)}"></label>
          <label>Message<textarea id="rp-body" rows="3" maxlength="1000"></textarea></label>
          <p class="form-msg" role="alert">${esc(msg)}</p>
          <div class="form-buttons"><button type="submit" class="primary">${K.ICONS.report} Send report</button></div>
          <p class="small">Your address isn't shown again, here or anywhere else in the app.</p></form>
        ${sent.length ? `<h4>Reports sent${office ? '' : ' from this phone'}</h4><ul class="cv-list">${sent.map((r) => `<li>${esc(L.when(d.zone, r.at))}: ${esc(r.subject)} · ${r.status === 'sent' ? 'sent' : `waiting to send, trying every 15 minutes`} · transaction ID ${esc(r.status === 'sent' ? r.md5 : 'pending')}</li>`).join('')}</ul>` : ''}
      </section>`;
    }

    // The transaction acknowledgement (s 35), big enough to photograph.
    function ackPanel(r) {
      return `<div class="cv-ack" role="status"><h4>Report requested</h4><dl class="cv-kv">
        <dt>Transaction ID (MD5)</dt><dd class="cv-md5">${esc(r.status === 'sent' ? r.md5 : 'pending')}</dd>
        <dt>Driver name</dt><dd>${esc(r.driverName)}</dd><dt>Driver licence</dt><dd>${esc(r.licence)}</dd>
        <dt>EWD system name</dt><dd>${esc(K.SYSTEM.name)}</dd><dt>EWD system version</dt><dd>${esc(K.SYSTEM.version)}</dd>
        <dt>Approval holder</dt><dd>${esc(K.SYSTEM.holder)}</dd><dt>Device</dt><dd>${esc(r.device.text)}</dd><dt>Operating system</dt><dd>${esc(r.device.os)}</dd></dl>
        <p class="small">${r.status === 'sent' ? 'Mock-up: the email is not really sent.' : 'No connection: the report is kept and sent when there is one, trying every 15 minutes.'} ${r.url ? `<a href="${r.url}" download="${esc(r.file)}">Download the report container</a> (${Math.ceil(r.size / 1024)} KB).` : ''}</p></div>`;
    }

    function helpTab() {
      return `<section class="cv-help"><h3>Using the Compliance View</h3>
        <ul class="cv-icons">
          <li>${K.ICONS.compliance}<span><b>Compliance View</b>: driver and EWD system details and the daily graph. ${K.ICONS.left}${K.ICONS.right} move a day at a time over the last 28 days.</span></li>
          <li>${K.ICONS.investigate}<span><b>Investigation aid</b>: potential non-compliance worked out by the EWD.</span></li>
          <li>${K.ICONS.annotate}<span><b>Annotations</b>: see and add authorised officer annotations.</span></li>
          <li>${K.ICONS.report}<span><b>Report transfer</b>: email a report of the last 28 days.</span></li>
          <li>${K.ICONS.up}${K.ICONS.down}<span>Tables scroll up and down; wide tables scroll sideways.</span></li>
        </ul>
        <p>All times are on the driver's base time zone. Work and rest are counted in 1-minute periods. Potential non-compliance of 15 minutes or less is not shown.</p>
        <p>For two-up drivers, choose whose diary to look at with the buttons at the top: the diaries are shown separately.</p>
        <p>The view is read only, apart from annotations. The driver signs out of it with their PIN.</p></section>`;
    }

    function render() {
      const d = rec();
      const a = L.analyse(d, L.nowMs());
      const tabs = [['graph', 'compliance', 'Compliance View'], ['changes', 'up', 'Work and rest changes'], ['aid', 'investigate', 'Investigation aid'], ['notes', 'annotate', 'Annotations'], ['report', 'report', 'Report transfer'], ['help', 'help', 'Help']];
      const body = { graph: graphTab, changes: changesTab, aid: aidTab, notes: notesTab, report: reportTab, help: helpTab }[tab](d, a);
      el.innerHTML = `<div class="cv-card">
        <header class="cv-top"><h2>${K.ICONS.compliance} Compliance View</h2><button type="button" class="ghost cv-exit" id="cv-exit">${office ? 'Close' : 'Exit'}</button></header>
        ${co ? `<div class="seg cv-who" role="group" aria-label="Whose diary"><button type="button" data-who="me" aria-pressed="${who === 'me'}">${esc(main().name)}</button><button type="button" data-who="co" aria-pressed="${who === 'co'}">${esc(co.name)} (two-up)</button></div>` : ''}
        <p class="cv-driver">Showing the diary of <b>${esc(d.name)}</b>, licence ${esc(d.licence ? `${d.licence.no} (${d.licence.state})` : '')}</p>
        <nav class="cv-tabs" aria-label="Compliance View sections">${tabs.map(([k, ico, t]) => `<button type="button" data-tab="${k}"${tab === k ? ' aria-current="page"' : ''} title="${t}">${K.ICONS[ico]}<span>${t}</span></button>`).join('')}</nav>
        <div class="cv-body">${body}</div>
        ${asking ? `<form class="cv-exit-form" id="cv-exit-form"><label>Driver's PIN to leave the Compliance View<input id="cv-pin" type="password" inputmode="numeric" maxlength="6" required autocomplete="current-password"></label><p class="form-msg" role="alert">${esc(msg)}</p><div class="form-buttons"><button type="button" class="ghost" id="cv-stay">Stay</button><button type="submit" class="primary">Leave</button></div></form>` : ''}
      </div>`;
      bind(d, a);
    }

    function bind(d, a) {
      const q = (s) => el.querySelector(s);
      el.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; msg = ''; render(); el.querySelector('.cv-body').scrollTop = 0; }));
      el.querySelectorAll('[data-who]').forEach((b) => b.addEventListener('click', () => { who = b.dataset.who; sel = null; render(); }));
      el.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click', () => { day = Math.max(0, Math.min(L.TODAY, day + +b.dataset.day)); sel = null; render(); }));
      const close = () => { clearInterval(timer); el.remove(); onExit(); };
      q('#cv-exit').addEventListener('click', () => {
        if (office) { close(); return; }
        asking = true; msg = ''; render(); const p = q('#cv-pin'); if (p) p.focus();
      });
      const stay = q('#cv-stay');
      if (stay) stay.addEventListener('click', () => { asking = false; render(); });
      const ef = q('#cv-exit-form');
      if (ef) ef.addEventListener('submit', (e) => {
        e.preventDefault();
        if (L.pinHash(q('#cv-pin').value.trim()) !== L.loadMe().pin) { msg = 'That PIN is not right.'; render(); return; }
        close();
      });
      const svg = q('.cv-graph');
      if (svg) svg.addEventListener('click', (e) => {
        const r = svg.getBoundingClientRect();
        const x = ((e.clientX - r.left) / r.width) * 1000;
        const y = ((e.clientY - r.top) / r.height) * 250;
        if (x < GX) return;
        const min = Math.max(0, Math.min(DAY - 1, Math.round(((x - GX) / GW) * DAY)));
        const m = dayModel(d, a, day);
        const near = m.annots.find((n) => Math.abs(n.min - min) <= 20);
        if (y < 24 && near) { sel = { kind: 'annot', n: near.n, min: near.min }; render(); return; }
        const t = m.t0 + min * 60000;
        const e2 = d.events.filter((v) => v.t <= t).pop();
        sel = { kind: 'entry', e: e2, min };
        render();
      });
      const addA = q('#cv-add-annot');
      if (addA) addA.addEventListener('click', () => {
        const m = dayModel(d, a, day);
        annotAt = sel && sel.min != null ? m.t0 + sel.min * 60000 : Math.min(L.nowMs(), m.t1 - 60000);
        tab = 'notes';
        render();
      });
      const af = q('#cv-annot');
      if (af) af.addEventListener('submit', (e) => {
        e.preventDefault();
        const flag = fromLocal(d, q('#an-flag').value);
        const intercept = fromLocal(d, q('#an-int').value);
        const text = q('#an-text').value.trim();
        const loc = q('#an-loc').value.trim();
        if (flag == null || intercept == null || !text || !loc) { msg = 'Fill in every field.'; render(); return; }
        if (flag > L.nowMs() || flag < since28(d, a)) { msg = 'The flag has to be within the last 28 days.'; render(); return; }
        annotAt = null;
        msg = '';
        addTo(d, 'annotations', { driver: d.id, flag, intercept, location: loc, text, created: L.nowMs(), at: L.nowMs() });
        render();
      });
      const rf = q('#cv-report');
      if (rf) rf.addEventListener('submit', (e) => {
        e.preventDefault();
        const to = q('#rp-to').value.trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) { msg = 'Enter an email address.'; render(); return; }
        msg = '';
        const made = makeReport(d, a);
        const dev = onDevice(d);
        const offline = !office && !!(dev && dev.sync && dev.sync.offline);
        const r = { at: L.nowMs(), driver: d.id, to, subject: q('#rp-subject').value.trim(), body: q('#rp-body').value.trim(), md5: made.md5, size: made.zip.length, status: offline ? 'pending' : 'sent', tries: 1 };
        // Kept for 28 days so it can be sent again (s 33(2)(c)).
        addTo(d, 'reports', r, 28);
        const url = URL.createObjectURL(new Blob([made.zip], { type: 'application/zip' }));
        ack = { ...r, url, file: made.file, device: deviceOf(d), driverName: d.name, licence: d.licence ? `${d.licence.no} (${d.licence.state})` : '' };
        render();
      });
    }

    // Reports waiting for a connection go when there is one (s 33(2)(b)).
    function retryReports() {
      const me = L.loadMe();
      if (!me || (me.sync && me.sync.offline)) return;
      let changed = false;
      (me.reports || []).forEach((r) => {
        if (r.status === 'pending' && L.nowMs() - (r.lastTry || r.at) >= 15 * 60000 - 1000) { r.status = 'sent'; r.tries = (r.tries || 1) + 1; changed = true; }
      });
      if (changed) {
        L.saveMe(me, { touch: false });
        if (ack && ack.status === 'pending') ack.status = 'sent';
        render();
      }
    }

    render();
  }

  // ---- The compliance report (s 33): one PDF in a ZIP container, with its MD5 (s 34) --------------

  function wrap(text, width, size) {
    const words = K.ascii(text).split(/\s+/);
    const lines = [];
    let cur = '';
    words.forEach((w) => {
      const tryLine = cur ? `${cur} ${w}` : w;
      if (K.textWidth(tryLine, size) > width && cur) { lines.push(cur); cur = w; } else cur = tryLine;
    });
    if (cur) lines.push(cur);
    return lines.length ? lines : [''];
  }

  function reportPdf(d, a, opts = {}) {
    const L = F();
    const pdf = new K.Pdf();
    const M = 40;
    const W = 595 - 2 * M;
    let y = 0;
    const newPage = () => { pdf.page(); y = M; };
    const need = (h) => { if (y + h > 842 - M - 16) newPage(); };
    const title = opts.title || 'Electronic Work Diary - Compliance Report';
    newPage();
    pdf.text(M, y + 14, title, 15, true);
    y += 24;
    pdf.text(M, y + 9, `Made ${L.iso(d.zone, L.nowMs())} (driver's base time zone). Last 28 days.${opts.note ? ` ${opts.note}` : ''}`, 8);
    y += 18;
    const kv = (heading, rows) => {
      need(16 + rows.length * 12);
      pdf.text(M, y + 10, heading, 10, true);
      y += 15;
      rows.forEach(([k, v]) => { pdf.text(M, y + 8, k, 8, true, 150); pdf.text(M + 155, y + 8, v || '-', 8, false, W - 155); y += 11; });
      y += 6;
    };
    kv('Driver details', [['Driver name', d.name], ['Driver licence', d.licence ? `${d.licence.no} (${d.licence.state})` : ''], ['Unique driver identifier', L.udi(d)], ['Vehicle registration', d.rego], ['Driver base', d.base], ['Base time zone', d.zone], ['Record location', d.recordLocation], ['Work and rest option', L.optionText(d)]]);
    if (opts.co) kv('Two-up driver', [['Name', opts.co.name], ['Licence number', opts.co.licence ? opts.co.licence.no : ''], ['State of issue', opts.co.licence ? opts.co.licence.state : ''], ['Work and rest option', L.optionKind(opts.co.ruleset)]]);
    kv('EWD system', [['Approval holder', K.SYSTEM.holder], ['System name', K.SYSTEM.name], ['Version', K.SYSTEM.version], ['Device make and model', deviceOf(d).text], ['Operating system', deviceOf(d).os]]);

    // 28 daily graphs, newest last, as in the Compliance View (s 33(3)(c)).
    const GH = 118;
    for (let idx = L.TODAY - 27; idx <= L.TODAY; idx++) {
      need(GH + 8);
      pdfGraph(pdf, M, y, W, d, a, idx);
      y += GH + 8;
    }

    // Work and rest changes, newest first (s 33(3)(d)).
    newPage();
    pdf.text(M, y + 12, 'Work and rest changes (newest first)', 11, true);
    y += 20;
    const cols = [['Activity', 34], ['Time of Activity', 66], ['Location', 82], ['Odometer', 44], ['Work and Rest Option', 56], ['Comments', 115], ['Origin', 36], ['Entry Timestamp', 82]];
    const header = () => {
      let x = M;
      pdf.rect(M, y, W, 13, 0.9);
      cols.forEach(([t, w]) => { pdf.text(x + 2, y + 9, t, 6.5, true, w - 3); x += w; });
      y += 15;
    };
    header();
    const from = L.epochAt(d.zone, a.day0, 0);
    const list = d.events.filter((e) => e.t >= from).slice().sort((p, q) => q.t - p.t);
    if (!list.length) { pdf.text(M, y + 8, 'No information for this period.', 8); y += 14; }
    list.forEach((e) => {
      const notes = L.entryNotes(e).filter((n) => !/^(Historic|External)/.test(n)).join('. ');
      const noteLines = wrap(notes || '-', cols[5][1] - 4, 6.5);
      const locLines = wrap(L.entryLoc(e), cols[2][1] - 4, 6.5).slice(0, 2);
      const h = Math.max(noteLines.length, locLines.length, 2) * 8 + 4;
      if (y + h > 842 - M - 16) { newPage(); header(); }
      const cells = [e.type === 'W' ? 'Work' : 'Rest', L.when(d.zone, e.t), null, e.odo != null ? `${e.odo} km` : '-', optionKind2(d, optionAt(d, e.t)), null, { Historic: 'Historic', External: 'External' }[e.origin] || 'EWD', L.iso(d.zone, e.created || e.t)];
      let x = M;
      cells.forEach((c, k) => {
        if (k === 2) locLines.forEach((ln, i) => pdf.text(x + 2, y + 8 + i * 8, ln, 6.5));
        else if (k === 5) noteLines.forEach((ln, i) => pdf.text(x + 2, y + 8 + i * 8, ln, 6.5));
        else if (k === 7) { pdf.text(x + 2, y + 8, String(c).slice(0, 19), 6.5); pdf.text(x + 2, y + 16, String(c).slice(19), 6.5); }
        else pdf.text(x + 2, y + 8, c, 6.5, false, cols[k][1] - 3);
        x += cols[k][1];
      });
      pdf.line(M, y + h - 1, M + W, y + h - 1, 0.25, 0.8);
      y += h;
    });

    // Authorised officer annotations (s 33(3)(e)).
    y += 10;
    need(40);
    pdf.text(M, y + 12, 'Authorised officer annotations (newest first)', 11, true);
    y += 20;
    const notes = annotationsFor(d).slice().sort((p, q) => q.flag - p.flag);
    if (!notes.length) { pdf.text(M, y + 8, 'No information for this period.', 8); y += 14; }
    notes.forEach((n) => {
      const lines = wrap(n.text, W - 250, 7);
      need(lines.length * 9 + 8);
      pdf.text(M, y + 8, L.when(d.zone, n.flag), 7, false, 70);
      pdf.text(M + 72, y + 8, L.when(d.zone, n.intercept), 7, false, 70);
      pdf.text(M + 144, y + 8, n.location, 7, false, 100);
      lines.forEach((ln, i) => pdf.text(M + 250, y + 8 + i * 9, ln, 7));
      y += lines.length * 9 + 6;
    });

    // Page footers.
    const n = pdf.pages.length;
    pdf.pages.forEach((p, i) => {
      pdf.cur = p;
      pdf.text(M, 842 - 22, `${d.name} - licence ${d.licence ? d.licence.no : ''} - ${K.SYSTEM.name} ${K.SYSTEM.version}`, 7);
      pdf.text(595 - M - 50, 842 - 22, `Page ${i + 1} of ${n}`, 7);
    });
    return pdf.bytes({ title, producer: `${K.SYSTEM.name} ${K.SYSTEM.version}`, date: L.iso(d.zone, L.nowMs()).replace(/[-:T]/g, '').slice(0, 14) });
  }
  const optionKind2 = (d, id) => {
    const k = F().optionKind(id);
    return k === 'Standard' ? 'Standard' : `${k}${d.accreditation ? ` ${d.accreditation}` : ''}`;
  };

  function pdfGraph(pdf, x0, y0, w, d, a, idx) {
    const L = F();
    const m = dayModel(d, a, idx);
    const lab = 52;
    const gw = w - lab;
    const X = (min) => x0 + lab + (min / DAY) * gw;
    // Header (s 29(2)(a)-(h)).
    const head = [['Driver Name', d.name], ['Licence', d.licence ? d.licence.no : ''], ['Registration', d.rego], ['Work Option', L.optionKind(m.option)], ['Date of Sheet', L.dayDate(m.day)], ['Time Zone', d.zone]];
    const cw = w / head.length;
    head.forEach(([k, v], i) => { pdf.text(x0 + i * cw, y0 + 6, k, 5.5, true); pdf.text(x0 + i * cw, y0 + 14, v, 7.5, false, cw - 4); });
    pdf.text(x0, y0 + 22, `Device: ${deviceOf(d).text} - ${deviceOf(d).os}`, 5.5);
    const r = { ann: [26, 34], com: [34, 42], loc: [42, 66], hrs: [66, 74], two: [74, 82], work: [82, 94], rest: [94, 106] };
    Object.entries({ ann: 'Annotations', com: 'Comments', loc: 'Location', two: '2-up', work: 'Work', rest: 'Rest' }).forEach(([k, t]) => {
      pdf.line(x0, y0 + r[k][1], x0 + w, y0 + r[k][1], 0.25, 0.8);
      pdf.text(x0 + 1, y0 + (r[k][0] + r[k][1]) / 2 + 2, t, 5.5);
    });
    for (let h = 0; h <= 24; h++) {
      pdf.line(X(h * 60), y0 + 26, X(h * 60), y0 + 106, h % 6 ? 0.2 : 0.4, 0.75);
      pdf.text(X(h * 60) - 2, y0 + 72, String(h), 5);
    }
    if (m.startMin > 0) pdf.rect(X(0), y0 + 74, X(m.startMin) - X(0), 32, 0.95);
    if (m.endMin < DAY) pdf.rect(X(m.endMin), y0 + 74, X(DAY) - X(m.endMin), 32, 0.95);
    const yOf = (st) => y0 + (st === 'W' ? 88 : 100);
    m.segs.forEach((s, k) => {
      if (k) pdf.line(X(s.from), yOf(m.segs[k - 1].state), X(s.from), yOf(s.state), 1.2);
      pdf.line(X(s.from), yOf(s.state), X(s.to), yOf(s.state), 1.2);
    });
    m.badRuns.forEach(([s0, s1]) => m.segs.forEach((sg) => {
      const p = Math.max(s0, sg.from);
      const q = Math.min(s1, sg.to);
      if (q > p) pdf.line(X(p), yOf(sg.state) - 3, X(q), yOf(sg.state) - 3, 0.8, 0, '2 1.5');
    }));
    m.twoUp.forEach(([s0, s1]) => pdf.line(X(s0), y0 + 78, X(s1), y0 + 78, 1));
    m.comments.forEach((c) => pdf.text(X(c) - 2, y0 + 40.5, '*', 8, true));
    m.annots.forEach(({ min }) => pdf.dot(X(min), y0 + 30, 2));
    m.events.forEach((e) => pdf.textUp(X(Math.round((e.t - m.t0) / 60000)) + 2, y0 + 65, L.entryLoc(e), 5, 22));
    pdf.text(x0, y0 + 114, `Total Work ${L.hm(m.work)}`, 7, true);
    pdf.text(x0 + w / 2, y0 + 114, `Total Rest ${L.hm(m.rest)}`, 7, true);
    if (!m.hasData) pdf.text(x0 + lab + gw / 2 - 40, y0 + 92, 'No information for this day', 7);
  }

  function makeReport(d, a, opts = {}) {
    const L = F();
    const pdf = reportPdf(d, a, opts);
    const stamp = L.iso(d.zone, L.nowMs()).slice(0, 16).replace(/[-:T]/g, '');
    const name = `${(L.udi(d) || d.id).replace(/[^A-Za-z0-9-]/g, '')}-${stamp}`;
    const zip = K.zip([{ name: `${name}.pdf`, bytes: pdf }], new Date(L.nowMs()));
    return { pdf, zip, md5: K.md5(zip), file: `${name}.zip` };
  }

  window.FleetCV = { open, makeReport, reportPdf, dayModel, sheetHtml, annotationsFor };
})();
