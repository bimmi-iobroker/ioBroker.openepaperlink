# 01 API-Bestand des OpenEPaperLink-Access-Points

Bezug: Firmware **2.85**, Commit `46c8b73fa0fd141e6a8a5652b1d855a2c1763924` (18.01.2026) des Repos
`OpenEPaperLink/OpenEPaperLink`, Variante `ESP32_S3_16_8_YELLOW_AP`. Beide APs der Testumgebung melden über `GET /sysinfo`
genau diese Version und diesen sha (`buildversion` 2.85, gleicher `buildtime`); zwischen den APs gibt es keine
Versionsabweichung. Einzelheiten der Testumgebung stehen nur in den internen Unterlagen (`docs/intern/BESTAND.md`).

Nachtrag 02.12.2026: Die APs der Testumgebung laufen seit dem 02.12.2026 auf **3.01** (Commit `371cbf4`, Funkmodul C6 0x25). Gegen 2.85 entfällt keiner der hier beschriebenen Endpunkte, Felder oder WebSocket-Meldungen. Geändert: `/imgupload` verlangt `Content-Length` (sonst 411), nimmt höchstens 1 MB an (413) und antwortet bei Platzmangel mit 409 und `Retry-After` (`AP/src/web.cpp` `doImageUpload`, `AP/include/pendingupload.h:11`); `/get_db` hat zusätzlich `imgtype`, `imgcrc` und `od`, `hwType` kann über 0xFF liegen (nur selbst erzeugte BLE-Typen, Typdatei dann mit vier Hex-Stellen); `/sysinfo` und `/get_ap_config` haben zusätzliche Felder; der WebSocket sendet zusätzlich `upload` (Blockfortschritt) und `touch`; `sys.littlefsfree` ist die letzte Messung minus Reservierungen; `tag_cmd clear` löscht auch die Daten im Funkmodul. Der Multi-AP-Abgleich hat die Version 0xAA02 (`AP/include/commstructs.h`): APs mit 2.x und 3.x tauschen keine Etiketten-Infos aus. Funkmodule ab 0x23 sprechen nur das neue serielle Protokoll v2 und brauchen eine ESP32-Firmware ab 3.00. Die Zeilennummern dieses Dokuments beziehen sich weiter auf 2.85.

Fundstellen: `Pfad:Zeile` relativ zur Repo-Wurzel, `AP/` steht für `ESP32_AP-Flasher/`. "Folgerung" = aus dem Code
abgeleitet, "nicht belegt" = im Quelltext nicht zu finden, "gemessen" = in der Probe vom 30.11.2026 beobachtet.

Lizenz des Firmware-Repos: CC BY-NC-SA 4.0 (`README.md:71-72`). Der Adapter übernimmt daraus **keinen Code**, nur die
Schnittstelle (Endpunkte, Feldnamen, Datenformate) und beobachtetes Verhalten.

## 1.1 Übersicht: was der Adapter benutzt

| Zweck | Weg | Fundstelle | Etappe |
|---|---|---|---|
| Etiketten lesen | `GET /get_db?pos=N` (Seiten), `GET /get_db?mac=` | `AP/src/web.cpp:279-297`, `AP/src/tag_db.cpp:69-125` | 1 |
| Live-Zustand | WebSocket `ws://<ap>/ws` | `AP/src/web.cpp:36`, `:42-243` | 1 |
| Tagtypes | `GET /tagtypes/<HW>.json` (statisch) | `AP/src/web.cpp:270`, `AP/src/tag_db.cpp:383-443` | 1 |
| AP-Info | `GET /sysinfo` | `AP/src/web.cpp:818`, `AP/src/ota.cpp:38-71` | 1 |
| AP-Einstellungen lesen | `GET /get_ap_config` | `AP/src/web.cpp:514-573` | 1 |
| AP-Einstellungen schreiben | `POST /save_apcfg` | `AP/src/web.cpp:575-650`, `AP/src/tag_db.cpp:354-381` | 1 |
| Etikett-Einstellungen schreiben | `POST /save_cfg` | `AP/src/web.cpp:349-389` | 1 |
| Befehle an Etiketten | `POST /tag_cmd` | `AP/src/web.cpp:391-483` | 1 |
| JSON-Template senden | `POST /jsonupload` | `AP/src/web.cpp:277`, `:985-1022` | 1 |
| Bild senden | `POST /imgupload` (multipart) | `AP/src/web.cpp:272-276`, `:865-983` | 3 |
| Vorschau des AP | `GET /current/<MAC>.raw`, `GET /getdata?mac=&md5=0000000000000000` | `AP/src/web.cpp:269`, `:299-347` | 1 |
| LED | `GET /led_flash?mac=&pattern=` und `tag_cmd ledflash*` | `AP/src/web.cpp:485-512`, `:437-474` | 6 |
| Variablen | `POST /set_var`, `POST /set_vars` | `AP/src/web.cpp:674-703` | später, siehe 1.9 |
| Dateisystem (Schriften) | `GET /edit?list=`, `POST /edit` (multipart), `DELETE /edit`, `POST /littlefs_put` | `AP/src/SPIFFSEditor.cpp:11-166`, `AP/src/ota.cpp:117-189` | 6 |
| Neustart AP | `POST /reboot` | `AP/src/web.cpp:256-267` | 1 |
| AP-Suche | `GET /get_ap_config` löst UDP-Suche aus, Antworten als WS `apitem` | `AP/src/web.cpp:515-516`, `AP/src/udp.cpp:156-173` | 1 |

Bewusst **nicht** benutzt (gefährlich oder unnötig): `/get_wifi_config` (liefert das WLAN-Passwort im Klartext,
`AP/src/web.cpp:711-724`), `/save_wifi_config` (`ssid:"factory"` setzt den AP zurück, `:752-802`), `/restore_db` (verwirft die
ganze Etikett-Datenbank, `:810-814`, `:1024-1040`), `/update_ota`, `/update_c6`, `/rollback`, `/update_actions`
(`AP/src/ota.cpp`), `tag_cmd purge` und `tag_cmd del` nur mit Rückfrage (löscht per UDP auf **allen** APs,
`AP/src/web.cpp:398-412`).

**Keine Anmeldung** an irgendeinem Endpunkt (`AP/src/web.cpp:245-855`, `/edit` ohne Benutzer `AP/src/web.cpp:252`,
`AP/src/SPIFFSEditor.cpp:78-80`); CORS `*` (`AP/src/web.cpp:851-852`). Der Adapter muss daher selbst vorsichtig schreiben.

## 1.2 `/get_db`

- `GET /get_db?mac=<16 Hex>`: genau ein Etikett, unbekannt `{"tags":[]}` (`AP/src/web.cpp:281-288`).
- `GET /get_db?pos=N`: ab Index N; ab etwa 5000 Byte bricht die Seite ab und setzt `"continu": <nächster Index>`
  (`AP/src/tag_db.cpp:80-83`); fehlt `continu`, ist die Liste vollständig. Gemessen: Auch die letzte Seite trug `continu`,
  weil sie selbst über der Grenze lag. Ende-Regel des Adapters: `continu` fehlt, ist nicht größer als `pos`, oder die Seite
  ist leer (Abfragefolge wie `AP/wwwroot/main.js:192-201`).
- `pos` ist `uint8_t` (`AP/src/web.cpp:290-293`): Folgerung: mehr als 255 Einträge (inklusive Schattenkopien) brechen die
  Paginierung. Für Haushalte unkritisch, der Adapter warnt ab 200 Einträgen.

Felder eines Etiketts (`AP/src/tag_db.cpp:93-125`):

| Feld | Bedeutung | Fundstelle |
|---|---|---|
| `mac` | 16 Hex, Großbuchstaben, Schlüssel des Etiketts | `AP/src/tag_db.cpp:48-51,96` |
| `hash` | 32 Hex; nach Übertragung erste 8 Byte = MD5-Anfang der übertragenen Datei | `AP/src/tag_db.cpp:97-101`, `AP/src/newproto.cpp:458-466` |
| `lastseen`, `nextcheckin`, `nextupdate` | Unix-Sekunden; `3216153600` = nie bzw. Tiefschlaf | `AP/src/newproto.cpp:563-571`, `AP/src/contentmanager.cpp:66` |
| `pending` | Zahl ausstehender Aufträge | `AP/src/newproto.cpp:1017` |
| `alias`, `contentMode`, `modecfgjson` (String mit JSON) | Einstellungen | `AP/src/web.cpp:352-369`, `AP/src/tag_db.cpp:115` |
| `rotate` 0-3, `lut` 0-3, `invert` 0/1 | Anzeige; `lut` 0 = Teil-Update, voll beim ersten Update nach 03:00 UTC, 1 = immer voll, 2/3 schnell | `AP/src/contentmanager.cpp:225-250`, `:246-248` |
| `LQI`, `RSSI`, `temperature`, `batteryMv` | Messwerte; `batteryMv` 0 und 1337 = unbekannt, unter 2400 = schwach; `RSSI` 100 = eigenes Display des AP (laut Oberfläche; gemessen nicht beobachtet, Erkennung über `hwType` 0xE0) | `AP/src/newproto.cpp:595-598`, `AP/wwwroot/main.js:408-416`, `:536`, `AP/src/tag_db.cpp:289` |
| `hwType` | Tagtype, Datei `/tagtypes/%02X.json` | `AP/src/tag_db.cpp:389` |
| `wakeupReason` | Weckgrund, siehe 1.8 | `AP/src/newproto.cpp:601` |
| `capabilities` | Bitmaske 0x01 LED, 0x02 Kompression, 0x04 eigene LUT, 0x10 externe Versorgung, 0x20 Weck-Taste, 0x40 NFC; Bit 0x100 (BLE) geht verloren (8 Bit) | `oepl-definitions.h:105-113`, `AP/include/tag_db.h:36` |
| `isexternal`, `apip` | Etikett funkt über einen **anderen** AP (dessen IP); lokal `false` und `0.0.0.0` | `AP/src/newproto.cpp:549-561` |
| `updatecount`, `updatelast` | Zähler und Zeit erfolgreicher Übertragungen | `AP/src/newproto.cpp:467-468` |
| `ch`, `ver` | Kanal, Etikett-Firmware | `AP/src/newproto.cpp:603-604` |

## 1.3 Etikett-Einstellungen: `/save_cfg`

`POST /save_cfg` mit `mac` (Pflicht), optional `contentmode`, `alias`, `modecfgjson` (ersetzt vollständig), `rotate`,
`lut`, `invert` (`AP/src/web.cpp:349-389`). Lesen über `/get_db`. Wirkung: `nextupdate = 0`, WS `tags`, UDP-Sync
`SYNC_USERCFG` an andere APs mit `alias`, `nextupdate`, `contentMode` (nicht `modecfgjson`, `rotate`, `lut`, `invert`;
`AP/src/web.cpp:188-192`), **aber nur, wenn die Inhaltsart des schreibenden AP nicht 12 ist** (`AP/src/web.cpp:182`).
Ein `/save_cfg` an einen AP mit 12 bleibt dort lokal und wird beim nächsten Sync vom zeichnenden AP überschrieben; ein
`/save_cfg` mit `contentmode`, ein `/jsonupload` oder `/imgupload` an einen AP, der nicht zeichnet, macht ihn stillschweigend
zum zeichnenden AP (`AP/src/web.cpp:380`, `:974`, `:1013`, `AP/src/newproto.cpp:815-818`). Die DB wird erst nach bis zu 5 min gespeichert (`AP/src/main.cpp:39,196-197`).

Fallen: Bei bekannter MAC wird `send` zweimal aufgerufen ("Ok, saved", `AP/src/web.cpp:382`, `:388`), bei unbekannter MAC
erst "Error while saving: mac not found", dann "Ok, saved" (`:384`, `:388`), bei fehlender oder ungültiger MAC nur "Ok, saved".
Welche Antwort beim doppelten `send` ankommt, hängt an ESPAsyncWebServer (nicht belegt). Der Adapter prüft deshalb nach jedem Schreiben per `/get_db?mac=`. Gemessen: Ein
`/save_cfg` an den zeichnenden AP überträgt den Alias auch auf den verbindenden AP.

Inhaltsarten (`AP/wwwroot/content_cards.json`, Verarbeitung `AP/src/contentmanager.cpp:283-622`), Auswahl je Tagtype über
`contentids` (`AP/wwwroot/main.js:1160-1174`): 0 nicht konfiguriert, 1 Current date, 2 Count days, 3 Count hours,
4 Current weather, 5 Firmware update (temporär), 7 Image URL, 8 Weather forecast, 9 RSS feed, 10 QR code, 11 Google
calendar, 12 Remote content, 13 Set segments, 14 Set NFC URL, 16 Buienradar, 17 Send Command (temporär), 18 Set Tag Config
(temporär), 19 Json template, 20 Display a copy, 21 Access point info, 22 Static image, 23 Image preload, 24 External
image, 25 Home Assistant, 26 Time Stamp, 27 Dayahead prices, 28 Set Tag Mac, 29 Current Time. Die Parameter je Inhaltsart
(`modecfgjson`-Schlüssel) liest der Adapter **zur Laufzeit** aus `GET /content_cards.json` der Weboberfläche des AP
(statisch aus `/www/`, `AP/src/web.cpp:849`, im Abbild als `AP/data/www/content_cards.json.gz`; gemessen: abrufbar, 200, `application/json`), damit die Einstellungsseite dieselben
Felder zeigt wie der AP. Dateiinhalt wird nicht ins Repo kopiert (Lizenz).

Die Weboberfläche bietet je Etikett (`AP/wwwroot/index.html:575-622`, `AP/wwwroot/main.js:622-757`): Alias, Inhaltsart mit
Parametern, Rotate (0°/180°, bei quadratischen auch 90°/270°), LUT, Invert sowie die Befehle force refresh, clear pending,
reboot, scan, deep sleep, reset settings, delete; im Kontextmenü LED blinken (nur Typen mit `led`) und "Delete all inactive
tags"; scan und reboot nur für lokal verbundene Etiketten (`AP/wwwroot/main.js:1762-1823`). Dazu "auto update"
(Etikett-Firmware von GitHub, `AP/wwwroot/main.js:759-838`) und den Painter (`AP/wwwroot/painter.js`). Die Einstellungsseite
des Adapters bildet diese Liste ab, **ohne "auto update"** (Risiko, ein Etikett unbrauchbar zu machen) und ohne Painter
(ersetzt durch den Editor).

## 1.4 AP-Einstellungen: `/get_ap_config`, `/save_apcfg`

`GET /get_ap_config` (`AP/src/web.cpp:514-573`) liefert Build-Schlüssel (`C6`, `H2`, `TLSR`, `savespace`, `hasFlasher`,
`hasBLE`, `hasSubGhz`, `apstate`) und den Inhalt von `/current/apconfig.json`. Seiteneffekt: startet die AP-Suche (1.7).

`POST /save_apcfg`: jeder Schlüssel optional (`AP/src/web.cpp:575-650`, Vorgaben `AP/src/tag_db.cpp:311-352`):
`alias` (max. 31), `channel` (0 auto, 11, 15, 20, 25, 26, 27), `subghzchannel`, `led`, `tft`, `language` (0-11), `maxsleep`
(Minuten), `stopsleep` (0/1), `preview` (0/1), `nightlyreboot` (0/1), `lock` (0/1/2), `ble` (erst nach Neustart),
`sleeptime1`/`sleeptime2` (Stunde, "No updates between"; sperrt das Rendern auf dem AP, `AP/src/contentmanager.cpp:69`), `wifipower`, `timezone` (POSIX-TZ), `discovery` (0 Multicast,
1 Broadcast; erst nach Neuverbindung wirksam, Folgerung), `showtimestamp`, `repo`, `env`. Die Oberfläche speichert alle
Schlüssel außer `repo` und `env` zusammen (`AP/wwwroot/main.js:904-923`; `repo`/`env` nur im Update-Reiter,
`AP/wwwroot/ota.js:545-556`). Jeder Aufruf schreibt `apconfig.json` mit allen Werten neu (`AP/src/tag_db.cpp:354-381`) und
ruft `setAPchannel()` auf: bei `channel` 0 mit UDP-Suche, sonst schickt es nur dann einen Befehl an das Funkmodul, wenn
`channel` oder `subghzchannel` vom laufenden Wert abweicht (`AP/src/newproto.cpp:660-688`; Korrektur Etappe 1). Ein Aufruf
nur mit `stopsleep` und `maxsleep` ändert also weder Kanal noch Funk. Ein Kanalwechsel lässt alle Etiketten neu suchen
(Folgerung). `ble` wirkt erst nach Neustart.

Falle: `sleeptime1` ohne `sleeptime2` dereferenziert einen Nullzeiger (`AP/src/web.cpp:621-623`, Folgerung: Absturz).
Der Adapter sendet beide immer zusammen.

## 1.5 Befehle: `/tag_cmd`, `/reboot`

`POST /tag_cmd` mit `mac` und `cmd` (`AP/src/web.cpp:391-483`): `del` (UDP-Löschen auf allen APs, lokal keine WS-Meldung),
`purge` (alle inaktiven), `clear` (Warteschlange leeren), `refresh` (Hash 0, neu zeichnen und senden), `reboot`, `scan`,
`reset`, `deepsleep`, `ledflash`, `ledflash_long`, `ledflash_stop`. Unbekannte Befehle: still ignoriert, trotzdem "Ok,
done". Bei ungültiger MAC kommt keine Antwort (kein `else` zu `hex2mac`, `AP/src/web.cpp:394`), also Timeout setzen. Etikett-Befehle gehen in die Warteschlange und erreichen das Etikett beim nächsten Check-in; bei externen Etiketten
per UDP an den verbindenden AP (`AP/src/newproto.cpp:727-753`). `refresh` auf dem AP mit Inhaltsart 12 bewirkt nichts
Sichtbares (Folgerung, `AP/src/contentmanager.cpp:465-468`): Neu zeichnen nur am zeichnenden AP.

`POST /reboot` startet den AP neu (`AP/src/web.cpp:256-267`).

## 1.6 Zeichnen: `/jsonupload`, `/imgupload`, Vorschau

**`POST /jsonupload`** (`AP/src/web.cpp:985-1022`): Formularfelder `mac`, `json`, optional `ttl`. Schreibt
`/current/<mac>.json`, setzt Inhaltsart 19 mit `{"filename":...,"interval":...}`, `nextupdate = 0`. Antworten 200 / 400 /
409 ("come back later", AP nicht bereit); bei ungültiger MAC **keine Antwort** (`:993`, `:1019`), daher Timeout setzen.
Größe: keine feste Grenze im Repo, der Wert liegt komplett im RAM (Folgerung). Gemessen: 6,5 kB mit 233 Elementen ohne
Fehler, Upload 0,97 s. Die im Wiki genannten "1000 Bytes" stehen nicht im Code; die 1000 in
`AP/src/contentmanager.cpp:528` ist ein Timeout in ms für den Pull-Weg mit Variablen-JSON.

Rendern (`drawJsonStream`, `AP/src/contentmanager.cpp:2829-2849`): Elemente werden einzeln aus dem Strom gelesen, Anzahl
unbegrenzt, JSON-Kommentare erlaubt (`AP/platformio.ini:34`). Gerendert wird nur, wenn das Etikett innerhalb von 300 s
einchecken soll oder ein WS-Client verbunden ist und `stopsleep` 1 gilt (`AP/src/contentmanager.cpp:66-71`). Ist das Ergebnis
byte-gleich zum aktuellen Bild, wird nichts gesendet (`AP/src/newproto.cpp:211-218`). JSON-Templates werden immer mit
`dither = 2` umgerechnet (`AP/src/contentmanager.cpp:223`); exakte Palettenfarben bleiben exakt (gemessen).

Elemente (`drawElement`, `AP/src/contentmanager.cpp:2886-2971`):

| Element | Syntax | Hinweise |
|---|---|---|
| `text` | `[x, y, text, font, color, align, size, bgcolor]` | TTF braucht `size`, sonst unsichtbar; `align` 0 links, 1 Mitte, 2 rechts (TTF nur waagerecht); `y` = Oberkante `hhea.ascent` (gemessen) |
| `textbox` | `[x, y, w, h, text, font, color, lineheight, align]` | nur VLW-Schriften, Umbruch an Leerzeichen und `-` |
| `box` | `[x, y, w, h, fill, border, borderwidth]` | Rand innen, nur bei 7 Werten |
| `rbox` | `[x, y, w, h, radius, fill, border, borderwidth]` | |
| `line` | `[x1, y1, x2, y2, color]` | immer 1 px |
| `triangle` | `[x1, y1, x2, y2, x3, y3, color]` | immer gefüllt |
| `circle` | `[x, y, r, fill, border, borderwidth]` | |
| `image` | `[datei, x, y]` | nur JPEG aus dem AP-Dateisystem, keine Skalierung |
| `rotate` | `{"rotate": n}` | dreht Gezeichnetes und Koordinaten |

Farben (`getColor`, `AP/src/contentmanager.cpp:2973-2991`): 0 weiß, 1 schwarz, 2 rot, 3 gelb, 4 hellgrau, 5 dunkelgrau,
6 pink, 7 braun, 8 grün, 9 blau, 10 orange, `#rrggbb` (RGB565), sonst weiß. Auf einem Schwarz/Weiß/Rot-Etikett werden 3 bis 10
und freie Farben gerastert. Variablen: `{name}` aus `/set_var` (unbekannt wird `-`, auch bei normalen geschweiften Klammern im
Text, `AP/src/contentmanager.cpp:669-693`); `{.a.b}` nur beim Pull-Weg mit URL plus Datei (`:2663-2806`). Bedingungen oder
Schleifen gibt es nicht.

Textsatz TrueType (`AP/src/truetype.cpp`, Verhalten): keine Kantenglättung, Leerzeichen = Größe/4 (`:909-913`), ganzzahliger
Vorschub je Glyphe (`:473`), Kerning abgeschaltet (`:3-4`), Oberkante `hhea.ascent` (`:378-385`). Weitere Regeln:
- **Umbruch am rechten Rand:** Reicht eine Glyphe über den rechten Rand, bricht der Text zeichenweise um und läuft bei `x`
  eine Zeile (`size`) tiefer weiter (`:932-938`, Grenze `AP/src/contentmanager.cpp:741-742`).
- **`\n` ist fehlerhaft:** Ein Zeilenvorschub erhöht nur `y`, der Zeichenzähler bleibt stehen (`continue`, `:941-948`); die
  Schleife läuft, bis `y` unten aus dem Bild ist. Text nach `\n` erscheint nie.
- **Beschnitt links:** Pixel links vom Startpunkt (nach Ausrichtung) werden verworfen (`:994`); Glyphen mit negativem
  Seitenlager verlieren links Pixel.
- **Schriftdatei:** nur cmap Plattform 3, Kodierung 1, Format 4 (`:288-340`, `:326`), also nur Zeichen bis U+FFFF; Zeichen
  darüber werden wegen eines Bedingungsfehlers zu Code 1 (Glyphe 1, nicht "fehlend", `:1236-1240`); `hmtx` wird ohne
  Rücksicht auf `numberOfHMetrics` gelesen (`:469`), verdichtete `hmtx` ergeben falsche Vorschübe.
- Zählvariablen `uint8_t`, Texte über 255 Zeichen laufen über (`:904`, Folgerung); ungültiges UTF-8 kann die Umwandlung in
  eine Endlosschleife schicken (`:1175-1230`, Folgerung). Jedes Textelement öffnet und parst die Schrift neu (`AP/src/contentmanager.cpp:726-731`); gemessen rund 0,6 s je
TTF-Text auf dem ESP32-S3. VLW-Schriften sind kantengeglättet (TFT_eSPI), die Mischfarben werden gerastert.

**`POST /imgupload`** (`AP/src/web.cpp:865-983`): multipart, `mac` muss **vor** der Datei stehen (`:867-878`), Datei (nur
JPEG, `AP/src/makeimage.cpp:32-70`, TJpg_Decoder, Baseline), `dither` (Vorgabe 1 = Fehlerverteilung; 0 = nächste Farbe),
`alias`, `rotate`, `lut`, `invert`, `ttl`, `preloadtype`, `preloadlut`, `contentmode` (Vorgabe 24). Keine Skalierung, die
JPEG-Größe bestimmt den Puffer (`AP/src/makeimage.cpp:41-66`). Dekodiert wird nach RGB565, dann je Pixel die nächste
Palettenfarbe mit gewichtetem Abstand (`AP/src/makeimage.cpp:78-114`); Graupixel bekommen keine Buntfarbe.
RGB565 gilt nur mit PSRAM; ohne PSRAM 8 bit, bei Speichermangel Rückfall auf 1 bpp (Rot geht verloren, `AP/src/makeimage.cpp:47-58`,
für JSON `AP/src/contentmanager.cpp:807-829`, Meldung "low on memory"). Ein verlustfreies Format (PNG, Rohdaten) nimmt die
Firmware **nicht** an. Gemessen: JPEG Qualität 100, 4:4:4, nur
Palettenfarben, `dither=0`, in nativer Größe ergibt eine AP-Vorschau, die **pixelgleich** zum Quellbild ist (0 von 64 512
Pixeln). Zeitstempel-Option `showtimestamp` muss aus sein (`AP/src/makeimage.cpp:386-420`).

**Bild-Inhalte sind auf dem AP nicht dauerhaft:** `/imgupload` schreibt `"delete":"1"` (`AP/src/web.cpp:966`), die JPEG-Datei
wird nach der ersten Aufbereitung gelöscht (`AP/src/contentmanager.cpp:296-300`, `:344-345`). Setzt ein Etikett-Neustart
(`wakeupReason` ab 0xE0, `AP/src/newproto.cpp:573-577`) oder `tag_cmd refresh` den Inhalt zurück, findet der AP die Datei
nicht ("Not found: ...") und zeichnet nicht mehr. Ein JSON-Template (`/current/<mac>.json`) bleibt dagegen erhalten.

**Vorschau:** `GET /current/<MAC>.raw` nach der Übertragung (nur bei `preview` 1, `AP/src/newproto.cpp:441-456`), vorher
`GET /getdata?mac=<MAC>&md5=0000000000000000` (`AP/src/web.cpp:299-347`, `AP/src/newproto.cpp:942-954`). Aufbau bei
zlib-Etiketten (`AP/src/makeimage.cpp:294-339`, `:478-511`): 4 Byte Länge (LE), zlib-Strom; entpackt 1 Byte Kopflänge (6),
2 x uint16 Rasterbreite/-höhe, 1 Byte Ebenenzahl, dann Schwarz- und ggf. Rotebene, MSB zuerst. Ohne zlib: nur Ebenen. G5
(`g5_compression`, Etikett-Firmware ab dem Hex-Wert, z. B. M2 mit "29" = 41): 6-Byte-Kopf wie bei zlib, danach ein
G4-ähnlicher Strom (CCITT T.6 mit geändertem Horizontalmodus), beide Ebenen als ein Bild doppelter Höhe. Der Code des AP
steht unter Business Source License (`AP/src/g5/g5dec.inl:1-14`) und wird nicht übernommen; der Adapter hat einen eigenen
Dekoder (Entscheidung Betreiber 02.12.2026, Nachbau nach einer Formatbeschreibung, ohne Code des AP). Weitere Fälle
(`AP/src/makeimage.cpp:135-137`, `:194-227`, `:294-312`): bei `bpp` 3/4 gepackter Bitstrom statt Ebenen, bei vier Farben mit
zwei Ebenen setzt Index 3 beide Bits, `invert` tauscht die Indizes 0 und 1. Gemessen: Raster
168x384 für 384x168 mit `rotatebuffer` 3; bei Etikett-`rotate` 2 ergibt Drehung um 270° das aufrechte Bild.

Mehr-AP: Bei externen Etiketten lädt die Weboberfläche die Vorschau vom verbindenden AP (`AP/wwwroot/main.js:396-397`);
gemessen sind beide `.raw` byte-gleich.

## 1.7 Mehrere APs: wer zeichnet, wer funkt, Erkennung

- UDP an `239.10.0.1:16033` (Multicast, `discovery` 0) oder Broadcast an Port 16033 (`discovery` 1)
  (`AP/src/udp.cpp:14-15`, `:34-53`). Keine Authentisierung. APs mit unterschiedlicher `discovery` sehen sich nicht
  (Folgerung).
- **Funkt:** Der AP, über den das Etikett zuletzt eingecheckt hat; dort `isexternal false`, auf den anderen `true` mit
  `apip` (`AP/src/newproto.cpp:549-561`). Check-ins werden per `PKT_AVAIL_DATA_INFO` weitergemeldet (`:612-614`).
- **Zeichnet:** Der AP, auf dem die Inhaltsart nicht 0 und nicht 12 ist. Empfängt ein AP Etikett-Daten von einem AP mit echtem
  Inhalt, setzt er sich selbst auf 12 "Remote content" und meldet "Remote AP at <IP> takes control over tag <MAC>"
  (`AP/src/newproto.cpp:815-818`). Ein AP mit 12 zeichnet nicht (`AP/src/contentmanager.cpp:465-468`) und speichert nicht,
  wer zeichnet (Folgerung).
- **Bildweg:** Der zeichnende AP meldet per UDP `PKT_AVAIL_DATA_REQ`, der verbindende holt per HTTP
  `GET http://<A>/getdata?mac=&md5=`, ersatzweise `/current/<MAC>.raw` (`AP/src/newproto.cpp:255-309`); nach der Bestätigung
  geht `PKT_XFER_COMPLETE` zurück (`:487`). Gemessen: Ablauf genau so im WS-Mitschnitt.
- **Zeichnenden AP wechseln:** In der Weboberfläche gibt es dafür keine eigene Auswahl (`AP/wwwroot/main.js`, Folgerung);
  man speichert am gewünschten AP einen Inhalt per `/save_cfg`, der andere wechselt auf 12. Der Adapter macht genau das.
- **Erkennung:** `GET /get_ap_config` sendet eine UDP-Anfrage; eigener Eintrag und jede Antwort kommen als WS
  `{"apitem":{ip, alias, count, channel, version}}` (`AP/src/web.cpp:209-225`, `AP/src/udp.cpp:90-114,156-173`). Eine
  HTTP-Liste der APs gibt es nicht. Ein AP mit TFT hat ein eigenes "Etikett" (Typ 0xE0 bzw. 224, am eigenen AP Inhaltsart 21;
  gemessen: der andere AP führt es mit Inhaltsart 12 und echtem RSSI, `RSSI` 100 kam nicht vor; erkannt wird es am Typ).
- **Erstsuche ohne bekannte Adresse:** Eine `PKT_APLIST_REQ` an die Gruppe bzw. per Broadcast beantworten die APs mit
  `PKT_APLIST_REPLY` an den Absender, ohne sonst etwas zu ändern (`AP/src/udp.cpp:90-103`). Bei `discovery` 1 nimmt ein AP nur
  Broadcast-Pakete an und sendet auch die Antwort per Broadcast an Port 16033 (`AP/src/udp.cpp:43-50`, `:213-215`); der Frager
  muss dann auf 16033 hören, und der andere AP sieht die Antwort als `apitem` (Korrektur Etappe 1). Der DHCP-Hostname der APs ist
  `OpenEpaperLink-<2 Byte MAC>` (`AP/src/wifimanager.cpp:209`, `:275-281`).
  Der Adapter kann die UDP-Gruppe auch selbst abhören (gleiches Netz vorausgesetzt), das Paketformat
  (`AP/include/commstructs.h:19-48`) ist aber an die Firmware gebunden. Etappe 1 nutzt die Listenanfrage und `apitem`.
- **Gemessen (Etappe 1):** Die Benachrichtigung `PKT_AVAIL_DATA_REQ` an den verbindenden AP geht genau einmal per UDP
  (`AP/src/newproto.cpp:156-159`, `:255-260`); eine Wiederholung gibt es nicht. Am 30.11.2026 ging sie nach einem `/save_cfg` an
  den zeichnenden AP einmal verloren: das neue Bild lag dort mit `pending` 1, der verbindende AP holte es über zwei Check-ins
  nicht ab. Ein erneutes `/save_cfg` löste es. Folgerung für den Adapter: bleibt `pending` am zeichnenden AP über einen
  Check-in des Etiketts hinaus stehen, ohne dass der verbindende AP `pending` zeigt, die Sendung erneut auslösen (Etappe 3/5).
- **Folgerung aus dem Quelltext (Etappe 3):** Das `pending` des verbindenden AP ist eine Kopie aus `PKT_TAGINFO` des
  zeichnenden AP (`AP/src/web.cpp:179-201`, `AP/src/newproto.cpp:808`); das belastbare Signal für die angekommene
  Benachrichtigung ist `logMsg "prepareExternalDataAvail GET ..."` am verbindenden AP (`AP/src/newproto.cpp:286`). Ein "xfer
  complete" entfernt am zeichnenden AP den ältesten Eintrag (`:458`, `:898-927`), ältere werden nie verworfen (`:1005`);
  deshalb bleibt nach einem Verlust ein Rest. `tag_cmd clear` leert die Warteschlange nur am angesprochenen AP. Regel des
  Adapters in 3.9.
- **Gemessen:** Nach einer Wiederherstellung per `/save_cfg` kamen zwei Übertragungen desselben Inhalts; der verbindende AP
  zeigte danach einen Hash aus uninitialisierten Bytes (Firmware-Befund `AP/src/newproto.cpp:443-466`).

## 1.8 WebSocket `/ws`

Der AP sendet an alle Clients (`AP/src/web.cpp:42-243`): `logMsg`, `errMsg`, `sys` (alle 5 s: `currtime`, `heap`,
`recordcount`, `dbsize`, `littlefsfree`, `psfree`, `apstate`, `runstate`, `rssi`, `wifistatus`, `wifissid`, `uptime`,
minütlich `lowbattcount`, `timeoutcount`), `tags` (ein Etikett je Meldung, Felder wie `/get_db`, bei jeder Änderung),
`apitem`, `console`. Client-Nachrichten werden ignoriert (außer in Flasher-Builds, `AP/src/web.cpp:832-837`).

- **Abholung erkennen:** `logMsg "<MAC> reports xfer complete"` und `tags` mit `updatecount` +1, neuem `hash`,
  `updatelast` (`AP/src/newproto.cpp:423-488`). `pending` 1 auf 0 allein reicht nicht (auch bei `clear`, Timeout, Neustart).
  Fehlschlag: `errMsg "< <MAC> xfer timeout"` (`:490-518`).
- **Löschen:** lokal keine Meldung (`AP/src/web.cpp:172`), durch anderen AP `tags` mit `contentMode` 255 (`AP/src/newproto.cpp:821-822`).
- **Batterie:** Solange ein WS-Client verbunden ist und `stopsleep` 1 gilt (Werkseinstellung), schickt der AP neue Bilder
  ohne Schlafzeit, zeichnet unabhängig vom Check-in und sendet keine Leerlauf-Schlafbefehle (`AP/src/newproto.cpp:166`,
  `AP/src/contentmanager.cpp:68,90`). Ein dauerhaft verbundener Adapter hält damit alle Etiketten wacher als nötig.
  Ohne WS-Client (oder mit `stopsleep` 0) wird erst gezeichnet, wenn das Etikett in den nächsten 300 s einchecken soll, und
  die Schlafzeit reicht bis `maxsleep` (Vorgabe 10 min, `AP/src/contentmanager.cpp:67`, `AP/src/newproto.cpp:165`,
  `AP/src/tag_db.cpp:328-329`); die Zeit bis zur Anzeige steigt dann auf bis zu `maxsleep`. Siehe Spec 3.9 und Entscheidung E1.

## 1.9 Variablen, LED, Tasten

- `/set_var` (`key`, `val`), `/set_vars` (`json`): nur RAM, nicht lesbar, nach Neustart weg (`AP/src/tag_db.cpp:18,445-462`,
  Folgerung). Alle 10 s wird ein Etikett mit Datei-Template neu gezeichnet, wenn der Variablenname als Teilstring im Template
  vorkommt (`AP/src/contentmanager.cpp:103-137`, `AP/src/main.cpp:38`). Eingebaut: `{ap_time}`, `{ap_date}`, `{ap_ip}`,
  `{ap_ch}`, `{ap_tagcount}`. Wegen nächtlichem Neustart (`nightlyreboot`) zeigt ein Template nach dem Neustart `-` bis zum
  nächsten `set_var`. Der Adapter nutzt Variablen deshalb in Version 1 nicht.
- `/led_flash?mac=&pattern=<24 Hex>` (`AP/src/web.cpp:485-512`): 12 Byte nach `ledFlash` (`oepl-proto.h:172-189`):
  Modus und Dauer, drei Farben (RGB332) mit Anzahl, Geschwindigkeit und Pause, Wiederholungen. Einheiten der Zeiten sind
  **nicht belegt** (Etikett-Firmware, nicht im Repo). `tag_cmd ledflash`, `ledflash_long`, `ledflash_stop` sind feste Muster
  (`AP/src/web.cpp:437-474`). LED nur bei Tagtype-Option `led` bzw. capabilities 0x01.
- **Tasten:** Es gibt keinen Zähler und keine eigene Meldung. Lesbar ist `wakeupReason` 4, 5, 6 (Taste 1, 2, 3) im Check-in
  (`AP/include/system.h:3-13`); der Wert wird nach Neuzeichnen und nach jeder Übertragung 0 (`AP/src/contentmanager.cpp:70-71`,
  `AP/src/newproto.cpp:470`). Zuverlässig nur über WS `tags` (jeder Check-in eine Meldung). Gemessen: ein Tastendruck kam
  als `wakeupReason` 5 in zwei `tags`-Meldungen beider APs an.
- **Inhaltsart 26 "Time Stamp"** (im Wiki "Record last event", im Code `AP/wwwroot/content_cards.json:327-328` "Time Stamp"):
  zeichnet bei Taste sofort neu und schreibt `last1`/`last2` in `modecfgjson` (`AP/src/contentmanager.cpp:2491-2642`,
  `:2561-2582`): Unix-Sekunden, im Modus 0 ist `last2` der Text der Taste (`:2564-2577`); Taste 1 und 2 sind vertauscht. Nur bei einigen Tagtypes wählbar (z. B. 0x33). Für den Adapter ist der WS-Weg allgemeiner, weil er bei
  jeder Inhaltsart funktioniert; Inhaltsart 26 ist nur eine Anzeige.

## 1.10 Tagtypes, Dateisystem, Schriften

- `/tagtypes/<HW>.json` liefert `name`, `width`, `height`, `rotatebuffer`, `bpp`, `colortable`, `highlight_color`,
  `shortlut`, `zlib_compression`/`g5_compression`, `options` (`button`, `led`, `customlut`), `contentids`, `usetemplate`,
  `template`, teils `perceptual` (`AP/src/tag_db.cpp:394-437`, `:403`, `:425`, `AP/wwwroot/main.js:1609-1623`). Die Firmware
  rechnet mit `colortable`; `perceptual` nutzt nur die Anzeige im Browser (`AP/wwwroot/main.js:1616`). Der Renderer nimmt
  `colortable`. Die Firmware lädt fehlende Typen **nicht** selbst; das macht
  die Weboberfläche im Browser von GitHub und schreibt sie per `/littlefs_put` (`AP/wwwroot/main.js:1520-1599`). Fehlt die
  Datei, zeichnet der AP für das Etikett nicht und versucht es alle 300 s erneut (`AP/src/contentmanager.cpp:163-168`). Der Adapter liest vom AP und fällt auf
  `resources/tagtypes/<HW>.json` im GitHub-Repo zurück (nur lesen, nicht ins Adapter-Repo kopieren).
- Dateisystem: LittleFS 0x6E0000 Bytes (6,875 MiB) laut `large_spiffs_16MB.csv` (`AP/platformio.ini:102`; Datei aus
  arduino-esp32, Version der Plattform nicht belegt). Freier Platz: WS `sys.littlefsfree`. Rendern stoppt unter 31 000 Bytes
  frei (`AP/src/contentmanager.cpp:69`).
- Liste: `GET /edit?list=/&recursive=1` (`AP/src/SPIFFSEditor.cpp:45-85`, rekursiv ohne `/www`, `/tagtypes`, `/current`).
  Upload: `POST /edit` multipart, Dateifeld `data`, Dateiname = Zielpfad (`AP/src/SPIFFSEditor.cpp:105-166`) oder
  `POST /littlefs_put` mit `path` (`AP/src/ota.cpp:117-189`). Löschen: `DELETE /edit` mit `path`. `POST /edit` ohne Datei
  dereferenziert einen Nullzeiger (`AP/src/SPIFFSEditor.cpp:106`), daher immer mit Datei.
- Schriftpfade (`processFontPath`, `AP/src/contentmanager.cpp:657-667`): ohne `/` wird `/fonts/` vorangestellt, `.ttf` =
  TrueType, sonst VLW. Standardumfang Firmware 2.85 (`AP/data/fonts`): `bahnschrift20/30/70.vlw`, `calibrib16/30.vlw`,
  `REFSAN12.vlw`, `tahoma9/11.vlw`, `twcondensed20.vlw`, `Signika-SB.ttf`, `weathericons.ttf`. Einzige Symbolschrift:
  Weather Icons (U+F000 bis U+F0EB). VLW-Dateien entstehen mit einem Processing-Skript aus TrueType
  (`miscellaneous/render_bitmapfonts/README.md:1-14`); dort steht auch, dass die Quell-TTF nicht hochgeladen werden dürfen.
