# Third-party notices

## TinyTTF

`packages/render/src/tinyttf.ts` (and the files built from it in `build/` and in the admin bundle) is a TypeScript
translation of the text engine of TinyTTF (commit 6437932), the TrueType library the OpenEPaperLink access point firmware
uses from version 2.95 on. It is used under the MIT License:

```
MIT License

Copyright (c) 2017 garretlab
Copyright (c) 2018 k-omura
Copyright (c) 2023-2026 Nic Limper, Skip Hansen, Larry Bank (bitbank2) and contributors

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
```

## Fonts and symbols

The shipped fonts and symbols carry their own licenses next to them in `fonts/`:

| Files                 | Origin                                                                                                | License                                                                               |
| --------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `fonts/barlow/`       | Barlow 1.408 by The Barlow Project Authors, composite glyphs resolved (see `fonts/barlow/README.md`)  | SIL Open Font License 1.1, no Reserved Font Name (`OFL.txt`)                          |
| `fonts/barlow-pixel/` | bitmap fonts made from Barlow (Modified Version, see `fonts/barlow-pixel/README.md`)                  | SIL Open Font License 1.1 (`OFL.txt`)                                                 |
| `fonts/signika/`      | Signika SemiBold 2.003 by The Signika Project Authors, unchanged                                      | SIL Open Font License 1.1 (`OFL.txt`)                                                 |
| `fonts/weathericons/` | Weather Icons 1.100 by Erik Flowers and Lukas Bischoff, unchanged; symbol names from the same project | font: SIL Open Font License 1.1 (`OFL.txt`); names: MIT License (`LICENSE-names.txt`) |
| `fonts/mdi/`          | subset of the Material Design Icons webfont (`@mdi/font` 7.4.47), changes listed in `NOTICE`          | Apache License 2.0 (`LICENSE`, Pictogrammers Free License)                            |

The test fixtures in `test/fixtures/fonts/` are copies or Modified Versions of Barlow and Signika with their `OFL.txt`.

## Bundled in the admin interface

The files in `admin/custom/` are built with Vite and contain, minified, code of these packages. All of them are under the
MIT License (text below), with these copyright notices:

| Package                                                                                   | Version                     | Copyright                                                                   |
| ----------------------------------------------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------- |
| `react`, `react-is`                                                                       | 19.3.1                      | Copyright (c) Meta Platforms, Inc. and affiliates.                          |
| `@mui/material`, `@mui/system`, `@mui/styled-engine`, `@mui/utils`, `@mui/icons-material` | 9.6.0                       | Copyright (c) 2014 Call-Em-All                                              |
| `@emotion/hash`, `@emotion/memoize`, `@emotion/serialize`, `@emotion/unitless`            | 0.9.2, 0.9.0, 1.3.3, 0.10.0 | Copyright (c) Emotion team and other contributors                           |
| `clsx`                                                                                    | 2.1.1                       | Copyright (c) Luke Edwards (lukeed.com)                                     |
| `opentype.js`                                                                             | 2.0.0                       | Copyright (c) 2020 Frederik De Bleser                                       |
| `uqr`                                                                                     | 0.1.3                       | Copyright (c) Project Nayuki, Copyright (c) 2023 Anthony Fu                 |
| `@module-federation/runtime`, `@module-federation/runtime-core`                           | 2.9.4                       | Copyright (c) 2023-present zhouxiao (zhoushaw)                              |
| `@module-federation/sdk`                                                                  | 2.9.4                       | Copyright (c) 2023-present zhanghang (2heal1)                               |
| `@module-federation/error-codes`                                                          | 2.9.4                       | Copyright (c) 2020 ScriptedAlchemy LLC (Zack Jackson), Zhou Shaw (zhouxiao) |
| `@module-federation/vite` (loader code)                                                   | 1.25.1                      | Copyright (c) 2022 Giorgio Boa                                              |
| `vite` (preload helper)                                                                   | 8.4.0                       | Copyright (c) 2019-present, VoidZero Inc. and Vite contributors             |

`build/main.js` contains only the code of this adapter (with the TinyTTF part above); the packages it needs at runtime
(`@iobroker/adapter-core`, `jpeg-js`, `opentype.js`, `uqr`) are installed by npm with their own licenses.

```
MIT License

Copyright (c) <year> <copyright holders>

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
```

## Not taken from the access point firmware

The OpenEPaperLink firmware repository is licensed CC BY-NC-SA 4.0, its G5 image codec under the Business Source
License. The adapter contains no code from either. It talks to the access point only through its HTTP and WebSocket
interface. The G5 preview decoder (`src/lib/preview/g5-decoder.ts`) was written from a format description and the
public ITU-T T.6 standard, without the code of the firmware. Signika and Weather Icons are font files that the firmware
also ships; they are distributed here under their own licenses (above).
