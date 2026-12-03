# Barlow pixel fonts

`BarlowPixel-SemiBold.bin`, `BarlowPixel-Regular.bin` and `BarlowPixel-SemiBoldStrong.bin` are bitmap fonts made from
Barlow (`../barlow/`, by The Barlow Project Authors, SIL Open Font License 1.1, see `OFL.txt`, no Reserved Font Name).
They are a Modified Version of Barlow under the same licence.

How they are made (`scripts/build-pixel-font.py`, Python with `freetype-py` 2.5.1, see `scripts/pixelfont/requirements.txt`):

- every glyph rasterised in black and white with the FreeType autohinter at 10 to 40 px, 41, 45, 46, 52, 60, 64 and
  80 px (SemiBoldStrong from 16 px, horizontal strokes one pixel thicker where no counter closes);
- accents that touch their letter are lifted, diaeresis dots kept apart, guillemets drawn as angles;
- hand corrections from `scripts/pixelfont/fixes-*.txt` replace single glyphs.

`npm run build:pixelfont` writes the files, `npm run check:pixelfont` rebuilds them in memory and compares byte by
byte. The file format is described at the top of the build script.
