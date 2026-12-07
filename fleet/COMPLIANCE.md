# EWD Standards: how the fleet mock-up measures up

This goes through the NHVR's documents for electronic work diaries and says, for each requirement, what the mock-up in this folder does and what a real, approved build still needs.

Documents used:

- EWD Standards (November 2021) and Schedule A (version 2.2, November 2022)
- EWD Policy Framework (May 2018) and its device-agnostic approvals addendum
- EWD Compliance Policy and Privacy Policy (May 2018), and Notice of Final Rule Making 1702
- EWD guidelines for operators, providers, record keepers and drivers (2018), and the record keeper's and driver's guides (2021)
- NHVR EWD web page and brochure; *Introducing Gen 2.0 EWDs*
- TCA pages on the National Telematics Framework, TMA, IAP and TAP

Status key:

- **Built**: the mock-up does it.
- **Mock-up**: shown in the mock-up, but faked. For example, nothing leaves the browser.
- **Server**: needs the provider's server.
- **Approval**: needs the approval process, the provider or the NHVR.

## Recording (Standards Parts 1–2)

| Requirement | Status | How |
|---|---|---|
| Work and rest counted to the minute (s 6(1)(c)) | Built | The apps use the rules engine at 1-minute counting (`EWD.withSlotMinutes(1)`). Rest warnings and limits are worked out by the minute. |
| Each entry has the time, location, latitude and longitude, odometer to 1 km, vehicle, option and co-driver (s 7, 8, 13(2)) | Built | Each change stores the GPS place, coordinates, odometer and registration, plus the co-driver when two-up. The details card lets the driver reword the location, fix the odometer and add a comment. With no GPS the driver types the location. |
| Entry timestamp, kept apart from the activity time (s 30, s 43) | Built | Each entry keeps `created` alongside `t`. Both are shown as ISO 8601 with the UTC offset of the base time zone. |
| Origin of each entry: EWD, Historic or External (s 30(2)(g)) | Built | EWD for the driver's own entries; Historic for entries the record keeper adds from a written work diary. External would come from another provider's EWD (Server). |
| Time zone of the driver's base (s 13(1)(c), HVNL s 248) | Built | Every time is on the base clock. A note shows local time when it differs. |
| Display brightness (s 5(1)(f)) | Built | Day and Night display in the menu. |
| Keep 28 days on the device (s 17–19) | Built | The record is 28 days plus today. |
| Retain the record for 3 years | Server | The record keeper's exports note this. The mock-up holds 28 days. |

## Driver: signing in and details (s 12–13)

| Requirement | Status | How |
|---|---|---|
| Driver signs in with their own credentials (s 12) | Mock-up | A PIN, kept hashed on the phone. A real build signs in against the provider's server, with one logon across the provider's devices (s 21(5)): Server. |
| Driver's name, licence number and state, and unique driver identifier wherever driver details appear (s 13, s 27) | Built | Shown in the app header, the Compliance View, the report and the record keeper's page. |
| Unique driver identifier: state, last 5 characters of the licence, date of birth (s 38) | Built | `udi()` in `fleet.js`, e.g. `QLD-45678-19850412`. Exchanging it with the NHVR is Server. |
| Base, base time zone, record location, vehicle, option with accreditation, two-up (s 13(1)(b)–(e)) | Built | Asked at set-up. Changes are logged as lines in the changes table. |
| Switched from a written work diary (first use) | Built | A set-up checkbox, with the written diary's number. |
| Sign-out options (s 13(3)) | Built | The driver can sign out at the end of a shift, or to hand the device over. Signing out keeps the record. |
| Two-up declaration in the Schedule A wording, signed (s 13(4)) | Built | Shown whenever a co-driver is chosen or accepted. The driver signs it with their PIN. |

## Corrections and confirmation (s 14)

| Requirement | Status | How |
|---|---|---|
| Driver can correct their own entries with a comment, but not historic or confirmed ones | Built | "Correct" on each entry that can still be changed. A comment is required. Removed entries are kept and listed. |
| Add a missed entry: no overlap, not in the future, within 28 days | Built | `checkTime` checks every rule. A correction must stay between the entries either side. |
| Confirmation declaration in the Schedule A wording (s 14(4)) | Built | Signed with the PIN. `confirmedTo` locks everything before it. |
| Confirm at the end of each day, and before a new work period once entries are over 24 hours old | Built | A "Confirm your record" banner appears. Starting work with old unconfirmed entries opens the confirmation first. |

## Alerts and faults (s 9, s 15, s 19)

| Requirement | Status | How |
|---|---|---|
| Potential breach alert | Built | Rest warnings at 30, 15, 10 and 5 minutes, and "Over a limit: rest now". |
| Malfunction and tamper detection and alert (s 9(1)(a)) | Built (partly Mock-up) | Detects the clock set behind the last entry, storage failing and GPS lost, and the driver can report a fault. The mock-up controls simulate these. A real device also checks integrity on the server. |
| Communications: warning while unsent, critical after 24 hours (s 9(1)(c)); retry every 15 minutes (s 19(3)) | Built (Mock-up network) | The sync line shows this. With no signal, the manager only sees what was sent. |
| Malfunction, loss or theft: driver tells the record keeper within 2 business days, and the record keeper tells the NHVR within 2 business days; supplementary records meanwhile | Built (guidance) / Approval | The fault sheet and the record keeper's fault list say so. Notifying the NHVR is a provider or record keeper process. |
| Ignore work breaches of 8 minutes or less (Compliance Policy para 23) | Built | `WORK_TOLERANCE` in `fleet.js`. |
| Hide potential non-compliance of 15 minutes or less from the Compliance View and investigation aid (para 24, NFRM 1702) | Built | `shownToOfficer`. |

## Compliance View (s 26–35)

| Requirement | Status | How |
|---|---|---|
| Opened from a standard icon; exit needs the driver's PIN | Built | The icons are in `ewd-kit.js` (`ICONS`). |
| Driver details (s 27); EWD system details (s 28); device make, model and operating system (addendum) | Built | The approval holder is shown as "Not approved: mock-up". |
| Daily graph (s 29): work and rest lines, a dashed line through non-compliance, totals, location, two-up, comments, annotations; 28 days, with blank days marked | Built | SVG on screen, drawn again in the PDF. |
| Table of entries (s 30): Activity, Time, Location, Odometer, Option, Comments, Origin, Entry timestamp | Built | |
| Investigation aid (s 31): time, option, period, work or rest, and level (minor, substantial, severe, critical) | Built | From the rules engine's breach severities. |
| Officer annotations, not editable once committed (s 32) | Built | |
| Report (s 33–35): PDF in a zip, MD5 of the zip as the transaction ID ("pending" offline), email address hidden after sending, resend every 15 minutes, kept 28 days, under 5 MB | Built (Mock-up email) | `makeReport` in `compliance.js`. The zip is offered for download, not emailed. A real build emails it from the server. |

## Record keeper (s 36; record keeper's guide)

| Requirement | Status | How |
|---|---|---|
| Access to drivers' records; export as PDF or CSV for an authorised officer (s 36) | Built | The record keeping section on each driver's page has PDF and CSV exports. |
| Enter historic data from a written work diary; no other entries | Built | Only on days with no app entries, before the driver's latest app entry. Marked Historic. |
| Advise the driver of errors (the driver corrects them) | Built | "Tell … about an error": the note appears on the driver's phone, and the record keeper sees when it was read. |
| Last data received, faults, confirmation status | Built | |
| The full daily sheet, and the Compliance View for an authorised officer at the record keeper's office | Built | Each driver's page shows the same daily sheet as the Compliance View, and has a Compliance View button. Annotations and reports made there are kept with that driver's record. |

## Provider, server and approval (Standards Parts 3, 5, 6, 8; Policy Framework)

None of these can be met by a front-end mock-up. They are listed so the server build covers them:

| Requirement | Status |
|---|---|
| Part 3: approval holder obligations, support, change notification | Approval |
| Part 5: data exchange with the NHVR, and UDI look-up across providers | Server |
| Part 6: data in the Schedule A JSON objects (`workRestEvent`, `twoUpEvent`, `numberPlateEvent`, `workRestOptionEvent`, `comment`, `authorisedOfficerAnnotation`, `driverData`). The mock-up's entry fields map onto these | Server |
| Part 8: security, data integrity and tamper evidence on the server | Server |
| s 21(5): one logon across the provider's devices; spotting overlapping records across providers | Server |
| Report email delivery; keeping records for 3 years; record keeper accounts and access control | Server |
| Privacy policy, consent records, data access requests (Privacy Policy) | Built (notice and consent) / Server |
| Device-agnostic approval: the app on drivers' own phones, with the make, model and OS recorded | Built (recording) / Approval |
| Testing and approval by the NHVR; listing on the EWD register | Approval |

## Phone apps on drivers' own devices (device-agnostic approval)

The addendum (November 2021) allows approval of the software alone, without naming devices, on these conditions:

- The app is distributed through the Apple App Store and/or Google Play, or another channel the NHVR accepts. A web page on our own hosting would not meet this, so the driver app needs to be built as a store app. One way is to wrap this code with Capacitor.
- The provider sets minimum device specifications, and the app refuses to run on a device below them, at download and/or at login.
- The Compliance View and the report show the device's make, model and operating system. The mock-up does this already.

The Standards also require:

- the clock to re-establish the time after power loss (s 6)
- data stored on the device to be encrypted, and not viewable by unauthorised users (s 18)
- the record to be available to an authorised officer at the roadside without a connection
- the data transfer API to be served over HTTPS under `/ewdapi/`

Good practice that the documents don't spell out. It will help in testing, and a store app can do it where a web page can't:

- detect rooted or jailbroken phones and mock-location apps
- check the phone's clock against server or GNSS time; the mock-up only catches the clock going backwards
- sign the stored entries so tampering shows
- have an independent penetration test

## Points to raise with the NHVR

- **Rest lock above 7 km/h.** The Standards have the driver declare work and rest themselves. The app never records work automatically: a solo driver moving on rest is asked to tap Work. But blocking a Rest entry while moving goes further than the Standards. With GPS error, it could stop a driver recording rest they really took. Ask whether this is acceptable, or whether it should warn rather than block.

## Gen 2.0 and TCA

From *Introduction of Generation 2.0 Electronic Work Diaries* (27 August 2026):

- The NHVR developed Gen 2.0 with TCA. It is a new EWD System Specification with new testing, assessment and governance arrangements.
- A Gen 2.0 system is approved separately, through a new application, assessment and testing process and a new Certificate of Approval. Approvals under the 2021 Standards stay valid, so approving under 2021 first means applying again for Gen 2.0 later.
- Gen 2.0 adds interoperability between providers, portability of drivers' records, better management of driver registration and identity, and new data-sharing arrangements. The document doesn't describe how the exchange works.
- Gen 2.0 supports Alternative Compliance Hours (ACH) under the HVNL amendments that commenced on 1 August 2026. Existing approved systems can support ACH only under interim transition arrangements. ACH isn't in the rules engine yet.
- Prospective providers are encouraged to contact the NHVR (fatigue.management@nhvr.gov.au) and read the published application materials.
- The specification was "expected to be released in the coming weeks" as of August 2026. It may be out by now. Building to it rather than to the 2021 Standards would avoid a second approval.
- Gen 2.0 doesn't affect telematics certification with TCA. The TCA pages (National Telematics Framework, TMA, IAP, TAP) are about vehicle telematics for access schemes, not work diaries, so none applies to this app. A later integration could share GPS and vehicle data with a TMA-certified unit.
