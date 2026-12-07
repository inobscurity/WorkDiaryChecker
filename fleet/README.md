# Fleet apps (mock-up)

A first working mock-up of two apps built on the Work Diary Checker's rules engine (`../rules.js`):

- `driver.html`: the driver app. On first start it asks for the driver's name, vehicle registration, work option and base state. The main screen has WORK and REST buttons (plus REST IN BERTH for two-up options), a live day sheet and a table of work/rest changes with locations. Tap the registration to change vehicle; ⋯ changes the work option or base state.
- `manager.html`: the manager web app. It lists each driver, and for the selected driver shows:
  - three rings: work left until the next required rest, work in the current 24-hour period, and work in the last 7 days, each against the option's limit
  - a map of the last 24 hours: solid while on work, dashed while resting in a moving berth
  - the day sheet
  - the changes table

All times are counted on the clock of the driver's base state, even when the driver is in another state (HVNL s 248).

## What the mock-up fakes

- Everything runs in one browser. The driver set up in `driver.html` shows in `manager.html` when both are open in the same browser. The other drivers are sample data generated around the time now.
- Locations are simulated stops along a few highways, and the map is drawn rather than using map tiles.

## What a real build needs

- A server and database that both apps sync with, with sign-in for drivers and managers, and fleets kept separate.
- Phone GPS, including in the background, with reverse geocoding to place names. It also needs offline recording that syncs later.
- A map tile provider for the manager map.
- Drivers' consent and a privacy policy for location tracking.
- NHVR approval as an electronic work diary (EWD) if it is to replace the written work diary. Without approval it can only be a fatigue monitoring aid alongside the written diary.
