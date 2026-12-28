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
 |      |             |  jsonupload, imgupload, littlefs_put (Schr.) |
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
 | Instanzeinstellungen       |            | AP 1 ... AP n        |
 | (jsonConfig, Elemente      |            | (UDP-Sync unterein-  |
 |  `custom`, React 19):      |            |  ander, Firmware)    |
 | Etiketten, APs, Geister,   |            +----------------------+
 | Editor (Renderer im Browser)|
 +----------------------------+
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
  (`indicator.maintenance`) und zeigt einen Hinweis in den Instanzeinstellungen. Er stellt nicht still zurück:
  AP-Einstellungen schreibt er nur nach Zustimmung in der Oberfläche bzw. auf ausdrücklichen Schreibbefehl (State mit `ack=false`), in einem Aufruf je AP mit genau
  den geänderten Schlüsseln (Sammelfenster 1 s) und Rücklesen.
- **TagRegistry:** führt je Etikett den Datensatz jedes APs zusammen: Messwerte vom verbindenden AP, Einstellungen vom
  zeichnenden AP, `drawingAp` = AP mit Inhaltsart nicht 0 und nicht 12, sonst leer ("keiner zeichnet"); melden mehrere APs
  eine solche Inhaltsart (die UDP-Meldung "takes control" ging verloren, gemessen 01.12.2026), gilt der verbindende AP,
  weil nur er dem Etikett ohne Benachrichtigung liefert, mit Warnung im Log (Klarstellung Etappe 4); ohne zeichnenden AP
  Einstellungen vom verbindenden AP, der Alias dann vom ersten AP mit einem nicht leeren Wert (D11, im Bestand haben sieben
  Etiketten ihren Alias nur am AP mit Inhaltsart 12). Das eigene Display eines AP (Typ 0xE0, am eigenen AP Inhaltsart 21) ist
  kein Etikett: Entscheidung je MAC über alle APs (am anderen AP steht es mit Inhaltsart 12 und echtem RSSI), geführt unter
  `aps.<apKey>.display` des AP mit Inhaltsart 21, ohne Batterie-, Offline- und device-watcher-Datenpunkte.
- **Schreibregel:** Einstellungen (`/save_cfg`) und Inhalte (`/jsonupload`, `/imgupload`) gehen **nur an den zeichnenden AP**;
  gibt es keinen, an den verbindenden AP (E5), der damit zeichnend wird. Grund: Ein Schreiben an einen AP mit Inhaltsart 12
  wird nicht verteilt, ein Inhalt an einen anderen AP verschiebt stillschweigend die Zuständigkeit (01, 1.3). Ein Wechsel des
  zeichnenden AP ist ein eigener, ausdrücklicher Vorgang (`settings.drawingAp`).
- **Vorschlag des zeichnenden AP** (Entscheidung Betreiber 01.12.2026, gebaut in Etappe 7): Die Oberfläche schlägt den
  verbindenden AP als zeichnenden vor. Dann braucht die Übertragung keine UDP-Benachrichtigung zwischen den APs (Etappe 3:
  drei von vier Benachrichtigungen gingen verloren, das Etikett zeigte den neuen Inhalt nicht). Ändert sich der Funkweg
  (anderer verbindender AP), zeigt die Oberfläche einen Hinweis; gewechselt wird nur auf Klick (`settings.drawingAp`).
  Die Schreibregel bleibt unverändert, mit einer Ausnahme (Etappe 7): Wählt der Nutzer im Zuweisen-Dialog den Wechsel
  (Schalter, nie von selbst), steht der verbindende AP in `settings.drawingApWanted`; die nächste Layout-Sendung geht dann
  direkt an ihn, ohne vorheriges `save_cfg` mit der alten Inhaltsart, und er übernimmt per "takes control". Der Wunsch
  gilt nur für den verbindenden AP und nur, solange dieser schreibbar ist (sonst geht die Sendung wie bisher an den
  zeichnenden AP); danach liest der Adapter alle APs zurück und leert den Wunsch, ebenso nach einem ausdrücklichen Wechsel
  über `settings.drawingAp`. Neu-Auslösen hängender Übertragungen geht immer an den zeichnenden AP.
- **Konfliktregel:** Ändert jemand an der AP-Oberfläche die Inhaltsart eines Etiketts mit `content.source = layout` auf etwas
  anderes als 19 bzw. 24, übernimmt der Adapter das: `content.source = ap`, keine weiteren Sendungen, Hinweis im Log und in
  der Oberfläche. Zurück zu "Layout" nur durch den Nutzer. Ausgewertet wird nur die Inhaltsart am zeichnenden AP (12 an einem anderen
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
    info.radioRead                   date     letztes gültiges Lesen der Funkversion (3.14.1)
    info.online                      indicator.reachable
    info.lastSeen                    date
    info.heap, info.fsFree, info.psFree, info.uptime, info.wifiRssi   value.*
    info.tagCount, info.lowBatteryCount, info.timeoutCount            value
    info.apState, info.runState      value (states-Liste)
    info.sleepWarning                indicator.maintenance   stopsleep 1 oder maxsleep unter 2 (3.9)
    info.fonts                       json   Schriften im Dateisystem mit Größe
    settings.<schlüssel>             level/switch/text, schreibbar   Schlüssel von /save_apcfg (01, 1.4); repo und env nur
                                     lesbar; channel, subghzchannel, ble, discovery und wifipower nicht per State,
                                     nur über die Oberfläche mit Rückfrage (D9, Funk- bzw. Erkennungswirkung)
    display.*                        eigenes Display des AP (Inhaltsart, Vorschau), falls vorhanden
    cmd.reboot, cmd.discover         button
    health.bootTime                  date     Startzeit des AP (Uhr des Adapters minus uptime, 3.14.3)
    health.lastRestart               date     letzter erkannter Neustart
    health.restartReason             text     nightly | user | update | ble | power | external | crash | watchdog |
                                              brownout | unknown
    health.restartText               text     Zeilen des AP-Logs zum Neustart (ohne Backtrace), sonst resetreason
    health.logMark                   text     zuletzt verarbeitete Startzeile des AP-Logs (intern)
    health.crashed                   indicator.maintenance   der laufende Start folgt auf einen Absturz
    health.lastCrash, health.lastCrashText, health.crashCount   date / text / value
    health.radioDown                 indicator.maintenance   Funkmodul länger als 10 min nicht online
    health.lastCheckin               date     letzte lokale Meldung eines beobachteten Etiketts (3.14.2)
    health.watchedTags               value    beobachtete Etiketten
    health.noCheckin                 indicator.alarm   alle beobachteten Etiketten überfällig
    update.firmware                  text     neueste passende Release, leer = keine bekannt oder Schalter aus (3.14.4)
    update.firmwareAvailable         indicator   neuer als info.firmware
    update.radioVersion, update.radioAvailable   value / indicator   Funkmodul-Version der Release
    update.url                       url      Seite der Release (nur Anzeige)
    update.checked                   date     letzter Abruf (auch ohne Ergebnis, Takt 24 h)
  tags.<MAC>                         device   name = Alias
    info.mac, info.hwType, info.model, info.width, info.height, info.palette (json),
    info.hasLed, info.hasButton, info.hasNfc, info.firmware
    info.firmwareLatest, info.firmwareUpdate   value / indicator   angebotene Etikett-Firmware (3.14.4)
    status.available                 indicator.reachable   Check-in überfällig = false
    status.lastSeen, status.nextCheckin, status.nextUpdate   date
    status.noCheckin                 indicator.alarm   lange nach dem erwarteten Check-in keine Meldung (3.14.7)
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
    settings.drawingApWanted         text (states = APs), schreibbar   gewünschter zeichnender AP, wirkt mit der
                                     nächsten Sendung (Etappe 7), danach leer
    status.suggestedDrawingAp        text   verbindender AP, wenn er bei `content.source = layout` nicht zeichnet
                                     (Funkweg geändert, nur Hinweis)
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
    content.warning                  text     Hinweise ohne gescheiterte Sendung (Quelle "layout"), Teile mit "; ":
                                              "layoutMissing: <id>", "missing: <id>, ..." (Datenpunkt ohne Objekt),
                                              "noValue: <id>, ..." (ohne Wert); leer ohne Hinweis. Warnung im Log
                                              je Etikett und Datenpunkt einmal je Adapterlauf
    cmd.send                         button   jetzt rendern und senden, auch ohne Änderung des Inhalts; ohne Änderung
                                              zählt die Sendung gegen das Tageslimit und entfällt darüber (Info einmal
                                              je Tag); mit Änderung sendet der Befehl auch über dem Limit (Warnung einmal
                                              je Etikett und Tag); ohne Änderung folgt nach dem Upload (JSON-Weg,
                                              seit 0.8.0 auch Bildweg mit `/current/<MAC>.raw`, Prüfung nur über die
                                              Kopfzeilen) `tag_cmd refresh` an denselben AP (die Firmware verwirft ein
                                              gleiches Bild, ohne Transfer). Beim Bildweg zeichnet der AP mit
                                              verbundenem WebSocket und `stopsleep` 1 sofort und verbraucht dabei den
                                              Upload; ohne `.raw` meldete er beim Neuzeichnen "Not found".
                                              Hat der AP vor diesem `refresh` gezeichnet und meldet "same image" zu
                                              einem "Updating" nach Sendebeginn, folgt nach 5 s ein zweites `refresh`,
                                              wenn bis dahin kein neues "Updating" kam (das Ende von `drawNew` kann
                                              das erste aufheben). "same image" ohne MAC gehört zum letzten
                                              "Updating" des AP; ab Firmware 3.01 zählt es nur, wenn die nächste
                                              Tag-Meldung desselben AP (binnen 2 s) dieses Etikett nennt. Meldet der zeichnende AP
                                              später "same image" (auch bei geändertem Inhalt, der gleich gezeichnet
                                              wird), folgt nach einem Befehl mit `force` nach 5 s `refresh` (Bildweg nur mit
                                              `/current/<MAC>.raw` am AP), sonst gilt der Inhalt als `shown`; weicht
                                              der Hash des zeichnenden AP vom Link-AP ab, nie `shown`
    cmd.refresh, cmd.clear, cmd.reboot, cmd.scan, cmd.deepSleep   button
    cmd.led                          json     Muster (3.11), cmd.ledStop button; nur Etiketten mit LED
    cmd.notice                       json     Hinweisseite (3.13)
    events.button1 bis events.button10   date   letzter Druck; 1 und 2 bei Etiketten mit Taste, weitere beim ersten Druck
    events.lastButton                value    1 bis 10
    events.buttonCount               value    Zähler über alle Tasten, bleibt über Neustarts
    events.acknowledged              date     letzte Quittierung, schreibbar
    events.nfc                       date     Handy ans Etikett gehalten
    events.imageDue                  indicator   Bild nach einem Druck steht noch aus
    events.lastError                 text     letzter Fehler einer Aktion
    settings.buttons, settings.led   json     Aktionen je Taste (3.12), LED-Regel (3.11), schreibbar
    status.ledActive, status.ledMinutesToday   indicator / value
    content.sendsTodayPress          value    Bilder nach einem Druck über der Tagesgrenze
    preview.url                      text.url  PNG im Datei-Speicher
    preview.png                      text      optional (Vorgabe aus): PNG als data:-URL, siehe E9
    preview.apUrl                    text.url  dekodierte AP-Vorschau (leer, wenn die letzte Vorschau scheiterte)
    preview.apError                  text      Grund, warum die AP-Vorschau fehlt (leer bei Erfolg)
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
mit und/oder. Ausgewertet wird **im Adapter vor dem Senden**; JSON kennt keine Bedingungen. Farbe nach Schwellwert gibt es
an jeder Farbe eines Elements (`colorIf`: Eigenschaft, Bedingung, Farbe; die erste passende Regel gilt), bei `value` und
`bar` zusätzlich über den eigenen Wert (`thresholds`). Weitere Felder des Layouts (Etappe 4): `preferJson` (siehe Regel
für kleine Texte), `testValues` (Testwerte der Editor-Vorschau, vom Compiler nicht benutzt; Schlüssel sind Datenpunkt-IDs,
`param.<key>` als Parameterwert und `{{param.<key>}}` als Beispielwert eines Datenpunkt-Parameters. Bei Typ `state` gilt
`param.<key>` nur als vollständige ID, ein Messwert dort zählt als Beispielwert, und im Modus "Testwerte" gilt der
Beispielwert auch für den Datenpunkt der Vorgabe), `version` (Zähler beim
Speichern gegen gleichzeitiges Überschreiben).

Elementtypen der ersten nutzbaren Version (Entscheidung 4) und ihre Abbildung:

| Element | Eigenschaften | JSON-Weg | Bildweg |
|---|---|---|---|
| `text` | Text mit Platzhaltern (`{{param.key}}`, seit Etappe 7 auch `{{state:id}}` für den Wert eines Datenpunkts), Schrift, Größe, Farbe, Ausrichtung, maximale Breite (kürzen), Umbruch an Wortgrenzen (`wrap`, Etappe 7) | `text` mit TTF und `size`; Pixelschrift als VLW-Datei je Größe (3.8) | eigener Textsatz nach AP-Regeln |
| `value` | Datenpunkt, Zahlenformat (Stellen, Dezimalzeichen, Faktor), Einheit, Datum/Uhrzeit-Format (auch `lc`/`ts` des States), Farbe nach Schwellwert, Ersatztext bei fehlendem Wert | wie `text` nach Formatierung im Adapter | wie `text` |
| `box` | Füllung, Rand (Farbe, Breite), Eckenradius | `box` bzw. `rbox` | ja |
| `line` | Endpunkte, Breite, gestrichelt | `line`, Breite n als n parallele Linien, Striche als Segmente | ja |
| `circle` / `ellipse` | Mittelpunkt, Radius bzw. Achsen, Füllung, Rand | Kreis: `circle`; Ellipse: Dreiecksfächer | ja |
| `polygon` | Punkte, Füllung | Triangulierung in `triangle`; Umriss als `line` | ja |
| `symbol` | Symbolschrift (MDI-Teilmenge, Weather Icons), Name und Codepunkt, Größe, Farbe; Variante "nach Bedingung" (z. B. Trendpfeil) | `text` mit Symbolschrift, wenn sie auf allen beteiligten APs liegt; sonst Formen-Ersatz für Pfeile, andere Symbole rot | ja |
| `trend` | Quelle boolescher Datenpunkt oder Vergleich mit Vorwert (Toleranz); Vorwert nur im Speicher des Adapters, nach einem Neustart "gleich"; Quelle Verlauf mit `chart` in Etappe 5; Darstellung Pfeil oder Raute mit Pfeil | Dreiecke plus Kasten (wie in der Probe) | ja |
| `bar` | Füllstand: Wert, Bereich min/max, Richtung (rechts, links, oben, unten), Hintergrund, Rahmen, Farbe nach Schwellwert | `box` plus Rand | ja |
| `chart` | Kurve aus dem Verlauf: Datenpunkt(e), Zeitraum, Aggregation, Achsen min/max oder automatisch, Linienbreite, Stufe/Linie, Gitter | Folge von `line` (je Segment, Breite n = n Linien), Achsentexte als `text` | ja |
| `image` | Bilddatei aus dem ioBroker-Datei-Speicher (PNG grau, RGB, Palette, mit Transparenz; JPEG) | **nur Bildweg** (Firmware kann nur JPEG aus dem AP-Flash) | ja, Schwellwert auf Palette ohne Raster, optional Raster nur für Fotos; durchsichtige Pixel bleiben ungemalt (Etappe 7) |
| `image` mit `qr` (0.10.0) | QR-Code: `kind` `text` (`text`) oder `wifi` (`ssid`, `security`, `password`, `hidden`); Regeln unten unter "QR-Code" | **nur Bildweg** | ja, schwarz auf weiß in ganzen Pixeln, Rand 4 Module |
| `group` / Kachel | Zusammenfassung mehrerer Elemente, Grundlage der Baukasten-Kacheln | aufgelöst | aufgelöst |

**QR-Code** (gebaut 28.12.2026, Version 0.10.0): ein Zusatzblock `qr` an einem Bildelement mit leerem `path`, kein eigener Typ, weil
Versionen bis 0.9.0 bei einem unbekannten Typ mit Farbregel abbrechen. Sie zeigen stattdessen eine leere Fläche.

- **Lesbarkeit:** mindestens 3 Pixel je Modul (0,41 bis 0,77 mm auf den bekannten Panels, GS1 verlangt an der Kasse 0,396 mm). 2 Pixel:
  gezeichnet mit Warnung `hard to read`. 1 Pixel: nicht gezeichnet, `too small`. Fehlerkorrektur M, L nur wenn M keine 3 Pixel
  ergibt, sonst die höchste Stufe ohne größeren Code. Der Editor lässt keine kleinere Seite zu; kommt der Inhalt aus Parametern oder
  Datenpunkten, rechnet er mit einem Referenzinhalt (WLAN 46 Bytes = 111 px, Link 32 Bytes = 99 px).
- **WLAN-Text:** `WIFI:T:...;R:1;S:...;P:...;H:true;;`, Maskierung von `\ ; , : "` mit `\`, Hexwerte ohne Anführungszeichen,
  `R:1` nur bei reinem WPA3, Verschlüsselung mit Benutzername wird abgelehnt.
- **Passwort:** im Layout nur als Platzhalter (`{{param.x}}`, `{{state:id}}`), der Parameter trägt `secret: true` und hat nie eine Vorgabe.
  Der Wert wirkt nur in `qr.password`, sonst ist er leer. Log, `content.warning`, `content.lastError`, Antworten, Fehlerberichte und Export
  enthalten ihn nie; Editor und Vorschau zeichnen ein Beispielpasswort. Lesbar bleibt er in `content.params` und `content.pages`, wenn der
  Nutzer ihn dort einträgt, und im Bild auf dem AP.
- **Überdecken:** Vor jedem Upload mit WLAN-Code schreibt der Adapter die Lage des Codes in den privaten Datenordner
  (`tags/<MAC>.qr`); gelingt das nicht, sendet er nicht. In jedem vom AP gelesenen Bild sucht er an den gemerkten Stellen die
  Eckmuster, dazu im ganzen Bild nach vollständigen Codes, und überdeckt sie, auch Links und fremde Bilder. Fehlt der Merker, reicht ein
  einzelnes Eckmuster ab 2 Pixeln je Modul, und das ganze Bild wird überdeckt. Vergleichsschlüssel solcher Bilder sind HMAC mit einem Zufallsschlüssel
  der Installation.

**Regel für den Notweg Bild** (je Element eine Ampel, das Layout als Ganzes geht entweder als JSON oder als Bild):

| Ampel | Bedingung | Folge |
|---|---|---|
| grün | Element ist mit Firmware-Elementen exakt darstellbar: Farben nur aus der Palette des Etiketts, TTF-Schrift auf allen beteiligten APs, Formen wie oben zerlegbar | JSON |
| gelb | darstellbar, aber nicht sicher vorhergesagt: Nicht-Palettenfarbe (AP rastert), VLW-Schrift, die geglättet ist, ein Zeichen des Texts nicht enthält (der AP zeichnet ein Kästchen) oder vom zeichnenden AP nicht gelesen werden konnte (3.8), Text länger als 200 Zeichen | JSON mit Hinweis; Nutzer kann "Bild erzwingen" |
| rot | nicht darstellbar: `image`, freie Drehung von Text, Schrift fehlt auf einem AP, Symbol außerhalb der Basisebene ohne Teilmenge (3.8), Text über 255 Zeichen, Text, der links über den Startpunkt hinausragt (Beschnitt) | **Layout geht als Bild** |

**Weg "Bild (Schärfe)" für kleine Texte** (freigegeben 01.12.2026): Enthält ein Layout einen sichtbaren TrueType-Text
(`text`, `value`; nicht VLW, nicht `symbol`) unter der Schwelle (Instanzeinstellung `sharpTextBelowPx`, Vorgabe **14 px**,
0 = aus), geht es als Bild mit dem Schärfe-Modus des Renderers (3.5). Das Element bleibt grün und trägt den Hinweis "kleiner
Text: als Bild schärfer"; je Layout lässt sich der JSON-Weg vorziehen (`preferJson`). Grund: Der AP zeichnet TrueType ohne
Hinting und tastet an der Pixelecke ab; bei 10 bis 13 px fallen dabei Striche weg (`°`, `%`, "m"; Vergleichsbilder intern).
Wirkung an den vier Referenzlayouts (zwei aus Etappe 3, zwei aus der Probe in Etappe 0): Schwelle 12 px: 0 von 4 als Bild;
**14 px: 1 von 4** (296x128 mit 13 px); 16 px: 1 von 4; 17 px: 3 von 4.
**Schwelle je Schrift ab Firmware 2.95** (03.12.2026): Mit dem Textsatz TinyTTF (unten) tastet der AP in der Pixelmitte ab,
Striche fallen erst bei kleineren Größen weg. Für die mitgelieferten Schriften gilt dann eine gemessene Tabelle im Paket:
unter dieser Größe geht das Layout als Bild.

| Schrift | Bild unter | gemessen (Lückenprobe an drei Lagen) |
|---|---|---|
| Barlow SemiBold | 9 px | Lücken bei 8 px, lückenlos ab 9 px |
| Barlow Regular | 15 px | Lücken bei 14 px, lückenlos ab 15 px |
| Signika-SB | 8 px | Lücken bei 7 px, lückenlos ab 8 px |

Andere Schriften und APs mit Firmware bis 2.92 nehmen den Instanzwert `sharpTextBelowPx` (Vorgabe für neue Instanzen weiter
14 px); 0 schaltet die Regel für alle Schriften ab, `preferJson` je Layout ebenso. Ein Test prüft je Schrift den
Tabellenwert und eine Größe darunter mit der Lückenprobe.

**Pixelschrift im JSON-Weg oder als Bild** (03.12.2026): Ein sichtbarer Text oder Wert in einer Pixelschrift (3.8) geht im
JSON-Weg, wenn für seine Größe (10 bis 40 px) die VLW-Datei der Pixelschrift auf allen APs des Etiketts liegt, mit dem
Inhalt dieser Adapter-Version, alle diese APs eine bekannte Firmware 3.01 oder neuer haben, jedes Zeichen des Texts eine
Glyphe hat und die Pixelschrift-Dateien des Layouts entpackt zusammen höchstens 1 MB brauchen (die Firmware hält sie beim
Zeichnen gleichzeitig im Speicher).
Fehlt eine Bedingung für einen Pixeltext, geht das ganze Layout als Bild (Grund `pixel`, vor `sharp`, nach "Bild
erzwingen"). Beide Wege sind grün; der Hinweis nennt den Weg und bei Bild den Grund (Datei fehlt oder weicht ab auf AP …,
Firmware unbekannt oder älter, Größe über 40 px, Speicher, Zeichen fehlt). Vor jeder Sendung prüft der Adapter die
Dateien auf den APs (`/check_file`). Eine Größe unter der kleinsten Größe zeichnet weiter die TrueType-Schrift desselben
Schnitts (gelb; im JSON-Weg nur, wenn sie auf allen APs liegt), eine fehlende Größe dazwischen die nächstkleinere (grün).
Die Pixelschrift geht im JSON-Weg nur als einzelne Textzeile (`text`, links, mittig oder rechts). Die Renderzeit rechnet
je verschiedener Pixelschrift-Datei 0,1 s dazu (gemessen am Test-Etikett: 18 Texte in sechs Dateien, geschätzt 3,9 s,
am AP 2,3 s).

**Kosten des Bildwegs** (gemessen in der Probe E0 und Etappe 3): Größer ist nur der Upload im LAN (Probe: JPEG 32 231 gegen
JSON 430 Bytes; 384x168 in Etappe 3: 54 349 gegen 3 748 Bytes). Zum Etikett geht in beiden Fällen das vom AP aufbereitete
Bild (zlib 1 516 gegen 1 495 Bytes); Funkzeit und Tagesgrenze sind gleich, die Renderzeit am AP ist beim Bild kürzer (1,3 s
gegen 3,0 s). Dazu kommen je Bild ein Schreibvorgang im AP-Flash (`/temp`, danach gelöscht) und das Neusenden durch den
Adapter nach `refresh` oder Hash-Reset (3.5).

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
  Renderer, Editor und VIS-Import übernehmen dieselbe Regel (D6, Korrektur Etappe 1).
- **Textsatz je Firmware** (03.12.2026): Die Firmware hat zwei TrueType-Bibliotheken. Bis 2.92 ("classic", gemessen an
  2.85): Vorschub `floor(advanceWidth * size / unitsPerEm)` je Zeichen, Leerzeichen `size/4`, `hmtx` ohne
  `numberOfHMetrics`, Abtastung an der Pixelecke. Ab 2.95 (TinyTTF, gemessen an 3.01): Vorschub ebenso, aber Leerzeichen mit
  dem Vorschub der Leerzeichen-Glyphe (Barlow bei 16 px 3 statt 4 px), `hmtx` mit `numberOfHMetrics`, Kurven in
  `ceil(sqrt(Länge / 1,6))` Stücken (1 bis 24), Füllung in der Pixelmitte nach der Nonzero-Regel, Rechnung in
  Float32; ein Text, dessen Start nach der Ausrichtung links von 0 liegt, entfällt am AP ganz. Ausrichtung in beiden:
  mittig `x - floor(Breite / 2)`, rechts `x - Breite`. Breite, Kürzen, Umbruch und Ausrichtung im Compiler folgen dem
  Textsatz des **zeichnenden AP**. Dessen Firmware liest der Adapter beim Verbindungsaufbau aus `/sysinfo` (`buildversion`)
  und erneut, wenn die `uptime` eines AP zurückspringt; der Vergleich ist ganzzahlig je Teil (2.100 liegt nach 2.95).
  Unbekannte Firmware gilt als ab 2.95 (Hinweis im Editor), ein AP ohne `buildversion` als bis 2.92 (Hinweis). Zeichnen die
  APs eines Etiketts verschieden, rechnet die Vorschau wie der zeichnende AP und zeigt einen Hinweis. Ändert sich der
  Textsatz, rechnet ein erneutes Senden das Bild neu, statt das alte zu wiederholen. Beleg: AP-Vorschauen am Test-Etikett
  (384x168, Firmware 3.01) mit Barlow SemiBold und Regular in 13, 16, 20 und 24 px, links, mittig und rechts, gerade und
  ungerade Breiten: 0 abweichende Pixel auf der ganzen Fläche; die Referenzen aus 2.85 bleiben gültig. Kein Code aus der
  Firmware; die Bibliothek TinyTTF (MIT) ist nach TypeScript übertragen, mit Lizenzvermerk (`THIRD-PARTY-NOTICES.md`).
- VLW-Schriften: Breite, Kürzen und Ausrichtung nach TFT_eSPI 2.5.43 (3.8), `y` ist die Oberkante. Die VLW der
  Pixelschrift setzt der Compiler mit denselben Regeln; Leerzeichen und Breite gleichen dem Bildweg (3.8).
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
  gerundete Box beschnitten. Zur Laufzeit rendert der Adapter mit der Schriftdatei vom zeichnenden AP; hat der AP sie
  nicht, nimmt der Bildweg die mitgelieferte Datei aus `fonts/` (3.8). Kein Code aus der Firmware (Lizenz), nur Nachbau
  nach Messung. Die Vorschau des JSON-Wegs zeichnet mit dem Textsatz des zeichnenden AP (3.4): bis 2.92 wie oben, ab 2.95
  mit der übertragenen TinyTTF-Bibliothek, VLW mit dem eigenen VLW-Leser (3.8).
- **Schärfe-Modus für den Bildweg** (Etappe 4, Entscheidung Betreiber 01.12.2026): Der AP-gleiche Textsatz oben gilt für die
  Vorschau des JSON-Wegs. Geht ein Layout als Bild, rastert der Renderer Text schärfer: Abtastung in der Pixelmitte,
  Grundlinie gerundet, Umrisspunkte ungerundet, Ausfallschutz in Zeilen und Spalten (ein Abschnitt zwischen zwei Kanten
  ohne Pixelmitte setzt das Pixel in seiner Mitte). Vorschub, Leerzeichen und Umbruch bleiben wie am zeichnenden AP (ab
  2.95 also das Leerzeichen der Schrift), Breiten und Kürzen ändern sich nicht. Ein Testfall belegt, dass senkrechte und waagrechte Striche bei 10 bis 13 px nicht mehr wegfallen.
  **TrueType-Hinting über `opentype.js` geht nicht:** Version 2.0.0 hat einen Interpreter, aber die Befehle `JROT` und
  `JROF` (0x78, 0x79) fehlen (dazu `SSW`, `SSWCI`, `ALIGNPTS`, `UTP`, `SCFS`); das Programm von Barlow (ttfautohint) bricht
  daran ab, und mit nachgetragenen Befehlen werden die Glyphen zerrissen. Signika hat keine Hinting-Daten. FreeType als
  WebAssembly (`freetype-wasm`) hätte echtes Hinting gebracht, zeichnete in der Probe aber bei 13 px "48" als "46" und wäre
  1,1 MB groß; der Schärfe-Modus tritt deshalb an die Stelle des Hintings (Vergleichsbilder intern).
- **Pixelschrift** (3.8): Glyphen werden nicht gerastert, sondern als fertige Bitmaps an ganze Pixel gestempelt; es gibt
  keine Abtastung, keine Graustufen und keine weggefallenen Striche. Textsatz wie bei TrueType: Oberkante `y`, Grundlinie
  `y + Größe`, Vorschub je Zeichen in ganzen Pixeln, Leerzeichen mit dem Vorschub der Leerzeichen-Glyphe (0,2 em, z. B. 3 px
  bei 16 px, 5 px bei 24 px), kein Kerning; Breite, Kürzen, Umbruch und Ausrichtung rechnen mit diesen Vorschüben (mittig
  `x - floor(Breite / 2)`, rechts `x - Breite`). Gezeichnet wird die größte vorhandene Größe, die nicht über der Textgröße
  liegt. TrueType-Texte daneben zeichnet der Renderer wie in jedem Bild im Schärfe-Modus. Am Test-Etikett (384x168, Firmware
  3.01) stimmte die AP-Vorschau des gesendeten Bilds mit der Vorschau des Adapters in allen Pixeln überein. Geht ein Layout
  mit Pixelschrift im JSON-Weg (3.4), zeichnet die Vorschau die VLW-Datei der Größe wie der AP (3.8); bis auf Überhänge am
  Rand eines Texts sieht sie aus wie im Bildweg.
- **Derselbe Renderer läuft im Editor** (Browser, Canvas `ImageData`) und im Adapter (Node): Vorschau = Ergebnis.
- **Kodierung:** JPEG Baseline, Qualität 100, ohne Farb-Unterabtastung (4:4:4) mit `jpeg-js` (BSD-3-Clause, reines JS;
  geprüft in Etappe 3: Abtastfaktor `0x11` für Y, U und V, Rundlauf exakt). `sharp` entfällt (Etappe 3, freigegeben
  01.12.2026): keine nativen Binärpakete, die Kodierzeit von `jpeg-js` reicht (gemessen rund 19 ms für 296x128). Vorschau-PNG
  mit dem eigenen kleinen Kodierer des Adapters (zlib aus Node), ohne `pngjs`.
- **Regeln, belegt in der Probe:** native Auflösung laut Tagtype, nicht vorgedreht, nur Palettenfarben, `dither=0`,
  `showtimestamp` 0, `mac` vor der Datei im Formular. Fotos (Element `image`) werden auf die Palette gebracht: Schwellwert
  für Grafik, optional Fehlerverteilung nur innerhalb der Bildfläche; Text und Linien werden nie gerastert.
- **Selbsttest:** Nach jeder Bildsendung holt der Adapter die AP-Vorschau, dekodiert sie (zlib, G5, Rohformat, 3/4 bpp,
  `invert`) und vergleicht pixelweise mit dem eigenen Raster (`preview.pixelMatch`).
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

**Eigener Editor** in den Instanzeinstellungen (jsonConfig-Element `custom`, React 19, MUI 9, `@iobroker/gui-components`),
weil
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

**Einbettung und Vollbild** (Entscheidung Betreiber 01.12.2026): Der Editor läuft eingebettet im Bereich "Layouts" der
Instanzeinstellungen; ein Knopf schaltet auf Vollbild und zurück, ohne dass ungespeicherte Änderungen verloren gehen.
Vollbild ist ein Overlay über dem ganzen Admin-Fenster, nicht die Fullscreen-API des Browsers: Dialoge, Menüs und der
Objektbrowser hängen sich an `document.body` und wären im Browser-Vollbild unsichtbar. Der Editor wird immer in denselben
Container gezeichnet (stabiler React-Baum, auch Eingaben in Feldern bleiben); eingebettet hängt der Container im Bereich und
scrollt mit ihm, im Vollbild hängt er an `document.body` und deckt das ganze Fenster. Entwürfe halten sich bis zum
Speichern auch beim Wechsel der Bereiche. Der Editor verändert die Instanzkonfiguration nicht (gespeichert wird
nur über `saveLayout` in `openepaperlink.0.layouts`). Unter 900 px Fensterbreite zeigt der Bereich nur einen Hinweis; die
Etikettenliste, die AP-Einstellungen und die Geister bleiben am Handy bedienbar (3.7). Vorgabeschrift neuer Text- und
Wertelemente ist Barlow SemiBold, wenn sie auf allen APs liegt, sonst Signika-SB. Der Renderer lädt nur mit dem Editor.

**Rahmen, Einrasten und Mitte (Version 0.1.2).** Auswahlrahmen, Klickfläche, Ausrichten, Gruppenrahmen und Ziehen messen
Texte und Werte mit demselben Text wie die Vorschau: Test- oder Live-Werte, Parameter, `{{state:id}}` auch in Präfix,
Einheit und Ersatztext, Umbruch und Kürzen in der Breite, die der AP lässt, und die Ausrichtung je Zeile (gemeinsame
Funktionen `elementText` und `textLines` des Renderers). Die Mitte des Etiketts liegt bei `floor(Breite/2)`; dorthin rasten
Kante oder Mitte eines Elements ein (Abstand 4 px, vor dem Raster), und der Renderer setzt mittig ausgerichteten Text genau
dort an. Der Knopf "Auf dem Etikett waagrecht zentrieren" in der Ebenenliste setzt bei mittig ausgerichteten Texten und
Werten den Ankerpunkt auf die Mitte, bei allen anderen Elementen die Mitte des Rahmens, auch innerhalb verschobener Gruppen.
Zarte gestrichelte Mittellinien (nur im Editor, nie auf dem Etikett) schaltet ein Knopf der Werkzeugleiste; die Wahl gilt je
Gerät (localStorage).

**Datenpunkt einfügen.** Jedes Textfeld, das auf dem Etikett erscheint (Text, Präfix, Einheit, Ersatztext), hat einen Knopf,
der den Objektbrowser öffnet und `{{state:<id>}}` an der Schreibmarke einfügt. Jedes Feld für eine Datenpunkt-ID hat den
Objektbrowser (Quelle von Wert, Balken und Trend, Reihen der Kurve, Bedingungen, Parameter vom Typ Datenpunkt, Parameter des
Etiketts, auslösende Datenpunkte). In der deutschen Oberfläche heißt "state" durchgehend "Datenpunkt".

**Pixelschrift wählen.** Die Schriftwahl bei Text, Wert und Achsenbeschriftung der Kurve hat eine eigene Gruppe
"Pixelschriften" mit Barlow SemiBold Pixel, Barlow Regular Pixel und Barlow SemiBold Pixel kräftig. Sie stehen immer zur
Wahl: ohne Dateien auf den APs geht das Layout als Bild. Bei einer Pixelschrift wird das Größenfeld zur Auswahl der
vorhandenen Größen; eine fehlende Größe (aus Import oder Bibliothek) bleibt gewählt und zeigt, in welcher Größe sie
gezeichnet wird. Die Größenanzeige nennt den Weg (JSON oder Bild mit Grund) und je fehlender Datei Schnitt, Größe und AP,
mit einem Knopf zum Hochladen (Rückfrage wie bei jeder Schrift, 3.8). Im AP-Dialog stehen die Pixelschrift-Dateien, die
gespeicherte Layouts brauchen und dort fehlen, und veraltete Fassungen. Der Editor lädt von einer Pixelschrift nur die
Größen, die das Layout benutzt (`getFont` mit Name und Größen, Antwort ungepackt). Vorgabeschrift neuer Elemente und der
Bibliothek bleibt Barlow SemiBold (TrueType).

**Meldungen und Hinweise.** Gründe der Ampel, Größenanzeige und Importhinweise kommen vom Renderer und Import auf Englisch und
werden in der Oberfläche übersetzt (bekannte Muster, unbekannte Texte bleiben). Nur die Importhinweise eines Layouts lassen
sich wegklicken; die Wahl gilt je Layout und Gerät (localStorage). Alles, was vom aktuellen Zustand abhängt (Grenzen
überschritten, fehlende Schrift, Parameter, Kurvendaten, abweichende Größe), bleibt sichtbar, solange es gilt. Weicht die
Layoutgröße vom Etikett ab, bietet die Meldung "Layout auf die Etikettgröße setzen" an (Elemente bleiben an ihrer Stelle).

## 3.7 Einstellungsseite (Instanzeinstellungen)

**Kein eigener Reiter** (Entscheidung Betreiber 01.12.2026): Etikettenliste, AP-Einstellungen, Geister und Editor liegen
als jsonConfig-Elemente `custom` in den Instanzeinstellungen (Bereiche "Etiketten", "AP-Einstellungen", "Geister",
"Layouts"). Die Absprache mit dem Core-Team über `adminTab` entfällt, der Textentwurf aus Etappe 2 wird nicht gepostet.
Die Quelle der Reiter-Hülle bleibt in `src-admin/tab` (Bau nur mit `npm run build:tab`, nicht im Repo und nicht im Paket),
damit sich die Frage später noch stellen lässt.


- **Etikettenliste** als Kacheln: Vorschau, Alias, Raum (ioBroker-Raum der Etikett-Geräte), Batterie, zuletzt gesehen,
  verbindender und zeichnender AP, Status (wartet, angezeigt, Sendungen heute). Filter und Suche. Mobil bedienbar
  (eine Spalte, große Ziele, `xs` bis `xl`).
- **Vorschau auf der Kachel:** zuerst die dekodierte AP-Vorschau (`preview.apUrl`, geholt nach jeder Übertragung und
  einmal nach dem Start des Adapters). Fehlt sie, zeigt die Kachel die eigene Vorschau des Adapters (`preview.url`) mit
  der Marke "Vorschau Adapter", aber nur, solange das Layout des Adapters der Inhalt des Etiketts ist: Layout zugewiesen,
  `content.source` "layout" und am zeichnenden AP die Inhaltsart des Adapters (19 JSON-Vorlage oder 24 externes Bild).
  Sonst nur der Platzhalter mit der Größe; ein Bild, das nicht mehr auf dem Etikett steht, wäre schlimmer als keins.
  Scheitert die AP-Vorschau, steht der Grund in `preview.apError`, auf der Kachel ("AP-Vorschau nicht lesbar") und einmal
  je Etikett und Grund als Warnung im Log.
- **Status "Angezeigt"** nur für Inhalt, den der Adapter gesendet hat und der am zeichnenden AP noch gilt (Regel wie
  oben). Steht das Etikett am AP auf einer anderen Inhaltsart, etwa 0 nach dem Neuanlernen, entfallen "Angezeigt",
  "Gesendet" und "Fehler" der alten Sendung; die Kachel zeigt stattdessen "Inhalt vom AP" mit der Inhaltsart im Hinweis.
  "Wartet" bleibt sichtbar.
- **Klick öffnet die Etikett-Einstellungen wie im AP** (01, 1.3): Alias, Inhaltsart mit den Parametern aus
  `content_cards.json` des AP, Rotate, LUT, Invert, Befehle; zusätzlich Inhaltsart **"Layout aus ioBroker"** mit Layout oder
  Vorlage, Parametern, Auslöser, Ruhezeit, "Probe senden", Zuständigkeit (zeichnender AP). Ein Feld "Seiten" kommt erst mit
  der Funktion aus 3.13 dazu. Der Fußknopf heißt "Etikett-Einstellungen speichern" (Werte an den AP), "Zuweisung speichern"
  gilt der Zuweisung im Adapter.
- **AP-Einstellungen** je AP wie im AP-Reiter "Konfiguration" (01, 1.4): Der Dialog zeigt und prüft alle Felder als
  Ganzes, gesendet werden nur die geänderten Schlüssel (3.2), dazu immer das Paar `sleeptime1/2`. Grund: Ein mitgesendeter
  Kanal löst je nach Wert einen Kanalwechsel oder eine Suche aus (01, 1.4). Funk- und Erkennungsfelder nur mit eigener
  Rückfrage; Neustart mit Rückfrage. Dazu Schriften und Platz (3.8): Liste je AP, fehlende mitgelieferte Schriften
  hochladen mit Rückfrage (Schrift, Bytes, Ziel-APs, freier Platz danach), ab Etappe 4.
- **Befehle im Etikett-Dialog** wie im AP (01, 1.3), dazu `reset` und Löschen (`del`) je mit Rückfrage. "Delete all inactive"
  (`purge`) bietet der Adapter nicht an (löscht ohne Einzelauswahl an allen APs); stattdessen listet er Geister zur Auswahl
  (3.3).
- **Instanzkonfiguration (jsonConfig):** AP-Liste (Host, Schlüssel), "APs suchen" (sendTo, nutzt `apitem`), Verbindungsart
  (WebSocket oder Abfrage, E1), Abfrageintervall, Schutzgrenzen (Mindestabstand, Sendungen je Tag), Batterie-Schwelle,
  Offline-Frist, Telegram-Instanz für Meldungen. Alle Elemente mit `xs` bis `xl`.
- **Überwachung (ab 0.1.6):** Bereich "Überwachung" mit `checkinWatchMin` (Zahl: -1 aus, 0 automatisch, über 0 fester
  Puffer in min, Regel 3.14.2) und `firmwareCheck` (Schalter, Vorgabe aus, Hilfetext: fragt einmal am Tag bei GitHub ohne
  Zugangsdaten, GitHub sieht die Adresse des Hosts, spielt nichts ein). Die AP-Karten zeigen Funkstille, Absturz, Funkmodul
  nicht online und den Firmware-Hinweis.
- **Sendesperre (Etappe 7):** Instanzschalter `sendGuard` (Vorgabe aus) für Umzug und Probebetrieb. Ist er an, gehen
  Inhalte, `save_cfg`, `tag_cmd`, `del`, Neu-Auslösen und Wechsel des zeichnenden AP nur an Etiketten aus dem State
  `settings.sendAllowlist` der Instanz (JSON-Liste der MACs, ohne Neustart änderbar; leer, fehlend oder ungültig = keines);
  AP-Einstellungen, AP-Neustart, Schrift-Uploads und Löschen von AP-Dateien sind ganz gesperrt. Gleiche Prüfstelle wie die
  Entwicklungs-Sperre, beide müssen erlauben.
- **Zeichnender AP:** Der Etikett-Dialog schlägt den verbindenden AP als zeichnenden vor und weist auf einen geänderten
  Funkweg hin; gewechselt wird nur auf Klick (3.2, Etappe 7).
- Hintergrund: Das ioBroker-Repository verlangt für `adminTab` eine Absprache mit dem Core-Team ("Do not use an adminTab
  unless functionality cannot be provided otherwise. Discuss with core team", `ioBroker.repositories/README.md:71`).
- **Technik der Einstellungsseite:** jsonConfig-Element `custom` (ab Admin 7.5 auch als TypeScript-Modul, `bundlerType: "module"`;
  `ioBroker.admin/packages/jsonConfig/README.md:963-990`), geladen per Module Federation mit `mf-manifest.json`
  (`@iobroker/gui-components`, `README.md:823-835`; Beispiel `ioBroker.telegram/src-admin`). Alternativ ein Web Component von
  `@iobroker/web-components` im selben Element (`jsonConfig/README.md:974-979`).
- **Bauregel:** Etikettenliste, Einstellungen und Editor sind eigenständige React-Komponenten ohne Abhängigkeit von einer
  Hülle (keine eigene Navigation; Verbindung, Theme und Sprache kommen von außen; Daten nur über `socket.sendTo` und
  States). Die Komponenten liegen in `src-admin/components`, die `custom`-Hülle in `src-admin/custom`, die aufbewahrte
  Reiter-Hülle in `src-admin/tab`.

## 3.8 Schriften und Symbole

- **Auf den APs** (Standard 2.85): neun VLW-Schriften aus Microsoft-Schriften (feste Größen; gelesen 03.12.2026 sind alle
  neun Standarddateien einfarbig gespeichert, jedes Glyphen-Byte 0 oder 255, der AP stempelt sie ohne Mischung; zwei später
  ergänzte große Dateien auf einem AP sind geglättet) und zwei TrueType: Signika-SB (OFL) und Weather Icons (OFL). Der Adapter liest die Liste je AP (`/edit?list=/fonts`) und zeigt
  Unterschiede zwischen den APs.
- **Eigene Schriften auf den AP:** nur über `POST /littlefs_put` (Formularfeld `path` vor der Datei; schreibt gepuffert
  unter der Dateisperre des AP, Antwort 507 bei vollem Speicher, `AP/src/ota.cpp:117-180`; sonst eine leere Antwort 200,
  auch wenn nichts geschrieben wurde, gemessen 01.12.2026, daher entscheidet allein `/check_file`), nicht über `POST /edit` (schreibt
  ohne Sperre, `AP/src/SPIFFSEditor.cpp:139-165`). Nur Pfade `/fonts/<name>.ttf` und die VLW-Dateien der Pixelschrift
  `/fonts/BarlowPx<Fassung>-<SB|R|SBS>-<Größe>.vlw.gz`, die der Adapter selbst erzeugt (Dateiname samt Endung höchstens
  24 Zeichen, LittleFS-Pfad höchstens 32). Platz: LittleFS 6,875 MiB, frei laut `sys.littlefsfree`; nach dem Upload müssen mindestens 512 KiB frei
  bleiben (unter rund 31 000 Bytes rendert der AP nicht mehr). Überschreibschutz: Liegt am AP schon eine Datei gleichen
  Namens, wird sie bei gleicher MD5 übersprungen und bei anderer MD5 nicht ersetzt. Bei den VLW-Dateien der Pixelschrift
  gilt eine Datei als vorhanden, wenn ihr entpackter Inhalt gleich ist (der Adapter liest sie dazu vom AP); gepackte Bytes
  können je Host verschieden sein. TrueType wird bevorzugt (scharf, jede Größe). Grenzen des AP-Lesers:
  nur cmap Format 4, also nur Zeichen bis U+FFFF. **Material Design Icons liegen ab U+F0001 und gehen so nicht**: Das Paket
  bringt feste Teilmengen mit, umbelegt in den privaten Bereich ab U+E000 (Code = U+E000 plus Stelle in der Liste), gebaut
  mit `npm run build:mdi` aus `@mdi/font` 7.4.47 (nur Bauzeit, Version fest: eine andere ändert die Dateien und damit die
  MD5, dann gälte jede Schrift am AP als fremde Datei). `oepl-mdi.ttf` und `oepl-mdi-2.ttf` bleiben bytegleich, weil sie
  schon auf APs liegen. `oepl-mdi-3.ttf` (seit 27.12.2026, 746 Symbole, 105 296 Bytes) enthält alle Symbole der ersten beiden
  und 573 weitere. Der Editor bietet nur Symbole dieser Teilmengen an (auf dem Host gibt es keine volle MDI-Schrift).
- **Symbolkatalog** (`fonts/mdi/symbols.json`): Codes je Schrift, Gruppen und Suchwörter (Deutsch und Englisch) für alle
  mitgelieferten Symbole. Der Editor speichert Name, Schrift und Code; die Schrift wählt er selbst: zuerst die bisherige,
  sonst eine, die auf allen APs liegt, sonst die nötige. Symbol und Varianten teilen sich eine Schrift. Bei einem Namen aus
  einem Parameter legt der Nutzer die Schrift fest.
- **Schriftliste und Abgleich** (27.12.2026): Die AP-Einstellungen zeigen alle Schriften mit Herkunft, Größe, Zustand je AP
  (Vergleich über Name und Größe) und den gespeicherten Layouts, die sie benutzen. "Schriften abgleichen" legt fehlende
  Schriften des Adapters auf alle APs, ersetzt nur deren frühere Fassungen und lädt keine fremden Schriften. Eine je Installation
  erzeugte Teilmenge und weitere Ersatzschriften entfallen.
- **Regeln für jede erzeugte Schrift** (01, 1.6): cmap Plattform 3, Kodierung 1, Format 4; `numberOfHMetrics = numGlyphs` (keine
  verdichtete `hmtx`); TrueType-Umrisse (`glyf`/`loca`), kein CFF. Der Renderer rechnet Breiten wie der AP.
- **Keine verschachtelten oder skalierten zusammengesetzten Glyphen** (gemessen 01.12.2026): `readCompoundGlyph`
  (`AP/src/truetype.cpp:605-656`) liest jeden Baustein einer zusammengesetzten Glyphe als einfache Glyphe und überspringt
  keine Skalierungswerte. Ist ein Baustein selbst zusammengesetzt oder skaliert, liest der AP Speichermüll und startet
  neu, solange der Inhalt ansteht (Startschleife am Test-Etikett mit Barlow, Umlaute). Der Adapter zählt solche Glyphen
  beim Lesen jeder Schrift und schickt Texte in einer solchen Schrift nie im JSON-Weg (Ampel rot, Bildweg). Mitgelieferte
  Schriften erfüllen die Regel; `scripts/decompose-font.py` löst zusammengesetzte Glyphen in einfache auf.
- **Hochladen nur nach Rückfrage je Upload** (Entscheidung 7): Der Adapter zeigt vorher, was fehlt (Schrift, Größe in
  Bytes, Ziel-APs, freier Platz danach), lädt nach Ja auf **alle** beteiligten APs und prüft danach Größe und
  `/check_file`-MD5 (`AP/src/ota.cpp:73-107`). Kein stilles Hochladen. Beim Abgleich genügt eine Rückfrage für die ganze
  gezeigte Liste: Jede Datei steht mit Größe, Ziel-APs und Haken darin, ohne Klick wird nichts geladen (27.12.2026). In der Entwicklung gilt zusätzlich eine Freigabe je
  AP und Zielpfad (Schreibsperre, standardmäßig zu).
- **Hauptschrift Barlow** (E6; OFL 1.1, Version 1.408, Copyright 2017 The Barlow Project Authors, ohne Reserved Font Name,
  `fsType` 0). Gewählt sind zwei Schnitte:

  | Datei | Größe | cmap (3,1) Format 4 | `numberOfHMetrics` = `numGlyphs` | Umrisse | Zeichen |
  |---|---|---|---|---|---|
  | `Barlow-Regular.ttf` | 158 172 Bytes (Quelle 104 068) | ja | ja (694) | `glyf`, keine zusammengesetzten Glyphen | ASCII, Umlaute, ß, °, €, µ, ², ³, ½ vorhanden |
  | `Barlow-SemiBold.ttf` | 165 900 Bytes (Quelle 108 348) | ja | ja (694) | `glyf`, keine zusammengesetzten Glyphen | wie Regular |

  **Prüfsendung im JSON-Weg (Etappe 5, 01.12.2026):** "ÄÖÜ äöü ß" in SemiBold und Regular, je 13 und 32 px, in einem
  Layout an das Test-Etikett (entschachtelte Fassung, MD5 an beiden APs gleich der Paketdatei): Renderzeit am AP 2 s,
  "xfer complete" ohne Neustart eines AP (Laufzeit beider APs vorher und nachher ohne Rücksprung), AP-Vorschau gegen die
  eigene Vorschau des Adapters 0 von 64 512 Pixeln abweichend. Barlow ist damit im JSON-Weg erprobt und darf Vorgabe für
  echte Ansichten sein (die Bibliothek nimmt Barlow SemiBold, wenn sie auf allen APs liegt).
  Zusammen 324 072 Bytes je AP. Bezug `google/fonts`, Ordner `ofl/barlow/`; die Quelle erfüllt cmap- und `hmtx`-Regeln,
  baut aber Umlaute aus verschachtelten zusammengesetzten Glyphen. Im Paket liegt deshalb eine geänderte Fassung: alle
  zusammengesetzten Glyphen aufgelöst (`scripts/decompose-font.py`, Umrisse, Vorschübe und cmap gleich, OFL erlaubt das
  ohne Reserved Font Name, Vermerk in `fonts/barlow/README.md`). Müsste eine Schrift umgewandelt werden (CFF-Umrisse, verdichtete `hmtx`, fehlende
  cmap (3,1)), ist der Weg: fontTools `otf2ttf` bzw. `cu2qu` für `glyf`-Umrisse, Neuschreiben von `hmtx` mit
  `numberOfHMetrics = numGlyphs`, cmap (3,1) Format 4 aus der Unicode-Zuordnung; optional `pyftsubset` auf Latin plus
  benötigte Zeichen, was Platz und Ladezeit je Textelement spart (Messung in Etappe 4). Upload auf beide APs in Etappe 4
  mit Rückfrage je Upload (Entscheidung 7). **Vorgabeschrift ist Barlow SemiBold** (Entscheidung Betreiber 01.12.2026,
  "fett"), sobald sie auf allen APs liegt, sonst Signika-SB (3.6). Bahnschrift 20/30/70 (VLW, schon auf jedem AP) bleibt im
  JSON-Weg zusätzlich wählbar (3.8, VLW).
- **Mitgeliefert im Repo/npm-Paket** (Ordner `fonts/`, jeweils mit Lizenztext): ab Etappe 4 Signika-SB (OFL), Barlow
  Regular und SemiBold (OFL), Weather Icons (OFL) und die MDI-Teilmenge (Pictogrammers Free License, Schriften Apache 2.0,
  mit Änderungsvermerk in `fonts/mdi/NOTICE`); in Etappe 6 Carlito als Calibri-Ersatz (OFL) und DejaVu Sans (Bitstream
  Vera).
  **Nicht mitgeliefert:** Bahnschrift, Calibri, Tahoma, MS Reference Sans, Tw Cen MT, auch nicht als .vlw. Was schon auf dem
  AP liegt, darf der JSON-Weg benutzen; der Bildweg braucht eine TTF auf dem ioBroker-Host und nimmt dann den Ersatz.
- **VLW** (Vorschau seit 03.12.2026): Der Adapter benutzt vorhandene VLW-Schriften im JSON-Weg und liest sie zur Laufzeit
  vom zeichnenden AP (`<name>.vlw`, sonst `<name>.vlw.gz` wie die Firmware, entpackt im Adapter), um sie vorzuzeigen. Der
  Leser folgt TFT_eSPI 2.5.43 (eigener Nachbau nach Messung, kein Code übernommen): Glyphe bei `y + ascent - dY` und
  `x + dX`, steht der Cursor genau auf 0, rückt die erste Glyphe um `-dX`; Leerzeichen `(ascent + descent) * 2 / 7`; ein
  fehlendes Zeichen als Kästchen `Leerzeichen x ascent` mit Vorschub `Leerzeichen + 1`; Breite für die Ausrichtung mit
  `dX + Breite` beim letzten Zeichen. Ampel grün für einfarbige Dateien mit allen Zeichen des Texts, gelb für geglättete
  Dateien (der AP rastert die Kanten), fehlende Zeichen oder eine Datei, die nicht gelesen werden konnte. Er prüft auch
  eigene Ein-Bit-Dateien (Kopf, Glyphentabelle, Bitmaps vollständig, doppelte Codes, nur 0 und 255). Beleg: AP-Vorschau
  einer einfarbigen VLW (Barlow-Ableitung, 16 px) am Test-Etikett, 0 abweichende Pixel. VLW aus Microsoft-Schriften liest
  der Adapter nur zur Laufzeit vom AP; sie liegen nie im Paket, im Repo oder in Testdaten. Der Adapter erzeugt selbst keine
  VLW; VLW entsteht im OEPL-Projekt mit einem Processing-Skript aus TrueType (01, 1.10). Für eigene Schriften wird TrueType
  empfohlen.
- **Pixelschrift Barlow** (02.12.2026): Bitmap-Schriften aus Barlow für Texte in ganzen Pixeln, im JSON-Weg als VLW-Datei je Größe oder als
  Bild (3.4).
  - Schnitte und Größen: `BarlowPixel-SemiBold` und `BarlowPixel-Regular` in 10 bis 40 px lückenlos und 41, 45, 46, 52,
    60, 64, 80 px (38 Größen, die Textgrößen der Bibliothek und der Layouts im Betrieb); `BarlowPixel-SemiBoldStrong`
    ("kräftig", waagrechte Striche 1 px dicker) ab 16 px (32 Größen); darunter zeichnet Barlow SemiBold. Zeichenvorrat wie
    Barlow (523 Zeichen: ASCII, Latin-1, Latin Extended, Vietnamesisch, Satzzeichen, €, Mathematik).
  - Bau zur Bauzeit, nicht zur Laufzeit: `npm run build:pixelfont` (`scripts/build-pixel-font.py`, Python mit
    `freetype-py` 2.5.1, das FreeType 2.13.2 mitbringt; Version fest in `scripts/pixelfont/requirements.txt`). Jede Glyphe
    wird mit dem Autohinter von FreeType einfarbig gerastert. Regeln danach: Akzente, die ihren Buchstaben berühren, rücken
    1 oder 2 px nach oben; Umlautpunkte bleiben zwei Punkte; Guillemets werden als Winkel in Strichbreite gezeichnet; ein
    Zeichen mit Akzent, das einen Strich verliert oder verschmilzt, wird aus dem fertigen Grundbuchstaben und dem Akzent neu
    gesetzt; Korrekturen von Hand (`scripts/pixelfont/fixes-<schnitt>.txt`, je Größe und Zeichen ein Pixelbild) ersetzen
    einzelne Glyphen, eine Korrektur am Grundbuchstaben gilt auch für seine Akzentzeichen. Der kräftige Schnitt geht vom
    fertigen SemiBold aus und nimmt jedes Stück der verdickten Fassung nur, wenn Löcher und zusammenhängende Flächen gleich
    bleiben (so laufen Innenräume nicht zu).
  - Datei `fonts/barlow-pixel/BarlowPixel-<Schnitt>.bin`: Format `OEPF` Version 1 (Kopf mit SHA-256 über den Rohinhalt,
    je Größe Ascent, Descent und Glyphentabelle mit Breite, Höhe, Versatz und Vorschub, danach die Zeilen als Bits, je
    Zeile auf ganze Bytes aufgefüllt), ganz zlib-gepackt; beschrieben im Bauskript. Größe im Paket: SemiBold 299 548,
    Regular 284 180, kräftig 293 189 Bytes, zusammen rund 0,88 MB. Der Adapter entpackt einen Schnitt erst, wenn ein Layout
    oder der Editor ihn braucht, und prüft die SHA-256.
  - Prüfungen (Tests je Schnitt und Größe): Strichbreiten von H, l, n, m, i und Querbalken von H nach einer Tabelle (Werte
    des Autohinters), Rundungen von 0 und 8; kein leeres Zeichen; kein Strich fällt weg (Zahl der Löcher und der
    zusammenhängenden Flächen gleich der Fassung bei 200 px), streng für ASCII, Latin-1, € und typografische Satzzeichen
    (Ausnahmen bis 24 px nur für feine Symbole wie © ® ‰ ½, bei Regular dazu @ bis 16 px), für die übrigen Zeichen mit
    begründeter Ausnahmeliste im Test (vietnamesische Doppelakzente, Brüche, hochgestellte Ziffern, Akzente auf Latin
    Extended bis 12 px); Umlautpunkte getrennt; Referenzbilder je Schnitt und Größe; nur Text- und Hintergrundfarbe im
    Raster; die Größenliste des Editors gleich der Datei. Die Actions bauen alle Dateien neu und vergleichen den entpackten
    Inhalt bytegleich (`npm run check:pixelfont`).
  - Lizenz: geänderte Fassung von Barlow unter OFL 1.1 (kein Reserved Font Name), Vermerk und Lizenz in
    `fonts/barlow-pixel/`.
  - **JSON-Weg** (03.12.2026):
    - Je Schnitt und Größe von 10 bis 40 px (kräftig ab 16 px) erzeugt der Adapter bei Bedarf eine VLW-Datei aus der
      Pixelschrift: Alpha nur 0 oder 255, jede Glyphe links bis zum Stift und rechts bis zum Vorschub mit leeren Spalten
      aufgefüllt, Kopf `ascent = ceil(7 · Leerzeichen / 2)`, `descent = 0` und Glyphenlage entsprechend verschoben, damit
      die Firmware das Leerzeichen der Pixelschrift setzt (`(ascent + descent) · 2 / 7`); gepackt als `.vlw.gz` (4,4 bis
      17,5 KB je Datei). Name `BarlowPx1-SB-16.vlw.gz`; die Fassung steigt, wenn sich der Inhalt ändert, und nach einem
      Update mit neuer Fassung gehen betroffene Layouts als Bild, bis die neuen Dateien hochgeladen sind. Nichts davon liegt
      im Paket; ein Test prüft die Prüfsummen aller erzeugten Dateien gegen eine Liste im Repo
      (`scripts/pixelfont/vlw-sha256.json`, neu mit `npm run build:pixelvlw-list`), und die Actions brechen ab, wenn sich
      die Prüfsumme einer schon veröffentlichten Fassung ändert (`npm run check:pixelvlw-list`).
    - Bedingungen (3.4): bekannte Firmware 3.01 oder neuer (liest `.vlw.gz`), Datei mit gleichem Inhalt auf allen APs des
      Etiketts, höchstens 40 px, zusammen höchstens 1 MB entpackt. Die Firmware hält beim Zeichnen alle Schriftdateien
      eines Layouts entpackt im Speicher (bei 40 px rund 335 KB je Datei); kann sie eine Datei nicht laden, zeichnet sie den
      Text in ihrer eingebauten kleinen Schrift statt in der Pixelschrift. Liegt eine ungepackte `<name>.vlw` daneben
      (die Firmware nähme sie zuerst), geht das Layout als Bild. Die Prüfung des Inhalts gilt je AP, Datei und MD5 und
      verfällt, wenn der AP neu startet oder seine Firmware neu gelesen wird.
    - Beleg (Test-Etikett 384x168, Firmware 3.01): beide Schnitte in 13, 16 und 24 px, links, mittig und rechts, mit
      Leerzeichen, Umlauten, °, % und µ: AP-Vorschau gegen Vorschau des Adapters 0 abweichende Pixel auf der ganzen
      Fläche; ein Layout mit fehlender Größe ging als Bild, ebenfalls 0 Pixel. Kein AP-Neustart. Variante B (TrueType mit
      Pixelrechtecken, zehnmal so groß) ist geprüft, nicht gebaut.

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

**Auslösende Datenpunkte (Etappe 7):** Im Modus "Änderung" kann `content.trigger.watch` (Liste von Datenpunkt-IDs, höchstens
50) die auslösenden Datenpunkte einschränken; ohne Liste lösen alle Datenpunkte des Layouts aus. Grund: Die alten Skripte
reagierten je Etikett nur auf bestimmte Datenpunkte.

**Mindestabstand (E8):** Vorgabe = `maxsleep` des zeichnenden AP (also 10 min). Kürzer bringt nichts, weil das Etikett
höchstens einmal je Check-in abholt, und kann schaden: Der AP verwirft ältere wartende Bilder nicht (Bedingung mit
Operator-Vorrang-Fehler, `AP/src/newproto.cpp:1005`, Folgerung), zusätzliche Sendungen können also zusätzliche Übertragungen
kosten. Deshalb gilt außerdem eine **Sendesperre**: Solange für ein Etikett `pending` am zeichnenden AP größer 0 ist oder
eine Abholung läuft (siehe unten), sendet der Adapter nicht, sondern merkt sich nur das neueste Ergebnis und sendet es nach
"xfer complete", wenn es sich vom angezeigten unterscheidet.
Einstellung (Etappe 5, freigegeben 01.12.2026): Instanzwert `minInterval` (0 = `maxsleep` des zeichnenden AP, bei
`maxsleep` 0 der Grundtakt 1 min) und je Etikett `content.trigger.minIntervalMin` dürfen den Abstand nur verlängern; ein
Instanzwert unter `maxsleep` erzeugt eine Warnung. "Nur per Befehl" achtet Sendesperre und Ergebnisvergleich, nicht
Sammelpause, Mindestabstand, Ruhezeit und Tagesgrenze (über der Grenze mit Warnung). Der Vergleichsschlüssel übersteht
einen Neustart (Datei `previews/<MAC>.key`). Im Entwicklungsmodus mit echten APs senden Auslöser nur mit eigenem Schalter.
Auslöser senden nicht, wenn der Verlauf einer Kurve oder eines Trends gerade nicht lesbar ist (nachgeholt beim nächsten
Takt), wenn `content.source` inzwischen `ap` ist, und während `sleeptime1/2` des AP (nachgeholt danach); auch ein
gescheiterter Versuch zählt für den Mindestabstand. Ein zurückgehaltenes Ergebnis eines Auslösers wird in der Ruhezeit
nicht nachgesendet, sondern danach nachgeholt.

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

**Anzeige der Wartezeit:** Bei "wartet" und nach "Probe senden" zeigen die Oberfläche und `content.expectedAt` die erwartete
Anzeigezeit aus `nextcheckin` des Etiketts ("erscheint gegen 14:32"), damit eine lange Wartezeit nicht wie ein Hänger
aussieht. Überschreitet die Wartezeit `nextcheckin` plus 2 min, wird der Status `error` mit Grund (Etikett offline,
Timeout).

Für alle Modi: **Ruhezeit** je Etikett (z. B. 23 bis 6 Uhr, nachholen danach), **Tagesgrenze** (Vorgabe 48 Sendungen,
danach nur noch per Befehl, Warnung), Zähler `content.sendsToday`.

**Tagesgrenze je Etikett (Version 0.1.2):** `content.trigger.maxPerDay` (ganze Zahl von 1 bis zum Instanzwert
`maxSendsPerDay`; leer oder gleich dem Instanzwert = Instanzwert) darf die Grenze für ein Etikett nur senken. Das Feld
"Höchstens pro Tag" zeigt daneben `content.sendsToday`; die Etikettkarte zeigt "Tagesgrenze erreicht", sobald der Zähler die
Grenze erreicht und der Auslöser nicht "nur per Befehl" ist. Es zählen alle Sendungen des Tages (auch per Befehl), gesperrt
werden nur Auslöser; Befehle senden weiter. Um Mitternacht beginnt der Zähler neu. Mindestabstand und Ruhezeit wirken
zuerst: Ein in der Ruhezeit zurückgehaltenes Ergebnis zählt erst, wenn es gesendet wird. Die Meldung in
`content.lastError` nennt die Grenze "of this tag", wenn sie vom Etikett kommt. Der AP verwirft byte-gleiche Bilder zusätzlich selbst
(01, 1.6). LUT bleibt "auto" (Teil-Update, voll beim ersten Update nach 03:00 UTC), wählbar je Etikett. Die AP-Einstellung
`sleeptime1/2` sperrt das Rendern auf dem AP zusätzlich zur Ruhezeit des Adapters; der Adapter sendet in dieser Zeit nicht und
zeigt den Grund an (01, 1.4). Zeitwerte im Layout (z. B. "Stand")
erzeugen keine Sendung, solange sich nur die Uhrzeit ändert, außer der Nutzer wählt das ausdrücklich.

## 3.10 Kurven aus dem Verlauf

`chart` liest per `sendTo('<history-Instanz>', 'getHistory', {id, options: {start, end, aggregate, count}})` aus
`influxdb.0`, `history.x` oder `sql.x` (Instanz wählbar, Vorgabe die Standard-History des Systems). Aggregation (Mittel,
Min/Max, Letzter) auf höchstens so viele Punkte wie Pixel der Kurvenbreite. Neuzeichnen im Takt der Aggregation, nicht bei
jedem Rohwert. JSON-Weg mit `line`-Folgen (gemessen: 226 Linien in 6,5 kB), bei Überschreitung der Grenzen Bildweg.

Modell (Etappe 5): `{type: "chart", x, y, w, h, series: [{source, color?, width?: 1 bis 3, style?: "line" | "step"}]`
(1 oder 2 Reihen), `hours`, `aggregate: "average" | "minmax" | "last"`, `min?`/`max?` (leer = automatisch), `grid?: {lines,
color?}`, `labels?: {font, size, color?, decimals?}`, `instance?}`. "Mittel" und "Min/Max" nutzen die Aggregation der
History-Instanz, "Letzter" liest roh mit Paging über den ganzen Zeitraum und nimmt den letzten Wert je Eimer (leere Eimer
übernehmen den letzten Wert, nur `null` unterbricht die Linie). Ohne Daten zeichnet die Kurve nur Gitter und "no data",
Ampel gelb. Erlaubte Instanzen: `history.N`, `influxdb.N`, `sql.N`; eine nicht laufende Instanz (`alive`) gilt sofort als Fehler, ein Fehler wird je Instanz und Datenpunkt mindestens 60 s gemerkt. Der Compiler bleibt synchron: Der Adapter liest den Verlauf vor dem Rendern (`HistoryReader`, Timeout 20 s, Cache
für eine Eimerdauer) und übergibt die Punkte samt gemeinsamem `now`. Die Datenpunkte einer Kurve lösen bei "bei Änderung"
nichts aus; gezeichnet wird im Takt der kleinsten Eimerdauer, mindestens im Mindestabstand.
`trend` mit Quelle Verlauf (`mode: "history"`, `windowMin`, `instance?`) vergleicht den aktuellen Wert mit dem letzten
Rohwert vor `windowMin` Minuten (`aggregate: "none"`, `count: 1`, `returnNewestEntries`), `tolerance` wie beim Vorwert.
Beleg Etappe 5: Kurve am Test-Etikett mit echten Werten aus `influxdb.0`, die im dev-server über eine Kopie in `history.0`
gelesen wurden (das Produktivsystem bleibt lesend; Abfrageformat von `influxdb` und `sql` per Unit-Test).

## 3.11 LED (gebaut 17.12.2026, Version 0.9.0)

**Befehl:** `cmd.led` und `sendTo('led')` nehmen `{color: "#rrggbb" | [bis 3 Farben], count, speed, pause, repeats, flash}` und bauen das
12-Byte-Muster für `/led_flash` (01, 1.9): je Gruppe Farbe in RGB332, ein Byte mit Abstand (hohes Halbbyte) und Anzahl (niedriges), Pause,
am Ende Runden minus 1, Zeiten je 100 ms. `cmd.ledStop` sendet Modus 0 mit einem gefüllten, unbenutzten Byte, denn der AP trägt die ersten
acht Byte als `hash` des Etiketts, und lauter Nullen sehen aus wie ein neu gestartetes Etikett. "Ohne Ende" und Dauerlicht gibt es nicht: Ein
ausgefallener Adapter könnte sie nicht beenden. Nur bei Etiketten mit `led`.

**Nacheinander mit den Bildern:** Der AP meldet "xfer complete" für Bild und LED gleich. Ein LED-Befehl geht deshalb erst hinaus, wenn an
keinem AP etwas offen ist, es wartet höchstens ein Muster (das neueste), und ein neues Bild wartet höchstens 2 Minuten auf den Abschluss.
`/led_flash` ist ein GET und wird nie wiederholt.

**Regel** (`settings.led`): blinkt, solange eine Bedingung gilt, in Mustern von rund 10 Minuten, die der Adapter vor ihrem Ende erneuert. Ein
Tastendruck heißt "gesehen" und schaltet sie aus, bis die Bedingung einmal falsch war. Obergrenze `maxMinutesPerDay` (10 bis 1440, Vorgabe
240), Ruhezeit des Etiketts als Vorgabe. Über Check-ins hinweg spielen Muster nur M3-Etiketten mit nRF-Firmware ab 44. Andere bekommen
Muster von rund 2 Minuten. Den Chip nennt der Typ nicht eindeutig; heute trennt die Versionsnummer, weil die EFR32-Firmware unter 44 liegt.

## 3.12 Tasten (gebaut 17.12.2026, Version 0.9.0)

Quelle ist WS `tags`, Feld `wakeupReason` (4 bis 13 = Taste 1 bis 10, 3 = NFC). Der Adapter schreibt `events.buttonN`, `events.lastButton`,
`events.buttonCount` und `events.nfc`.

**Zählregel:** Das Paar (MAC, `lastseen`) reicht nicht: Ein stehender Weckgrund bekommt neue `lastseen`, und zwei APs können für denselben
Check-in verschiedene Zeiten melden. Es zählt die Meldung des verbindenden AP, und zwar der Wechsel des Weckgrunds auf 3 bis 13, außer
derselbe Wert steht an einem anderen, verbundenen AP schon länger als 2 s. Bleibt er stehen, ist ein neues `lastseen` nur bei 3 bis 5 ein weiterer Druck, und nur 1
bis 15 s nach dem zuletzt gezählten. Nach einem Neustart zählt ein stehender Weckgrund nur mit `lastseen` mehr als 5 s nach dem gespeicherten
Zeitpunkt, bei den Weckgründen 6 bis 13 mehr als 6 Minuten.

**Aktionen** (`settings.buttons`): quittieren (`events.acknowledged`), einen Datenpunkt setzen oder umschalten, eine Nachricht über `telegram`,
`pushover`, `signal-cmb`, `whatsapp-cmb`, `email`, `pushsafer` oder `gotify`. Ein Druck, der älter als 5 Minuten ist, quittiert nur.

**Bild nach dem Druck:** Der Adapter zeichnet das zugewiesene Layout neu und sendet es bei Änderung, ohne Mindestabstand und Ruhezeit. Über
der Tagesgrenze gehen höchstens `maxPressSendsPerDay` (Vorgabe 20) solcher Bilder hinaus, danach wartet das Bild bis zum Folgetag
(`events.imageDue`). Inhaltsart 26 des AP wird nicht benötigt. Seiten per Taste: 3.13.

**"Zeit seit":** `format.since` (`day`, `hour`, `auto`) zeigt einen Zeitstempel als "vor 3 Tagen" in der Systemsprache, `use: "days"` vergleicht
Kalendertage in Bedingungen. Im Auslöser `change` zeichnet ein eigener Takt neu, sobald sich der Text ändert. Vorlage `acknowledge`.
Versionen bis 0.8.0 zeigen statt "Zeit seit" das Datum (`format.date`).

**NFC:** Einen Link auf den Chip zu schreiben, entfällt. In der Probe am M3-Etikett (Firmware 45) kam er beim Etikett an, die Firmware schreibt
ihn aber nicht auf den Chip (der Aufruf ist auskommentiert) und meldet trotzdem Erfolg.

## 3.13 Seiten, Hinweisseite, Vorlagen

- **Mehrere Seiten** je Etikett (gebaut 19.12.2026, Version 0.10.0): Seite 1 ist die Zuweisung in `content.layout`,
  `content.params` und `content.trigger`, die Seiten 2 bis 8 stehen in `content.pages` (JSON mit `pages`, `startName`,
  `plan`, `buttons`, `homeAfterMin`), je Seite Layout, Parameter, Auslöser ohne Ruhezeit und Höchstzahl (beide gelten von
  Seite 1 für alle Seiten) und eine Bedingung `when` wie im Layoutmodell. Zeitplan "Uhrzeiten" mit Wochentagen oder "Takt"
  (Minuten je Seite ab Mitternacht); eine Seite, deren Bedingung nicht gilt, wird übersprungen, ohne passende Seite gilt
  Seite 1. Jeder Wechsel ist eine Sendung: Planwechsel mit Herkunft "Auslöser" (Ruhezeit, Mindestabstand und Tagesgrenze
  wie jeder Auslöser), Taste mit Herkunft "Druck" (Bild nach dem Druck, 3.12), Seitenbefehl (`cmd.pageNext`,
  `cmd.pagePrev`, `cmd.pageHome`, `content.page`, `sendTo('page')`) wie `cmd.send`. Nach Taste oder Befehl kehrt das
  Etikett nach `homeAfterMin` (Vorgabe 10, 0 = aus) zur Planseite zurück; diese Rückkehr geht über die Tagesgrenze mit
  eigenem Zähler, gedeckelt mit `maxPressSendsPerDay`, danach als Planwechsel. Zustand je Etikett in
  `tags/<MAC>.page` im privaten Datenordner der Instanz (gezeigte Seite, Seite unterwegs, Rückkehr, Zähler, letzter gültiger Wert). Der Dialog
  zeigt die Sendungen am Tag aus `planBudget` (`getPagePlan`). Ältere Versionen lesen die Zuweisung von Seite 1 unverändert.
  Vorladen von Bildern auf das Etikett (`preloadtype`) geprüft und verworfen (Firmware: nur Taste 1 und 2 mit festem Bild,
  nur M3/EFR32, Löschen nur aller Bilder).
- **Hinweisseite** (gebaut 21.12.2026, Version 0.10.0): per `cmd.notice` (Text oder JSON, leer beendet) oder `sendTo('notice')`
  mit Text (Kopfzeile mit Titel, Symbol aus den mitgelieferten MDI-Schriften, Text mit Umbruch, zur Laufzeit gemessen, sonst mit
  "..." gekürzt) oder eigenem Layout; immer über den Bildweg. Mindestdauer `seconds` (Vorgabe 120, 0 = bis `noticeEnd`, höchstens
  24 h) ab dem Abholen durch das Etikett, optional LED (`led: true` = Akzentfarbe, oder ein Muster wie `sendTo('led')`). Während
  des Hinweises warten Auslöser, Planwechsel und Rückkehr zur Planseite; ein Tastendruck (nach dem Hinweis) quittiert ihn, `render`,
  `send`, `cmd.send` und Seitenbefehle beenden ihn, wenn sie senden; eine neue Zuweisung beendet ihn nicht. Danach zurück zur Seite, die das Etikett ohne Hinweis zeigen würde (gewünschte Seite,
  fällige Rückkehr zur Planseite, sichtbare Seite oder Planseite). Höchstens ein Hinweis je Etikett, ein neuer ersetzt den alten.
  Nicht in der Ruhezeit (außer `ignoreQuiet`), nicht bei AP offline, Schlafzeit des AP oder nicht erreichbarem Etikett (kein
  Nachholen), nicht ohne vorhandenes zugewiesenes Layout als Ziel der Rückkehr, höchstens `maxNoticesPerDay` (Instanz, Vorgabe 10, 0 = aus) je Etikett und Tag. Ein Hinweis, der nicht binnen
  10 min abgeholt wird, verfällt; eine gescheiterte Rückkehr wird wiederholt (AP wieder online, Ende der Schlafzeit, sonst alle
  5 min). States `cmd.notice`, `content.notice` (JSON des laufenden Hinweises), `content.noticesToday`; Zustand je Etikett in
  `tags/<MAC>.notice` im privaten Datenordner der Instanz.
- **Vorlagen mit Parametern:** Ein Layout erklärt Parameter (Text, Zahl, Datenpunkt, Farbe, Symbol); ein Etikett speichert nur
  Vorlage plus Werte. Beispiel: vier gleich aufgebaute Ansichten werden eine Vorlage mit Parametern Name, Datenpunkte und
  Symbol. Mitgelieferte Bibliothek (Datum, Wert mit Trend, 2/4 Felder, Füllstand, Kurve, Hinweis; seit 0.10.0 auch "Gäste-WLAN" und
  "Link als QR-Code" in allen Größen, die einen lesbaren Code tragen).
  Export/Import als JSON-Datei (Datenpunkt-Bindungen als Parameter, damit Vorlagen ohne private Pfade teilbar sind).
  Umsetzung (Etappe 5): Platzhalter `{{param.key}}` wirken in allen Zeichenketten eines Layouts (Texte, Datenpunkt-IDs
  aller Elemente und Bedingungen, Farben, Symbolname); **Zahlenfelder (Koordinaten, Bereiche, Schwellen) nehmen keine
  Parameter**. Ein Parameter ohne `default` ist Pflicht. Exportformat `{format: "openepaperlink-layout", schema: 1,
  layout}`: jede feste Datenpunkt-Bindung wird ein Parameter vom Typ `state` ohne Vorgabe, Bildpfade werden Parameter,
  `instance`, Testwerte und Versionszähler entfallen; der Import vergibt bei Namensgleichheit eine neue ID und überschreibt
  nie. Die Bibliothek (Datum, Wert mit Trend, 2 und 4 Felder, Füllstand, Kurve, Hinweis) entsteht seit der Version
  nach 0.6.1 beim Öffnen aus einem Generator (`src/lib/library/`) in allen 44 Größen der
  OpenEPaperLink-Tagtypes (`sizes.ts`, erneuert mit `scripts/build-tag-sizes.ts`); bis 0.6.1 lag sie als Dateien unter
  `lib/library/` (je 296x128 und 384x168). Die Schrift wird beim Kopieren nach 3.8 gewählt. Farbe `accent`: rot bei
  Paletten mit Rot, sonst gelb bei Paletten mit Gelb, sonst schwarz (bei `bpp` 1 immer schwarz).
- **Beispiel-Layouts (Version 0.1.2):** Die Bibliothek enthält zusätzlich sieben Beispiele (bis 0.6.1 je 296x128 und
  384x168, danach in allen Größen), mit
  Testwerten und Namen in allen Sprachen der Oberfläche: Wasserstand, Pflanzenpflege, Gruß mit Erinnerung, Spruch des
  Tages, Türen und Fenster, Gerätestatus und "läuft gerade". Ihre Datenpunkte sind Parameter vom Typ Datenpunkt ohne
  Vorgabe, also beim Zuweisen zu belegen; private Pfade stehen nicht darin.
- **Datenpunkt-Auswahl:** Parameter vom Typ Datenpunkt wählt man im Etikett-Dialog und im Editor über den Objektbrowser;
  Text, Präfix, Einheit und Ersatztext nehmen `{{state:<id>}}` auf, eingefügt per Knopf an der Schreibmarke (3.6). Der
  Renderer löst `{{state:<id>}}` in Texten sowie in Präfix, Einheit und Ersatztext von Werten auf; die IDs zählen als
  Datenpunkte des Layouts (Abonnement für den Auslöser "Änderung").

## 3.14 Überwachung

Je Etikett `status.lowBat`, `status.available` (Check-in mehr als `nextcheckin` + Frist `offlineGraceMin` überfällig,
Vorgabe 10 min; folgt jedem `nextcheckin`, auch wenn die Firmware es ohne Meldung verschiebt; schneller Anzeige-State ohne
Log und ohne Benachrichtigung, für die Meldung je Etikett siehe 3.14.7), je AP `info.online`. Sammelwerte
`info.connection` und Zähler. Gemeldet wird über die Glocke oder den eigenen Versand über einen Melder-Adapter (3.14.8, ab
0.10.0); dazu Batterie-Prognose (3.14.9) und Funk-Check (3.14.10). Kompatibel
mit `device-watcher` nach Eintrag dort.

Ab 0.1.6 überwacht der Adapter zusätzlich jeden AP (3.14.1 bis 3.14.5), ab der Korrektur vom 06.12.2026 auch die Stille
einzelner Etiketten (3.14.7). Er liest dafür nur: `/sysinfo`, die
`sys`-Meldungen der WebSocket-Verbindung und das AP-Log. Er schreibt nichts an die APs und ruft `get_ap_config` nicht
zusätzlich auf (dieser Abruf löst am AP einen UDP-Abgleich aus).

### 3.14.1 Versionen der APs

Gelesen aus `/sysinfo` beim Verbinden, nach einem Neustart, wenn das Funkmodul wieder online meldet (`apstate` 1 nach einem
anderen Wert), 60 s nach einer Antwort ohne Funkversion (höchstens 5 Mal) und einmal je Stunde; höchstens 6 Mal je Stunde
und AP, nie zweimal in einer Minute. Ereignisse innerhalb dieser Minute werden nachgeholt, nicht verworfen. Eine Antwort
ohne Funkversion (`ap_version` 0: Funkmodul startet noch, wird geflasht oder testet sich) überschreibt die bekannte
Funkversion nicht; `info.radioRead` zeigt das letzte gültige Lesen. Im Abfrage-Modus nur beim Abruf und stündlich.

### 3.14.2 Funkstille je AP

- **Beobachtet** sind die Etiketten, die sich in den letzten 24 h an diesem AP lokal gemeldet haben (`isexternal` false),
  und die Etiketten, deren letzte lokale Meldung an diesem AP war und die sich seitdem an keinem AP gemeldet haben (das
  größte `lastseen` aller Datensätze ist das lokale hier). Ein stilles Etikett fällt also nicht nach 24 h heraus; eines,
  das sich seit 24 h nur am anderen AP meldet, schon. Gemessen wird die letzte lokale Meldung (`lastseen`). Wandert ein
  Etikett zu einem anderen AP, zählt es am ersten weiter mit seiner letzten lokalen Meldung; so warnt ein AP mit totem
  Funkmodul, auch wenn seine Etiketten zum anderen AP wandern. Nach einem Adapterstart kennt der Adapter nur die
  Datensätze, die die APs dann melden; ein Etikett, das an einem AP nur noch extern ist, zählt dort nicht. Ausgenommen:
  Anzeige des AP, Tiefschlaf (`nextcheckin` 3216153600), gelöschte Einträge.
- **Erwartete Meldung:** `nextcheckin` des lokalen Datensatzes, wie er beim ersten Sehen dieses `lastseen` war. Spätere
  Änderungen ohne neue Meldung zählen nicht: Die Firmware setzt beim Start jedes überfällige `nextcheckin` auf Start + 60 s
  und im Leerlauf auf jetzt + Leerlauf (bis `maxsleep` min). **Nicht vertrauenswürdig** ist ein erstes Sehen, bei dem
  `lastseen` vor dem Start des AP liegt und `nextcheckin` zwischen Start und Start + 15 min (größter Leerlauf bei
  `maxsleep` 10 plus 60 s und Reserve); dann gilt `lastseen` als Erwartung. Ohne bekanntes `nextcheckin` ebenso.
- **Überfällig** ist ein Etikett, wenn die Uhr des AP (`currtime`) später ist als die erwartete Meldung + Puffer. Puffer
  automatisch wie die Ausfallregel der Firmware: `maxsleep`·60 + 300 s, mindestens 600 s (`maxsleep` 10: 15 min;
  `maxsleep` 0, Check-ins rund alle 40 s: 10 min). In der Nachtruhe ist `nextcheckin` das Fensterende, also kein Fehlalarm.
  Einstellung `checkinWatchMin`: 0 automatisch, über 0 fester Puffer in min, -1 aus.
- **Funkstille**, wenn alle beobachteten Etiketten überfällig sind: `health.noCheckin` true, eine Warnung ("AP "<key>": no tag
  checked in since <zeit> (<n> watched)", Zeit in Ortszeit des Adapter-Hosts, am selben Tag nur `HH:MM`, wie in 3.14.7) und eine Benachrichtigung (3.14.5).
  **Vorfall:** Bei der Warnung merkt sich der Adapter die neueste lokale Meldung der beobachteten Etiketten. Zurück
  genommen wird nur mit einer neueren lokalen Meldung (Info mit Dauer), mit dem Abschalten (`checkinWatchMin` -1) oder
  wenn kein Etikett mehr beobachtet ist (alle gelöscht, alle seit 24 h nur am anderen AP oder nach einem Adapterstart nur
  noch extern; Info "no tags left at the AP"). Ein Neustart des AP beendet den Vorfall nicht und meldet ihn nicht neu;
  beim Adapterstart mit `health.noCheckin` true gilt `health.lastCheckin` als Marke.
- Geprüft bei jeder Statusmeldung (alle 5 s), bei jeder Meldung eines Etiketts und je Minute, nur solange der AP online
  ist (ein AP offline behält den Zustand). Im ersten Pufferfenster nach dem Start des AP entsteht keine neue Warnung.
- Grenzen: Check-ins über BLE zählen mit (`get_db` zeigt den Weg nicht). Ist an einem AP nur ein Etikett beobachtet,
  löst seine Stille die Warnung aus; der Text nennt die Zahl der beobachteten Etiketten. Ein AP offline meldet nichts
  (nur `info.online`).
- Beispiel (Vorfall vom 02.12.2026, nachgestellt im Test): zwei Etiketten, `maxsleep` 10, Abstände 600 s und 554 s,
  letzte Meldung t0 mit `nextcheckin` t0 + 600 s: Warnung nach t0 + 25 min, Rücknahme mit der nächsten Meldung.
- Bewertet wird erst nach der ersten vollständigen Etikettenliste des AP: beim Adapterstart wird eine bestehende Warnung
  weder vorschnell zurückgenommen noch ein zweites Mal gemeldet.

### 3.14.3 Neustart und Absturz

- **Erkennen:** Die `sys`-Meldungen eines AP werden nacheinander verarbeitet, in der Reihenfolge des Eingangs; wartet
  schon eine, ersetzt die neue sie (höchstens eine wartende je AP, `uptime` ist monoton). Die Empfangszeit ist der
  Zeitpunkt des Eingangs. Startzeit des AP = Uhr des Adapters beim Empfang minus `uptime`, verglichen mit
  `health.bootTime`. Ein Neustart ist ein Rückgang von `uptime` über 5 s oder ein Sprung der Startzeit über 60 s. Nach dem
  NTP-Abgleich (`currtime` ab 10⁹) zählt ein Sprung nur, wenn er auch in der Startzeit aus der Uhr des AP
  (`currtime - uptime`) über 60 s liegt: Ein Stau der Verbindung mit anschließendem Schub alter Meldungen ändert diese
  Startzeit nicht, ein Stellen der AP-Uhr ändert die Startzeit des Adapters nicht. Eine Meldung mit älterer gültiger
  `currtime` als die zuletzt verarbeitete wird ganz übergangen. Nach jedem erkannten Neustart setzt die erste Meldung nach
  dem NTP-Abgleich die Startzeit aus der Uhr des AP neu, ohne Vergleich (ein Neustart zählt einmal); beim Adapterstart
  wird die erste Meldung mit `health.bootTime` verglichen. Das erkennt Neustarts mit und ohne Verbindungsabbruch (auch
  den stummen Abbruch nach einer Panic) und über einen Neustart des Adapters hinweg; ein Wiederverbinden ohne Neustart
  ergibt keinen. `health.bootTime` bleibt in der Uhr des Adapters.
- **Auswerten** ab `uptime` 45 s (Startzeile, Core-Dump und `crashed` entstehen erst nach dem NTP-Abgleich, bis 30 s).
  Quellen: `/sysinfo` (`resetreason`, `crashed`, Wechsel von `buildversion` oder `sha`), AP-Log über
  `GET /edit?edit=/log.txt` (Startzeile `Reboot. Reason: …`, die Zeile davor, `Crash in task …`), `logold.txt` nur, wenn
  `log.txt` die gesuchte Stelle nicht enthält (Rotation bei 10 KB); höchstens 2 Logabrufe je Stunde und AP, jede Datei
  zählt. Ohne Log zählt `/sysinfo` allein; ein so gezählter Absturz wird beim nächsten Lesen des Logs nicht noch einmal
  gezählt. `errMsg` `REBOOTING` kurz vor dem Abbruch vermerkt `restartText` als "announced by the AP".
- **Zuordnung ohne Zeitumrechnung:** Marke ist der Wortlaut der zuletzt verarbeiteten Startzeile (`health.logMark`);
  verarbeitet wird alles danach, über beide Dateien. **Erster Lauf** (Marke leer): nur Grundlinie, nichts Altes melden,
  `crashCount` 0; ist das Log noch nicht lesbar, wartet die Grundlinie auf das nächste Lesen.
- **Einordnung:** Absturz = Panic, `crashed` true, Watchdog, Task Watchdog, Other Watchdog, Brownout: `health.crashed`,
  `lastCrash`, `lastCrashText`, `crashCount` (alle Abstürze seit der Marke, auch Serien zwischen zwei Verbindungen), eine
  Warnung und eine Benachrichtigung. Geplant oder harmlos = nightly (`Nightly reboot`), user (`Reboot request by user`),
  update (Versionswechsel), ble (`BLE task hangs`), power (Power-on), external, unknown (Software ohne Logzeile): nur
  `lastRestart`, `restartReason`, `restartText` und ein Info-Eintrag.
- Stellt der Adapter beim eigenen Start einen Neustart fest, der vor seinem Start lag, gilt dasselbe; eine schon
  gemeldete Absturzzeit (`lastCrash`) wird nicht erneut gemeldet.
- **Funkmodul:** Meldet `apstate` länger als 10 min einen anderen Wert als 1, setzt der Adapter `health.radioDown`, schreibt
  eine Warnung und eine Benachrichtigung; zurück bei 1 (Info).
- Im Abfrage-Modus (keine `uptime`) setzt das erste Lesen die Grundlinie; danach erkennt der Adapter nur den Wechsel von
  `crashed` false auf true beim Stundenlesen und wertet ihn sofort aus: keinen zweiten Absturz in Folge und keinen
  geplanten Neustart.

### 3.14.4 Hinweis auf neue Firmware

- Schalter `firmwareCheck`, **Vorgabe aus**. Ohne Schalter fragt der Adapter nichts im Internet. An: einmal je 24 h
  (letzter Abruf in `update.checked`, ein Neustart des Adapters fragt nicht neu), erster Abruf 2 bis 10 min nach dem Start.
- Je Abruf und Repository: 1 × `api.github.com/repos/<repo>/releases?per_page=10`, 1 × Liste der Funkmodul-Firmware der
  gefundenen Release (`binaries/ESP32-C6/firmware_C6.json` oder `ESP32-H2/firmware_H2.json` nach den AP-Einstellungen,
  Eintrag 3, hex), 1 × `binaries/Tag/tagotaversions.json` = 3 Anfragen am Tag gegen 60 je Stunde. Nur GET, keine
  Zugangsdaten, User-Agent `ioBroker.openepaperlink/<version>`. Repository je AP aus `repo` der AP-Einstellungen (Vorgabe
  `OpenEPaperLink/OpenEPaperLink`), Build-Umgebung aus `env` der AP-Einstellungen, sonst aus `/sysinfo`.
- Auswahl: neueste Release ohne Entwurf und ohne Vorabversion mit `binaries.json`, `filesystem.json` und `<env>.bin`
  (die AP-Oberfläche nimmt auch Vorabversionen; ein Hinweis soll nur auf eine freigegebene Version zeigen). Vergleich nach
  `^v?(\d+)\.(\d+)` ganzzahlig (`2.100` neuer als `2.95`, `3.1` gleich `3.01`), ein Zusatz wie `-beta` zählt nicht.
- Etiketten: Typ als Hex (2 Stellen, ab 0x100 4 Stellen) im ersten Element von `tagotaversions.json`, Feld `version` (hex),
  bei `chroma`-Typen die Variante aus der MAC wie die AP-Oberfläche; Vergleich mit `ver` aus `get_db`.
- Ergebnis in `update.*` und `info.firmwareLatest`/`firmwareUpdate`, ein Info-Eintrag je neuer Version. Bei einem Fehler
  (Netz, 403, 429) bleibt der letzte Stand, Info im Log, neuer Versuch nach 24 h. Ausschalten leert die Hinweise.
- **Der Adapter spielt nie Firmware ein, lädt keine Firmware herunter und löst kein Update aus.** Grund: ein Fehler der
  Firmware trifft alle Etiketten am AP.
- Entwicklung und Tests: `OEPL_GITHUB_API` und `OEPL_GITHUB_RAW` in `dev-settings.json` lenken den Abruf auf ein lokales
  Double (nur Loopback-Adressen), der erste Abruf kommt dann nach 1 s.

### 3.14.5 Benachrichtigungen von ioBroker

- Definition in `io-package.json` unter `notifications` (Notification System des js-controller ab 5.0, `README.md`
  Abschnitt "Notification System"): Scope `openepaperlink`, Kategorien `apNoCheckin` (Funkstille), `apCrash` (Absturz),
  `apRadioDown` (Funkmodul länger als 10 min nicht online), je Schwere `alert`, und `tagNoCheckin` (Stille eines
  einzelnen Etiketts, 3.14.7, Schwere `notify`); ab 0.10.0 dazu `tagLowBattery` (Batterie schwach, `notify`) und
  `apUnreachable` (AP nicht erreichbar, `alert`, 3.14.8); `regex` leer, `limit` 10.
- Je Ereignis eine Meldung (`registerNotification`) beim Übergang in den Fehlerzustand, an derselben Stelle wie die
  Warnung im Log; keine bei Rücknahme, nächtlichem Neustart, Neustart auf Wunsch, Update und beim ersten Lauf. Ohne
  Notification System (alter js-controller) nur States und Log.
- Weiterleiten etwa an Telegram kann der Adapter `notification-manager` (Messenger mit
  `common.supportedMessages.notifications`); einfacher ist der eigene Versand (3.14.8). `notification-manager` löscht
  eine Meldung nach dem Weiterleiten aus dem Admin. `telegram` stellt sie nur Nutzern mit eingeschalteten
  Systemmeldungen zu und meldet sonst trotzdem Erfolg; die Meldung geht dann ohne Fehler verloren.

### 3.14.6 Fehlerberichte an die Entwickler (Sentry, ab 0.1.9)

Quellen (Stand 04.12.2026): `ioBroker/plugin-sentry` README und `build/index.js` (3.1.4, kurz PS), `@iobroker/plugin-base`
3.0.3 (vom Plugin geladen) `build/cjs/lib/PluginBase.js` (PB), `@iobroker/js-controller-adapter` 7.2.5 `build/cjs/lib/adapter/adapter.js` (JA),
`iobroker.js-controller` 7.2.5 `build/cjs/main.js` (JC), `@sentry/node`, `@sentry/node-core`, `@sentry/core` 10.78.0
`build/cjs/...` (SN, SNC, SC), Sentry-Doku `docs.sentry.io` (DOC).

**Anbindung.** Der Adapter nutzt das Sentry-Plugin des js-controllers (Plugin-System seit js-controller 3.0, PS README
"Automatic use of the plugin will occur when js-controller 3.0 is in use"; der Adapter verlangt ohnehin 6.0.11). Dafür steht in
`io-package.json` `common.plugins.sentry.dsn` (PS README, Abschnitt Konfiguration); der DSN ist öffentlich, er erlaubt nur
das Senden. Der Adapterprozess liest die Konfiguration aus der Datei `io-package.json` und startet das Plugin vor `ready`
(JA:7712-7718 und 7913-7937). Das Plugin setzt `release` fest auf `iobroker.openepaperlink@<version>` (PS:152), also die
Adapterversion. Der Adapter holt das Sentry-Objekt mit `getPluginInstance('sentry')?.getSentryObject()` und prüft es auf
Vorhandensein, weil die Plugin-Instanz auch bei abgeschaltetem Plugin besteht (PB `PluginHandler.js:220-226`, PS:261-263).
Mitgeliefert wird je nach js-controller `@sentry/node` 7 (js-controller 6.0 und 7.0, plugin-sentry 1.2.1 und 2.0.4) oder
10 (ab 7.1.0, plugin-sentry 3.x; `npm view iobroker.js-controller@<v> dependencies`). Der Adapter verwendet daher nur
Funktionen beider Fassungen: `captureException`, `withScope`, `flush` und einen Ereignis-Prozessor am globalen Bereich
(`getGlobalScope().addEventProcessor` in 10, `addGlobalEventProcessor` in 7). Der globale Bereich bleibt bestehen, wenn das
Plugin zur Laufzeit ab- und wieder eingeschaltet wird und Sentry dabei neu startet (JA:7408-7419); vor jeder Meldung prüft
der Adapter erneut, ob das Plugin aktiv ist.

**Abschaltwege für Nutzer** (PS README und PS:15-79, PB:154-200):

| Ebene | Weg |
|---|---|
| Instanz | `iobroker plugin disable sentry --instance openepaperlink.<n>` oder State `system.adapter.openepaperlink.<n>.plugins.sentry.enabled` auf `false`; im Admin das Sentry-Symbol der Instanz |
| Host | `iobroker plugin disable sentry` oder State `system.host.<name>.plugins.sentry.enabled` auf `false`; gilt laut PB:187-198 nur für Instanzen ohne eigenen State |
| System | Diagnose-Einstellung `system.config` `common.diag` auf `none` (im Admin bei den Systemeinstellungen: anonyme Nutzungsstatistik) |
| Objekt | `common.disableDataReporting` am Instanz- oder Host-Objekt |

Beim ersten Start legt jede Instanz einen eigenen State an, auch wenn sie den Wert des Hosts übernimmt (PB:129-136,
194-196); der Host-Weg wirkt danach nur noch für neue Instanzen. Die Diagnose-Einstellung wird beim Start des Plugins gelesen
und wirkt erst nach einem Neustart der Instanz. Schlägt der Start des Plugins einmal fehl (etwa `diag` `none`), schreibt die
Plugin-Basis `plugins.sentry.enabled` = `false` und loggt das einmal als Fehler (PB:129-136, 211-214); wird `diag` später
geändert, braucht es `iobroker plugin enable sentry --instance openepaperlink.<n>` und einen Neustart der Instanz.
In GitHub Actions (`CI` gesetzt) und in `@iobroker/testing` ab 6.3.0 (`diag` `none`) sendet das Plugin nicht (PS:23-26).

**Was gemeldet wird.**
- Abstürze automatisch: nicht gefangene Ausnahmen und nicht behandelte Promise-Ablehnungen (Standard-Integrationen von
  Sentry, SNC `sdk/index.js:40-41`). Beide beenden den Adapter mit Exit-Code 6 (JA:7938-7985); der js-controller startet nach
  30 s neu und nach dem dritten Absturz innerhalb von 10 min nicht mehr (JC:3045-3090).
- Gezielt gemeldet (`reportError`, Bereich als Schlagwort `area`):

| Bereich | Stelle | Gemeldet |
|---|---|---|
| `handler` | Ereignis-Handler des Adapters (`safe`: State-Änderung, Nachricht, AP-Ereignisse, Takt, Überwachung, Firmware-Hinweise) | nur Programmfehler |
| `command` | Befehle über `sendTo` und die Oberfläche (`onMessage`, Antwortpfade der Editor-, Bibliotheks- und VIS-Befehle) | nur Programmfehler |
| `render` | Rendern eines Layouts (Content-Service, Auslöser) | nur Programmfehler |
| `send` | Senden an den AP (äußerer Fehlerpfad des Content-Service) | nur Programmfehler |
| `trigger` | Auslöser-Kette je Etikett | nur Programmfehler |
| `decode` | Auswerten von AP-Daten: Vorschau dekodieren, VLW-Schrift des AP lesen | jeder Fehler außer erwarteten |
| `package` | mitgelieferte Dateien nicht lesbar (Pixelschrift, Symbolschrift) | jeder Fehler außer erwarteten |

  "Programmfehler" sind `TypeError`, `ReferenceError` und `RangeError`. **Nie** gemeldet (erwartete Zustände): Netz- und
  Zeitfehler (`code` aus `ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`, `EHOSTUNREACH`, `ENETUNREACH`, `EHOSTDOWN`, `ENOTFOUND`,
  `EAI_AGAIN`, `EPIPE`, `ECONNABORTED`, `UND_ERR_*`, auch als `cause.code` eines `TypeError: fetch failed`; `TimeoutError`,
  `AbortError`, `HttpTimeoutError`, `HttpStatusError`), Sperren (`WriteBlockedError`), Eingaben und
  Layouts der Nutzer (`ParamError`, `ExchangeError`, Prüfmeldungen), ein AP, der kurz fehlt oder neu startet, Funkstille,
  Abbrüche einer geschlossenen Warteschlange beim Beenden. Diese bleiben bei Log, `health.*` und den Meldungen (3.14.2 bis
  3.14.5). Das Plugin verwirft zusätzlich `SyntaxError` und Dateisystemfehler wie `ENOSPC` (PS:198-226).

**Fangstellen im Code (Stand 0.1.8) und Einordnung.** Zeilen aus `src/` und `packages/render/src/` ohne Tests.

| Gruppe | Stellen | Einordnung | Begründung |
|---|---|---|---|
| Handler | `main.ts:503` (`safe`) | unerwartet (`handler`) | Handler sollen nicht scheitern; was hier ankommt, hat kein eigenes `catch` |
| Befehle | `main.ts:1608`, `import/vis-api.ts:96`, `ui/library-api.ts:173`, `ui/editor-api.ts:183` | unerwartet (`command`) | Prüffehler werden vorher als Antwort geliefert, eine Ausnahme ist ein Fehler im Ablauf |
| Rendern | `content/content-service.ts:818`, `trigger/trigger-scheduler.ts:567` | unerwartet (`render`, `trigger`) | Layout- und Parameterfehler kommen als `ParamError` oder vorher (`:794`, `:799`) |
| Senden | `content/content-service.ts:1158` | unerwartet nur bei Programmfehlern (`send`) | sonst Netz oder AP, dafür `content.lastError` |
| Auslöser-Kette | `trigger/trigger-scheduler.ts:603` | unerwartet (`trigger`) | letzte Stelle vor dem Verlust des Fehlers |
| Auswerten von AP-Daten | `preview/preview-service.ts:95`, `content/content-service.ts:1774`, `:1790` | unerwartet (`decode`) | Format der Firmware geändert oder Dekoder falsch; ein Log-Hinweis allein fällt nicht auf |
| Mitgelieferte Dateien | `content/content-service.ts:1910`, `ui/editor-api.ts:40`, `import/vis-api.ts:151` | unerwartet (`package`) | Paket unvollständig |
| Netz, AP, WebSocket, UDP | `main.ts:298, 586-613, 1190, 1267-1460, 1540-1587`; `content/content-service.ts:975-1045, 1075, 1157, 1735, 1879`; `ap/ap-client.ts:556-763`; `ap/discovery.ts:91-164`; `ap/http.ts:120-166`; `ap/http-queue.ts:121-130`; `ap/health-service.ts:476-480`; `ap/firmware-hints.ts:181, 427`; `ui/font-api.ts:413-449, 568`; `ui/ui-api.ts:413-546, 597, 845`; `preview/preview-service.ts:83` | erwartet | AP neu gestartet, Funk, Netz, Zeitlimit; sichtbar in `info.online`, `health.*`, `content.state` |
| Eingaben, Layouts, Dateien der Nutzer | `main.ts:113, 407, 540, 551, 1130, 1148, 1288, 1308, 1469, 1521, 1559`; `content/content-service.ts:763, 794, 799, 872, 1813, 1823, 2007`; `trigger/trigger-config.ts:64-77`; `trigger/trigger-scheduler.ts:313-333, 468`; `ui/ui-api.ts:82, 196, 218, 637, 702, 720`; `ui/layout-api.ts:259-374`; `ui/library-api.ts:196-301`; `import/vis-api.ts:137-276`; `import/vis-import.ts:678`; `ap/write-guard.ts:51, 104`; `ap/dev-settings.ts:28, 41`; `ui/ap-fields.ts:103-119`; `ui/font-api.ts:247, 304, 529`; `ui/editor-api.ts:145`; `packages/render/src/exchange.ts:282` | erwartet | Antwort mit Fehlertext an Nutzer, Oberfläche oder `content.lastError` |
| ioBroker und andere Instanzen | `main.ts:401, 662`; `content/content-service.ts:304, 859, 1839`; `history/history-reader.ts:121-293`; `trigger/trigger-scheduler.ts:387-409`; `ui/ui-api.ts:811-828`; `import/vis-api.ts:216`; `preview/preview-service.ts:49` | erwartet | Datenbank, Verlaufsadapter oder Benachrichtigung nicht verfügbar; Umgebung, nicht Code |
| Datenformat vom AP | `ap/ap-client.ts:763` (WebSocket-Nachricht kein JSON), `content/pixel-vlw-files.ts:106` (Vergleich) | erwartet | Teilnachrichten und abweichende Dateien kommen vor und werden verworfen bzw. neu geladen |
| Beenden | `main.ts:1792` (`onUnload`), `ap/http-queue.ts:71` (`queue closed`) | erwartet | Prozess endet ohnehin |
| Zustandsmeldungen ohne Ausnahme | Warnungen in `main.ts`, `content/content-service.ts`, `ap/health-service.ts`, `preview/preview-service.ts:116`, `ui/font-api.ts:429, 438` | nicht gemeldet | keine Ausnahme; Log, States und Meldungen (3.14.2 bis 3.14.5) |

**Datenschutz (vor dem Senden, im Adapter).** Ein Ereignis-Prozessor am globalen Bereich (läuft für jedes Ereignis, auch
Abstürze, nach den Integrationen und vor dem Filter des Plugins am aktuellen Bereich, SC `utils/prepareEvent.js:35-47`,
`utils/scopeData.js:67-72`, PS:193-194) baut jedes Ereignis mit einem Frame des Adapters neu auf und übernimmt nur:
- `event_id`, `timestamp`, `platform`, `level`, `release`, `dist`, `sdk`, `fingerprint`, `environment`;
- `exception.values[]` mit `type`, bereinigtem `value`, `mechanism` (nur `type`, `handled`, `source`, `exception_id`,
  `parent_id`) und Frames (`function`, `lineno`, `colno`, `in_app`, Dateiname; ohne `abs_path`, `module`, Quelltextzeilen
  und Variablen); verkettete Fehler (`cause`) genauso;
- `message` und `logentry` bereinigt;
- Tags `version`, `jsControllerVersion`, `osPlatform`, `nodejsVersion`, `plugin-sentry`, `objectDBType`, `statesDBType`,
  `area`; `installedFrom` nur als `npm`, `url`, `github` oder `file`;
- `contexts.os` (`name`, `version`), `contexts.runtime`, `contexts.trace`;
- `user.id` (die anonyme Installations-ID von ioBroker, PS:190-192);
- dazu immer ein leeres `user.geo` und `sdk.settings.infer_ip = never`. Grund: Sentry leitet sonst aus der Absenderadresse
  Land und Stadt ab und speichert sie am Ereignis, auch wenn "Prevent Storing of IP Addresses" an ist (Probe im dev-server
  am 04.12.2026: `infer_ip` allein reichte nicht, erst das leere `user.geo` ergab `geo: null`).

Alles andere entfällt, vor allem `server_name` (Hostname, SNC `sdk/client.js:14`), Breadcrumbs (Konsole und ausgehende
HTTP-Anfragen samt AP-Adresse), `contexts.node_system_error` (enthält Adresse und Port der Gegenstelle,
SNC `integrations/systemError.js:25-36`), `contexts.device`, `contexts.culture`, `modules`, `extra`, `request`. `debug_meta`
entsteht erst nach den Prozessoren und nur mit Debug-IDs (SC `utils/prepareEvent.js:50, 89-116`); das Paket hat keine.

Dateinamen der Frames: Pfade unterhalb des Adapterordners oder des in `build/main.js.map` genannten Quellordners werden
`iobroker.openepaperlink/<relativer Pfad>` (etwa `iobroker.openepaperlink/src/main.ts`), Pfade unter `node_modules/` ab dem
letzten `node_modules/`, alle anderen `<path>`; `\` wird `/`. Der Paketname bleibt im Dateinamen, weil der Filter des
Plugins nur Ereignisse mit einem Frame des Adapters durchlässt (PS:137-139, 228-250). `in_app` ist `true` genau für Frames
des Adapters ohne `node_modules/` (Sentry selbst setzt es für Pfade unter `node_modules/` auf `false`,
SC `utils/node-stack-trace.js:5-12`). Sentry liest Frames aus `error.stack` ab der zweiten Zeile; eine mehrzeilige Meldung
mit Zeilen wie "at X (Y)" ergibt deshalb Schein-Frames. Ein Frame zählt nur als echt, wenn sein Dateiname ein Node-Interna,
ein absoluter Pfad oder ein Dateiname mit Skript-Endung ist; sonst wird der Dateiname `<path>` und der Funktionsname
entfällt. Funktionsnamen bleiben nur, wenn sie wie Code aussehen (Bezeichner, auch mit `async`, `new`, `[as x]`,
`(index n)`), und laufen durch die bekannten Werte.

Texte (Meldungen, `value`, `message`, nicht die Dateinamen) werden in dieser Reihenfolge bereinigt. Grundlage ist die
volle Meldung der ursprünglichen Ausnahme samt `cause`-Kette, weil Sentry 7 Werte vor den Prozessoren auf 250 Zeichen
kürzt (`@sentry/core` 7 `utils/prepareEvent.js:123-143`) und ein abgeschnittener Wert einer Regel entgehen könnte. Passt
die Ausnahme nicht zum Wert, entfällt bei einem gekürzten Wert (Ende `...`) das letzte, angeschnittene Wort. Texte über
4 000 Zeichen werden vorher an einer Wortgrenze gekürzt (Laufzeit der Regeln).
1. bekannte Werte der Instanz ohne Rücksicht auf Groß- und Kleinschreibung: State-IDs aus Auslösern `<id>`, Etikett-MACs
   (auch mit `:` oder `-`) `<mac>`, AP-Adressen, -Schlüssel und -Namen `<ap>`, Etikett-Namen `<name>`; Werte unter
   3 Zeichen bleiben;
2. `data:`-URLs `<data>`, Base64-Folgen ab 40 Zeichen `<data>`, JSON-artige Abschnitte (`{` bis zur passenden `}`) `<json>`;
3. Text in Anführungszeichen (`'`, `"`, `` ` ``) `<value>`, außer dem Eigenschaftsnamen in Node-Meldungen `(reading 'x')`
   und `(setting 'x')`, wenn er wie ein Bezeichner im Code aussieht (Kleinbuchstabe, `_` oder `$` am Anfang, höchstens
   40 Zeichen, keine Hex-Folge ab 12 Zeichen);
4. URLs `<url>`; E-Mail-Adressen `<email>`;
5. IPv4 (auch mit Port) `<ip>`; MACs mit Trennzeichen und Hex-Folgen ab 12 Zeichen `<hex>` (auch direkt nach `_`); IPv6 (mindestens zwei `:` und
   ein Hex-Buchstabe oder `::`; Uhrzeiten wie `12:34:56` bleiben) `<ip>`;
6. der Name nach `getaddrinfo` `<host>`; Hostnamen mit lokalen Endungen (`.local`, `.lan`, `.home`, `.box`, `.internal`,
   `.localdomain`) `<host>`;
7. ioBroker-IDs: drei oder mehr durch Punkte getrennte Teile, davon mindestens zwei mit Buchstaben (auch Umlaute, `_`,
   `-`), etwa `enum.rooms.x`, `script.js.x`, `adapter.0.pfad`, `system.adapter.x.0` `<id>`; Versionsnummern (`7.2.5`,
   `v22.11.0`), Dateinamen (`main.ts`) und Ketten ab `this.` bleiben;
8. Dateipfade `<path>`;
9. Kürzung auf 500 Zeichen.
Etiketten-Inhalte und Bilddaten erreichen ein Ereignis damit nur als Platzhalter. Grenzen der Regeln: Freitext ohne
Anführungszeichen, der kein bekannter Wert ist (etwa ein unbekannter Name), IDs und Pfade mit Leerzeichen (nur der Teil
bis zum Leerzeichen wird ersetzt) und zweiteilige Hostnamen ohne lokale Endung bleiben stehen; die eigenen Meldungen des
Adapters setzen Namen deshalb in Anführungszeichen.

**Erwartete Fehler** verwirft der Prozessor auch dann, wenn sie Sentry ohne gezielte Meldung erreichen (unbehandelte
Ablehnung, Absturz): gleiche Prüfung wie bei der gezielten Meldung, an der ursprünglichen Ausnahme.

Der Prozessor fängt jeden eigenen Fehler und verwirft das Ereignis dann (`null`); sonst würde Sentry seinen Fehler als
internes Ereignis ohne Prozessoren senden (SC `client.js:647-660`).

Nicht durch Prozessoren laufen Sitzungsmeldungen (Anzahl gesunder und abgestürzter Läufe je Release, SC `client.js:621`),
Berichte über verworfene Ereignisse (nur Zählungen) und die Kopfzeilen eines Umschlags (Release, Umgebung, öffentlicher
Schlüssel). Sie enthalten keine der oben genannten Daten; die Umgebung ist dort immer `production`. Wird das Plugin zur
Laufzeit abgeschaltet, bleibt der Sentry-Client bis zum Neustart offen; er sendet dann noch Berichte über verworfene
Ereignisse (nur Zählungen, alle 60 s, wenn es welche gab).

**Umgebung.** `environment` ist `development`, wenn die Instanz mit den Entwicklungseinstellungen läuft (Datei
`dev-settings.json` im Datenverzeichnis der Instanz mit dem Schlüssel `OEPL_DEV_MODE` `mock` oder `echt`; die Datei legt nur
die Entwicklungsumgebung an), sonst `production`. Der Prozessor setzt den Wert, Sentry
lässt das zu (SC `utils/prepareEvent.js:57-60` füllt ihn vorher).

**Flutschutz je Instanz.** Ein gleicher Fehler (Schlüssel aus Bereich, Typ, bereinigter Meldung ohne Ziffern und erstem
eigenen Frame) höchstens **einmal je 24 h**; insgesamt höchstens **3 Ereignisse je Stunde** und **10 je 24 h**; Abstürze
zählen mit. Gezählt wird im Prozessor erst, wenn das Ereignis die Prüfungen des Plugins bestehen wird (Plugin aktiv, kein
`SyntaxError`, kein Dateisystemfehler, ein Frame des Adapters; nachgebildet nach PS:198-250); was das Plugin ohnehin
verwirft, verbraucht nichts. Die Zeitpunkte und Prüfsummen der Schlüssel stehen in `report-budget.json` im Datenverzeichnis
der Instanz und überstehen Neustarts; Einträge mit einem Zeitpunkt mehr als 1 h in der Zukunft (Uhr zurückgestellt, Gerät
ohne Echtzeituhr) werden verworfen, eine unlesbare Datei gilt als leer. Gleiche Folgeereignisse verwirft schon Sentrys Dedupe-Integration vor dem Prozessor (dev-server D5).
Ereignisse, die Sentry beim Versand verwirft (Ratenlimit, offline), sind bereits gezählt. Ein Fehler im 40-s-Takt der
Etiketten erzeugt so ein Ereignis am Tag, eine Absturzschleife (drei Abstürze in 10 min, dann kein Neustart, JC:3045-3090) höchstens drei.

**Senden beim Beenden.** Nach einem Absturz ruft der Adapter-Kern `unload` auf (nur wenn der Adapter bereit war,
JA:1180-1181), wartet darauf höchstens `common.stopTimeout` (Vorgabe 500 ms, JA:1150-1216), beendet dann die Plugins und
die Datenbanken und ruft `process.exit` nach weiteren 500 ms (JA:535-597). Sentry 10 wartet nicht (SNC
`integrations/onuncaughtexception.js:39-46`); Sentry 7 (js-controller 6.0 und 7.0) beendet den Prozess dagegen selbst nach
dem Senden, auch wenn andere Handler registriert sind (`@sentry/node` 7 `integrations/onuncaughtexception.js:12, 83`). `onUnload` startet deshalb als Erstes `flush` und wartet darauf höchstens 1 s;
das Zeitfenster bis zum Ende ist mindestens `stopTimeout` + 500 ms.

**Lesbare Fehlerzeilen.** Zur Laufzeit: Das Plugin installiert `source-map-support` (PS:125-132, ebenso 1.2.1 und 2.0.4),
`build/main.js.map` liegt im Paket; Frames zeigen damit auf `src/**/*.ts` und `packages/render/src/**/*.ts` mit Zeile. Kein
Upload beim Release und kein Sentry-Zugang. Grund: Sentry rät von `source-map-support` zusammen mit hochgeladenen Maps ab
(DOC `platforms/javascript/guides/node/sourcemaps/troubleshooting_js`, Abschnitt "Verify You Aren't Using the
`source-map-support` Package": "The Sentry Node.js SDK generally works well with the source-map-support package if you don't
already have source maps uploaded to Sentry"), und das Plugin installiert es immer.

**Compact-Modus.** Teilen sich mehrere Adapter einen Prozess (`compact` in `io-package.json`), teilen sie auch Sentry. Der
Adapter meldet dann nichts gezielt; der Prozessor am globalen Bereich bleibt aktiv und bereinigt jedes Ereignis mit einem
Frame des Adapters, auch einen Absturz in seinem Code, gleich an welchen DSN es geht. Ereignisse ohne Frame des Adapters
lässt er unverändert; das prüft er zuerst und nur an den Dateinamen der Frames, ein Fehler dabei lässt das Ereignis
ebenfalls unverändert. Der Prozessor wird einmal je Sentry-Modul angelegt und fragt den Reporter der laufenden Instanz.

**Serverseitig (Projekt in Sentry).** Keine IP-Adressen speichern, Data Scrubber mit Standardregeln, zusätzliche Regeln
"IP- und MAC-Adressen aus Fehlermeldung und Nachricht entfernen" und "`server_name` entfernen" (DOC
`security-legal-pii/scrubbing/server-side-scrubbing`, `.../advanced-datascrubbing`). Der Schlüssel lässt sich in Sentry
jederzeit abschalten, dann nimmt Sentry nichts mehr an.

### 3.14.7 Stille je Etikett (ab der Korrektur vom 06.12.2026)

- **Heimat-AP** eines Etiketts ist der AP mit dem neuesten lokalen Datensatz, ohne lokalen der mit dem neuesten externen.
  Gerechnet wird mit dessen Datensatz und Uhr. Meldet sich das Etikett an einem anderen AP neuer, ist es nicht still (es
  ist gewandert).
- **Erwartung** wie in 3.14.2 (erstes Sehen, Regel "nicht vertrauenswürdig"). **Abstand** = Erwartung minus letzte
  Meldung, unbekannt, wenn die Erwartung nicht vertrauenswürdig ist.
- **Still**, wenn die Uhr des Heimat-AP später ist als Erwartung + Frist. **Frist** = der größere Wert aus 60 min und dem
  Abstand, höchstens 24 h. Grund für 60 min: In einer Messung vom 06.12.2026 (60 min, 11 aktive Etiketten) lag der
  größte Abstand bei 100 s, am 30.11.2026 mit `maxsleep` 10 bei 687 s; 60 min sind mehr als das Fünffache. Etiketten mit
  langer Schlafzeit bekommen ihren eigenen Abstand als Frist und lösen so keinen Fehlalarm aus. Der Deckel von 24 h hält
  ein Etikett mit einer Erwartung in ferner Zukunft nicht unbegrenzt unbemerkt.
- **Gemeldet nur, wenn** (a) jeder AP online mit seinem ersten vollständigen Abgleich oder offline ist und der Heimat-AP
  online und abgeglichen ist, (b) der Heimat-AP keine laufende Funkstille-Warnung hat (3.14.2) und (c) ein anderes Etikett
  sich am Heimat-AP lokal nach Erwartung + Frist gemeldet hat. Damit gibt es bei einem AP offline oder ganz still keine
  Einzelmeldungen; ein AP mit nur einem Etikett meldet über 3.14.2.
- **Ausgenommen** wie in 3.14.2: Anzeige des AP, Tiefschlaf, gelöschte Einträge, Einträge ohne gültiges `lastseen`. Mit
  `checkinWatchMin` -1 aus; ein Puffer über 0 ändert die Frist je Etikett nicht.
- **Folgen:** `tags.<MAC>.status.noCheckin` true, eine Warnung ("Tag "<alias>" (<MAC>): no check-in since <zeit>, expected
  <zeit>", ohne Alias nur die MAC; "expected" nur bei vertrauenswürdiger Erwartung mindestens 1 min nach der letzten
  Meldung; Zeiten der Überwachungsmeldungen in Ortszeit des Adapter-Hosts, am selben Tag nur `15:39`, sonst
  `2026-12-03 23:05`) und eine
  Benachrichtigung `tagNoCheckin` (3.14.5). **Höchstens eine je Etikett und Vorfall.**
  Ende mit einer neueren Meldung an irgendeinem AP (Info mit Dauer, keine Benachrichtigung), beim Abschalten der
  Überwachung (State false, Info) und beim Löschen des Etiketts (Info). Ein Neustart des AP oder des Adapters beendet den
  Vorfall nicht; beim Adapterstart mit `status.noCheckin` true gilt `status.lastSeen` als Marke.
- Geprüft bei jeder Meldung eines Etiketts und je Minute.
- Nach der Installation einer Version mit dieser Regel meldet der Adapter jedes schon stille Etikett einmal.

### 3.14.8 Meldeweg und eigener Versand (ab 0.10.0)

- Einstellung `monitorChannel`: `bell` (Vorgabe, auch für Instanzen ohne die Einstellung) = nur Glocke wie bisher;
  `messenger` = eigener Versand über den Baustein der Tasten-Nachrichten an eine Instanz von `telegram`, `pushover`,
  `signal-cmb`, `whatsapp-cmb`, `email`, `pushsafer` oder `gotify` (`monitorInstance`, `monitorRecipient`), mit
  `monitorKeepBell` (Vorgabe an) zusätzlich die Glocke. Schalter je Ereignis (`monitorBattery`, `monitorTagSilent`,
  `monitorAp`, `monitorRecovered`); ein Schalter aus gilt auch für die Glocke.
- Ereignisse: Batterie schwach (`status.lowBat`, Schwelle `lowBatVoltage`, bei Etiketten mit Spannungsstufen höchstens
  2,55 V; Ende nach 48 h mindestens 0,1 V über der Schwelle oder bei Batteriewechsel, danach 24 h Sperre), Etikett stumm
  (3.14.7), Funkstille, Absturz, Funkmodul (3.14.2, 3.14.3) und AP nicht erreichbar (`info.online` false länger als
  `monitorApOfflineMin`, Vorgabe 10 min, im Abfrage-Modus mindestens zwei Abfragen plus 60 s; Verbindungen unter 2 min
  zählen nicht als Rückkehr). Keine Einzelmeldungen der Etiketten eines nicht normal laufenden AP.
- Je Vorfall eine Nachricht und eine für "wieder da" (nur eigener Versand). Vorfälle stehen in
  `iobroker-data/openepaperlink.<n>/monitor/incidents.json` (Merker "wird gesendet" vor dem Senden, kein zweites Senden
  nach einem Absturz). Start: nach dem ersten Abgleich aller APs (spätestens nach 3 min) Abgleich mit dem gespeicherten
  Stand; Datei älter als 1 h = Vorfälle still verworfen; erster Lauf und neuer Empfänger: eine Sammelnachricht.
- Grenzen: Bündelung 60 s, höchstens 1000 Zeichen je Nachricht, `monitorMaxPerHour` (Vorgabe 6), 24 je Tag, je
  Vorfallschlüssel 3 Vorfälle in 24 h, danach nur die Glocke. Nachtruhe für Batterie-Meldungen (`monitorBatteryNight`,
  `monitorNightStart`/`monitorNightEnd`, Vorgabe 22:00 bis 07:00; Beginn gleich Ende = aus, ungültige Zeit = aus mit
  Warnung). Melder läuft nicht: bis 15 min zurückhalten, danach verwerfen mit Warnung; Ablehnung ohne Wiederholung, eine
  Warnung je Stunde.
- Texte in der Systemsprache (11 Sprachen), Etikett mit Namen, ohne Namen mit MAC; IP-Adressen und Hostnamen werden vor
  dem Senden entfernt.
- States `info.monitorOpen`, `info.monitorSentToday`, `info.monitorLastMessage`.

### 3.14.9 Batterie-Prognose (ab 0.10.0)

- Aufzeichnung je Etikett im Datenordner der Instanz (`monitor/tags/<MAC>.json`, laufender Tag in `monitor/today.json`,
  stündlich und beim Beenden geschrieben): je Tag Spannung am Tagesende, kleinste und größte Spannung, Temperatur,
  Median von RSSI und LQI, Zahl der Meldungen; nur Datensätze, die das Etikett direkt meldet (`isexternal` false).
  Höchstens 400 Tage und 64 KiB je Etikett, gelöscht mit dem Etikett. Die ioBroker-Sicherung enthält den Ordner nicht.
- Messart aus Bauart und beobachteten Werten: Stufen (M2 mit Spannungswächter, 2150 bis 2600), binär (UC8151, 2100/3000),
  mV (M3, BLE), mV mit Lastwechsel (Chroma). Stufen und binär: nur Stufentext; Chroma unter 2,65 V: "Grenzbereich".
- Zahl: Theil-Sen über die Tageswerte der letzten 90 Tage seit dem letzten Batteriewechsel (Neustart des Etiketts mit
  mindestens 0,1 V Anstieg), ohne kalte Tage (Tiefsttemperatur mehr als 5 °C unter dem Median), Vertrauensbereich 80 % nach
  Sen (1968); Zeit bis 2,2 V. Erst ab 28 Tagen Spanne und 14 Werten, sonst "keine Aussage" mit Grund.
- States `status.batteryForecast`, `batteryForecastMin`, `batteryForecastMax` (Monate, ohne Zahl ohne Wert),
  `batteryForecastText`, `batteryChanged`; Anzeige im Etikett-Dialog ("Batterie und Funk") und auf der Etikettenkarte.

### 3.14.10 Funk-Check (ab 0.10.0)

- Je Tag der Median von RSSI (nur Tage mit mindestens 12 Meldungen). "Schlecht erreichbar" bei mindestens 3 von 7 Tagen
  unter -85 dBm (Grenze wie der Hinweis "weak signal" der AP-Oberfläche), Ende bei höchstens 1 Tag darunter und Median der 7
  Tage mindestens -82 dBm, "keine Aussage" unter 3 Tagen. Keine Nachricht, nur `status.signalCheck`, `status.weakSignal`,
  `status.rssiMedian`, Dialog und Karte.

## 3.15 Skript-Schnittstelle

`sendTo('openepaperlink.0', <befehl>, <daten>)`, Antwort immer, wenn `obj.callback` gesetzt ist, auch bei Fehlern
(`{ok, error, ...}`). Voraussetzung in `io-package.json`: `common.messagebox: true` bzw. `common.supportedMessages.custom: true`,
dazu `supportedMessages.help`. Die Liste steht an einer Stelle im Code (`src/lib/ui/commands.ts`); `help`, diese Tabelle und das
Handbuch (Kapitel 10) nennen dieselben Befehle, ein Test vergleicht sie.

**Etikett über den Namen (ab 0.10.0):** Jeder Befehl mit `mac` nimmt statt dessen `tag`: eine MAC oder den Namen eines Etiketts (ohne
Groß- und Kleinschreibung, Leerzeichen am Rand entfernt). Gesucht wird im Alias der APs, kurz nach dem Start auch im Objektnamen von
`tags.<MAC>`. Mehrere Treffer: `tag name is not unique: <n> tags`, keiner: `unknown tag <tag>`. `mac` hat Vorrang.

| Befehl | Daten | Wirkung |
|---|---|---|
| `help` | - | Liste aller Befehle `{ok, help, commands: [{command, write, summary}]}` (`supportedMessages.help`), gleich dieser Tabelle |
| `render` | `{mac, layout, params?, force?, forceImage?}` | rendern und senden (Herkunft "Befehl"); ändert die Zuweisung nicht |
| `send` | `{mac}` | die Zuweisung senden wie `cmd.send` (ab 0.10.0) |
| `notice` | `{mac, text \| layout, title?, icon?, color?, params?, seconds?, led?, ignoreQuiet?}` | Hinweisseite (3.13), Antwort von `render` plus `{notice, seconds, replaced, truncated?, ledError?}` (ab 0.10.0) |
| `noticeEnd` | `{mac}` | Hinweis sofort beenden und zurückkehren, `{ok, ended}` (ab 0.10.0) |
| `getTagImage` | `{mac, scale?, fresh?, data?}` | Bild, das das Etikett nach dem letzten Transfer zeigt (vom AP gelesen), als PNG: `{file, path, url, width, height, scale, readAt, state, data?}` (ab 0.10.0) |
| `page` | `{mac, page}` | Seite wechseln (Zahl, `next`, `prev`, `home`) |
| `setPages` | `{mac, pages}` | `content.pages` prüfen und schreiben |
| `getPagePlan` | `{mac, pages?}` | Seitenplan und Sendungen eines Tages |
| `setLayout` | `{mac, layout, params?, trigger?}` | Zuweisung ändern (Layout-ID oder Objekt) |
| `setAssignment` | `{mac, source, layout?, params?, trigger?, drawingApWanted?}` | Zuweisung aus der Oberfläche |
| `tagCmd` | `{mac, cmd}` | `refresh`, `clear`, `reboot`, `scan`, `deepsleep` |
| `tagCommand` | `{mac, cmd, confirm, deleteCustom?}` | Etikett-Befehl des Dialogs, mit Bestätigung |
| `led` | `{mac, color, count?, speed?, pause?, repeats?, flash?}` | LED blinken (Felder direkt in der Nachricht) |
| `ledStop` | `{mac}` | LED stoppen |
| `setTagConfig` | `{mac, alias?, contentMode?, modeConfig?, rotate?, lut?, invert?, drawingAp?}` | Einstellungen des Etiketts |
| `setTagActions` | `{mac, ...}` | Tastenaktionen des Etiketts |
| `sendTestMessage` | `{mac, button, message}` | Testnachricht einer Tastenaktion |
| `sendProbe` | `{mac, forceImage?}` | Probesendung des Etikett-Dialogs |
| `getTags` | - | Etiketten und APs für Skripte und Oberfläche |
| `getTag` | `{mac}` | Einzelheiten eines Etiketts |
| `getContentCards` | `{mac}` | Inhaltsarten des Etiketts |
| `getAps` | - | Liste der APs |
| `getApConfig` | `{ap, live?}` | Einstellungen eines AP |
| `setApConfig` | `{ap, values, confirm}` | Einstellungen eines AP ändern, mit Bestätigung |
| `rebootAp` | `{ap, confirm}` | AP neu starten, mit Bestätigung |
| `discover` | `{aps?}` | AP-Suche |
| `getLayouts` | - | Liste der Layouts |
| `listLayouts` | - | wie `getLayouts` (alter Name) |
| `getLayout` | `{id}` | Layout lesen |
| `saveLayout` | `{layout, expectedVersion, create?}` | Layout speichern (Versionszähler) |
| `copyLayout` | `{id, newId, name?}` | Layout kopieren |
| `deleteLayout` | `{id, confirmed}` | Layout löschen, nur bestätigt |
| `exportLayout` | `{id}` | Layout als Datei (3.13) |
| `importLayout` | `{file}` | Layout-Datei importieren |
| `getLibrary` | `{size?}` | Vorlagen der Bibliothek |
| `copyFromLibrary` | `{id, newId, size, name}` | Vorlage der Bibliothek kopieren |
| `getChartData` | `{layout, params?}` | Verlaufsdaten der Editor-Vorschau |
| `checkQr` | `{mac, layout, params?}` | Lesbarkeit der QR-Codes eines Layouts am Etikett (nur Module, Pixel je Modul, Grund) |
| `renderPreview` | `{layout, mac?, size?, params?}` | Vorschau des Editors (nur rendern, Bild und Ampel zurück) |
| `previewSetup` | `{layout, mac?, size?, params?}` | Render-Einstellungen der Editor-Vorschau |
| `getFonts` | - | Schriften auf den APs und im Paket |
| `getFont` | `{name, ap?}` | Schriftdatei lesen |
| `getSymbols` | - | Liste der Symbole |
| `planFontUpload` | `{name}` | Schrift-Upload planen |
| `uploadFont` | `{name, token}` | Schrift auf die APs laden, nur bestätigt |
| `uploadImage` | `{name, data}` | Bild (PNG, JPEG als Base64) im Adapter ablegen |
| `getGhosts` | - | Geister-Einträge |
| `removeGhosts` | `{confirm, objects, apEntries}` | Geister-Einträge entfernen, nur bestätigt |
| `getVisProjects` | `{instance?}` | VIS-1-Projekte auflisten (3.16) |
| `importVis` | `{instance?, project, views?, templates?, dryRun?}` | VIS-Ansichten als Startlayouts importieren (3.16) |
| `getNotifyInstances` | - | Melder-Instanzen für Tastenaktionen |
| `getMonitorInstances` | - | Melder-Instanzen als Liste `{label, value}` (Abschnitt "Meldungen", 3.14.8) |
| `sendMonitorTest` | `{instance?, recipient?}` | Testnachricht der Überwachung, ohne Angaben mit den gespeicherten Werten; Antwort `{result}` oder `{error}` |
| `monitorSummary` | - | Text "Laufende Vorfälle" |
| `monitorHint` | - | Hinweis zu `notification-manager` (leer ohne dessen Instanz) |
| `aiStatus` | - | Zustand des KI-Bildes |
| `aiPrompt` | `{mac?, layout, element, values?}` | Prompt eines KI-Bildes |
| `aiGenerate` | `{mac?, layout, element, values?, fresh?}` | KI-Bild jetzt anfordern |

`preview` (nur rendern, PNG zurück) stand bis 0.9.0 in dieser Tabelle, war aber nie gebaut; den Zweck erfüllen `renderPreview`
(Editor) und `getTagImage` (was das Etikett zeigt). Unbekannte Befehle antworten `{ok: false, error: 'not implemented'}`.

**Blockly (ab 0.10.0):** `common.blockly: true`, `admin/blockly.js` (Quelle `src-blockly/`, gebaut mit `npm run build:blockly`),
Kategorie sendTo, acht Blöcke: "Hinweis zeigen", "Hinweis beenden", "Seite wechseln", "Etikett senden", "Layout zuweisen", "LED
blinken", "Etikett-Befehl", "Etikettbild holen". Der erzeugte Code ruft `sendTo` mit `tag` auf; Fehlerantworten landen als Warnung
im Skript-Log.

## 3.16 Umzug und Ablösung des Altbestands (Entscheidung 8)

1. **Import:** Ein Importer liest VIS-1-Ansichten (`vis-views.json` eines Projekts) und übersetzt die vorkommenden
   Widgets: `tplHtml` (Text, Hintergrund), `tplValueString`, `tplValueFloat` (Wert mit Format), `tplValueTimestamp`
   (Datum), `tplImage` (Bild, mit `visibility-oid` als "sichtbar wenn"), `tplShapes` (Form, Drehung). Position, Größe,
   Schriftgröße, Farbe, Ausrichtung, Sichtbarkeitsbedingungen werden übernommen; Unbekanntes wird als Hinweis im Layout
   markiert. Ergebnis ist ein **Startlayout**, das im Editor nachbearbeitet wird.
   Umsetzung (Etappe 7, `src/lib/import/`): Reihenfolge nach `z-index`; Schriftgrößen in px oder als CSS-Schlüsselwort
   (`small` 13, `large` 18, `x-large` 24 px usw.), ohne Angabe 16 px; Schrift fett oder normal auf Barlow SemiBold bzw.
   Regular (Signika-SB, wenn Barlow nicht auf allen APs liegt); Klassen aus `vis-user.css` (Regeln `.name`, `.name div`,
   `#name`); Texte um 0,12 x Schriftgröße höher als die VIS-Box (gemessen gegen VIS-Bildschirmfotos); `<br>`, `</br>`
   brechen um, ein Text in einer Box für mindestens zwei Zeilen bekommt `wrap`; mehrere Bindungen in einer Zeile werden
   ein `text` mit `{{state:id}}`, eine Bindung mit Vor- und Nachtext ein `value` mit `prefix` und Einheit; VIS-Formen
   `square`, `triangle` usw. sind regelmäßige Vielecke mit der ersten Ecke oben (ein Quadrat ist eine Raute), gedreht um
   `rotate`; Bilder aus dem Datei-Speicher werden nach `<namespace>.images/vis-<projekt>/` kopiert, externe Bilder nur
   als Hinweis; Widgets außerhalb der Ansicht entfallen. Gleich aufgebaute Ansichten (Elemente, Größen und Zahlenwerte
   gleich, Positionen bis 8 px) werden auf Wunsch eine Vorlage: unterschiedliche Texte, Datenpunkte, Farben und Pfade
   werden Parameter (Typ `state`, `color` oder `string`), dazu ein Parametersatz je Ansicht. Gespeichert wird als
   `vis-<projekt>-<ansicht>`, nie überschreibend.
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
  src-admin/            Oberfläche (Vite, React 19, MUI 9, @iobroker/gui-components): components/ (Etiketten, APs,
                        Geister, editor/), custom/ (jsonConfig-Hülle, Build nach admin/custom/ mit `npm run build:admin`),
                        tab/ (aufbewahrte Reiter-Hülle, nur `npm run build:tab`, nicht im Repo und nicht im Paket)
  src-blockly/          Blockly-Quelle, Build nach admin/blockly.js (gebaut im Repo)
  packages/render/      gemeinsamer Renderer und Layout-Compiler (Node und Browser; Kern ohne Node-Bausteine,
                        Node-Teile unter src/node/); wird nicht eigens veröffentlicht, sondern in build/main.js
                        gebündelt (.buildconfig.json: esbuild-Bündel, npm-Pakete extern)
  admin/                jsonConfig.json, i18n/<lang>.json (mindestens en, de), Icons
  fonts/                mitgelieferte freie Schriften mit Lizenzdateien (im Paket, `files`)
  scripts/              Bauskripte, z. B. build-mdi-subset (MDI-Teilmenge), build-pixel-font.py (Pixelschrift, 3.8)
  src/lib/library/      Generator der Bibliothek (Größen, Vorlagen, Katalog; bis 0.6.1 Dateien unter lib/library/)
  test/                 Unit (Compiler, Renderer, Dekoder), Integration (@iobroker/testing), Mock-AP
  docs/spec/            diese Spec (Deutsch); docs/de/README.md (deutsche Anleitung)
  README.md             Englisch, mit Changelog und License
  io-package.json, package.json, .releaseconfig.json, .github/workflows/test-and-release.yml
```

- Gerüst mit `@iobroker/create-adapter` 3.1.5 (npm, 04.05.2026; TypeScript, jsonConfig, ohne Reiter), danach Versionen auf
  den Stand des Adapter-Checkers heben (repochecker 5.24.4: `lib/M0000_PackageJson.js:23-25`, `lib/M1000_IOPackageJson.js:33-37`,
  `lib/config.js:431-449`): Node >= 22, js-controller >= 6.0.11, admin >= 7.6.17, `testing-action-check@v2`, Matrix 22/24/26 auf
  Ubuntu, Windows, macOS, Deploy mit Node 24 und Trusted Publishing.
  Freigegebene Abweichung bis Etappe 8 (30.11.2026): Solange das Repo privat ist, laufen die Actions nur auf `ubuntu-latest`
  mit Node 22 (private Repos verbrauchen Freiminuten, Windows zählt doppelt, macOS zehnfach). Die volle Matrix 22/24/26 auf
  Ubuntu, Windows und macOS kommt in Etappe 8 vor dem Checker-Lauf, ebenso Dependabot.
  Erledigt am 05.12.2026: Das Repo ist öffentlich, jeder Push läuft mit der vollen Matrix (Standard-Workflow ohne
  `quick-tests`), Dependabot ist seit 04.12.2026 eingerichtet.
- `io-package.json`: `common.messagebox`/`supportedMessages`, `common.blockly`, `adminUI.config: "json"`, kein `adminTab`
  (seit 01.12.2026), `instanceObjects` mit `info.connection`.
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
- Geprüft in Etappe 7 (02.12.2026, js-controller 7.2.5): `iobroker url ./<paket>.tgz openepaperlink` installiert und lädt
  die Admin-Dateien hoch; in `package.json` des ioBroker-Verzeichnisses steht danach
  `"iobroker.openepaperlink": "file:<paket>.tgz"`, die Datei muss daher liegen bleiben, solange der Adapter installiert ist
  (sonst scheitert jedes spätere `npm install`). Ein Trockenlauf `npm install --dry-run --omit=dev ./<paket>.tgz` zeigt vorher,
  dass nur Pakete hinzukommen. Instanz anlegen mit `iobroker add openepaperlink --enabled false`, Einstellungen je Schlüssel
  einzeln mit `iobroker object set system.adapter.openepaperlink.0 native.<schlüssel>=<wert>` (mehrere Schlüssel in einem
  Aufruf werden als ein Text gelesen), dann `iobroker start openepaperlink.0`. Für einen Umzug: vorher `sendGuard` an.
- Update: neues Paket genauso mit `iobroker url`, danach Neustart der Instanz.
- **Rückweg:** Instanz entfernen mit `iobroker del openepaperlink.0` (`setup.ts:175`), Adapter samt allen Instanzen mit
  `iobroker del openepaperlink` (`setup.ts:169`); vorher Datensicherung des ioBroker-Systems. Der Altbestand (Skripte,
  Datenpunkte) bleibt bis zur Ablösung in Etappe 7 unverändert und ist daher sofort wieder die einzige Lösung; nach der
  Ablösung kommt er aus der Sicherung zurück (3.16).

## 3.18 Weg ins ioBroker-Repository

1. Repo privat bis die erste Version beim Nutzer läuft, dann öffentlich (Entscheidung 11).
2. Adapter-Checker ohne Fehler, npm-Veröffentlichung, `bluefox` als npm-Owner, GitHub-Topics, README englisch mit
   Changelog und Link auf die OEPL-Projektseite.
3. Forum-Thread (Vorstellung), PR `npm run addToLatest` an `ioBroker.repositories`, Objekt-Dump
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
