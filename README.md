![Logo](admin/openepaperlink.png)
# ioBroker.openepaperlink

**Tests:** ![Test and Release](https://github.com/slimline33/ioBroker.openepaperlink/workflows/Test%20and%20Release/badge.svg)

## OpenEPaperLink adapter for ioBroker

Adapter for [OpenEPaperLink](https://github.com/OpenEPaperLink/OpenEPaperLink) access points and electronic shelf labels.

**Status:** early development, not released yet.

Goals:

- Connect one or more OpenEPaperLink access points, read tags, tag types and settings, and keep them in sync in both
  directions.
- Design label layouts in the instance settings and send them as JSON templates rendered by the access point, with a
  lossless image fallback.
- Triggers with battery protection, history charts, templates, LED and button events, script interface.

The specification (German) is in [docs/spec](docs/spec/README.md).

### Image way and transfers

- A layout goes as firmware JSON when every element can be drawn exactly by the access point. Otherwise (red traffic
  light, a limit exceeded, or "force image") the adapter renders it itself and uploads a baseline JPEG (quality 100,
  4:4:4) in the native size of the tag. The renderer in `packages/render` follows the measured text and shape rules of
  the access point and runs in Node and in the browser.
- After an image transfer the adapter compares the access point preview with its own image (`preview.pixelMatch`) and
  sends the image again when the access point deleted it (tag restart, `refresh`).
- Limits for the JSON way (bytes, elements, estimated render time) are instance settings.
- When the notification from the drawing to the connecting access point gets lost, a transfer hangs at the drawing access
  point. The adapter detects this after the next check-in of the tag and re-triggers it (`clear` plus `refresh` or the
  newest content), at most once per check-in and three times per tag and day. The option can be switched off.

### Triggers, charts and templates

- Per tag trigger in `content.trigger`: on change of the states used by the layout, in an interval or by cron, or only by
  command. Battery protection for automatic sends: collect pause (default 10 s), minimum interval (default `maxsleep` of
  the drawing access point, settings may only make it longer), same result is not sent again (also after a restart),
  quiet time per tag (caught up afterwards), daily limit, no send while a transfer is pending. Time values alone do not
  cause a send unless chosen.
- `chart` element: history of one or two states from `history`, `influxdb` or `sql` (average, min/max or last value per
  pixel column), drawn as lines in the JSON way. `trend` can compare with the value some minutes ago from the history.
- Layouts with parameters (`{{param.key}}` in texts and state ids) work as templates; a tag stores the template and its
  values. A library of templates ships with the adapter (date, value with trend, 2 and 4 fields, fill level, chart, notice
  for 296x128 and 384x168). Export and import as JSON file; state ids become parameters without default, so the file holds
  no private paths.

Not related to the archived package `iobroker.open-epaper-link`.

## Changelog
<!--
    Placeholder for the next version (at the beginning of the line):
    ### **WORK IN PROGRESS**
-->

### **WORK IN PROGRESS**
* (bimmi) initial version
* (bimmi) image way with own renderer, self test against the access point preview, re-trigger of stuck transfers
* (bimmi) triggers with battery protection, history charts, trend from history, templates, library, export and import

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
