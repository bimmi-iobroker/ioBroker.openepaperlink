# 02 Marktsichtung

Stand 30.11.2026. Gesichtet wurde Quelltext (flach geklont, nicht ausgeführt) und die npm-Registry.

## 2.1 Home-Assistant-Integration `OpenEPaperLink/Home_Assistant_Integration` (3.0.0, Commit f28c217)

**Lizenz:** Apache License 2.0 (`LICENSE`). Mitgelieferte Schriften: Poppins Bold (OFL 1.1), Roboto Medium (Apache 2.0),
Material Design Icons 7.x (Apache 2.0). Ausnahme: `g5_decoder.py` ist ein Port von Code unter Business Source License.

**Kommunikation:** Erkennung über DHCP-Hostname `openepaperlink-*` (`manifest.json`, `config_flow.py:382-404`). WebSocket
mit Heartbeat 30 s und Neuverbindung (`coordinator.py:326-392`), Auswertung `sys`, `tags`, `logMsg` ("block request",
"reports xfer complete", `coordinator.py:536-564`), `errMsg "REBOOTING"`, `apitem`. Erstabgleich `GET /get_db?pos=`
(`coordinator.py:833-835`). Bilder als RGB-JPEG an `/imgupload` mit `contentmode=25`, `dither`, `ttl`, `lut`
(`upload.py:237-268`); Upload-Warteschlange mit einem gleichzeitigen Auftrag, 1 s Abstand, 3 Versuche mit Backoff
(`upload.py:29-47`, `:270-300`). Weiter `tag_cmd`, `led_flash`, `save_cfg` (nur Alias), `save_apcfg` (`sleeptime1/2`
immer zusammen, `coordinator.py:795-811`), `reboot`, `/current/<MAC>.raw` für die Vorschau. Tagtypes kommen von GitHub,
nicht vom AP (`tag_types.py:19-20`).

**Entitäten:** AP-Sensoren (Heap, LittleFS frei, Zustand, WLAN), Etikett-Sensoren (Temperatur, Batterie, letzte Meldung,
nächstes Update, LQI, RSSI, ausstehend, Inhaltsart, Weckgrund, Updatezähler), Buttons (clear, refresh, reboot, scan,
deep sleep), Selects nur für **AP**-Einstellungen (`select.py:243-288`), keine für Etikett-Einstellungen.
Tastenereignisse aus `wakeupReason` als Bus-Ereignis `open_epaper_link_event` mit Entprellung (`coordinator.py:705-740`,
`:1122-1170`).

**Zeichendienst `drawcustom`:** 17 Elementtypen (`imagegen/types.py:22-38`): text, multiline, line, rectangle,
rectangle_pattern, polygon, circle, ellipse, arc, icon (MDI), icon_sequence, dlimg, qrcode, plot (Verlauf aus dem Recorder,
Achsen, Legenden, Glättung), progress_bar, diagram (nicht dokumentiert), debug_grid. Gemeinsam: `visible`, Koordinaten in
Pixel oder Prozent, Farbnamen inklusive `accent` und `half_*`. Gerendert mit Pillow, Text und Symbole ohne Kantenglättung
(`imagegen/text.py:32`), JPEG `quality="maximum"`; **das Rastern auf die Palette überlässt sie dem AP** (`dither` 2 als
Vorgabe, `upload.py:27`).

**Schwächen:** nur ein AP je Installation (`config_flow.py:112-114`); `isexternal` wird als "externe Stromversorgung"
gedeutet und entfernt dann die Batteriesensoren (`coordinator.py:618`, `sensor.py:448-472`), richtig wäre "funkt über
anderen AP". JSON-Templates (`/jsonupload`) nutzt sie nicht.

**Was der Adapter lernt:**
- gleicher Protokollweg (WS live, `get_db` als Abgleich, Upload-Warteschlange je AP mit Backoff)
- Mehr-AP richtig: alle APs einer Instanz, `isexternal`/`apip` als Funkweg, Zeichnen beim zeichnenden AP
- Etikett-Einstellungen als Datenpunkte, das fehlt in HA
- Elementkatalog als Vorbild (Füllstand, Kurve, Symbol, QR), aber eigenes Layoutmodell mit JSON zuerst
- anders als HA kein Rastern durch den AP: exakte Palette und `dither=0` (Entscheidung 1, in der Probe belegt)

**Code-Übernahme:** rechtlich möglich (Apache 2.0, mit Lizenztext, Hinweisen und Kennzeichnung geänderter Dateien), außer
`g5_decoder.py`. Geplant ist keine Übernahme, nur Nachbau des Verhaltens.

## 2.2 JSON-Designer von atc1441 (`https://atc1441.github.io/oepl_json_designer/`)

Liegt im Pages-Repo `atc1441/atc1441.github.io`, Ordner `oepl_json_designer/` (Commit 35bc857); ein eigenes Repo gibt es nicht.
**Keine Lizenz** (alle Rechte vorbehalten), nur ein gebautes Bündel von rund 267 kB ohne Quelltext. Technik: React 19 per
esm.sh, Tailwind per CDN, Zeichnen als SVG, Ziehen per Maus, kein Rückgängig, kein Zoom, keine Verbindung zum AP.
Werkzeuge: Text, Textbox, Rectangle, Line, Triangle, Circle, R-Rect, Image, Gesamtdrehung, Einrasten; Export im **nativen
Firmware-JSON**. Der Ordner `fonts/` verteilt öffentlich die aus Microsoft-Schriften erzeugten .vlw-Dateien.

**Was der Adapter lernt:** Bedienidee eines Editors für genau das Firmware-JSON (Werkzeugleiste, Eigenschaften, Raster).
**Code-Übernahme: nein** (keine Lizenz).

## 2.3 Zufallsfund: `schlomo/odl-drawcustom-designer` (npm `@schlomo/odl-drawcustom-designer` 3.8.0, Apache 2.0)

Visueller Editor für drawcustom-YAML (HA-Integration und OpenDisplay): Leinwand, Ebenen, YAML-Editor (CodeMirror),
Vorschau mit Tag-Paletten, Vorlagen mit simulierten Zuständen (Nunjucks), eigene Schriften. React 19, TypeScript,
Tailwind 4, opentype.js, `@mdi/js`. Einbettbar per `mount(container, {payload, states, targets, actions, onAction})` mit
eigenem Shadow-DOM (`README.md`, `docs/embedding.md`), rund 40 000 Zeilen, Bündel 5,8 MB.

**Was der Adapter lernt:** Einbettungs-API, Umgang mit Zielgeräten und Testzuständen, opentype.js als Glyphenquelle.
**Code-Übernahme:** möglich (Apache 2.0, NOTICE weitergeben). Als Editor-Basis siehe Spec 3.6: nicht empfohlen, weil das
Datenmodell drawcustom ist (Bild zuerst) und die Vorschau nicht pixelgleich zum AP rechnet.

## 2.4 Weitere

| Lösung | Lizenz | Befund |
|---|---|---|
| npm `iobroker.open-epaper-link` (DrozmotiX) | MIT | 0.1.0 vom 27.11.2023, nie im ioBroker-Repository, Repo archiviert; nur namentlich geprüft |
| `slimline33/OpenEPaperLink-IOBROKER-JavaScript` | GPL-3.0 | Beispielskripte für den javascript-Adapter |
| ioBroker-Repository (`sources-dist.json`, `sources-dist-stable.json`) | - | kein Eintrag zu openepaperlink, epaper, eink, oepl |
| Node-RED, openHAB | - | nichts gefunden |
| OpenDisplay-Integration für HA | Apache 2.0 | gleiche drawcustom-Sprache, andere Firmware |
| OEPL-Weboberfläche (Painter, JSON-Demo) | CC BY-NC-SA 4.0 | nur Verhaltensreferenz |

**Name:** `iobroker.openepaperlink` ist auf npm frei (404), im ioBroker-Repository und auf GitHub nicht belegt. Das
ähnlich benannte archivierte `ioBroker.open-epaper-link` erwähnt das README, um Verwechslung zu vermeiden.

## 2.5 Schriftlizenzen (Ergebnis)

| Schrift | Lizenz | im Repo mitliefern |
|---|---|---|
| Bahnschrift, Calibri, Tahoma, MS Reference Sans Serif, Tw Cen MT (als .vlw auf jedem AP) | Microsoft-/Monotype-Lizenz; Weitergabe von Windows-Schriften laut Microsoft-FAQ (`learn.microsoft.com/typography/fonts/font-faq`) "generally not allowed"; das OEPL-Projekt sagt selbst, die Quell-TTF dürfe es nicht hochladen (`miscellaneous/render_bitmapfonts/README.md:1-14`) | **nein**, weder als .vlw noch als .ttf; nutzbar nur, was schon auf dem AP liegt |
| Signika SemiBold (auf jedem AP) | SIL OFL 1.1 | ja |
| Weather Icons (auf jedem AP) | Schrift OFL 1.1, Code MIT | ja |
| Barlow (Bahnschrift-Ersatz, DIN-artig) | SIL OFL 1.1 | ja |
| Carlito (Calibri-Ersatz, gleiche Laufweite) | SIL OFL 1.1 | ja |
| DejaVu Sans | Bitstream-Vera-Lizenz | ja |
| Inter, Noto Sans, Poppins, Roboto 3.x | SIL OFL 1.1 (Roboto 2.x: Apache 2.0) | ja |
| Material Design Icons (`@mdi/js` 7.4.47) | Apache 2.0 | ja, als Teilmenge (Spec 3.8) |
| Font Awesome Free | Symbole CC BY 4.0, Schrift OFL 1.1 | möglich, Namensnennung nötig |
