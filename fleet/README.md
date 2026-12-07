# Fleet apps (mock-up)

A first working mock-up of two apps built on the Work Diary Checker's rules engine (`../rules.js`):

- `driver.html`: the driver app. On first start it asks for the driver's name, vehicle registration, work option and base state. The main screen has WORK and REST buttons, a live day sheet and a table of work/rest changes with locations. Tap the registration to change vehicle; ⋯ changes the work option or base state.

  - WORK and REST each need two taps: the first arms the button ("Tap again to confirm") for 3 seconds.
  - On a two-up option, the driver chooses their co-driver from the fleet's driver list (tap "Two-up with…" on the main screen, or in ⋯ settings). The co-driver gets a request on their phone to confirm or decline, and until they confirm the driver sees "Waiting for … to confirm". Once confirmed, the pairing shows in both diaries: a "Two-up with … confirmed" line in each driver's changes, and the other driver's name on each change from then on. Changing or clearing the co-driver adds a "Two-up with … ended" line. The co-driver's name is recorded with each change and shows in the changes table, and the manager app shows the pair and links to the co-driver.
  - REST can't be chosen above walking pace, 7 km/h ("Stop the vehicle first"): the vehicle must be stopped, but the driver may be walking around with the phone. The lock uses the average GPS speed over the last 10 seconds, leaving out the two highest readings, so GPS jumps while parked or walking don't lock it. This applies to two-up drivers too: the co-driver starts rest (in the berth) before the vehicle moves. A two-up driver who was on rest when the vehicle started moving can tap WORK to leave the berth and REST to go back while it's still moving; the driver who was driving can't start rest until it stops. A solo driver on rest whose vehicle starts moving above walking pace must be working, so the app beeps and asks them to start work with one tap.
  - Rest alarms while on work: 30 minutes before the stretch has to end, the whole screen flashes orange with a beep and "30 minutes until next rest". At 15, 10 and 5 minutes it flashes red. Tapping the message stops it, and confirming rest clears it.
- `manager.html`: the manager web app, with three pages:
  - **Breaches**: every driver's breaches for today, the last 7 days or the whole fortnight, newest first, with counts by severity and by driver. Each one opens that driver on that day.
  - **Coming up**: a card for every driver, most urgent at the top left to least urgent at the bottom right. Each card has the driver's name, whether they're on work or rest, and five circles for the 5-hour, 11-hour, 24-hour, 7-day and 14-day periods, each showing the work left before a breach (working on from now) and filling as the limit gets closer: amber when it's close, red at half that. Clicking a card opens the driver's full page. Each option's rules go in the nearest period: 8 and 9-hour rules with 11 hours, 52 and 82-hour rules with 7 days, the bus 28-day rule with 14 days. A driver on work is close within 30 minutes of a 5-hour limit, 1 hour of an 11-hour limit or 2 hours of a 24-hour limit; any driver within 6 hours of a 7-day limit or 12 hours of a 14-day limit. For a driver on rest the shorter periods show what they'd have if they started now, in grey.
  - **Drivers**: the list of drivers; for the selected driver it shows:
  - three rings: work left until the next required rest, work in the current 24-hour period, and work in the last 7 days, each against the option's limit
  - rest warnings: when a driver on work is 30, 15, 10 or 5 minutes from a required rest, the manager's screen sounds an alarm and flashes (orange at 30, red after), naming the driver with where they are, a button to call them, and whether they've stopped the alarm on their phone. "Acknowledge" stops it, and the driver list keeps a "Rest in …" tag until they rest. If the manager hasn't acknowledged it within a set time (1, 3, 5 or 10 minutes), the supervisor named under the driver list gets a text with the driver, the time left, where they are and the driver's phone number. No text goes if the driver goes on rest first.
  - a map of the last 24 hours: solid while on work, dashed while on rest as the vehicle moved (two-up)
  - the day sheet
  - the changes table

Each driver's work option is kept with the time it changed, and the record is checked a stretch at a time against the option in force then, using the checker's per-sheet option checking (`check` with `segments`, the same as the test version). Changing option follows HVNL ss 262–263: solo, two-up and bus are all Standard Hours, so moving between them needs no reset rest, but leaving BFM needs a 48-hour reset rest break before driving. Option changes show as lines in the changes table. A solo driver who confirms a co-driver request moves to the matching two-up option (Standard or BFM), and back to their solo option when the pairing ends.

All times are counted on the clock of the driver's base state, even when the driver is in another state (HVNL s 248).

## What the mock-up fakes

- Everything runs in one browser. The driver set up in `driver.html` shows in `manager.html` when both are open in the same browser. The other drivers are sample data generated around the time now.
- With one phone, the co-driver's side is simulated: the mock-up controls show the request as it appears on the co-driver's phone, and "Get a co-driver request" shows one arriving from another driver. Confirming a request switches to the matching two-up option and the inviting driver's vehicle.
- Texts to the supervisor aren't really sent: the manager app shows each message it would send, under "Texts sent".
- Speed is set with the mock-up controls under the driver screen, and "Skip to next rest alarm" moves the mock-up's clock forward. "Back to the real time" removes changes made in the skipped time.
- Locations are simulated stops along a few highways, and the map is drawn rather than using map tiles.

## What a real build needs

- A server and database that both apps sync with, with sign-in for drivers and managers, and fleets kept separate.
- Alarms that sound when the app is in the background or the phone is locked (native notifications), and GPS speed for the REST lock.
- Phone GPS, including in the background, with reverse geocoding to place names. It also needs offline recording that syncs later.
- A map tile provider for the manager map.
- In-app voice calls from the manager's console to the driver app (WebRTC, with call setup and a voice relay on the fleet's own server), falling back to the driver's mobile number. Ringing a closed app uses Apple's and Google's push notifications.
- An SMS service, with the escalation run on the server so texts go even when no console is open.
- Drivers' consent and a privacy policy for location tracking.
- NHVR approval as an electronic work diary (EWD) if it is to replace the written work diary. Without approval it can only be a fatigue monitoring aid alongside the written diary.
