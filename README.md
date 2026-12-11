![Logo](admin/openepaperlink.png)

# ioBroker.openepaperlink

[![Test and Release](https://github.com/bimmi-iobroker/ioBroker.openepaperlink/actions/workflows/test-and-release.yml/badge.svg)](https://github.com/bimmi-iobroker/ioBroker.openepaperlink/actions/workflows/test-and-release.yml)

**This adapter uses Sentry libraries to automatically report exceptions and code errors to the developers.** For more
details and instructions on disabling error reporting, please refer to the
[Sentry-Plugin Documentation](https://github.com/ioBroker/plugin-sentry#plugin-sentry)! Use of Sentry reporting starts
with js-controller 3.0. This adapter needs js-controller 6.0.11 or newer. What this adapter sends and how to switch it off: [Error reporting](#error-reporting-sentry).

## OpenEPaperLink adapter for ioBroker

This adapter connects [OpenEPaperLink](https://github.com/OpenEPaperLink/OpenEPaperLink) access points (AP) and their
electronic shelf labels (e-paper tags) to ioBroker. You design what a tag shows in the instance settings, bind texts and
values to ioBroker states, and the adapter sends the content when the states change, with care for the tag batteries.

[Deutsche Beschreibung](docs/de/README.md)

**Status:** beta. The adapter runs in daily use with two access points and about 15 tags. Feedback is welcome in the
[issues](https://github.com/bimmi-iobroker/ioBroker.openepaperlink/issues).

## Features

- One or more access points, found by UDP search or entered by hand; connection by WebSocket or polling.
- Every tag and access point as objects: battery, signal, last check-in, pending transfers, settings of both directions
  (alias, content mode, rotation, refresh mode, inversion, AP settings with read back).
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
- Pixel fonts made from Barlow for small texts: drawn in whole pixels in the image way, and as VLW files built by the
  adapter for the JSON way (firmware 3.01 or later).
- Text setting that follows the firmware of the drawing access point (TinyTTF text engine from firmware 2.95), in the
  preview and in both ways.
- Monitoring of the access points: versions, no check-in of tags, restarts and crashes, radio offline, with ioBroker
  notifications; optional hint on new firmware (off by default, the adapter never installs firmware).
- Error reporting of crashes and unexpected program errors through Sentry, without personal data and switchable off.
- AI picture: a picture from Google Gemini or OpenAI (experimental, not tested), chosen by rules from a state value
  and drawn in the colours of the tag, with daily limit, cost estimate and reuse of stored pictures (see below).
- Templates with parameters and a library of 15 ready layouts for 296x128 and 384x168 (see below), export and import
  as JSON file without private state ids.
- Import of VIS 1 views as start layouts, including images and templates for views of the same structure.
- Script interface by `sendTo`.

## Requirements

- js-controller 6.0.11 or newer, admin 7.6.20 or newer, Node.js 22 or newer
- OpenEPaperLink access point with firmware 2.85 or newer (tested with 2.85 and 3.01)

## Installation

Until the adapter is accepted into the ioBroker repository, install it from npm. In the admin switch on the expert mode (cap icon at the bottom of the menu), open "Adapters" and press the icon with the arrow pointing to a bar in the toolbar (custom installation). Choose the tab "From npm", enter `iobroker.openepaperlink` and press "Install". On the command line run:

```
iob url iobroker.openepaperlink
```

Once the adapter is accepted, it appears in the beta repository (`latest`) like any other adapter.

## Create an instance

After the installation open the tab "Instances", press the plus sign on the adapter "openepaperlink" ("Add instance") and open the settings of the new instance.

## Getting started

1. In the settings of the instance, in the tab "Access points" press "Search access points" (it adds the access points it
   finds to the table, the instance must be running), or enter the address of each access point (host or host:port) with
   a short key such as `ap1`.
2. After saving, the instance connects and creates `aps.<key>.*` and `tags.<MAC>.*`. Tags appear in the tab "Tags".
3. Open "Layouts", start from the library or an empty layout, place the elements and bind them to states.
4. In the tab "Tags" open the tag, choose the first entry "Layout from ioBroker" as "Content type", set the layout and
   the trigger (for example "Only by command") and press "Save assignment". "Send probe" sends when the content has
   changed and shows the way (JSON or image), the size and the estimated render time, then follows the tag until it
   shows the content (at most 10 minutes).

Every new tag starts with the content of the AP and the trigger "Only by command", so nothing is sent until you assign
a layout.

## Layout library

The library in the layout editor holds general building blocks (date, value with trend, 2 and 4 fields, fill level,
chart, notice), complete examples (water level, plant care, greeting with reminder, quote of the day, doors and
windows, device status, now playing) and the AI weather picture with temperature (see "AI picture"). Each comes in
296x128 and 384x168; copy one, then pick your states. The images show the 296x128 versions of the first 14 with example
values, drawn by the renderer of the adapter.

![Layout library](docs/images/library.png)

Examples with symbols need the symbol font `oepl-mdi.ttf` on the access point for the JSON way (upload in the editor);
without it they are sent as image.

For small texts the editor offers pixel fonts (Barlow SemiBold Pixel, Barlow Regular Pixel and a stronger SemiBold from
16 px): bitmap fonts made from Barlow, drawn in whole pixels without lost strokes. From firmware 3.01 a layout with a
pixel font can go the JSON way: the adapter builds a VLW file per size (10 to 40 px) and uploads it after confirmation
(size panel of the editor or "Fonts and space" of the access point). Without these files on every access point of the
tag the layout is sent as image. Choose them per text and value under "Pixel fonts", the size from the list of the
available sizes.

## Pictures and backgrounds

The layout element **Image** draws a PNG or JPEG file from the file storage of ioBroker. For a background, place it at X
0, Y 0 in the size of the tag and move it to the bottom of the layer list. Press "Upload picture" in the properties of
the element to store a file from your computer (at most 2 MB and 2048 pixels per side) below
`openepaperlink.0.images/uploads/`; adapter and path are filled in. Files you uploaded yourself to `0_userdata.0` or the
VIS adapters work as well. A layout with an image element is always sent as image (traffic light red in the editor).
Colours: red and yellow where the tag has them, otherwise by the threshold. "Dithering" mixes the colours of the tag as
a dot pattern (photos), "Nearest colour of the tag, no dot pattern" takes the closest colour of the tag per pixel (logos
and graphics with flat colours; dithering wins when both are on). "Fit" decides how the picture fills its box: stretch
(distorts), whole picture with proportions kept (centred) or fill the box and crop the middle.

## AI picture

The layout element **AI picture** gets its picture from an image AI service: Google Gemini, or OpenAI
(**experimental, not tested**). Without a key nothing is sent and the element stays white. The picture is cut to the size
of the element and drawn in the colours of the tag like every image (red and yellow where the tag has them, otherwise a
brightness threshold, optionally dithering); a layout with an AI picture always goes the image way.

**Setup:** in the instance settings, tab "AI picture", choose the provider and enter its API key. Gemini image models have
no free tier: the key must belong to a Google AI Studio project with billing. The tab also holds the model, the OpenAI
quality and the daily limit of requests (default 6, for all tags together, separate from the battery protection).

**Prompt:** in the editor, "AI picture" in the building box places the element over the whole label. A source data point
gives the value `{{value}}`; rules choose the prompt: the first rule with a word contained in the value wins (words
separated by `|`, compared in lower case), a rule without words always matches. The template "AI weather picture with temperature" brings
eight rules for weather texts in English and German. Placeholders: `{{value}}`, `{{state:<id>}}`, `{{param.<key>}}`,
`{{colors}}` and `{{colorsRgb}}` (the colours of the tag). The adapter adds a fixed note for flat areas without grey
tones. The editor shows the finished prompt and a button "Generate picture now" (with a cost estimate before the request).

**When a new picture is made:** the triggers of the tag decide when a send happens. On a send the adapter builds the
finished prompt; if it is the same as the prompt of the picture shown on this tag, the picture stays and nothing is
requested (each tag keeps its own picture, also when several tags use the same layout). If another picture for the
same prompt was made after the tag got its picture (button "Generate picture now" or a send to another tag), the tag
takes it without a request, so tags with the same colours and the same prompt usually share the motif. A picture hidden by
"Visible if" never asks. A new
picture is only requested for a send that may go out (not over the daily send limit of the tag, never in the preview),
with a key, below the daily limit and without a block after errors. Without a value of the source data point (or without a
source, for a prompt with `{{value}}`) there is no prompt and no request. Otherwise the last picture stays.

- **Switch "Reuse stored pictures"** (per element, off by default). Off: every changed prompt costs one new picture, also
  for weather seen before. On: a prompt seen before takes its stored picture without a request, so recurring weather
  costs nothing, but the motifs repeat.
- **Costs:** the adapter shows an estimate (`ai.costToday`, editor); the real costs are in your account with the
  provider. Gemini `gemini-3.1-flash-lite-image`: about 0.03 USD per picture (measured 0.034 USD). With the limit of 6 a
  day at most about 0.20 USD a day.
- **Example, sparing like a weather script:** copy "AI weather picture with temperature" from the library, bind the
  weather text of the day (for example `daswetter.0.location_1.ForecastDaily.Day_1.symbol_description`) and the
  temperature, keep "Reuse stored pictures" off and set the trigger of the tag to cron `0 5 * * *`. The tag then gets a
  new picture at most once a day at 05:00, and only when the weather text changed. Put numbers such as the temperature
  into a value field, not into the prompt: every new number would make a new picture.
- **Errors:** a wrong key, an exhausted quota or an unknown model block the provider (until a restart of the instance or
  until midnight) and raise an ioBroker notification (category `aiImage`) once; rate limits and network errors block for
  15 minutes; a refused prompt is not requested again that day. The last picture stays in every case; `ai.lastError`
  tells why.
- **Files:** pictures are kept below `openepaperlink.0/ai/` (at most 20 MB, oldest first), the picture shown per element
  as `ai/<layout>-<element>.png`. Older adapter versions show that last picture as a normal image.

**Privacy:** sent to the provider are the finished prompt (the rule text with the values of the states you put into it),
model, size, your API key and, as with every web request, the address of your ioBroker host. No images, no addresses of
tags or access points. Do not put personal values into prompts.

- OpenAI: API data are not used for training; they are kept up to 30 days for abuse monitoring; the 2.6 models run in the
  USA only.
- Google Gemini: paid data are not used to improve products; prompts and pictures are kept 55 days for abuse monitoring,
  flagged content may be read by authorized staff; Google logs usage details including IP addresses. In the EEA,
  Switzerland and the UK the rules for paid services apply to all use. Google's terms say the Gemini API is for
  professional or business purposes, not for consumer use (a hint, no legal advice). Gemini pictures carry an invisible
  SynthID watermark.

## Objects

| Object | Content |
|---|---|
| `aps.<key>.info.*` | firmware, radio version, uptime, free memory, Wi-Fi signal, tag counts, AP state |
| `aps.<key>.cmd.*` | restart, search |
| `aps.<key>.health.*` | start time, last restart and its reason, crash flag, last crash, crash count, radio offline, watched tags, last check-in, no check-in |
| `aps.<key>.update.*` | newest firmware release, newer firmware and radio firmware available, release page, last check |
| `tags.<MAC>.info.*` | type, size, colours, LED, button, NFC, firmware, offered tag firmware |
| `tags.<MAC>.status.*` | available, last seen, next check-in, battery, signal, temperature, pending, connecting and drawing AP |
| `tags.<MAC>.settings.*` | alias, content mode, rotation, refresh mode, inversion, drawing AP (written to the AP) |
| `tags.<MAC>.content.*` | source, layout, parameters, trigger, state of the last send, way, size, sends today, last error, warning (state without object or value, missing layout) |
| `tags.<MAC>.cmd.*` | send (also without a change of the content; such a send counts against the daily limit and is skipped above it), refresh, clear, reboot, scan, deep sleep |
| `tags.<MAC>.preview.*` | preview image of the adapter and of the AP, reason when the AP preview is missing, pixel comparison |
| `settings.sendAllowlist` | tags allowed while the send guard is on (JSON list of MACs) |
| `ai.*` | AI requests and estimated costs today, time of the last picture, last error, block of the provider (-1 until restart) |

The admin shows "(null)" for a state without a value, for example `preview.pixelMatch` when the layout went as JSON or
`info.firmwareLatest` without a firmware check.

## Monitoring

The adapter watches the access points and tags and warns in the log and in the ioBroker notifications when an access
point crashes, its radio stays offline, no tag checks in at an access point any more, or a single tag stays silent.
Nothing needs to be set up; the tab "Monitoring" of the instance settings holds the switches. The details below are for
scripts and troubleshooting.

**Details:**

- **Versions:** firmware, commit and radio version of every access point are read from `/sysinfo` when it connects, after
  a restart, when the radio comes online again and once an hour (at most six times an hour). An answer without radio
  version (radio still starting or being flashed) does not overwrite the known one; `info.radioRead` shows the last valid
  read.
- **No check-in:** a tag is overdue at an access point when the clock of the access point is past its expected check-in
  plus a buffer (by default the longest sleep time set at the access point, `maxsleep`, + 5 min, at least 10 min). The expected check-in is the `nextcheckin` the access
  point reported with the check-in; later moves by the firmware without a check-in (after a restart of the access point,
  when idle) do not count. When all watched tags of an access point are overdue, `health.noCheckin` turns true with one
  warning; only a newer check-in clears it, a restart of the access point does not repeat it. Watched are the tags that
  checked in at the access point within 24 h and the tags that stayed silent since their last check-in there. Tags that
  moved to another access point still count with their last check-in here for 24 h, so a dead radio is noticed. Setting
  "Warn when no tag checks in": 0 automatic, a number of minutes, -1 off.
- **A single silent tag:** when one tag has not checked in for 60 min after its expected check-in (or for its usual gap,
  if longer, at most 24 h) while other tags of its access point still check in, `tags.<MAC>.status.noCheckin` turns true
  with one warning, once per tag until it checks in again.
- **Restarts and crashes:** a restart is detected from the start time of the access point (adapter clock minus uptime,
  checked against the clock of the access point once it has the time), also across a silent connection loss and an
  adapter restart; a delayed connection is no restart. The reason comes from `/sysinfo` and the log of the access
  point (`/log.txt`, read at most twice an hour). A crash (panic, watchdog, brownout) sets `health.crashed`,
  `lastCrash`, `lastCrashText` and `crashCount` with one warning; nightly restarts, restarts on request and updates are
  only logged. Crashes logged before the adapter knew the access point are not reported. A radio that is not online for
  more than 10 min sets `health.radioDown`. In polling mode only a new crash flag is noticed.
- **Notifications:** no check-in, crash, radio offline and a single silent tag also go to the ioBroker notification
  system (scope `openepaperlink`, categories `apNoCheckin`, `apCrash`, `apRadioDown`, `tagNoCheckin`), one per event; the
  adapter `notification-manager` can pass them on, for example to Telegram. Note: `notification-manager` removes a
  notification from the admin once it is passed on, and `telegram` delivers it only to users with "system messages"
  switched on; otherwise it is lost without an error.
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
  without path), the anonymous installation ID of ioBroker, and, with an error report, whether the current run crashed
  (Sentry session).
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

// AI picture: state (never the key), finished prompt, new picture now (counts against the daily limit)
sendTo('openepaperlink.0', 'aiStatus', {}, answer => log(JSON.stringify(answer)));
sendTo('openepaperlink.0', 'aiPrompt', { layout: 'weather', element: 'picture', mac: '0000021EAABBCCDD' }, answer => log(answer.prompt));
sendTo('openepaperlink.0', 'aiGenerate', { layout: 'weather', element: 'picture', fresh: true }, answer => log(JSON.stringify(answer)));

// store a picture (PNG or JPEG as base64, at most 2 MB and 2048 pixels per side) below openepaperlink.0.images/uploads/;
// answers {ok, adapter, path, width, height, bytes}, an existing file is never replaced
sendTo('openepaperlink.0', 'uploadImage', { name: 'background.png', data: base64 }, answer => log(JSON.stringify(answer)));
```

## Notes

- **Settings of other adapters:** when the adapter removes the objects of a tag ("Delete" in the tag dialog, "Remove" under
  "Ghosts"), data points with settings of other adapters (`common.custom`, for example recording with InfluxDB or
  History) stay. The dialog names them first; tick "Delete them as well" to remove them, too.
- **Send guard:** for a move or a trial run the instance setting "Send guard" lets contents, tag settings and commands
  reach only the tags in `settings.sendAllowlist`; AP settings, AP restarts and font uploads are blocked.
- **Stuck transfers:** when the notification from the drawing to the connecting access point gets lost, a transfer
  hangs. The adapter notices it after the next check-in and triggers it again, at most once per check-in and three times
  per tag and day (can be switched off).
- **Drawing access point:** when a layout is assigned, the access point the tag is connected to is suggested, so no
  notification between access points is needed.
- **Preview on the tag tiles:** the tile shows the preview of the access point (also G5 compressed). Without it, the tile
  shows the preview of the adapter with the mark "Adapter preview", but only while that layout is the content of the
  tag. The tile and `preview.apError` name the reason for a missing AP preview. "Shown" appears only for content the
  adapter sent; when the tag is set to another content mode at the access point (for example after pairing it again),
  the tile says "AP content".

## Third-party fonts and symbols

The adapter ships fonts that are uploaded to the access points on request:

- Barlow and Signika: SIL Open Font License 1.1 (`fonts/barlow/OFL.txt`, `fonts/signika/OFL.txt`)
- Barlow Pixel (bitmap fonts made from Barlow, and the VLW files the adapter builds from them): SIL Open Font License 1.1 (`fonts/barlow-pixel/`)
- Material Design Icons (subset): Apache License 2.0 (`fonts/mdi/LICENSE`, `fonts/mdi/NOTICE`)
- Weather Icons: SIL Open Font License 1.1, names MIT (`fonts/weathericons/`)

## Third-party code

The text engine for access points with firmware 2.95 or later (`packages/render/src/tinyttf.ts`) is translated from
TinyTTF, MIT License; the notice is in `THIRD-PARTY-NOTICES.md` and in the built files. The admin interface bundles
React, MUI, Emotion, clsx, opentype.js and the Module Federation runtime (all MIT License), listed with their copyright
notices in `THIRD-PARTY-NOTICES.md`. No code is taken from the OpenEPaperLink firmware.

## Changelog
<!--
    Placeholder for the next version (at the beginning of the line):
    ### **WORK IN PROGRESS**
-->
### **WORK IN PROGRESS**
- (bimmi) change: removing the objects of a tag ("Delete" in the tag dialog, "Remove" under "Ghosts") keeps data points with settings of other adapters (`common.custom`, for example recording with InfluxDB or History); the dialogs name them and delete them only when ticked
- (bimmi) fix: PNG pictures with a second header or more image data than announced are refused; JPEG pictures are limited to 2048 pixels per side as well
- (bimmi) new: button "Upload picture" for image elements in the editor; PNG or JPEG up to 2 MB are stored below `openepaperlink.0.images/uploads/` and entered as adapter and path (`sendTo` command `uploadImage`)
- (bimmi) new: image elements: "Fit" (stretch, whole picture with proportions kept, fill the box and crop) and "Nearest colour of the tag, no dot pattern"

### 0.4.2 (2026-12-09)
- (bimmi) fix: tag MACs from the access point are checked (16 hex digits) before they are used as object IDs; tags with any other MAC are ignored with one warning per value

### 0.4.1 (2026-12-07)
- (bimmi) fix: plainer texts in the settings, the tag dialog, the tag card, the editor and the access point dialog; numbers in the format of the admin language
- (bimmi) fix: the tag card and "Send probe" say why nothing was sent and use the daily limit of the tag; the AP card names the entries of the AP database
- (bimmi) fix: "Generate picture now" is locked while the AI service is blocked and says why
- (bimmi) fix: no warning at start for tags without drawing AP; `status.noCheckin` is no longer orange after the start; wake-up reasons with names
- (bimmi) fix: one word per term in all eleven languages; release notes of 0.3.1 to 0.4.0 in plain words

### 0.4.0 (2026-12-07)
- (bimmi) change: `cmd.send` now sends also when the content did not change; such a send counts against the daily limit of the tag
- (bimmi) new: state `content.warning` for layouts with states without object or value, and "Search access points" adds the access points it finds to the table
- (bimmi) note: the code is the same as in 0.3.2; 0.4.0 is the right version number for its changed and new functions (semantic versioning)

### 0.3.2 (2026-12-06)
- (bimmi) change: `cmd.send` sends also when the content did not change and the tag redraws it; such a send counts against the daily limit of the tag and is skipped above it (one info per tag and day)
- (bimmi) new: state `content.warning` and a warning in the log when a layout uses a state without object or without value, or when the assigned layout no longer exists; the tag dialog, the tag card and the filter "Error" show it
- (bimmi) new: "Search access points" adds the access points it finds to the table of the settings (save to keep them)
- (bimmi) fix: an access point that cannot be reached is reported ("not reachable ... retrying", later "reachable again"); `info.online` is `false` until the connection stands, and the adapter tries again after a failed connection attempt
- (bimmi) fix: copied library templates show their example values in the preview, the JPEG size and the AI prompt; a default state is used in "Live values"
- (bimmi) fix: "Send probe" shows the way, the size and the render time and follows the send until the tag shows it; the tag card loads the new picture
- (bimmi) fix: the library template "Four fields" fits the render limit of 384 x 168 tags (no title row)
- (bimmi) fix: an AP key that is not a valid id (a-z, 0-9, _) is refused in the settings; keys of older settings are logged with the key that is used
- (bimmi) fix: the warnings of the check-in watch use the local time and the alias of the tag, "expected at" only for a reliable expectation; the AP warning says which tags it counts
- (bimmi) fix: the content type menu of the tag dialog starts with "Layout from ioBroker"; README step 4 uses the labels of the dialog
- (bimmi) fix: the font choice of the editor judges a font by the access points of the target tag; without a target it marks nothing red
- (bimmi) fix: the size display names the element that cannot be drawn as JSON or the exceeded limit, and why the JPEG size is missing
- (bimmi) fix: no warning "has no existing object" at start for new tag states
- (bimmi) fix: translations use one word per term (tag, way, path, probe) in fr, pl, ru, uk and zh-cn

### 0.3.1 (2026-12-06)
- (bimmi) new: warning and notification `tagNoCheckin` for a single tag that stays silent while other tags of its access point check in; after the update every tag that is already silent is reported once
- (bimmi) fix: a delayed status message of an access point no longer counts as a restart (the reason of the real restart is kept)
- (bimmi) fix: an access point whose tags all fall silent stays watched after 24 h and keeps its warning
- (bimmi) fix: the silence warning of an access point is not repeated when the access point moves the expected check-in after a restart
- (bimmi) fix: the picture of "Generate picture now" goes to the next send of the layout with the same prompt and colours, without a second request (also between tags)
- (bimmi) fix: object names in all eleven admin languages; read-only AP settings get the roles `indicator`/`value`; states without a value are left empty instead of `null` (values `null` of earlier versions are removed at start)
- (bimmi) change: `common.nogit`, the package is installed from npm only

Older changes: [CHANGELOG_OLD.md](CHANGELOG_OLD.md)

## License
MIT License

Copyright (c) 2026 bimmi <bimmi0815@googlemail.com>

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
