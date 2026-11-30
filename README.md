![Logo](admin/openepaperlink.png)
# ioBroker.openepaperlink

**Tests:** ![Test and Release](https://github.com/slimline33/ioBroker.openepaperlink/workflows/Test%20and%20Release/badge.svg)

## OpenEPaperLink adapter for ioBroker

Adapter for [OpenEPaperLink](https://github.com/OpenEPaperLink/OpenEPaperLink) access points and electronic shelf labels.

**Status:** early development, not released yet.

Goals:

- Connect one or more OpenEPaperLink access points, read tags, tag types and settings, and keep them in sync in both
  directions.
- Design label layouts in an admin tab and send them as JSON templates rendered by the access point, with a lossless
  image fallback.
- Triggers with battery protection, history charts, templates, LED and button events, script interface.

The specification (German) is in [docs/spec](docs/spec/README.md).

Not related to the archived package `iobroker.open-epaper-link`.

## Changelog
<!--
    Placeholder for the next version (at the beginning of the line):
    ### **WORK IN PROGRESS**
-->

### **WORK IN PROGRESS**
* (bimmi) initial version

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
