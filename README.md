# ioBroker.openepaperlink

Adapter for [OpenEPaperLink](https://github.com/OpenEPaperLink/OpenEPaperLink) access points and electronic shelf labels.

**Status:** planning. Nothing to install yet.

Goals:

- Connect one or more OpenEPaperLink access points, read tags, tag types and settings, and keep them in sync in both
  directions.
- Design label layouts in an admin tab and send them as JSON templates rendered by the access point, with a lossless
  image fallback.
- Triggers with battery protection, history charts, templates, LED and button events, script interface.

The specification (German) is in [docs/spec](docs/spec/README.md).

Not related to the archived package `iobroker.open-epaper-link`.
