# Barlow

`Barlow-Regular.ttf` and `Barlow-SemiBold.ttf` are Barlow 1.408 from [google/fonts](https://github.com/google/fonts),
folder `ofl/barlow/` (commit `3be84ec`), by The Barlow Project Authors, SIL Open Font License 1.1 (see `OFL.txt`, no
Reserved Font Name).

Modified version: every composite glyph is resolved into a simple glyph with `scripts/decompose-font.py` (outlines,
advance widths and character map unchanged; instructions of the former composite glyphs removed). Reason: the TrueType
reader of the OpenEPaperLink access point firmware reads every component of a composite glyph as a simple glyph and
skips scale values; Barlow builds its umlauts from nested composite glyphs, and drawing them restarted an access point.
