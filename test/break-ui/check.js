// The break-ui check: loads the worst-case files into the app in a browser and reports what
// breaks. Run from the repo: node test/break-ui/check.js (needs Playwright and Chromium).
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..'); const PORT = 8920; const here = (f) => path.join(__dirname, f);
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const srv = require('http').createServer((q, r) => {
  let f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (f.endsWith('/')) f += 'index.html';
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'text/html' }); r.end(d); });
}).listen(PORT);

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed++; };

(async () => {
  const b = await chromium.launch(); const errors = [];
  const open = async (width, scheme = 'light') => {
    const p = await b.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1, isMobile: width < 600, hasTouch: width < 600, colorScheme: scheme });
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('dialog', (d) => { errors.push(`dialog: ${d.message()}`); d.dismiss(); });
    await p.goto(`http://localhost:${PORT}/`); await p.waitForTimeout(300);
    return p;
  };
  const load = async (p, file) => {
    await p.setInputFiles('#import-file', here(file));
    await p.waitForSelector('.io-yes', { timeout: 5000 });
    await Promise.all([p.waitForNavigation(), p.click('.io-yes')]);
    await p.waitForTimeout(400);
  };
  const openAll = (p) => p.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
  const rawText = (p) => p.evaluate(() => {
    const t = document.body.innerText;
    const m = t.match(/\bnull\b|\bundefined\b|\bNaN\b|Infinity|\[object Object\]|\b0\.\d{6,}|\b1 breaches\b/);
    return m ? m[0] : '';
  });

  // Each sample at phone and computer widths, every section open: no raw values, no sideways scroll.
  for (const file of ['worst.json', 'one.json', 'empty.json', 'huge.json']) {
    for (const [width, scheme] of [[320, 'dark'], [360, 'light'], [412, 'dark'], [1300, 'light']]) {
      const p = await open(width, scheme); await load(p, file); await openAll(p); await p.waitForTimeout(200);
      const bad = await rawText(p);
      const wide = await p.evaluate(() => document.documentElement.scrollWidth);
      check(!bad && wide <= width, `${file} at ${width}px ${scheme}${bad ? `: shows "${bad}"` : ''}${wide > width ? `: page is ${wide}px wide` : ''}`);
      if (file === 'worst.json') {
        // The odometer column has room for its warnings, and isn't cut off at the sheet's edge.
        const odo = await p.evaluate(() => {
          const tds = [...document.querySelectorAll('article.sheet:not(.sheet-before) .changes td:nth-child(4)')];
          return { width: Math.min(...tds.map((td) => td.getBoundingClientRect().width)),
            over: Math.max(...tds.map((td) => td.getBoundingClientRect().right - td.closest('.changes').getBoundingClientRect().right)) };
        });
        check(odo.width >= 100 && odo.over <= 1, `${file} at ${width}px: odometer column ${Math.round(odo.width)}px wide${odo.over > 1 ? `, ${Math.round(odo.over)}px cut off` : ''}`);
      }
      await p.close();
    }
  }

  // Comments with markup show as plain text.
  let p = await open(1300); await load(p, 'worst.json');
  check(await p.evaluate(() => document.body.innerText.includes('<script>alert(1)</script>') || [...document.querySelectorAll('input')].some((i) => i.value.includes('<script>'))), 'markup in comments stays plain text');

  // Drawing stays quick: no long pause while dragging along a sheet.
  await p.evaluate(() => { window.__long = []; new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(e.duration))).observe({ type: 'longtask' }); });
  const cell = await p.$('article.sheet:not(.sheet-before) .cell.row-W[data-i]'); await cell.scrollIntoViewIfNeeded(); const box = await cell.boundingBox();
  await p.mouse.move(box.x + 2, box.y + 5); await p.mouse.down();
  for (let k = 1; k <= 10; k++) await p.mouse.move(box.x + 2 + k * 15, box.y + 5);
  await p.waitForTimeout(500);
  const slow = await p.evaluate(() => window.__long.filter((d) => d > 200).length);
  await p.mouse.up();
  check(slow === 0, `dragging redraws quickly (${slow} slow steps)`);
  await p.close();

  // A long breach list: the first 10, then a button for the rest.
  p = await open(412); await load(p, 'huge.json');
  const shown = await p.$$eval('#summary li.breach-item', (l) => l.length);
  const more = await p.$('.summary-more');
  check(shown === 10 && !!more, `summary shows the first 10 breaches with a Show all button (${shown} shown)`);
  if (more) { await more.click(); check((await p.$$eval('#summary li.breach-item', (l) => l.length)) > 10, 'Show all lists every breach'); }
  await p.close();
  p = await open(412); await load(p, 'one.json');
  check(!(await p.$('.summary-more')) && (await p.textContent('#summary')).includes('1 breach found'), 'one breach: "1 breach", no Show all button');
  await p.close();

  // Two drivers a year apart: only their own sheets, with one line for the gap.
  p = await open(412); await p.evaluate(() => { document.querySelector('#two-drivers').open = true; });
  await p.setInputFiles('#cmp-file-a', here('one.json')); await p.waitForTimeout(400);
  await p.setInputFiles('#cmp-file-b', here('year-later.json')); await p.waitForTimeout(600);
  const sheets = await p.$$eval('#cmp-result .sheet', (s) => s.length);
  const gaps = await p.$$eval('.cmp-gap', (g) => g.length);
  check(sheets === 6 && gaps === 1, `two drivers a year apart: ${sheets} sheets, ${gaps} gap line`);
  await p.close();

  // A both-drivers file with one driver missing says so.
  p = await open(412); await p.evaluate(() => { document.querySelector('#two-drivers').open = true; });
  await p.setInputFiles('#cmp-file-both', here('both-one-missing.json')); await p.waitForTimeout(500);
  check((await p.textContent('#cmp-msg-both')).includes('no Driver 2'), 'both-drivers file with one driver says which one it loaded');
  await p.setInputFiles('#cmp-file-both', here('both-worst.json')); await p.waitForTimeout(600);
  check((await p.$$eval('#cmp-result .sheet', (s) => s.length)) === 6, 'both-worst file shows 6 sheets');
  await p.close();

  // Files that aren't exports give a message, not an error.
  p = await open(412); await p.evaluate(() => { document.querySelector('#two-drivers').open = true; });
  const tmp = path.join(require('os').tmpdir(), 'break-ui-broken.json');
  fs.writeFileSync(tmp, '{"app":"Work Diary Checker", "entr');
  await p.setInputFiles('#cmp-file-a', tmp); await p.waitForTimeout(300);
  check((await p.textContent('#cmp-msg-a')).includes("couldn't be read"), 'a damaged file gives a message');
  fs.unlinkSync(tmp); await p.close();

  check(!errors.length, `no script errors${errors.length ? `: ${errors.join('; ')}` : ''}`);
  console.log(failed ? `${failed} failed` : 'all passed');
  await b.close(); srv.close(); process.exitCode = failed ? 1 : 0;
})();
