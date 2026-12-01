# Weather Icons

`weathericons.ttf` is `font/weathericons-regular-webfont.ttf` of the project
[erikflowers/weather-icons](https://github.com/erikflowers/weather-icons), commit
`bb80982bf1f43f2d57f9dd753e7413bf88beb9ed`, unchanged. The OpenEPaperLink access point firmware ships the same file
as `/fonts/weathericons.ttf` (same size), so the bundled copy uses that name.

- Font: Weather Icons 1.100, by Erik Flowers and Lukas Bischoff (v1 art)
- License of the font: SIL Open Font License, Version 1.1, see `OFL.txt` (the upstream repository only links the
  license, the text here is the official OFL 1.1 text)
- SHA-256: `176bda6661f213dde47c2114d76e476ec8ca9aae07dd54f9550d2d28fe02b4fd` (99 564 bytes)
- Character map (3,1) format 4, `glyf` outlines, code points U+F000 to U+F0EB
- `numberOfHMetrics` is 224 for 247 glyphs: the access point reads advance widths at `glyph * 4`, so the 23 glyphs
  U+F0D5 to U+F0EB (`moon-alt-*`) get wrong advance widths there

`symbols.json` maps symbol names to code points. The names are not taken from the font (its glyph names are `uniF000`
and so on) but from `values/weathericons.xml` of the same repository (code under the MIT License), with the prefix
`wi_` removed and `_` replaced by `-`; the aliases for weather services (`owm_`, `wmo4680_`, `yahoo_`, `wu_`,
`forecast_io_`) are left out. The MIT notice of these names is in `LICENSE-names.txt`.
