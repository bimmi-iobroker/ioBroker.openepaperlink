# 03 Spezifikation ioBroker.openepaperlink

Adaptername `openepaperlink`, Repo `ioBroker.openepaperlink`, Instanz `openepaperlink.0`. Stand Etappe 0 (30.11.2026).
API-Fundstellen in [01-api-bestand.md](01-api-bestand.md), Markt und Lizenzen in [02-marktsichtung.md](02-marktsichtung.md),
Etappen in [04-etappenplan.md](04-etappenplan.md). Echte Werte der Testumgebung (Adressen, Etiketten, Probenprotokoll)
liegen nur in `docs/intern/` und gehören nicht ins Repo.

## 3.0 Begriffe

| Begriff | Bedeutung |
|---|---|
| AP | OpenEPaperLink-Access-Point (ESP32), Firmware ab 2.85 |
| Etikett | elektronisches Preisschild (Tag), Schlüssel ist die 16-stellige MAC |
| Tagtype | Gerätebeschreibung `/tagtypes/<HW>.json` des AP: Größe, Palette, Drehpuffer, Optionen |
| verbindender AP | AP, über den das Etikett funkt (`isexternal false`) |
| zeichnender AP | AP, auf dem die Inhaltsart nicht 0 und nicht 12 ist; er erzeugt den Inhalt |
| Inhaltsart | `contentMode` des AP (Datum, Wetter, Json template, External image, ...) |
| Layout | Inhalt aus dem Editor im eigenen Layoutmodell (3.3) |
| Vorlage | Layout mit Parametern, mehrfach verwendbar |
| Seite | ein Layout in der Seitenfolge eines Etiketts |
| JSON-Weg | Layout als Firmware-JSON an `/jsonupload`, der AP zeichnet |
| Bildweg (Notweg) | Adapter zeichnet selbst, JPEG an `/imgupload` |

## 3.1 Kernbefunde aus Etappe 0

1. **Beide Wege sind palettenexakt.** Probe am Test-Etikett (384x168, Schwarz/Weiß/Rot): Das eigene Bild kommt nach
   `/imgupload` pixelgleich in der AP-Vorschau an (0 von 64 512 Pixeln weichen ab). Das JSON-Template weicht vom eigenen
   Bild nur an Glyphkanten ab (2,4 %), Formen und Linien sind deckungsgleich. Urteil am Etikett: "beide gleich scharf".
   Die frühere Unschärfe kam von Skalierung, Kontrast und Rastern der Screenshot-Kette, nicht vom Bildweg an sich.
2. **JSON ist klein, Bild ist schnell.** Beispielansicht (Kopfzeile, Messwert mit Trend, Zeitstempel): 430 Bytes JSON gegen 32 kB JPEG. Rendern auf dem AP 3,0 s gegen
   1,3 s; jeder TrueType-Text kostet rund 0,6 s. Zum Etikett geht in beiden Fällen gleich viel (rund 1,5 kB zlib). Die Zeit
   bis zur Anzeige bestimmt der nächste Check-in des Etiketts, nicht der Weg: gemessen 8 bis 54 s mit verbundenem
   WebSocket-Client und `stopsleep` 1; ohne WS-Client oder mit `stopsleep` 0 bis zu `maxsleep` (Vorgabe 10 min) (01, 1.8).
3. **Kurven gehen als JSON:** 114 Werte als 226 `line`-Elemente, 6,5 kB, 233 Elemente, Rendern 3,4 s, Linien pixelgleich.
4. **Mehr-AP-Regel:** Wer zeichnet, steht nur in der Inhaltsart (nicht 0, nicht 12). Senden geht an den zeichnenden AP,
   der verbindende holt das Ergebnis selbst. Den zeichnenden AP wechselt man, indem man am Ziel-AP einen Inhalt speichert.
5. **Batterie:** Ein verbundener WebSocket-Client hält bei `stopsleep` 1 alle Etiketten wach. Ob Etiketten überhaupt
   schlafen, bestimmt aber `maxsleep`: bei 0 schickt der AP nie einen Schlafbefehl, die Etiketten melden sich im Grundtakt
   (gemessen 60 s), und `stopsleep` wirkt nicht (3.9). Entschieden (E1): `stopsleep` 0 und `maxsleep` 10 an allen APs;
   neue Inhalte erscheinen dann nach bis zu rund 10 min.
6. **Bild-Inhalte sind auf dem AP flüchtig:** Nach einem Etikett-Neustart oder `refresh` zeichnet der AP ein hochgeladenes
   Bild nicht neu (Datei gelöscht); der Adapter muss das erkennen und neu senden. JSON-Templates bleiben erhalten.
7. **Keine Anmeldung am AP**, gefährliche Endpunkte (WLAN-Passwort, Werksreset, DB-Restore, OTA) nutzt der Adapter nie.
8. **Lizenzen:** Firmware CC BY-NC-SA 4.0: kein Code daraus. Microsoft-Schriften des AP: nicht mitliefern.

## 3.2 Architektur

```
 ioBroker-Host (Node >= 22, x64 oder arm64)
 +------------------------------------------------------------------+
 | Adapterprozess openepaperlink.0 (TypeScript)                     |
 |  ApManager --- ApClient je AP (HTTP-Warteschlange + WebSocket)   |
 |      |             |  GET get_db, sysinfo, get_ap_config,        |
 |      |             |  tagtypes, current/<MAC>.raw                 |
 |      |             |  POST save_cfg, save_apcfg, tag_cmd,         |
 |      |             |  jsonupload, imgupload, edit (Schriften)     |
 |  TagRegistry (Etiketten aller APs, Funkweg, zeichnender AP)      |
 |  StateSync (Objekte/States <-> AP, beide Richtungen)              |
 |  ContentEngine: Layout + Daten -> Ergebnis                        |
 |      LayoutCompiler -> Firmware-JSON | Bitmap                     |
 |      Renderer (eigener Rasterer, gemeinsam mit dem Editor)        |
 |  TriggerScheduler (Änderung gebremst, Takt, Befehl, Ruhezeit)    |
 |  HistoryReader (sendTo getHistory an influxdb/history/sql)       |
 |  MessageHandler (sendTo-API, Blockly)                             |
 |  PreviewService (PNG in Datei-Speicher, Abgleich mit AP-Vorschau) |
 +------------------------------------------------------------------+
        ^ socket (Admin)                         ^ HTTP / WS (LAN)
 +----------------------------+            +----------------------+
 | Admin-Reiter (React 19,    |            | AP 1 ... AP n        |
 | @iobroker/gui-components)  |            | (UDP-Sync unterein-  |
 | Etiketten, Einstellungen,  |            |  ander, Firmware)    |
 | Editor (Renderer im Browser)|           +----------------------+
 +----------------------------+
 jsonConfig: Instanzeinstellungen (APs, Abfrage, Schutzgrenzen)
```

- **Ein Adapter, alle APs.** Die Instanz kennt beliebig viele APs (Liste in der Instanzkonfiguration, Ergänzung per
  Suche). Ein Etikett erscheint einmal, egal wie viele APs es kennen.
- **ApClient:** eine HTTP-Warteschlange je AP (ein Auftrag gleichzeitig, 1 s Abstand nach Uploads, Timeout 30 s, drei
  Versuche mit Backoff 2/4/8 s, 409 "come back later" = später erneut). Wiederholt werden nur GET-Aufrufe und Antworten 409,
  bei Uploads höchstens einmal; ein POST nach Timeout oder Abbruch nicht, weil offen ist, ob der AP ihn ausgeführt hat (D2,
  Etappe 1). Jeder Aufruf auf einem eigenen Socket (doppelte Antwort von `/save_cfg`, 01, 1.3). WebSocket mit Neuverbindung (5 s, dann bis 60 s),
  nach jeder Neuverbindung voller Abgleich über `get_db`. Verbindungsart: WebSocket dauerhaft (E1); die Batterie schont
  nicht die Trennung, sondern `stopsleep` 0 mit `maxsleep` größer 1 am AP. "Abfrage" (alle 60 s `get_db`) bleibt als
  Rückfall, falls ein AP keinen WebSocket annimmt. AP-Einstellungen liest der Adapter nach jeder Neuverbindung und alle
  15 min; steht ein AP auf `stopsleep` 1 oder `maxsleep` unter 2, setzt er `aps.<apKey>.info.sleepWarning`
  (`indicator.maintenance`) und zeigt einen Hinweis im Reiter. Er stellt nicht still zurück: AP-Einstellungen schreibt er
  nur nach Zustimmung im Reiter bzw. auf ausdrücklichen Schreibbefehl (State mit `ack=false`), in einem Aufruf je AP mit genau
  den geänderten Schlüsseln (Sammelfenster 1 s) und Rücklesen.
- **TagRegistry:** führt je Etikett den Datensatz jedes APs zusammen: Messwerte vom verbindenden AP, Einstellungen vom
  zeichnenden AP, `drawingAp` = AP mit Inhaltsart nicht 0 und nicht 12, sonst leer ("keiner zeichnet"); ohne zeichnenden AP
  Einstellungen vom verbindenden AP, der Alias dann vom ersten AP mit einem nicht leeren Wert (D11, im Bestand haben sieben
  Etiketten ihren Alias nur am AP mit Inhaltsart 12). Das eigene Display eines AP (Typ 0xE0, am eigenen AP Inhaltsart 21) ist
  kein Etikett: Entscheidung je MAC über alle APs (am anderen AP steht es mit Inhaltsart 12 und echtem RSSI), geführt unter
  `aps.<apKey>.display` des AP mit Inhaltsart 21, ohne Batterie-, Offline- und device-watcher-Datenpunkte.
- **Schreibregel:** Einstellungen (`/save_cfg`) und Inhalte (`/jsonupload`, `/imgupload`) gehen **nur an den zeichnenden AP**;
  gibt es keinen, an den verbindenden AP (E5), der damit zeichnend wird. Grund: Ein Schreiben an einen AP mit Inhaltsart 12
  wird nicht verteilt, ein Inhalt an einen anderen AP verschiebt stillschweigend die Zuständigkeit (01, 1.3). Ein Wechsel des
  zeichnenden AP ist ein eigener, ausdrücklicher Vorgang (`settings.drawingAp`).
- **Konfliktregel:** Ändert jemand an der AP-Oberfläche die Inhaltsart eines Etiketts mit `content.source = layout` auf etwas
  anderes als 19 bzw. 24, übernimmt der Adapter das: `content.source = ap`, keine weiteren Sendungen, Hinweis im Log und im
  Reiter. Zurück zu "Layout" nur durch den Nutzer. Ausgewertet wird nur die Inhaltsart am zeichnenden AP (12 an einem anderen
  AP ist kein Konflikt); während eigener Schreib- und Sendevorgänge ruht die Regel bis zum Rücklesen, danach wird der Stand
  geprüft (D10). Vorgabe `content.source = ap`. **Ausnahme (Etappe 3, freigegeben 01.12.2026):** Das Neu-Auslösen einer am
  zeichnenden AP hängenden Übertragung (3.9) schickt `clear` und `refresh` auch an Etiketten mit `content.source = ap`, außer
  bei den Bild-Inhaltsarten 7, 22, 23 und 24; je Instanz abschaltbar (`retriggerStuckPending`, Vorgabe an). Grund: Eine
  verlorene Benachrichtigung lässt sonst auch AP-eigene Anzeigen im Haus hängen (zum Beispiel das Datum).
- **Erstsuche:** ohne bekannte Adresse sendet der Adapter selbst eine AP-Listenanfrage per UDP (Gruppe `239.10.0.1:16033`
  und Broadcast) und sammelt die Antworten (01, 1.7; belegt am 30.11.2026 gegen zwei APs mit `discovery` 1); dafür bindet er Port 16033, ist der belegt, einen freien Port (dann
  antworten nur APs mit `discovery` 0). Mit einem bekannten AP zusätzlich über `apitem`. Manuelle Eingabe bleibt möglich.
- **Beide Richtungen:** Änderungen an der AP-Oberfläche kommen über WS `tags` und werden in die States geschrieben
  (`ack=true`). Schreibt der Nutzer einen State (`ack=false`), schreibt der Adapter an den AP, liest per `get_db?mac=` zurück
  und bestätigt erst dann mit `ack=true` (wegen der unzuverlässigen Antwort von `/save_cfg`).
- **Sicherheit:** Der Adapter ruft `/get_wifi_config`, `/save_wifi_config`, `/restore_db`, `/update_*`, `/rollback` nie auf.
  `del` und `purge` nur aus der Oberfläche mit Rückfrage, nicht per State. Kein Schreiben an einen AP, solange dessen
  `runstate` nicht RUN ist.
- **Lauffähigkeit:** Zielhost der Testumgebung ist Node 22, Linux x64 (gelesen über `system_info` und das Host-Objekt).
  Der Kern kommt ohne Pflicht-Abhängigkeit von nativen Modulen aus (3.5), damit auch arm64 (Raspberry Pi) ohne Kompilieren
  läuft; `sharp` ist nur optional.
- **Zeitüberschreitungen:** Jeder HTTP-Aufruf hat einen Timeout (Vorgabe 30 s), weil `/jsonupload` und `/tag_cmd` bei
  ungültiger MAC gar nicht antworten (01, 1.5, 1.6).

## 3.3 Datenmodell der Objekte

Kennungen: AP-Schlüssel `<apKey>` vergibt der Nutzer in der Instanzkonfiguration (Vorgabe aus dem AP-Alias, nur
`a-z0-9_`), Etikett-Schlüssel ist die MAC in Großbuchstaben. Rollen nach ioBroker-STATE_ROLES, Einstellungen unter
`settings`.

```
openepaperlink.0
  info.connection                    indicator.connected  alle konfigurierten APs erreichbar
  aps.<apKey>                        device   name = AP-Alias
    info.host                        info.ip
    info.alias, info.firmware, info.sha, info.env, info.radioVersion   info.*
    info.online                      indicator.reachable
    info.lastSeen                    date
    info.heap, info.fsFree, info.psFree, info.uptime, info.wifiRssi   value.*
    info.tagCount, info.lowBatteryCount, info.timeoutCount            value
    info.apState, info.runState      value (states-Liste)
    info.sleepWarning                indicator.maintenance   stopsleep 1 oder maxsleep unter 2 (3.9)
    info.fonts                       json   Schriften im Dateisystem mit Größe
    settings.<schlüssel>             level/switch/text, schreibbar   Schlüssel von /save_apcfg (01, 1.4); repo und env nur
                                     lesbar; channel, subghzchannel, ble, discovery und wifipower nicht per State,
                                     nur über den Reiter mit Rückfrage (D9, Funk- bzw. Erkennungswirkung)
    display.*                        eigenes Display des AP (Inhaltsart, Vorschau), falls vorhanden
    cmd.reboot, cmd.discover         button
  tags.<MAC>                         device   name = Alias
    info.mac, info.hwType, info.model, info.width, info.height, info.palette (json),
    info.hasLed, info.hasButton, info.hasNfc, info.firmware
    status.available                 indicator.reachable   Check-in überfällig = false
    status.lastSeen, status.nextCheckin, status.nextUpdate   date
    status.battery                   value.battery (%)      aus Spannung, Kennlinie je Batterietyp
    status.batteryVoltage            value.voltage (V)
    status.lowBat                    indicator.lowbat       unter Schwelle (Vorgabe 2,4 V wie AP-Oberfläche)
    status.rssi, status.lqi, status.temperature   value.rssi / value / value.temperature
    status.pending, status.updateCount, status.wakeupReason   value
    status.linkAp, status.drawingAp  text   AP-Schlüssel
    settings.alias                   text, schreibbar
    settings.contentMode             level (states aus content_cards des AP), schreibbar
    settings.modeConfig              json, schreibbar
    settings.rotate, settings.lut, settings.invert   level/switch, schreibbar
    settings.drawingAp               text (states = APs), schreibbar   Zuständigkeit wechseln
    content.source                   text   "ap" (eingebaute Inhaltsart) oder "layout"
    content.layout, content.params   text / json   Layout bzw. Vorlage und Parameter
    content.trigger                  json   Auslöser (3.9)
    content.page, content.pages      value / json   aktuelle Seite, Seitenfolge
    content.state                    text   waiting | sent | shown | error (Anzeige übersetzt über common.states)
    content.path                     text   json | image
    content.bytes, content.elements, content.renderEstimate   value
    content.sendsToday, content.lastSent, content.lastShown   value / date
    content.expectedAt               date   erwartete Anzeige = nächster Check-in (`nextcheckin`) bei ausstehender Sendung
    content.lastError                text
    cmd.send                         button   jetzt rendern und senden ("Probe senden")
    cmd.refresh, cmd.clear, cmd.reboot, cmd.scan, cmd.deepSleep   button
    cmd.led                          json     Muster (3.11), cmd.ledStop button
    cmd.notice                       json     Hinweisseite (3.13)
    events.button1, events.button2, events.button3   date    letzter Druck
    events.lastButton                value    1-3
    events.buttonCount               value    seit Adapterstart
    preview.url                      text.url  PNG im Datei-Speicher
    preview.png                      text      optional (Vorgabe aus): PNG als data:-URL, siehe E9
    preview.apUrl                    text.url  dekodierte AP-Vorschau
    preview.pixelMatch               indicator   eigenes Bild = AP-Vorschau (nur Bildweg)
  layouts                            meta.user  Layouts, Vorlagen, Bibliothek (Dateien, gehen ins Backup)
  previews                           meta.folder  PNG-Vorschauen (regenerierbar, nicht ins Backup)
```

- **Befehle** sind States mit Rolle `button` (lesen false, schreiben true), der Adapter bestätigt mit `ack=true` nach
  Ausführung. Schreibende Einstellungen nur mit `ack=false`.
- **Vorschau** als PNG per `writeFileAsync` in `openepaperlink.0.previews`, Adresse in `preview.url` (Admin liefert unter
  `/files/openepaperlink.0.previews/<MAC>.png`). Kein Base64 im State (bläht States und Verlauf auf).
- **device-watcher:** `status.available`, `status.lastSeen`, `status.battery` (%), `status.lowBat`, `status.rssi` passen
  zu dessen Auswertung; der Adapter muss dort aber per PR in `lib/adapterArray.js` und `io-package.json` (`native.tableDevices`)
  eingetragen werden (Quelle: Repo `iobroker-community-adapters/ioBroker.device-watcher` 2.15.19, `README.md:144`; Etappe 8).
- **Geister vermeiden:** Etiketten, die kein AP mehr kennt, werden nach einstellbarer Frist (Vorgabe 30 Tage) als
  `status.available=false` markiert und nur auf Knopfdruck entfernt. Die Geister-Liste der Oberfläche zeigt zusätzlich
  AP-Einträge, deren `lastseen` älter als die Frist ist oder fehlt (Fehleinträge); Entfernen mit Rückfrage per `del` an
  den betroffenen AP.

## 3.4 Layoutmodell und Abbildung auf JSON und Bild

Ein Layout ist ein JSON-Dokument, im Repo als JSON-Schema beschrieben:

```
{ "schema": 1, "id": "...", "name": "...", "size": {"w": 296, "h": 128} | "tag",
  "params": [ {"key": "title", "type": "string", "default": "..."}, ... ],
  "elements": [ { "id": "...", "type": "...", "x": .., "y": .., "w": .., "h": ..,
                  "visibleIf": <Bedingung>, "locked": false, ... } ] }
```

Bindungen in Elementen: feste Werte, Parameter `{{param.key}}`, Datenpunkte `{"state": "<id>", "format": ...}`.
Bedingungen (`visibleIf`, Farbe nach Schwellwert): Vergleich eines Datenpunkts oder Parameters mit Wert(en), verknüpft
mit und/oder. Ausgewertet wird **im Adapter vor dem Senden**; JSON kennt keine Bedingungen.

Elementtypen der ersten nutzbaren Version (Entscheidung 4) und ihre Abbildung:

| Element | Eigenschaften | JSON-Weg | Bildweg |
|---|---|---|---|
| `text` | Text mit Platzhaltern, Schrift, Größe, Farbe, Ausrichtung, maximale Breite (kürzen) | `text` mit TTF und `size` | eigener Textsatz nach AP-Regeln |
| `value` | Datenpunkt, Zahlenformat (Stellen, Dezimalzeichen, Faktor), Einheit, Datum/Uhrzeit-Format (auch `lc`/`ts` des States), Farbe nach Schwellwert, Ersatztext bei fehlendem Wert | wie `text` nach Formatierung im Adapter | wie `text` |
| `box` | Füllung, Rand (Farbe, Breite), Eckenradius | `box` bzw. `rbox` | ja |
| `line` | Endpunkte, Breite, gestrichelt | `line`, Breite n als n parallele Linien, Striche als Segmente | ja |
| `circle` / `ellipse` | Mittelpunkt, Radius bzw. Achsen, Füllung, Rand | Kreis: `circle`; Ellipse: Dreiecksfächer | ja |
| `polygon` | Punkte, Füllung | Triangulierung in `triangle`; Umriss als `line` | ja |
| `symbol` | Symbolname (MDI, Weather Icons), Größe, Farbe; Variante "nach Bedingung" (z. B. Trendpfeil) | `text` mit Symbolschrift, wenn sie auf allen beteiligten APs liegt; sonst Formen-Ersatz für Pfeile | ja |
| `trend` | Quelle (boolescher Datenpunkt, Vergleich mit Vorwert oder Verlauf), Darstellung Pfeil/Raute | Dreieck plus Kasten (wie in der Probe) oder Symbol | ja |
| `bar` | Füllstand: Wert, Bereich, Richtung, Rahmen, Farbe nach Schwellwert | `box` plus Rand | ja |
| `chart` | Kurve aus dem Verlauf: Datenpunkt(e), Zeitraum, Aggregation, Achsen min/max oder automatisch, Linienbreite, Stufe/Linie, Gitter | Folge von `line` (je Segment, Breite n = n Linien), Achsentexte als `text` | ja |
| `image` | Bilddatei aus dem ioBroker-Datei-Speicher | **nur Bildweg** (Firmware kann nur JPEG aus dem AP-Flash) | ja, Schwellwert auf Palette ohne Raster, optional Raster nur für Fotos |
| `group` / Kachel | Zusammenfassung mehrerer Elemente, Grundlage der Baukasten-Kacheln | aufgelöst | aufgelöst |

**Regel für den Notweg Bild** (je Element eine Ampel, das Layout als Ganzes geht entweder als JSON oder als Bild):

| Ampel | Bedingung | Folge |
|---|---|---|
| grün | Element ist mit Firmware-Elementen exakt darstellbar: Farben nur aus der Palette des Etiketts, TTF-Schrift auf allen beteiligten APs, Formen wie oben zerlegbar | JSON |
| gelb | darstellbar, aber vom AP verändert: Nicht-Palettenfarbe (AP rastert), VLW-Schrift (Kantenglättung wird gerastert), Text länger als 200 Zeichen | JSON mit Hinweis; Nutzer kann "Bild erzwingen" |
| rot | nicht darstellbar: `image`, freie Drehung von Text, Schrift fehlt auf einem AP, Symbol außerhalb der Basisebene ohne Teilmenge (3.8), Text über 255 Zeichen, Text, der links über den Startpunkt hinausragt (Beschnitt) | **Layout geht als Bild** |

Zusätzlich Grenzen für das ganze Layout (Vorgaben, einstellbar): JSON höchstens **32 kB** (32 768 Bytes), höchstens
**1 200 Elemente**, geschätzte Renderzeit auf dem AP höchstens **4,8 s** (Schätzung 1,5 s Grundlast, 0,4 s je TTF-Text,
0,5 ms je Form). Wird eine Grenze überschritten, geht das Layout als Bild. Herkunft (Messreihe Etappe 3 am 01.12.2026, Test-
Etikett M3 384x168, über den Adapter mit Schreibsperre, zeichnender AP vorübergehend der verbindende AP; Protokoll intern):

| Stufe | JSON | Elemente | kodiert (Formular) | Renderzeit am AP | Ergebnis |
|---|---|---|---|---|---|
| Probe E0 | 6,5 kB | 233 | | 3,4 s | sauber (gemessen E0) |
| S2 | 16 522 B | 600 (2 TTF) | 30 974 B | 2,3 s | sauber |
| S3 | 32 931 B | 1 200 (2 TTF) | 61 783 B | 2,6 s | sauber, **letzte saubere Stufe für Größe und Elemente** |
| S4 | 65 769 B | 2 400 (2 TTF) | 123 421 B | (0,6 s) | **nicht sauber**: Datei am AP verfälscht, `json error IncompleteInput`, leeres Bild übertragen; kein Neustart, keine Speicherwarnung |
| S5 | 796 B | 14 (alle TTF, 16 px) | 1 328 B | 4,8 s | sauber, größte gemessene Renderzeit |

- **gemessen:** 32 kB und 1 200 Elemente gehen sauber (S3); 4,8 s Renderzeit (S5). Die Renderzeit ist zugleich die Sperrzeit
  des AP: Gerendert wird synchron in `loop()`, so lange zeichnet er kein anderes Etikett (Folgerung,
  `AP/src/main.cpp:200`). Die Vorgabe für die Renderzeit ist deshalb der gemessene Wert, nicht die frühere Annahme von 15 s.
- **gefolgert:** Über rund 62 kB kodiertem Formularinhalt liest der AP `/jsonupload` nicht mehr verlässlich ein (S4: Datei
  ab Byte 5 verfälscht und länger als gesendet). Ursache vermutlich das zeichenweise Sammeln des Formulars in
  ESPAsyncWebServer (Version im AP-Abbild nicht festgelegt); die genaue Schwelle zwischen 62 und 123 kB ist nicht gemessen. Die
  Elementzahl selbst begrenzt den Speicher nicht (elementweises Lesen, `AP/src/contentmanager.cpp:2829-2849`), nur die Zeit.
- **Annahme:** Kodiert wird ein JSON-Layout rund 1,9-mal so groß (gemessen S2, S3); Layouts mit viel Text und Sonderzeichen
  können stärker wachsen. Die Schätzung je TTF-Text liegt zwischen den Messungen (0,23 s bei 16 px in S5, rund 0,4 s bei
  großen Schriften in E0) und hängt von der Schriftgröße ab. Die Größenanzeige im Editor zeigt Bytes, Elemente, geschätzte
Renderzeit und beim Bildweg die JPEG-Größe.

Abbildung auf den JSON-Weg im Einzelnen:
- Koordinaten in Pixeln des Etiketts in logischer Lage (Breite x Höhe laut Tagtype); die Drehung macht der AP über das
  Etikett-`rotate`. Kein `rotate`-Element im Template (würde den Puffer umdrehen).
- Text-`y` im Layout ist bei TrueType die Oberkante `hhea.ascent` der Schrift, wie beim AP; der Compiler rechnet nicht um,
  Renderer, Editor und VIS-Import übernehmen dieselbe Regel (D6, Korrektur Etappe 1). Breiten rechnet der Compiler wie der AP
  (Vorschub `floor(advanceWidth * size / unitsPerEm)` je Zeichen, Leerzeichen `size/4`, `hmtx` ohne `numberOfHMetrics`,
  `AP/src/truetype.cpp:462-475`, `:903-960`). VLW-Schriften: ohne Breitenrechnung und Kürzen, `y` wie angegeben.
- Farben: Die JSON-Farben der Firmware sind **feste RGB-Werte, keine Indizes** in die Tagtype-Palette (0 weiß, 1 schwarz,
  2 rot, 3 gelb, ...; `AP/src/contentmanager.cpp:2973-2991`). Der Compiler bildet jede Palettenfarbe über ihren RGB-Wert ab:
  die feste Konstante, wenn sie nach RGB565 genau diese Farbe ergibt, sonst `#rrggbb` mit dem exakten Palettenwert. Beispiel:
  Bei Schwarz/Weiß/Gelb-Etiketten liegt Gelb auf Palettenindex 2, gesendet wird aber `3` bzw. der Gelbwert, nie `2`. Je
  Palettentyp ein Testfall.
- Text: mehrzeiliger Text wird in einzelne `text`-Elemente zerlegt (der AP verschluckt alles nach `\n`), zu breiter Text wird
  mit der AP-gleichen Breitenrechnung gekürzt (sonst bricht der AP zeichenweise um), Texte werden auf gültiges UTF-8 der
  Basisebene gebracht (01, 1.6).
- Ergebnis wird vor dem Senden gegen das zuletzt gesendete JSON verglichen (gleich = nicht senden).

Später, nicht Version 1: Teilbilder als JPEG im AP-Flash und `image`-Element im JSON (spart den ganzen Bildweg, kostet
Flash-Schreibzyklen, Entscheidung E4); AP-Variablen `{name}` für reine Wertänderungen (01, 1.9: nach Neustart
leer, daher nur mit Absicherung).

## 3.5 Bildweg

- **Renderer:** eigener Rasterer in TypeScript, palettenindiziertes Raster, **ohne Kantenglättung**; Glyphen aus TrueType
  über `opentype.js` (MIT, nur Umrisse; Metriken mit dem eigenen AP-gleichen Leser); Formen mit eigenem Scanline-Füller.
  Textsatz bildet das gemessene AP-Verhalten nach (Oberkante `hhea.ascent`, Leerzeichen Größe/4, ganzzahliger Vorschub, kein
  Kerning), damit JSON-Vorschau und Bild gleich sind (Probe E0 mit Pillow: Rest 2,4 % Kantenpixel; Etappe 3 an drei
  AP-Vorschauen aus Etappe 0 und 1: 0 abweichende Pixel). Festgelegt nach Messung: Abtastung an der Pixelecke, Grundlinie
  ungerundet, Umrisspunkte nach dem Skalieren abgeschnitten, quadratische Kurven in 9 Strecken, jede Glyphe auf ihre
  gerundete Box beschnitten. Zur Laufzeit rendert der Adapter mit der Schriftdatei vom zeichnenden AP. Kein Code aus der
  Firmware (Lizenz), nur Nachbau nach Messung.
- **Derselbe Renderer läuft im Editor** (Browser, Canvas `ImageData`) und im Adapter (Node): Vorschau = Ergebnis.
- **Kodierung:** JPEG Baseline, Qualität 100, ohne Farb-Unterabtastung (4:4:4) mit `jpeg-js` (BSD-3-Clause, reines JS;
  geprüft in Etappe 3: Abtastfaktor `0x11` für Y, U und V, Rundlauf exakt). `sharp` entfällt (Etappe 3, freigegeben
  01.12.2026): keine nativen Binärpakete, die Kodierzeit von `jpeg-js` reicht (gemessen rund 19 ms für 296x128). Vorschau-PNG
  mit dem eigenen kleinen Kodierer des Adapters (zlib aus Node), ohne `pngjs`.
- **Regeln, belegt in der Probe:** native Auflösung laut Tagtype, nicht vorgedreht, nur Palettenfarben, `dither=0`,
  `showtimestamp` 0, `mac` vor der Datei im Formular. Fotos (Element `image`) werden auf die Palette gebracht: Schwellwert
  für Grafik, optional Fehlerverteilung nur innerhalb der Bildfläche; Text und Linien werden nie gerastert.
- **Selbsttest:** Nach jeder Bildsendung holt der Adapter die AP-Vorschau, dekodiert sie (zlib, Rohformat, 3/4 bpp, `invert`;
  kein G5, dort `pixelMatch = null` mit Hinweis) und vergleicht pixelweise mit dem eigenen Raster (`preview.pixelMatch`).
  Stand vor der Sendung am zeichnenden AP schon ein Eintrag an, wird nicht gewertet (`null`): Der AP benennt bei "xfer
  complete" den ältesten Eintrag zur Vorschau um (3.9).
  Abweichung = Warnung im Log; zusätzlich wird die WS-Meldung "low on memory" ausgewertet (Rückfall des AP auf 8 oder 1 bpp,
  01, 1.6).
- **Neu senden beim Bildweg:** Weil der AP hochgeladene Bilder nach der Aufbereitung löscht, erkennt der Adapter einen
  Hash-Reset (Etikett-Neustart, `wakeupReason` ab 0xE0), ein `errMsg "Not found: ..."` oder ein `refresh` und sendet das
  Bild selbst erneut (zählt nicht gegen die Tagesgrenze).
- **Andere Paletten:** Gelb (BWRY), 4-Farben und TFT (16 bpp) kommen aus der Tagtype-Palette; die Nächste-Farbe-Regel des AP
  (gewichteter Abstand, Graupixel ohne Buntfarbe) bildet der Adapter nach, damit die Vorschau stimmt.

## 3.6 Editor-Ansatz

**Empfehlung: eigener Editor** im Admin-Reiter (React 19, MUI 9, `@iobroker/gui-components`), weil
- das Layoutmodell JSON zuerst denkt (Ampel, Größenanzeige, Firmware-Grenzen) und kein vorhandener Editor das kann,
- die Vorschau pixelgleich sein soll; das geht nur mit dem gemeinsamen Renderer (3.5),
- Objektbrowser (`DialogSelectID`), Übersetzungen und Theme aus dem ioBroker-Baukasten kommen.

Geprüfte Alternativen: atc1441-Designer (keine Lizenz, kein Quelltext, nur Vorbild), `@schlomo/odl-drawcustom-designer`
(Apache 2.0, einbettbar, aber drawcustom-Modell mit Bild zuerst, Tailwind im Shadow-DOM, 5,8 MB, Vorschau nicht AP-genau).
Aus ihm darf Code mit NOTICE übernommen werden, falls sinnvoll (z. B. Ziehgriffe); geplant ist das nicht.

Bedienung des Editors (Entscheidung 9): Baukasten mit fertigen Kacheln in AP-Optik (1, 2 oder 4 Felder, Kopfzeile, Wert mit
Trend, Füllstand, Kurve), danach freie Ebene: Verschieben, Größe, Einrasten, Ebenenliste, Rückgängig, Tastatur. Elementwahl
mit Objektbrowser, "sichtbar wenn", Ampel je Element plus Größenanzeige, Vorschau mit Live- oder Testwerten, Schriften nur,
wenn sie auf allen APs liegen, die das Etikett zeichnen könnten (bei zwei APs beide). Gebaut wird am PC; der Editor muss am
Handy nicht bedienbar sein.

## 3.7 Admin-Reiter und Einstellungsseite

- **Etikettenliste** als Kacheln: Vorschau, Alias, Raum (ioBroker-Raum der Etikett-Geräte), Batterie, zuletzt gesehen,
  verbindender und zeichnender AP, Status (wartet, angezeigt, Sendungen heute). Filter und Suche. Mobil bedienbar
  (eine Spalte, große Ziele, `xs` bis `xl`).
- **Klick öffnet die Etikett-Einstellungen wie im AP** (01, 1.3): Alias, Inhaltsart mit den Parametern aus
  `content_cards.json` des AP, Rotate, LUT, Invert, Befehle; zusätzlich Inhaltsart **"Layout aus ioBroker"** mit Layout oder
  Vorlage, Parametern, Seiten, Auslöser, Ruhezeit, "Probe senden", Zuständigkeit (zeichnender AP).
- **AP-Einstellungen** je AP wie im AP-Reiter "Konfiguration" (01, 1.4): Der Dialog zeigt und prüft alle Felder als
  Ganzes, gesendet werden nur die geänderten Schlüssel (3.2), dazu immer das Paar `sleeptime1/2`. Grund: Ein mitgesendeter
  Kanal löst je nach Wert einen Kanalwechsel oder eine Suche aus (01, 1.4). Funk- und Erkennungsfelder nur mit eigener
  Rückfrage; Neustart mit Rückfrage. Dazu Schriften und Platz (3.8), in Etappe 2 nur lesend.
- **Befehle im Etikett-Dialog** wie im AP (01, 1.3), dazu `reset` und Löschen (`del`) je mit Rückfrage. "Delete all inactive"
  (`purge`) bietet der Adapter nicht an (löscht ohne Einzelauswahl an allen APs); stattdessen listet er Geister zur Auswahl
  (3.3).
- **Instanzkonfiguration (jsonConfig):** AP-Liste (Host, Schlüssel), "APs suchen" (sendTo, nutzt `apitem`), Verbindungsart
  (WebSocket oder Abfrage, E1), Abfrageintervall, Schutzgrenzen (Mindestabstand, Sendungen je Tag), Batterie-Schwelle,
  Offline-Frist, Telegram-Instanz für Meldungen. Alle Elemente mit `xs` bis `xl`.
- Reiter-Hinweis: Das ioBroker-Repository verlangt für `adminTab` eine Absprache mit dem Core-Team ("Do not use an adminTab
  unless functionality cannot be provided otherwise. Discuss with core team", `ioBroker.repositories/README.md:71`).
  Forum-Beiträge und Issues schreibt der Betreiber selbst (sie erscheinen unter seinem Namen); Etappe 2 liefert dafür einen
  Textentwurf in den internen Unterlagen. Der Betreiber postet ihn nach Abschluss von Etappe 2 mit Bildschirmfotos der
  fertigen Bedienung; die Antwort soll vor Beginn von Etappe 4 vorliegen (festgelegt am 30.11.2026).
- **Rückfallweg, falls der Reiter abgelehnt wird:** dieselbe Oberfläche als eigene Komponente in den Instanzeinstellungen,
  jsonConfig-Element `custom` (ab Admin 7.5 auch als TypeScript-Modul, `bundlerType: "module"`;
  `ioBroker.admin/packages/jsonConfig/README.md:963-990`), geladen per Module Federation mit `mf-manifest.json`
  (`@iobroker/gui-components`, `README.md:823-835`; Beispiel `ioBroker.telegram/src-admin`). Alternativ ein Web Component von
  `@iobroker/web-components` im selben Element (`jsonConfig/README.md:974-979`).
- **Bauregel dafür:** Etikettenliste, Einstellungen und Editor sind eigenständige React-Komponenten ohne Abhängigkeit vom
  Reiter-Rahmen (keine eigene Navigation; Verbindung, Theme und Sprache kommen von außen; Daten nur über `socket.sendTo` und
  States). Der Reiter ist eine dünne Hülle (`src-admin/tab`), die Komponenten liegen in `src-admin/components` und lassen
  sich ohne Umbau als `custom`-Komponente ausliefern. Etappe 2 baut beide Hüllen probeweise.

## 3.8 Schriften und Symbole

- **Auf den APs** (Standard 2.85): neun VLW-Schriften aus Microsoft-Schriften (kantengeglättet, feste Größen) und zwei
  TrueType: Signika-SB (OFL) und Weather Icons (OFL). Der Adapter liest die Liste je AP (`/edit?list=/fonts`) und zeigt
  Unterschiede zwischen den APs.
- **Eigene Schriften auf den AP:** `POST /edit` (Feld `data`, Dateiname = Zielpfad) oder `/littlefs_put`; Platz:
  LittleFS 6,875 MiB, frei laut `sys.littlefsfree`. TrueType wird bevorzugt (scharf, jede Größe). Grenzen des AP-Lesers:
  nur cmap Format 4, also nur Zeichen bis U+FFFF. **Material Design Icons liegen ab U+F0001 und gehen so nicht**: Der
  Adapter erzeugt eine Teilmenge der benutzten Symbole mit Umbelegung in den privaten Bereich U+E000 bis U+F8FF (Etappe 4).
  Regeln für die erzeugte Datei (01, 1.6): cmap Plattform 3, Kodierung 1, Format 4; `numberOfHMetrics = numGlyphs` (keine
  verdichtete `hmtx`); TrueType-Umrisse (`glyf`/`loca`), kein CFF. Der Renderer rechnet Breiten wie der AP.
- **Hochladen nur nach Rückfrage je Upload** (Entscheidung 7): Der Adapter zeigt vorher, was fehlt (Schrift, Größe in
  Bytes, Ziel-APs, freier Platz danach), lädt nach Ja auf **alle** beteiligten APs und prüft danach Größe und
  `/check_file`-MD5 (`AP/src/ota.cpp:73-107`). Kein stilles Hochladen.
- **Hauptschrift Barlow** (E6; OFL 1.1, Version 1.408, Copyright 2017 The Barlow Project Authors, ohne Reserved Font Name,
  `fsType` 0). Gewählt sind zwei Schnitte:

  | Datei | Größe | cmap (3,1) Format 4 | `numberOfHMetrics` = `numGlyphs` | Umrisse | Zeichen |
  |---|---|---|---|---|---|
  | `Barlow-Regular.ttf` | 104 068 Bytes | ja | ja (694) | `glyf` | ASCII, Umlaute, ß, °, €, µ, ², ³, ½ vorhanden |
  | `Barlow-SemiBold.ttf` | 108 348 Bytes | ja | ja (694) | `glyf` | wie Regular |

  Zusammen 212 416 Bytes je AP. Beide Dateien erfüllen die Regeln des AP ohne Umwandlung (geprüft mit fontTools; Bezug
  `google/fonts`, Ordner `ofl/barlow/`). Müsste eine Schrift umgewandelt werden (CFF-Umrisse, verdichtete `hmtx`, fehlende
  cmap (3,1)), ist der Weg: fontTools `otf2ttf` bzw. `cu2qu` für `glyf`-Umrisse, Neuschreiben von `hmtx` mit
  `numberOfHMetrics = numGlyphs`, cmap (3,1) Format 4 aus der Unicode-Zuordnung; optional `pyftsubset` auf Latin plus
  benötigte Zeichen, was Platz und Ladezeit je Textelement spart (Messung in Etappe 4). Upload auf beide APs in Etappe 4
  mit Rückfrage je Upload (Entscheidung 7). Bahnschrift 20/30/70 (VLW, schon auf jedem AP) bleibt im JSON-Weg zusätzlich
  wählbar (Ampel gelb, die Kantenglättung wird gerastert).
- **Mitgeliefert im Repo/npm-Paket** (jeweils mit Lizenztext): Signika (OFL), Barlow Regular und SemiBold (OFL), Carlito
  als Calibri-Ersatz (OFL), DejaVu Sans (Bitstream Vera), Weather Icons (OFL), MDI als Quelle für Teilmengen (Apache 2.0).
  **Nicht mitgeliefert:** Bahnschrift, Calibri, Tahoma, MS Reference Sans, Tw Cen MT, auch nicht als .vlw. Was schon auf dem
  AP liegt, darf der JSON-Weg benutzen; der Bildweg braucht eine TTF auf dem ioBroker-Host und nimmt dann den Ersatz.
- **VLW:** Der Adapter liest und benutzt vorhandene VLW-Schriften (nur JSON-Weg, Ampel gelb wegen Kantenglättung), erzeugt
  aber selbst keine; VLW entsteht im OEPL-Projekt mit einem Processing-Skript aus TrueType (01, 1.10). Für eigene Schriften
  wird TrueType empfohlen.

## 3.9 Auslöser und Batterieschutz (Entscheidung 5)

Je Etikett wählbar:

| Modus | Verhalten |
|---|---|
| bei Änderung | Datenpunkte des Layouts werden abonniert. Nach einer Änderung startet eine **Sammelpause** (Vorgabe 10 s), danach wird gerendert; gesendet wird nur, wenn sich das **Ergebnis** (Firmware-JSON bzw. Raster) geändert hat und der **Mindestabstand** seit der letzten Sendung (Vorgabe = `maxsleep`, 10 min, siehe unten) erreicht ist, sonst nachgeholt. |
| im Takt | fester Takt (Minuten) oder Cron; gesendet nur bei geändertem Ergebnis |
| nur per Befehl | `cmd.send` oder `sendTo('render')` |

**Schlaf des Etiketts und Zeit bis zur Anzeige.** `maxsleep` (Minuten) begrenzt, wie lange der AP ein Etikett ohne
anstehende Änderung schlafen lässt: Beim Check-in ohne Auftrag schickt der AP einen Schlafbefehl über
min(`maxsleep`, Minuten bis `nextupdate`), aber nur, wenn das mehr als 1 Minute ist und kein WS-Client mit `stopsleep` 1
verbunden ist (`AP/src/contentmanager.cpp:74-95`, `AP/src/newproto.cpp:76-87`); auch nach einer Übertragung wird der nächste
Check-in auf `maxsleep` gedeckelt (`AP/src/newproto.cpp:165-166`). Daraus folgt:
- `maxsleep` 0 (Werkseinstellung ist 10, `AP/src/tag_db.cpp:329`): nie ein Schlafbefehl, Grundtakt des Etiketts (gemessen
  60 s; die Oberfläche nennt "shortest (40 sec)", `AP/wwwroot/index.html:364`). Längste Zeit bis zur Anzeige rund 1 min.
  `stopsleep` ist dann ohne Wirkung.
- `maxsleep` 10 mit `stopsleep` 0 (Ziel nach E1): Etiketten mit statischem Inhalt (JSON-Datei, Bild, Datum) schlafen bis
  10 min. Längste Zeit bis zur Anzeige rund **10 min** plus Renderzeit (wenige Sekunden); der AP rendert schon bis 300 s vor
  dem erwarteten Check-in (`AP/src/contentmanager.cpp:68`), die Zeit geht also nur auf den Check-in.

**Mindestabstand (E8):** Vorgabe = `maxsleep` des zeichnenden AP (also 10 min). Kürzer bringt nichts, weil das Etikett
höchstens einmal je Check-in abholt, und kann schaden: Der AP verwirft ältere wartende Bilder nicht (Bedingung mit
Operator-Vorrang-Fehler, `AP/src/newproto.cpp:1005`, Folgerung), zusätzliche Sendungen können also zusätzliche Übertragungen
kosten. Deshalb gilt außerdem eine **Sendesperre**: Solange für ein Etikett `pending` am zeichnenden AP größer 0 ist oder
eine Abholung läuft (siehe unten), sendet der Adapter nicht, sondern merkt sich nur das neueste Ergebnis und sendet es nach
"xfer complete", wenn es sich vom angezeigten unterscheidet.

**Hängende Übertragung (Etappe 3, Entscheidung 1 vom 01.12.2026).** Befund im Quelltext: Für ein Etikett, das über einen
anderen AP funkt, legt der zeichnende AP jede Aufbereitung in seine Warteschlange (`pending` = deren Länge,
`AP/src/newproto.cpp:1017`) und benachrichtigt den verbindenden AP genau einmal per UDP (`:241-256`). Ein "xfer complete"
entfernt dort den **ältesten** Eintrag (`dequeueItem` ohne Version, `:898-927`, `:458`). Geht eine Benachrichtigung verloren,
bleibt ein Rest, der mit jedem weiteren Verlust wächst; die Sendesperre hielte dann jede Sendung zurück. Das `pending` des
verbindenden AP ist eine Kopie aus der Statusmeldung des zeichnenden AP (`AP/src/web.cpp:179-201`, `newproto.cpp:808`) und
taugt nicht als Signal. Regel des Adapters:
- Signal "angekommen": Nach `new image: /current/<MAC>_...` am zeichnenden AP meldet der verbindende AP
  `prepareExternalDataAvail GET .../getdata?mac=<MAC>` (gemessen 0,15 bis 0,2 s später; kommt die Abholmeldung bis 5 s vor
  "new image" an, zählt sie trotzdem). Bis "xfer complete" gilt die Abholung als laufend, höchstens bis zum nächsten Check-in
  plus Toleranz; danach wird sie wie eine verlorene Benachrichtigung behandelt.
- **Hängend** ist ein Etikett, wenn am zeichnenden AP `pending` größer 0 ist, seit der letzten Aufbereitung (ersatzweise der
  ersten Beobachtung) weder Abholung noch "xfer complete" kam und danach ein Check-in (`lastseen`, an beiden APs gleich; nicht
  das veraltete `nextcheckin` des zeichnenden AP) plus **60 s Toleranz** verstrich. Nach einer WebSocket-Neuverbindung beginnt
  die Beobachtung neu.
- **Neu-Auslösen** an den zeichnenden AP: `tag_cmd clear` (leert die Warteschlange, wirkt nur lokal, `AP/src/web.cpp:414-420`),
  danach das zurückgehaltene neueste Ergebnis, beim eigenen Bild das letzte JPEG, sonst `tag_cmd refresh` (Hash 0 erzwingt eine
  neue Benachrichtigung, `newproto.cpp:650-658`). Meldet der AP danach "new image is the same", folgt bei JSON ein `refresh`.
  Scheitert `clear`, folgt nichts (POST nicht wiederholen, 3.2).
- **Obergrenze:** höchstens ein Neu-Auslösen je Check-in, höchstens 3 je Etikett und Tag, danach `content.state` `error` mit
  Grund; die Sperre bleibt bis zum nächsten Tag.
- **Ausnahmen:** ein AP allein, Tiefschlaf, offline, AP nicht in RUN, Ruhezeit `sleeptime1/2` des AP, weniger als 31 000 Bytes
  frei, Bild-Inhaltsarten bei `content.source = ap` (3.2), Option `retriggerStuckPending` aus.
- **Verlorene Rückmeldung** (gemessen am 01.12.2026 07:19:48: "xfer complete" nur am verbindenden AP, der zeichnende AP behielt
  `pending` 1): Meldet der verbindende AP "xfer complete" und hält der zeichnende AP danach über die Toleranz hinaus noch einen
  Eintrag, ist das Etikett aktuell; der Adapter schickt dann nur `tag_cmd clear` an den zeichnenden AP (keine neue Übertragung).
  Zählt wie ein Neu-Auslösen gegen die Obergrenze.
- Das Neu-Auslösen zählt nicht gegen die Tagesgrenze; jede Anfrage steht im Log (`Command attempt`, `Upload attempt`).

**Anzeige der Wartezeit:** Bei "wartet" und nach "Probe senden" zeigen Reiter und `content.expectedAt` die erwartete
Anzeigezeit aus `nextcheckin` des Etiketts ("erscheint gegen 14:32"), damit eine lange Wartezeit nicht wie ein Hänger
aussieht. Überschreitet die Wartezeit `nextcheckin` plus 2 min, wird der Status `error` mit Grund (Etikett offline,
Timeout).

Für alle Modi: **Ruhezeit** je Etikett (z. B. 23 bis 6 Uhr, nachholen danach), **Tagesgrenze** (Vorgabe 48 Sendungen,
danach nur noch per Befehl, Warnung), Zähler `content.sendsToday`. Der AP verwirft byte-gleiche Bilder zusätzlich selbst
(01, 1.6). LUT bleibt "auto" (Teil-Update, voll beim ersten Update nach 03:00 UTC), wählbar je Etikett. Die AP-Einstellung
`sleeptime1/2` sperrt das Rendern auf dem AP zusätzlich zur Ruhezeit des Adapters; der Adapter sendet in dieser Zeit nicht und
zeigt den Grund an (01, 1.4). Zeitwerte im Layout (z. B. "Stand")
erzeugen keine Sendung, solange sich nur die Uhrzeit ändert, außer der Nutzer wählt das ausdrücklich.

## 3.10 Kurven aus dem Verlauf

`chart` liest per `sendTo('<history-Instanz>', 'getHistory', {id, options: {start, end, aggregate, count}})` aus
`influxdb.0`, `history.x` oder `sql.x` (Instanz wählbar, Vorgabe die Standard-History des Systems). Aggregation (Mittel,
Min/Max, Letzter) auf höchstens so viele Punkte wie Pixel der Kurvenbreite. Neuzeichnen im Takt der Aggregation, nicht bei
jedem Rohwert. JSON-Weg mit `line`-Folgen (gemessen: 226 Linien in 6,5 kB), bei Überschreitung der Grenzen Bildweg.

## 3.11 LED-Benachrichtigung

`cmd.led` nimmt `{color: "#rrggbb" | [3 Farben], count, speed, pause, repeats}` (ein Helligkeitsfeld gibt es in der Struktur
nicht) und baut das 12-Byte-Muster für
`/led_flash` (01, 1.9). Weil die Einheiten nicht belegt sind, misst Etappe 6 sie am Test-Etikett und legt Vorgaben fest.
`cmd.ledStop` sendet Muster mit Modus 0. Nur bei Etiketten mit `led`.

## 3.12 Tasten-Ereignisse

Quelle ist WS `tags` (jeder Check-in), Feld `wakeupReason` 4/5/6. Der Adapter schreibt `events.buttonN` (Zeitstempel),
`events.lastButton`, `events.buttonCount`. Gezählt wird ein Ereignis nur, wenn sich das Paar (MAC, `lastseen`) geändert hat und
`wakeupReason` 4 bis 6 ist: Der Wert bleibt bis zum nächsten Neuzeichnen stehen und kommt mit jeder weiteren `tags`-Meldung
wieder, und beide APs melden dasselbe `lastseen` (01, 1.9). Ein Zeitfenster allein würde doppelt zählen.
Optional: Taste blättert die Seiten (3.13). Inhaltsart 26 des AP wird nicht benötigt.

## 3.13 Seiten, Hinweisseite, Vorlagen

- **Mehrere Seiten** je Etikett: Liste von Layouts mit Wechsel nach Zeitplan (Dauer je Seite oder Uhrzeiten) oder per Taste
  (Taste 1 vor, Taste 2 zurück, einstellbar). Jeder Wechsel ist eine Sendung und zählt für Mindestabstand und Tagesgrenze.
- **Hinweisseite:** per `cmd.notice` oder `sendTo('notice')` mit Layout oder Text, Ablaufzeit, optional LED; nach Ablauf
  zurück zur aktuellen Seite. Höchstens eine Hinweisseite gleichzeitig je Etikett, neuere ersetzt ältere.
- **Vorlagen mit Parametern:** Ein Layout erklärt Parameter (Text, Zahl, Datenpunkt, Farbe, Symbol); ein Etikett speichert nur
  Vorlage plus Werte. Beispiel: vier gleich aufgebaute Ansichten werden eine Vorlage mit Parametern Name, Datenpunkte und
  Symbol. Mitgelieferte Bibliothek (Datum, Wert mit Trend, 2/4 Felder, Füllstand, Kurve, Hinweis).
  Export/Import als JSON-Datei (Datenpunkt-Bindungen als Parameter, damit Vorlagen ohne private Pfade teilbar sind).

## 3.14 Überwachung

Je Etikett `status.lowBat`, `status.available` (Check-in mehr als `nextcheckin` + Frist überfällig), je AP `info.online`.
Sammelwerte `info.connection` und Zähler. Optional Telegram über eine wählbare `telegram`-Instanz bei Wechsel nach
offline/schwach (mit Ruhe gegen Flattern). Kompatibel mit `device-watcher` nach Eintrag dort.

## 3.15 Skript-Schnittstelle

`sendTo('openepaperlink.0', <befehl>, <daten>)`, Antwort immer, wenn `obj.callback` gesetzt ist, auch bei Fehlern
(`{ok, error, ...}`). Voraussetzung in `io-package.json`: `common.messagebox: true` bzw. `common.supportedMessages.custom: true`,
dazu `supportedMessages.help`.

| Befehl | Daten | Wirkung |
|---|---|---|
| `render` | `{mac, layout?, params?, force?}` | rendern und senden (Auslöser "Befehl") |
| `preview` | `{mac \| size, layout, params}` | nur rendern, PNG und Ampel zurück |
| `setLayout` | `{mac, layout, params, trigger}` | Zuweisung ändern |
| `notice` | `{mac, text \| layout, params, seconds, led?}` | Hinweisseite |
| `led` | `{mac, pattern \| color, count, ...}` | LED |
| `tagCmd` | `{mac, cmd}` | refresh, clear, reboot, scan, deepsleep |
| `setTagConfig` | `{mac, alias?, contentMode?, modeConfig?, rotate?, lut?, invert?, drawingAp?}` | Einstellungen |
| `getTags`, `getAps`, `getLayouts` | - | Listen für Skripte und den Reiter |
| `discover` | - | AP-Suche |
| `help` | - | Befehlsliste (`supportedMessages.help`) |

Blockly (`common.blockly: true`, `admin/blockly.js`, Quelle in `src-blockly/`, Kategorie sendTo): "Etikett senden", "Hinweis zeigen", "LED
blinken", "Etikett-Befehl", "Layout zuweisen". Erzeugter Code ruft `sendTo` auf.

## 3.16 Umzug und Ablösung des Altbestands (Entscheidung 8)

1. **Import:** Ein Importer liest VIS-1-Ansichten (`vis-views.json` eines Projekts) und übersetzt die vorkommenden
   Widgets: `tplHtml` (Text, Hintergrund), `tplValueString`, `tplValueFloat` (Wert mit Format), `tplValueTimestamp`
   (Datum), `tplImage` (Bild, mit `visibility-oid` als "sichtbar wenn"), `tplShapes` (Form, Drehung). Position, Größe,
   Schriftgröße, Farbe, Ausrichtung, Sichtbarkeitsbedingungen werden übernommen; Unbekanntes wird als Hinweis im Layout
   markiert. Ergebnis ist ein **Startlayout**, das im Editor nachbearbeitet wird.
2. Alle bestehenden Ansichten (Liste intern) werden importiert, gleiche Ansichten zu Vorlagen zusammengefasst und den
   Etiketten zugewiesen; zunächst Auslöser "nur per Befehl", Vergleich am Etikett.
3. **Ablösung nach ausdrücklicher Zustimmung des Betreibers:** Screenshot-Skripte, WebSocket-Skript und Datenpunkte des Altbestands werden gesichert
   (Export der Skripte und Objekte), dann deaktiviert; der Adapter übernimmt die Auslöser. Nach einer Probezeit (Vorschlag
   14 Tage) werden sie gelöscht. Etiketten ohne zeichnenden AP bekommen einen (E5). Fehleinträge auf den APs und Geister in
   den alten Datenpunkten werden aufgelistet und nur nach Ja entfernt.

## 3.17 Repo-Struktur, Tests, Vorgaben

```
ioBroker.openepaperlink/
  src/                  Adapter (TypeScript): main.ts, lib/ap/, lib/tags/, lib/layout/, lib/render/, lib/trigger/
  src-admin/            Admin-Reiter (Vite, React 19, MUI 9, @iobroker/gui-components), Build nach admin/tab.html
  src-blockly/          Blockly-Quelle, Build nach admin/blockly.js (gebaut im Repo)
  packages/render/      gemeinsamer Renderer und Layout-Compiler (Node und Browser; Kern ohne Node-Bausteine,
                        Node-Teile unter src/node/); wird nicht eigens veröffentlicht, sondern in build/main.js
                        gebündelt (.buildconfig.json: esbuild-Bündel, npm-Pakete extern)
  admin/                jsonConfig.json, i18n/<lang>.json (mindestens en, de), Icons
  fonts/                mitgelieferte freie Schriften mit LICENSE-Dateien
  lib/library/          mitgelieferte Vorlagen
  test/                 Unit (Compiler, Renderer, Dekoder), Integration (@iobroker/testing), Mock-AP
  docs/spec/            diese Spec (Deutsch); docs/de/README.md (deutsche Anleitung)
  README.md             Englisch, mit Changelog und License
  io-package.json, package.json, .releaseconfig.json, .github/workflows/test-and-release.yml
```

- Gerüst mit `@iobroker/create-adapter` 3.1.5 (npm, 04.05.2026; TypeScript, jsonConfig, ohne Reiter), danach Versionen auf
  den Stand des Adapter-Checkers heben (repochecker 5.24.4: `lib/M0000_PackageJson.js:23-25`, `lib/M1000_IOPackageJson.js:33-37`,
  `lib/config.js:431-449`): Node >= 22, js-controller >= 6.0.11, admin >= 7.6.17, `testing-action-check@v2`, Matrix 22/24/26 auf
  Ubuntu, Windows, macOS, Deploy mit Node 24 und Trusted Publishing. Reiter nach dem Muster von `ioBroker.devices`.
  Freigegebene Abweichung bis Etappe 8 (30.11.2026): Solange das Repo privat ist, laufen die Actions nur auf `ubuntu-latest`
  mit Node 22 (private Repos verbrauchen Freiminuten, Windows zählt doppelt, macOS zehnfach). Die volle Matrix 22/24/26 auf
  Ubuntu, Windows und macOS kommt in Etappe 8 vor dem Checker-Lauf, ebenso Dependabot.
- `io-package.json`: `common.messagebox`/`supportedMessages`, `common.blockly`, `adminTab`, `adminUI.config: "json"`,
  `instanceObjects` mit `info.connection`.
- **Mock-AP** für Tests: kleiner HTTP- und WS-Server, der die Endpunkte aus 01 mit aufgezeichneten Antworten nachbildet
  (aufgezeichnet aus der Testumgebung, MACs und IPs ersetzt). Renderer-Tests gegen Referenzbilder; Dekoder-Tests gegen
  `.raw`-Dateien mit Sollbild.
- `@iobroker/dev-server` lokal im Projektordner, große Node-Läufe mit Speicherdeckel; das Produktivsystem bleibt lesend,
  geschrieben wird nur an das Test-Etikett.
- Übersetzungen mit `npm run translate` (`@iobroker/adapter-dev`), Oberfläche mindestens de/en.
- Release mit `@alcalzone/release-script` (Plugins iobroker, license, manual-review).
- Keine Code-Kommentare außer JSDoc an öffentlichen Funktionen; keine Geviertstriche.

**Installation auf einem Produktivsystem, solange das Repo privat ist** (Etappe 7):
- Paket bauen und packen (`npm run build`, `npm pack`), ergibt `iobroker.openepaperlink-<version>.tgz`. Die Datei per
  vorhandenem SSH-Zugang in das ioBroker-Verzeichnis des Hosts kopieren (keine Zugangsdaten in Repo, Prompt oder Log).
- Installieren mit der ioBroker-CLI: `iobroker url ./iobroker.openepaperlink-<version>.tgz openepaperlink` im
  ioBroker-Verzeichnis. Die CLI reicht lokale Pfade (beginnend mit `.`) und Tarballs an `npm install` weiter, lädt danach
  die Admin-Dateien hoch und aktualisiert die Adapter-Objekte (js-controller
  `packages/cli/src/lib/setup/setupInstall.ts:1878-2010`, Befehl `url <url> [<name>]` in `packages/cli/src/lib/setup.ts:165`,
  Stand Commit bb6208f vom 30.11.2026; der Aufruf mit absolutem Pfad ist nicht geprüft). Danach Instanz anlegen:
  `iobroker add openepaperlink` (`setup.ts:143`) oder im Admin.
- **Nicht** über eine GitHub-URL des privaten Repos installieren: Dafür müsste ein Token in der URL stehen, das in
  Shell-Verlauf und Logs landet.
- Update: neues Paket genauso mit `iobroker url`, danach Neustart der Instanz.
- **Rückweg:** Instanz entfernen mit `iobroker del openepaperlink.0` (`setup.ts:175`), Adapter samt allen Instanzen mit
  `iobroker del openepaperlink` (`setup.ts:169`); vorher Datensicherung des ioBroker-Systems. Der Altbestand (Skripte,
  Datenpunkte) bleibt bis zur Ablösung in Etappe 7 unverändert und ist daher sofort wieder die einzige Lösung; nach der
  Ablösung kommt er aus der Sicherung zurück (3.16).

## 3.18 Weg ins ioBroker-Repository

1. Repo privat bis die erste Version beim Nutzer läuft, dann öffentlich (Entscheidung 11).
2. Adapter-Checker ohne Fehler, npm-Veröffentlichung, `bluefox` als npm-Owner, GitHub-Topics, README englisch mit
   Changelog und Link auf die OEPL-Projektseite.
3. Forum-Thread (Vorstellung, Absprache adminTab), PR `npm run addToLatest` an `ioBroker.repositories`, Objekt-Dump
   anhängen; Review laut Ansage ein bis zwei Wochen (`ioBroker.repositories/lib/newAtLatestPrInfo.js`).
4. Nach Testphase in latest (ein bis zwei Wochen ohne ernste Fehler, Forum-Testthread) PR für stable.
5. PR an `device-watcher` für den Eintrag `openepaperlink`.

## 3.19 Entscheidungen (entschieden am 30.11.2026)

| Nr. | Frage | Entscheidung |
|---|---|---|
| E1 | Batterie und Verbindung | Batterie schonen: `stopsleep` 0 und `maxsleep` 10 an allen APs (`maxsleep` 0 hätte `stopsleep` wirkungslos gemacht, 3.9); Anzeige nach bis zu rund 10 min angenommen. WebSocket bleibt dauerhaft verbunden. Geschrieben wird in Etappe 1 über die AP-Einstellungen des Adapters nach Zustimmung; ein AP mit `stopsleep` 1 oder `maxsleep` unter 2 löst nur einen Hinweis aus (3.2) |
| E2 | Lizenz des Adapters | MIT, keine fremden Code-Teile; Schriften behalten ihre Lizenzen (3.8) |
| E3 | Editor | eigener Editor mit gemeinsamem Renderer (3.6) |
| E4 | Hybrid im Layout | Version 1 schickt das ganze Layout als JSON oder als Bild; Teilbilder im AP-Flash frühestens nach Messung der Flash-Last |
| E5 | Etiketten ohne zeichnenden AP | der verbindende AP zeichnet |
| E6 | Hauptschrift | Barlow Regular und SemiBold (3.8), Upload auf beide APs in Etappe 4 mit Rückfrage je Upload; Bahnschrift-VLW zusätzlich im JSON-Weg |
| E7 | Probezeit Altbestand | 14 Tage, gelöscht wird erst nach einer zweiten Zustimmung (3.16) |
| E8 | Tagesgrenze und Mindestabstand | 48 Sendungen je Tag; Mindestabstand = `maxsleep` des zeichnenden AP (10 min), dazu Sendesperre bei `pending` (3.9) |
| E9 | Vorschau als Datenpunkt (Anforderung 6) | PNG als Datei plus `preview.url`; `preview.png` als data:-URL optional, ab Werk aus |
