# break-ui test files

Worst-case sample diaries for checking that the page holds up with messy but realistic data.
They are made-up sample data, not real drivers.

| File | What's in it |
| --- | --- |
| `worst.json` | Two-up driver with very long, accented names and places, odometer readings that go backwards or are too long, markup in the comments, 12 changes in 3 hours, work right to the end of the last sheet |
| `one.json` | Exactly one breach (checks "1 breach", not "1 breaches") |
| `empty.json` | Nothing marked |
| `huge.json` | All 28 sheets, long days every day: 417 breaches |
| `year-later.json` | A driver a year after `one.json`, to load as the other driver in Two drivers |
| `both-one-missing.json` | A both-drivers file with Driver 2 missing |
| `both-worst.json` | A both-drivers file: `worst.json` and a 6-sheet version of `huge.json` |

Each can be loaded with **Import** on the main sheets, or with **Load an export** / **Load both
drivers from one file** under Two drivers.

## Running the check

From the repo folder (needs Playwright and Chromium):

    node test/break-ui/check.js

It loads each file at 320, 360 and 412 pixels wide and on a computer, in light and dark mode.
It checks for:

- raw values ("null", "NaN" and the like)
- the page scrolling sideways
- the odometer column being squeezed or cut off
- slow drawing
- the summary's Show all button
- two drivers a year apart
- damaged files

To rebuild the files after the export format changes: `node test/break-ui/make.js`.
