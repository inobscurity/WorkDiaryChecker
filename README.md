# Work Diary Checker

A compliance checker for heavy vehicle drivers' work diaries. It is laid out like daily
sheets from the National Driver Work Diary, starting from the date you choose (today by default). Drag along the WORK row
to mark work in 15-minute blocks and along the REST row to change it back to rest. Any breach of
the fatigue rules shows in red with its risk category.
Start with the main three sheets and use **Number of sheets** to add more after them, or **Add a
sheet before** to add one for the day before the first sheet (the entries keep their dates), up to
28 (four weeks); every sheet in use is checked and printed.
**Your next rest breaks**, below the sheets and Your next limits, gives the latest each next rest break can start
under the rules of 24 hours and longer (including the 7, 14 and 28 day rules), worked out from
the entries on the sheets, counting from the end of the last work on them.

**Use it:** <https://inobscurity.github.io/WorkDiaryChecker/>

**Your next limits**, just below the sheets, shows, from the time now, when you'll have to stop if you keep working
without a break: the next 15-minute break, the 12-hour daily limit, the latest time your 7-hour
rest can start, and so on, with a countdown for each. Use **Plan from** to pick another
day and time to plan a shift ahead, and **Time now** to go back to the current time. **Tap a red BREACH bar** (or any breach in
a list) to see which rule was broken, the exact period it covers shaded on the sheets, and its
risk category.

**Work before these sheets** takes optional totals for the days before the first sheet (6 days
for the 7-day limit, 13 for 14 days, 27 for 28 days, with the dates shown), plus long/night work
for BFM's 36-hour limit. With the first sheet, they check the
longer work limits, and Your next limits takes them into account.

**Rest before these sheets** asks when your last 24-hour rest ended, and how many night rest
breaks and 24-hour rests you took in the days before, so the 7, 14 and 28-day rest rules can be
checked too. If work ran overnight into the first sheet, use **Add a sheet before** so every rule
is checked across that midnight; **Delete the first sheet** takes a sheet off the start again.

Each sheet has a **TWO-UP** line for two-up driving, the time zone and driver hours option tick
boxes, the time of the daily check and the two-up driver's identification, as on a diary daily
sheet. **Print** gives one landscape A4 page per sheet laid out like a National Driver Work Diary
daily sheet, after a page with the breaches found.

It runs in any modern browser, on a phone, tablet or computer. Entries stay on the device; nothing
is sent anywhere.

## Two drivers

The **Two drivers** section at the bottom of the page puts two drivers' work diaries on the same
daily sheets, to see how their work lines up (for example, two-up partners or a changeover).
The sheets are laid out like the main ones: Driver 1's line in blue and Driver 2's in orange, with
the times they differ shaded.

- **Start blank sheets** starts both drivers on the same dates with one tap. If one driver is
  already loaded, the other starts on that driver's dates.
- **Load an export** under Driver 1 or Driver 2 loads a file saved with **Export** on the main
  sheets.
- Set each driver's name, date of the first sheet, number of sheets and work option in their box.
- Under **Draw on the sheets for**, pick Driver 1 or Driver 2, then tap or drag along the WORK or
  REST row, as on the main sheets. Drag along that driver's TWO-UP line to mark two-up driving.
- Each sheet has a **TWO-UP** and a **BREACH** line for each driver, and both drivers' total
  hours. Breaches are found by the main checker itself, so they match what the main sheets would
  show, and are listed under each sheet.
- Places and odometer readings are entered in the table under each sheet for the driver being
  drawn. Both drivers' entries show above the graph, as on the printout (once where both are the
  same).
- **Export Driver 1** and **Export Driver 2** save a normal file that can be imported on the main
  sheets. **Export both in one file** saves the two together, and **Load both drivers from one
  file** brings them back (a second tap is asked for if it would replace drivers already there).
- **Print both drivers** prints just these sheets, one per page.
- **Clear both drivers** (two taps) empties the section. **Clear all** at the top clears it too.

The two drivers are kept on the device separately from the main sheets, which they never change.
Work before the sheets, comments and personal use can't be entered here; a loaded file keeps its
own.

## Install it as an app

Once installed, it opens full screen from its own icon and works with no signal.

- **iPhone or iPad (Safari):** open the link, tap **Share**, then **Add to Home Screen**.
- **Android (Chrome):** open the link, tap the **⋮** menu, then **Install app** (or **Add to Home screen**).
- **Computer (Chrome or Edge):** open the link and click the install icon at the right of the address bar.

## Work options checked

- Standard Hours: solo driver, solo bus driver, and two-up driver
- Basic Fatigue Management (BFM): solo and two-up driver

Standard hours and all risk categories come from the Heavy Vehicle (Fatigue Management) National
Regulation, current as at 1 August 2026 (Schedules 1 and 2). BFM hours come from the NHVR's
"Work and rest hours" page for operators whose BFM accreditation is still in force. AFM hours and
Alternative Compliance Hours (ACH) are set on each operator's certificate: they are checked only
as entered under **Your accreditation hours**, which has a solo and a two-up table.

Under BFM, the escalated risk thresholds in Schedule 2, Table 2 are checked: more than 15½ hours
work in 24 hours, less than 7 continuous hours rest in 24 hours (solo), more than 154 hours work in
14 days, more than 288 hours work in 28 days, and a 14-day rest breach without 30 continuous hours
rest covering midnight to 6am on two days in a row.

Time is counted as on the NHVR "Counting time" page: periods under 24 hours from the end of any
rest break; longer periods from the end of the major rest break that period requires (7 hours for
24 hours, 24 hours for 7 days, a night rest break for 14 days, 24 hours or a night rest break for BFM solo 14 days,
and so on — the longest major rest break the period requires, HVNL s 247), or from the end of any
rest break if it hasn't been taken. A later major rest break inside a 24-hour period does not
reset it, so the tests include the NHVR's worked example (12 hours by 7:45pm means no work until
6:00am).

All limits are in `RULESETS` in `rules.js`.

This is a guide only. Always check the current requirements with the National Heavy Vehicle
Regulator (NHVR).

## Hosting it yourself

The app is plain static files with no build step: `index.html`, `styles.css`, `rules.js`,
`app.js`, `compare.js`, `theme.js`, `sw.js`, `manifest.webmanifest` and the `icons` folder. Put them on any web host, such
as Netlify Drop, your own website or GitHub Pages. Offline use and installing need the site to be
served over HTTPS.

After changing any file, update `CACHE` in `sw.js` (for example `work-diary-checker-v2`) so
installed copies pick up the new version.

## Rules engine

`rules.js` is shared with Mercury Work Diary (a separate, private repo), which uses the same file
to count by the minute (`EWD.withSlotMinutes(1)`). Keep the two copies identical: make a rule fix in
one and copy the file to the other.

## Tests

```sh
node test/rules.test.js   # worked examples, including the NHVR's
node test/grid.test.js    # every limit at exactly the limit and 15 minutes past it
node test/escalated.test.js  # BFM escalated risk thresholds
```
