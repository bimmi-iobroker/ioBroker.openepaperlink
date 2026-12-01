# Signika SemiBold (test font)

`Signika-SB.ttf` is the TrueType font that the OpenEPaperLink access point firmware ships in its file system image
(`data/fonts/Signika-SB.ttf`). The renderer tests use exactly this file, because the access point renders JSON
templates with it and the reference images must match the access point pixel by pixel.

- Font: Signika SemiBold, version 2.003 (name table: "Version 2.003;gftools[0.9.32]")
- Copyright 2018 The Signika Project Authors (https://github.com/googlefonts/Signika)
- License: SIL Open Font License, Version 1.1, see `OFL.txt` next to this file
- SHA-256: `23cebdd952e7cdab20f27be143f80055c8b40a05243ecca83a31905cccb61fde` (184 568 bytes)

The current upstream releases are not byte identical: Google Fonts only ships the variable font
`Signika[GRAD,wght].ttf`, and `fonts/ttf/Signika-Semibold.ttf` in the upstream repository has a different hash. The file
is therefore taken unchanged from the firmware image, which the license permits.
