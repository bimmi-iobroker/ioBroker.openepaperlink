![Logo](admin/openepaperlink.png)

# ioBroker.openepaperlink

[![Test and Release](https://github.com/slimline33/ioBroker.openepaperlink/actions/workflows/test-and-release.yml/badge.svg)](https://github.com/slimline33/ioBroker.openepaperlink/actions/workflows/test-and-release.yml)

**This adapter uses Sentry libraries to automatically report exceptions and code errors to the developers.** For more
details and instructions on disabling error reporting, please refer to the
[Sentry-Plugin Documentation](https://github.com/ioBroker/plugin-sentry#plugin-sentry)! Use of Sentry reporting starts
with js-controller 3.0. What this adapter sends and how to switch it off: [Error reporting](#error-reporting-sentry).

## OpenEPaperLink adapter for ioBroker

This adapter connects [OpenEPaperLink](https://github.com/OpenEPaperLink/OpenEPaperLink) access points (AP) and their
electronic shelf labels (e-paper tags) to ioBroker. You design what a tag shows in the instance settings, bind texts and
values to ioBroker states, and the adapter sends the content when the states change, with care for the tag batteries.

[Deutsche Beschreibung](docs/de/README.md)

**Status:** beta. The adapter runs in daily use with two access points and about 15 tags. Feedback is welcome in the
[issues](https://github.com/slimline33/ioBroker.openepaperlink/issues).

## Features

- One or more access points, found by UDP search or entered by hand; connection by WebSocket or polling.
- Every tag and access point as objects: battery, signal, last check-in, pending transfers, settings of both directions
  (alias, content mode, rotation, LUT, inversion, AP settings with read back).
- Layout editor in the instance settings: texts, values with format and unit, dates, boxes, lines, circles, polygons,
  images, symbols (Material Design Icons, Weather Icons), charts from history data, visibility rules, preview with live
  values.
- Two ways to the tag: firmware JSON drawn by the access point, or an image rendered by the adapter when JSON cannot draw
  the layout exactly (lossless baseline JPEG in the native size of the tag). After an image transfer the adapter compares
  the AP preview with its own image.
- Triggers per tag: on change of the states used by the layout (optionally only some of them), in an interval or by
  cron, or only by command.
- Battery protection for automatic sends: collect pause, minimum interval (at least the sleep time of the AP), no
  repeat of the same picture, quiet time, daily limit, no send while a transfer is pending.
- Templates with parameters and a library of 14 ready layouts for 296x128 and 384x168 (see below), export and import
  as JSON file without private state ids.
- Import of VIS 1 views as start layouts, including images and templates for views of the same structure.
- Script interface by `sendTo`.

## Requirements

- js-controller 6.0.11 or newer, admin 7.6.20 or newer, Node.js 22 or newer
- OpenEPaperLink access point with firmware 2.85 or newer (tested with 2.85 and 3.01)

## Getting started

1. Create an instance. In the tab "Access points" press "Search access points", or enter the address of each access
   point (host or host:port) with a short key such as `kitchen`.
2. After saving, the instance connects and creates `aps.<key>.*` and `tags.<MAC>.*`. Tags appear in the tab "Tags".
3. Open "Layouts", start from the library or an empty layout, place the elements and bind them to states.
4. In "Tags" assign the layout to a tag and choose the trigger. "Send probe" sends once and shows the way (JSON or
   image), the size and the estimated render time.

Every new tag starts with content source "AP" and trigger "command", so nothing is sent until you assign a layout.

## Layout library

The library in the layout editor holds general building blocks (date, value with trend, 2 and 4 fields, fill level,
chart, notice) and complete examples (water level, plant care, greeting with reminder, quote of the day, doors and
windows, device status, now playing). Each comes in 296x128 and 384x168; copy one, then pick your states. The images
show the 296x128 versions with example values, drawn by the renderer of the adapter.

![Layout library](docs/images/library.png)

Examples with symbols need the symbol font `oepl-mdi.ttf` on the access point for the JSON way (upload in the editor);
without it they are sent as image.

For small texts the editor offers pixel fonts (Barlow SemiBold Pixel, Barlow Regular Pixel and a stronger SemiBold from
16 px): bitmap fonts made from Barlow, drawn in whole pixels without lost strokes. From firmware 3.01 a layout with a
pixel font can go the JSON way: the adapter builds a VLW file per size (10 to 40 px) and uploads it after confirmation
(size panel of the editor or "Fonts and space" of the access point). Without these files on every access point of the
tag the layout is sent as image.

## Objects

| Object | Content |
|---|---|
| `aps.<key>.info.*` | firmware, radio version, uptime, free memory, Wi-Fi signal, tag counts, AP state |
| `aps.<key>.cmd.*` | restart, search |
| `aps.<key>.health.*` | start time, last restart and its reason, crash flag, last crash, crash count, radio offline, watched tags, last check-in, no check-in |
| `aps.<key>.update.*` | newest firmware release, newer firmware and radio firmware available, release page, last check |
| `tags.<MAC>.info.*` | type, size, colours, LED, button, NFC, firmware, offered tag firmware |
| `tags.<MAC>.status.*` | available, last seen, next check-in, battery, signal, temperature, pending, connecting and drawing AP |
| `tags.<MAC>.settings.*` | alias, content mode, rotation, LUT, inversion, drawing AP (written to the AP) |
| `tags.<MAC>.content.*` | source, layout, parameters, trigger, state of the last send, way, size, sends today, last error |
| `tags.<MAC>.cmd.*` | send, refresh, clear, reboot, scan, deep sleep |
| `tags.<MAC>.preview.*` | preview image of the adapter and of the AP, reason when the AP preview is missing, pixel comparison |
| `settings.sendAllowlist` | tags allowed while the send guard is on (JSON list of MACs) |

## Monitoring

- **Versions:** firmware, commit and radio version of every access point are read from `/sysinfo` when it connects, after
  a restart, when the radio comes online again and once an hour (at most six times an hour). An answer without radio
  version (radio still starting or being flashed) does not overwrite the known one; `info.radioRead` shows the last valid
  read.
- **No check-in:** a tag is overdue at an access point when the clock of the access point is past its expected check-in
  plus a buffer (by default `maxsleep` + 5 min, at least 10 min). When all tags that checked in at an access point within
  24 h are overdue, `health.noCheckin` turns true with one warning; the next check-in clears it. Tags that moved to
  another access point still count with their last check-in here, so a dead radio is noticed. Setting "Warn when no tag
  checks in": 0 automatic, a number of minutes, -1 off.
- **Restarts and crashes:** a restart is detected from the start time of the access point (adapter clock minus uptime),
  also across a silent connection loss and an adapter restart. The reason comes from `/sysinfo` and the log of the access
  point (`/log.txt`, read at most twice an hour). A crash (panic, watchdog, brownout) sets `health.crashed`,
  `lastCrash`, `lastCrashText` and `crashCount` with one warning; nightly restarts, restarts on request and updates are
  only logged. Crashes logged before the adapter knew the access point are not reported. A radio that is not online for
  more than 10 min sets `health.radioDown`. In polling mode only a new crash flag is noticed.
- **Notifications:** no check-in, crash and radio offline also go to the ioBroker notification system (scope
  `openepaperlink`, categories `apNoCheckin`, `apCrash`, `apRadioDown`), one per event; the adapter
  `notification-manager` can pass them on, for example to Telegram.
- **Firmware hints (switch "Hint on new firmware", off by default):** once a day the adapter asks GitHub, without
  credentials, for the newest release (no drafts, no pre-releases) of the repository set in the access point and for the
  tag firmware list, three requests in all; GitHub sees the address of the host. Results are in `aps.<key>.update.*` and
  `tags.<MAC>.info.firmwareLatest`/`firmwareUpdate`. **The adapter never downloads or installs firmware**; update at the
  access point yourself.

## Error reporting (Sentry)

From version 0.1.9 the adapter reports crashes and unexpected program errors to the developers through the Sentry plugin
of ioBroker. Expected conditions are never reported: an access point that is offline or restarts, radio silence,
network errors and time-outs, write guards, and errors in your layouts or input. They stay in the log, in `health.*` and
in the notifications.

- **Sent:** error type, the error message with values replaced by placeholders, the error lines in the adapter code,
  adapter, js-controller and Node.js version, operating system, how the adapter was installed (npm, GitHub, URL or file,
  without path), the anonymous installation ID of ioBroker, and per release the number of runs with and without a crash.
- **Not sent:** IP and MAC addresses, host names, state IDs, file paths, tag names and contents, images, the log.
  The adapter removes them before sending; the Sentry project also drops IP addresses on its side.
- **Limit:** each instance sends the same error at most once a day and at most 3 reports per hour and 10 per day.
- **Switch off for this instance:** `iobroker plugin disable sentry --instance openepaperlink.0`, or the Sentry icon of the
  instance in the admin. **For the whole system:** set the diagnostic data (statistics) in the system settings to
  "none"; with "none" no adapter reports anything. After a change, restart the instance. If the plugin was off at a start,
  switch it on again with `iobroker plugin enable sentry --instance openepaperlink.0`.

## Script interface

All commands answer with `{ok, error?, ...}`. `help` lists every command.

```js
// send a stored layout to a tag now
sendTo('openepaperlink.0', 'render', { mac: '0000021EAABBCCDD', layout: 'my-layout', params: { room: 'Kitchen' } }, answer => log(JSON.stringify(answer)));

// tag commands: refresh, clear, reboot, scan, deepsleep
sendTo('openepaperlink.0', 'tagCmd', { mac: '0000021EAABBCCDD', cmd: 'refresh' });

// list tags and access points
sendTo('openepaperlink.0', 'getTags', {}, answer => log(JSON.stringify(answer)));
```

## Notes

- **Send guard:** for a move or a trial run the instance setting "Send guard" lets contents, tag settings and commands
  reach only the tags in `settings.sendAllowlist`; AP settings, AP restarts and font uploads are blocked.
- **Stuck transfers:** when the notification from the drawing to the connecting access point gets lost, a transfer
  hangs. The adapter notices it after the next check-in and triggers it again, at most once per check-in and three times
  per tag and day (can be switched off).
- **Drawing access point:** when a layout is assigned, the access point the tag is connected to is suggested, so no
  notification between access points is needed.
- Not related to the archived package `iobroker.open-epaper-link`.

## Third-party fonts and symbols

The adapter ships fonts that are uploaded to the access points on request:

- Barlow and Signika: SIL Open Font License 1.1 (`fonts/barlow/OFL.txt`, `fonts/signika/OFL.txt`)
- Barlow Pixel (bitmap fonts made from Barlow, and the VLW files the adapter builds from them): SIL Open Font License 1.1 (`fonts/barlow-pixel/`)
- Material Design Icons (subset): Apache License 2.0 (`fonts/mdi/LICENSE`, `fonts/mdi/NOTICE`)
- Weather Icons: SIL Open Font License 1.1, names MIT (`fonts/weathericons/`)

## Third-party code

The text engine for access points with firmware 2.95 or later (`packages/render/src/tinyttf.ts`) is translated from
TinyTTF, MIT License; the notice is in `THIRD-PARTY-NOTICES.md` and in the built files.

## Changelog
<!--
    Placeholder for the next version (at the beginning of the line):
    ### **WORK IN PROGRESS**
-->

### 0.1.9 (2026-12-04)
- (bimmi) error reporting through the Sentry plugin of ioBroker: crashes and unexpected program errors, scrubbed of
  personal data, at most 3 reports per hour per instance; see [Error reporting](#error-reporting-sentry)

### 0.1.8 (2026-12-03)
- (bimmi) firmware hints: overlapping comparisons (two firmware reads close together) run one after the other, so an
  older comparison can no longer leave `update.firmwareAvailable` true after the access point was updated

### 0.1.7 (2026-12-03)
- (bimmi) pixel fonts can go the JSON way: the adapter builds a VLW file per size (10 to 40 px) and uploads it after
  confirmation; a layout goes as JSON when every access point of the tag has the files and firmware 3.01 or later,
  otherwise as image. After an update with a new file version, such layouts go as image until the new files are uploaded

### 0.1.6 (2026-12-03)
- (bimmi) monitoring of the access points: versions are read again after a restart, when the radio comes online again
  and once an hour; an answer without radio version no longer overwrites the known one (`info.radioRead`)
- (bimmi) warning and `health.noCheckin` when no tag checks in at an access point (setting "Warn when no tag checks in")
- (bimmi) restarts and crashes per access point from the start time, `/sysinfo` and the log of the access point
  (`health.*`), radio offline for more than 10 min (`health.radioDown`)
- (bimmi) ioBroker notifications for no check-in, crash and radio offline (scope `openepaperlink`)
- (bimmi) optional hint on new access point and tag firmware from GitHub (switch "Hint on new firmware", off by default,
  `update.*`); the adapter never installs firmware
- (bimmi) access point cards show no check-in, crash, radio offline and firmware hints

### 0.1.5 (2026-12-03)
- (bimmi) the preview of the JSON way follows the firmware of the drawing access point: from firmware 2.95 on with the
  TinyTTF text engine of the firmware (a space is as wide as the space glyph of the font, outlines filled at the pixel
  centre), up to 2.92 as before; width, shortening and alignment in the compiler follow the same engine. The firmware is
  read from `/sysinfo` when an access point connects and again after it restarted
- (bimmi) changed: the image way uses the space width of the drawing access point as well (from 2.95 the space glyph of
  the font), so centred and right aligned texts with spaces can move by a few pixels compared to 0.1.4
- (bimmi) small text threshold per font with firmware 2.95 or later (Barlow SemiBold below 9 px, Barlow Regular below
  15 px, Signika below 8 px); the instance value applies to other fonts and to older firmware
- (bimmi) VLW fonts of the access points in the preview (read from the drawing access point, also `.vlw.gz`); yellow only
  for anti-aliased files, missing characters or files that could not be read
- (bimmi) third-party notice for the translated TinyTTF engine (MIT)

### 0.1.4 (2026-12-03)
- (bimmi) pixel fonts made from Barlow (SemiBold and Regular 10 to 80 px, stronger SemiBold from 16 px) for the image
  way: glyphs are stamped in whole pixels; selectable per text and value in the editor, with a size list

### 0.1.3 (2026-12-03)
- (bimmi) AP preview on the tag cards also for tags with G5 compressed previews (for example M2 1.54" and 2.9"), own
  decoder
- (bimmi) reason of a missing AP preview in `preview.apError`, on the tag card and once per tag and reason in the log;
  the AP previews are read once after the start
- (bimmi) the tag card shows the preview of the adapter while its layout is still the content of the tag, marked as such
- (bimmi) "Shown" only for content the adapter sent and the drawing AP still uses; otherwise "AP content", for example
  after the tag was paired again

### 0.1.2 (2026-12-02)
- (bimmi) editor frames, hits, aligns and snaps texts as the preview shows them (test or live values, parameters, wrap)
- (bimmi) button to centre elements horizontally on the label, centre lines of the label (per device)
- (bimmi) insert a data point into text, prefix, unit and fallback; data points also in prefix, unit and fallback
- (bimmi) messages of the renderer and the VIS import translated, import notes can be hidden per layout
- (bimmi) clear message and switch when another access point than the connected one draws the tag, set the layout
  to the tag size
- (bimmi) own daily limit per tag below the instance value, "daily limit reached" on the tag card
- (bimmi) object browser for the triggering data points

### 0.1.2-beta.0 (2026-12-02)
- (bimmi) new adapter logo
- (bimmi) seven example layouts in the library, two-field layout fits its values
- (bimmi) layouts with symbols or value ranges above 4096 can be saved
- (bimmi) admin UI in Spanish, French, Italian, Dutch, Polish, Portuguese, Russian, Ukrainian and Chinese
- (bimmi) timers of the instance for all connections, development settings from a file of the instance
- (bimmi) tests on Node.js 22, 24 and 26 with Linux, Windows and macOS

### 0.1.1 (2026-12-02)
- (bimmi) editor measures wrapped text and states inside texts correctly

### 0.1.0 (2026-12-02)
- (bimmi) import of VIS 1 views with templates, suggestion of the drawing access point, send guard, trigger states,
  text wrap, states inside texts, transparent PNG images
- (bimmi) image way with own renderer, self test against the access point preview, re-trigger of stuck transfers
- (bimmi) triggers with battery protection, history charts, trend from history, templates, library, export and import

### 0.0.1 (2026-11-30)
- (bimmi) initial version

## License
MIT License

Copyright (c) 2026 bimmi <3323812+slimline33@users.noreply.github.com>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
