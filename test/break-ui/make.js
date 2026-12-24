// Makes the break-ui test files: worst-case sample diaries, built with the app's own blank
// entries so they have exactly its shape. Run from the repo: node test/break-ui/make.js
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..'); const PORT = 8900;
const srv = require('http').createServer((q, r) => { let f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (f.endsWith('/')) f += 'index.html'; fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : f.endsWith('.svg') ? 'image/svg+xml' : 'text/html' }); r.end(d); }); }).listen(PORT);
(async () => { const b = await chromium.launch(); const p = await b.newPage();
  await p.goto(`http://localhost:${PORT}/`); await p.waitForTimeout(300);
  const files = await p.evaluate(() => {
    const SPD = 96, wrap = (entries) => ({ app: 'Work Diary Checker', format: 1, exported: new Date().toISOString(), entries });
    const set = (e, page, from, to, v = 'W') => { for (let i = page * SPD + from * 4; i < page * SPD + to * 4; i++) e.slots[i] = v; };
    const chg = (e, page, h, location, odometer) => { e.changes[page * SPD + Math.round(h * 4)] = { location, odometer }; };
    // Worst case: realistic but long and awkward values everywhere, mixed across the sheets.
    const w = window.blankEntries(); w.startDate = '2026-12-21'; w.ruleset = 'standard-two-up';
    w.driver = 'Konstantin Oberhauser-Wettstein von Lindenfeld-Marbach'.slice(0, 60);
    w.licence = '12345678901234567890';
    w.extraSheets = 2; // 5 sheets
    const pg = w.pages;
    pg[1].rego = 'XQ12AB'; pg[1].diaryNo = 'QCD 755011'; pg[1].zone = 'QLD'; pg[1].checkTime = '05:45';
    pg[1].comments = 'Delayed 2h at Port Augusta heavy vehicle inspection station — authorised officer Sgt Ásgeir Þór Hafliðason checked the diary and the load restraint; changed trailer to XQ98ZZ at Tarcoola then on to Coober Pedy.'.slice(0, 200);
    pg[1].twoUp = 'Đặng Thị Ngọc Hân'; pg[1].twoUpLicence = '0123456789'; pg[1].twoUpDiary = 'QCD 755008 / 123'; pg[1].twoUpOption = 'standard'; pg[1].twoUpIssued = 'NSW';
    pg[2].rego = '<b>XQ</b>&amp;'; pg[2].comments = '**urgent** <script>alert(1)</script> &amp; Line one\nLine two';
    // Day 1: the owner's example, with long places at every change, the longest place at midnight.
    set(w, 1, 6, 9.5); set(w, 1, 15.25, 24);
    chg(w, 1, 6, 'Port Augusta Heavy Vehicle Rest Area (Stuart Hwy northbound)', '1234567');
    chg(w, 1, 9.5, 'Mount Remarkable National Park', '1234789');
    chg(w, 1, 15.25, 'Kununurra', '0');
    chg(w, 1, 24, 'Wiśniewska-Kowalczyk Transport Depot, Unit 12/345 Example St', '12345678901234567890');
    // Day 2: work and rest swapping every 15 minutes for 3 hours (many changes close together).
    for (let h = 2; h < 5; h += 0.5) set(w, 2, h, h + 0.25);
    for (let h = 2; h < 5; h += 0.25) chg(w, 2, h, 'Stop ' + Math.round(h * 4), String(500000 + Math.round(h * 40)));
    set(w, 2, 6, 23.75);
    // Day 3: a one-letter-ish place and a non-number odometer from an edited file.
    set(w, 3, 0, 7); chg(w, 3, 7, 'Jo', 'abc'); set(w, 3, 8, 12);
    // Day 5 (last): work right to the end of the last sheet.
    set(w, 5, 18, 24);
    // One: a single 15-minute breach, so every count is exactly 1.
    const one = window.blankEntries(); one.startDate = '2026-12-21'; one.driver = 'Jo';
    set(one, 1, 6, 11.5);
    // Empty: nothing marked at all.
    const empty = window.blankEntries(); empty.startDate = '2026-12-21';
    // Huge: all 28 sheets, long hard days every day (many breaches on every sheet).
    const huge = window.blankEntries(); huge.startDate = '2026-12-01'; huge.extraSheets = 25; huge.driver = 'Christopher Alexander Montgomery III';
    for (let d = 1; d <= 28; d++) { set(huge, d, 3, 9); set(huge, d, 9.25, 15); set(huge, d, 15.5, 22); chg(huge, d, 3, 'Goondiwindi', String(100000 + d * 900)); chg(huge, d, 22, 'Toowoomba Range Truck Stop', String(100800 + d * 900)); }
    // Two drivers a year apart, and a both-file with one driver missing.
    const late = window.blankEntries(); late.startDate = '2027-12-21'; late.driver = 'Aleksandra Wiśniewska-Kowalczyk'; set(late, 1, 6, 12);
    return {
      'worst.json': wrap(w), 'one.json': wrap(one), 'empty.json': wrap(empty), 'huge.json': wrap(huge), 'year-later.json': wrap(late),
      'both-one-missing.json': { app: 'Work Diary Checker', kind: 'two-drivers', format: 1, exported: new Date().toISOString(), drivers: { a: w, b: null } },
      'both-worst.json': { app: 'Work Diary Checker', kind: 'two-drivers', format: 1, exported: new Date().toISOString(), drivers: { a: w, b: { ...huge, startDate: '2026-12-20', extraSheets: 3 } } },
    };
  });
  for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(__dirname, name), JSON.stringify(data));
  console.log(Object.keys(files).join(' '));
  await b.close(); srv.close(); })();
