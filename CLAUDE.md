# Work Diary Checker

Instructions and background for Claude Code sessions in this repo.

## What it is

A compliance checker for heavy vehicle drivers' work diaries (HVNL / NHVR, Australia), laid out
like daily sheets from the National Driver Work Diary. The driver drags along the WORK and REST
rows in 15-minute blocks, and every breach of the fatigue rules shows in red with its risk
category. It runs in the browser; entries stay on the device and nothing is sent anywhere.
`README.md` describes every feature.

- **Live app:** https://inobscurity.github.io/WorkDiaryChecker/ (branch `main`)
- **Test version:** https://inobscurity.github.io/WorkDiaryChecker/test/ (branch `experiments`)

## Files

- `index.html`, `styles.css`, `app.js`: the page and the main sheets.
- `rules.js`: the fatigue rules engine (`window.EWD`), **shared with Mercury** (see below).
- `compare.js`: the "Two drivers" section at the bottom of the page. Two drivers drawn on the same
  sheets (Driver 1 blue, Driver 2 orange), laid out like the main sheets, or loaded from exports.
  It is checked by the main checker itself through `window.checkExport` in `app.js`, and kept in
  its own storage, apart from the page's own entries.
- `theme.js`: dark mode. `sw.js`: offline cache. `manifest.webmanifest`, `icons/`.
- `test/`: the rule tests. Run: `for f in test/*.test.js; do node "$f"; done`
- `test/break-ui/`: worst-case sample diaries and a browser check that loads them at phone and
  computer widths. Run: `node test/break-ui/check.js` (needs Playwright). See its README.

## The two branches

- `experiments` is the test version: storage key `ewd-checker-test-v1`, cache prefix
  `work-diary-checker-test-v`, "(test version)" in the title, and a yellow test banner.
- `main` is the live app: storage key `ewd-checker-v1`, cache prefix `work-diary-checker-v`, no
  banner.
- `.github/workflows/pages.yml` on `main` publishes both: `main` at the root and `experiments` at
  `/test/`. Its collect step only copies the files it lists (`files=` and `optional=`). **A new
  file the page needs must be added there**, or it won't be published. `test-version.yml` on
  `experiments` runs `pages.yml` after each push.
- **Bump the cache number in `sw.js`** (`${PREFIX}NN`) with every change, so phones pick up the
  new version. Each branch has its own number.

## Standing rules from the owner

- **Changes go to the test version (`experiments`) first.** They go to `main` only when the owner
  says "put it in the live app".
- **Each push to `main` needs the owner's OK.** An OK for one push doesn't carry over to the next.
- When moving changes to `main`, cherry-pick them. Keep `main`'s own storage key, cache prefix,
  title and no banner. Bump `main`'s cache number, and check that `sw.js`'s `FILES` list on `main`
  still has every file the page needs (`compare.js` was lost from it once).
- **`rules.js` must stay identical** in checker `main`, checker `experiments` and
  `inobscurity/MercuryWorkDiary`. A rule fix goes in all three: change it in one, copy the file to
  the others, and run both repos' tests.
- **Mercury is worked on in its own chat.** From a checker chat, only touch the files the two
  share (`rules.js`).
- **Don't create pull requests unless asked.**
- **Sample data only.** No real driver data in the repo.
- **Never ask for or paste passwords or keys in chat.** Secrets go in GitHub's or the host's own
  settings.
- When the page opens, **only the work diary sheets are open**; every other section that folds
  away starts closed. **Clear all** puts them back that way. The summary box stays near the top.
- The work line prints red where it is in breach.
- Keep the old `fleet-apps` branch until the owner says to delete it.
- Australian English. Explain things plainly; the owner isn't a developer and often works from a
  phone, so check changes at phone width as well as on a computer, in light and dark mode.

## The rules

The rules follow the HVNL (Qld reprint current as at 1 August 2026, including the 2025 Amendment
Act) and the Fatigue Management Regulation with 2026 SL No. 100:

- Schedule 1 standard hours, and Schedule 2 risk categories and escalated thresholds.
- s 22 concurrent rest.
- s 247: counting from the longest required major rest break.
- s 263: changes of work option.

BFM hours follow the NHVR page for accreditations still in force. ACH (Alternative Compliance
Hours) and AFM are checked only as the driver enters them under "Your accreditation hours". Solo
and two-up drivers each have an ACH table. Personal use is up to 1 hour.

## Related

- Mercury Work Diary (private): `inobscurity/MercuryWorkDiary`. It shares `rules.js` with this
  repo and has its own CLAUDE.md.
