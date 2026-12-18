# Older changes
## 0.5.1 (2026-12-11)
- (bimmi) fix: image elements without a file path are skipped without a warning

## 0.5.0 (2026-12-11)
- (bimmi) change: removing the objects of a tag ("Delete" in the tag dialog, "Remove" under "Ghosts") keeps data points with settings of other adapters (`common.custom`, for example recording with InfluxDB or History); the dialogs name them and delete them only when ticked
- (bimmi) fix: PNG pictures with a second header or more image data than announced are refused; JPEG pictures are limited to 2048 pixels per side as well
- (bimmi) new: button "Upload picture" for image elements in the editor; PNG or JPEG up to 2 MB are stored below `openepaperlink.0.images/uploads/` and entered as adapter and path (`sendTo` command `uploadImage`)
- (bimmi) new: image elements: "Fit" (stretch, whole picture with proportions kept, fill the box and crop) and "Nearest colour of the tag, no dot pattern"

## 0.4.2 (2026-12-09)
- (bimmi) fix: tag MACs from the access point are checked (16 hex digits) before they are used as object IDs; tags with any other MAC are ignored with one warning per value

## 0.4.1 (2026-12-07)
- (bimmi) fix: plainer texts in the settings, the tag dialog, the tag card, the editor and the access point dialog; numbers in the format of the admin language
- (bimmi) fix: the tag card and "Send probe" say why nothing was sent and use the daily limit of the tag; the AP card names the entries of the AP database
- (bimmi) fix: "Generate picture now" is locked while the AI service is blocked and says why
- (bimmi) fix: no warning at start for tags without drawing AP; `status.noCheckin` is no longer orange after the start; wake-up reasons with names
- (bimmi) fix: one word per term in all eleven languages; release notes of 0.3.1 to 0.4.0 in plain words

## 0.4.0 (2026-12-07)
- (bimmi) change: `cmd.send` now sends also when the content did not change; such a send counts against the daily limit of the tag
- (bimmi) new: state `content.warning` for layouts with states without object or value, and "Search access points" adds the access points it finds to the table
- (bimmi) note: the code is the same as in 0.3.2; 0.4.0 is the right version number for its changed and new functions (semantic versioning)

## 0.3.2 (2026-12-06)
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

## 0.3.1 (2026-12-06)
- (bimmi) new: warning and notification `tagNoCheckin` for a single tag that stays silent while other tags of its access point check in; after the update every tag that is already silent is reported once
- (bimmi) fix: a delayed status message of an access point no longer counts as a restart (the reason of the real restart is kept)
- (bimmi) fix: an access point whose tags all fall silent stays watched after 24 h and keeps its warning
- (bimmi) fix: the silence warning of an access point is not repeated when the access point moves the expected check-in after a restart
- (bimmi) fix: the picture of "Generate picture now" goes to the next send of the layout with the same prompt and colours, without a second request (also between tags)
- (bimmi) fix: object names in all eleven admin languages; read-only AP settings get the roles `indicator`/`value`; states without a value are left empty instead of `null` (values `null` of earlier versions are removed at start)
- (bimmi) change: `common.nogit`, the package is installed from npm only

## 0.3.0 (2026-12-06)
- (bimmi) new: AI picture (optional, off by default, needs your own API key): layout element with a picture from Google Gemini, chosen by rules from a state value, drawn in the colours of the tag; daily limit, cost estimate, switch "Reuse stored pictures", button in the editor, `sendTo` commands `aiStatus`, `aiPrompt`, `aiGenerate`
- (bimmi) new: AI picture with OpenAI as provider, experimental and not tested
- (bimmi) new: library template "AI weather picture with temperature"
- (bimmi) new: switch "Dithering" for image elements
- (bimmi) change: images on tags with yellow are drawn with yellow where the picture is yellow (before: black or white)
- (bimmi) fix: pictures of a VIS import (copied below `openepaperlink.0.images`) were refused when drawing; layouts imported before show them now
- (bimmi) change: the repository moved to the GitHub organisation bimmi-iobroker; links in the package updated

## 0.2.0 (2026-12-04)
- (bimmi) third-party notices for the libraries bundled in the admin interface and for the font table
- (bimmi) notifications of the adapter translated into all eleven languages
- (bimmi) real contact address of the author in the package metadata, README and license
- (bimmi) documentation: installation from the ioBroker repository, German documentation linked, older changelog entries moved to CHANGELOG_OLD.md

## 0.1.9 (2026-12-04)
- (bimmi) error reporting through the Sentry plugin of ioBroker: crashes and unexpected program errors, scrubbed of
  personal data, at most 3 reports per hour per instance; see [Error reporting](#error-reporting-sentry)

## 0.1.8 (2026-12-03)
- (bimmi) firmware hints: overlapping comparisons (two firmware reads close together) run one after the other, so an
  older comparison can no longer leave `update.firmwareAvailable` true after the access point was updated

## 0.1.7 (2026-12-03)
- (bimmi) pixel fonts can go the JSON way: the adapter builds a VLW file per size (10 to 40 px) and uploads it after
  confirmation; a layout goes as JSON when every access point of the tag has the files and firmware 3.01 or later,
  otherwise as image. After an update with a new file version, such layouts go as image until the new files are uploaded

## 0.1.6 (2026-12-03)
- (bimmi) monitoring of the access points: versions are read again after a restart, when the radio comes online again
  and once an hour; an answer without radio version no longer overwrites the known one (`info.radioRead`)
- (bimmi) warning and `health.noCheckin` when no tag checks in at an access point (setting "Warn when no tag checks in")
- (bimmi) restarts and crashes per access point from the start time, `/sysinfo` and the log of the access point
  (`health.*`), radio offline for more than 10 min (`health.radioDown`)
- (bimmi) ioBroker notifications for no check-in, crash and radio offline (scope `openepaperlink`)
- (bimmi) optional hint on new access point and tag firmware from GitHub (switch "Hint on new firmware", off by default,
  `update.*`); the adapter never installs firmware
- (bimmi) access point cards show no check-in, crash, radio offline and firmware hints

## 0.1.5 (2026-12-03)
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

## 0.1.4 (2026-12-03)

- (bimmi) pixel fonts made from Barlow (SemiBold and Regular 10 to 80 px, stronger SemiBold from 16 px) for the image
  way: glyphs are stamped in whole pixels; selectable per text and value in the editor, with a size list

## 0.1.3 (2026-12-03)

- (bimmi) AP preview on the tag cards also for tags with G5 compressed previews (for example M2 1.54" and 2.9"), own
  decoder
- (bimmi) reason of a missing AP preview in `preview.apError`, on the tag card and once per tag and reason in the log;
  the AP previews are read once after the start
- (bimmi) the tag card shows the preview of the adapter while its layout is still the content of the tag, marked as such
- (bimmi) "Shown" only for content the adapter sent and the drawing AP still uses; otherwise "AP content", for example
  after the tag was paired again

## 0.1.2 (2026-12-02)

- (bimmi) editor frames, hits, aligns and snaps texts as the preview shows them (test or live values, parameters, wrap)
- (bimmi) button to centre elements horizontally on the label, centre lines of the label (per device)
- (bimmi) insert a data point into text, prefix, unit and fallback; data points also in prefix, unit and fallback
- (bimmi) messages of the renderer and the VIS import translated, import notes can be hidden per layout
- (bimmi) clear message and switch when another access point than the connected one draws the tag, set the layout
  to the tag size
- (bimmi) own daily limit per tag below the instance value, "daily limit reached" on the tag card
- (bimmi) object browser for the triggering data points

## 0.1.2-beta.0 (2026-12-02)

- (bimmi) new adapter logo
- (bimmi) seven example layouts in the library, two-field layout fits its values
- (bimmi) layouts with symbols or value ranges above 4096 can be saved
- (bimmi) admin UI in Spanish, French, Italian, Dutch, Polish, Portuguese, Russian, Ukrainian and Chinese
- (bimmi) timers of the instance for all connections, development settings from a file of the instance
- (bimmi) tests on Node.js 22, 24 and 26 with Linux, Windows and macOS

## 0.1.1 (2026-12-02)

- (bimmi) editor measures wrapped text and states inside texts correctly

## 0.1.0 (2026-12-02)

- (bimmi) import of VIS 1 views with templates, suggestion of the drawing access point, send guard, trigger states,
  text wrap, states inside texts, transparent PNG images
- (bimmi) image way with own renderer, self test against the access point preview, re-trigger of stuck transfers
- (bimmi) triggers with battery protection, history charts, trend from history, templates, library, export and import

## 0.0.1 (2026-11-30)

- (bimmi) initial version
