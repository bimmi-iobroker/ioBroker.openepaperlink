![Logo](../../admin/openepaperlink.png)

# ioBroker.openepaperlink

**Dieser Adapter verwendet Sentry-Bibliotheken, um Ausnahmen und Programmfehler automatisch an die Entwickler zu
melden.** Einzelheiten und das Abschalten der Fehlerberichte beschreibt die
[Dokumentation des Sentry-Plugins](https://github.com/ioBroker/plugin-sentry#plugin-sentry). Sentry-Berichte gibt es ab
js-controller 3.0. Was dieser Adapter sendet und wie du es abschaltest: [Fehlerberichte](#fehlerberichte-sentry).

## OpenEPaperLink-Adapter für ioBroker

Der Adapter verbindet [OpenEPaperLink](https://github.com/OpenEPaperLink/OpenEPaperLink)-Access-Points (AP) und ihre
elektronischen Preisschilder (E-Paper-Etiketten) mit ioBroker. Was ein Etikett zeigt, gestaltest du in den
Instanzeinstellungen; Texte und Werte bindest du an ioBroker-Datenpunkte, und der Adapter sendet den Inhalt, wenn sich
die Datenpunkte ändern, mit Rücksicht auf die Batterien der Etiketten.

[English description](../../README.md)

**Stand:** Beta. Der Adapter läuft im Alltag mit zwei Access Points und rund 15 Etiketten. Rückmeldungen gern in den
[Issues](https://github.com/slimline33/ioBroker.openepaperlink/issues).

## Funktionen

- Ein oder mehrere Access Points, gefunden per UDP-Suche oder von Hand eingetragen; Verbindung per WebSocket oder
  Abfrage im Takt.
- Jedes Etikett und jeder Access Point als Objekte: Batterie, Funk, letzte Meldung, offene Übertragungen, Einstellungen
  in beide Richtungen (Alias, Inhaltsmodus, Drehung, LUT, Invertierung, AP-Einstellungen mit Rücklesen).
- Layout-Editor in den Instanzeinstellungen: Texte, Werte mit Format und Einheit, Datum, Rechtecke, Linien, Kreise,
  Vielecke, Bilder, Symbole (Material Design Icons, Weather Icons), Kurven aus dem Verlauf, Sichtbarkeitsregeln, Vorschau
  mit Live-Werten.
- Zwei Wege zum Etikett: Firmware-JSON, das der Access Point zeichnet, oder ein Bild, das der Adapter selbst rendert,
  wenn JSON das Layout nicht genau zeichnen kann (verlustfreies Baseline-JPEG in der Größe des Etiketts). Nach einer
  Bildübertragung vergleicht der Adapter die AP-Vorschau mit seinem eigenen Bild.
- Auslöser je Etikett: bei Änderung der Datenpunkte im Layout (wahlweise nur einzelner), im Takt oder per Cron, oder nur
  per Befehl.
- Batterieschutz für automatische Sendungen: Sammelpause, Mindestabstand (mindestens die Schlafzeit des AP), kein
  doppeltes Bild, Ruhezeit, Tageslimit, keine Sendung, solange eine Übertragung offen ist.
- Vorlagen mit Parametern und eine Bibliothek mit 14 fertigen Layouts für 296x128 und 384x168 (siehe unten), Export
  und Import als JSON-Datei ohne private Datenpunkt-Pfade.
- Import von VIS-1-Ansichten als Startlayouts, mit Bildern und Vorlagen für gleich aufgebaute Ansichten.
- Skript-Schnittstelle per `sendTo`.

## Voraussetzungen

- js-controller ab 6.0.11, Admin ab 7.6.20, Node.js ab 22
- OpenEPaperLink-Access-Point mit Firmware ab 2.85 (getestet mit 2.85 und 3.01)

## Erste Schritte

1. Instanz anlegen. Im Reiter "Access Points" auf "Access Points suchen" drücken oder die Adresse jedes Access Points
   (Host oder Host:Port) mit einem kurzen Schlüssel wie `kueche` eintragen.
2. Nach dem Speichern verbindet sich die Instanz und legt `aps.<schlüssel>.*` und `tags.<MAC>.*` an. Die Etiketten
   erscheinen im Reiter "Etiketten".
3. Unter "Layouts" mit einer Vorlage aus der Bibliothek oder einem leeren Layout beginnen, Elemente platzieren und an
   Datenpunkte binden.
4. Unter "Etiketten" das Layout einem Etikett zuweisen und den Auslöser wählen. "Probe senden" sendet einmal und zeigt
   den Weg (JSON oder Bild), die Größe und die geschätzte Zeichenzeit.

Jedes neue Etikett beginnt mit der Inhaltsquelle "AP" und dem Auslöser "Befehl"; gesendet wird also erst, wenn du ein
Layout zuweist.

## Layout-Bibliothek

Die Bibliothek im Layout-Editor enthält allgemeine Bausteine (Datum, Wert mit Trend, 2 und 4 Felder, Füllstand, Kurve,
Hinweis) und vollständige Beispiele (Pegel, Pflanzenpflege, Gruß mit Erinnerung, Spruch des Tages, Türen und Fenster,
Gerätestatus, Gerade läuft). Jedes gibt es in 296x128 und 384x168; kopieren, dann die eigenen Datenpunkte wählen. Die
Bilder zeigen die Fassungen in 296x128 mit Beispielwerten, gezeichnet vom Renderer des Adapters.

![Layout-Bibliothek](../images/library.png)

Beispiele mit Symbolen brauchen für den JSON-Weg die Symbolschrift `oepl-mdi.ttf` auf dem Access Point (Hochladen im
Editor); ohne sie gehen sie als Bild.

Für kleine Texte bietet der Editor Pixelschriften an (Barlow SemiBold Pixel, Barlow Regular Pixel und ab 16 px ein
kräftiges SemiBold): Bitmap-Schriften aus Barlow, in ganzen Pixeln gezeichnet, ohne dass Striche wegfallen. Ein Layout mit
Pixelschrift kann ab Firmware 3.01 den JSON-Weg gehen: Der Adapter erzeugt je Größe (10 bis 40 px) eine VLW-Datei und
lädt sie nach Rückfrage hoch (Größenanzeige im Editor oder "Schriften und Platz" des Access Points). Fehlen diese Dateien
auf einem Access Point des Etiketts, geht das Layout als Bild. Gewählt wird je Text und Wert unter "Pixelschriften", die
Größe aus der Liste der vorhandenen Größen.

## Objekte

| Objekt | Inhalt |
|---|---|
| `aps.<schlüssel>.info.*` | Firmware, Funkmodul, Laufzeit, freier Speicher, WLAN-Signal, Etikettenzahlen, AP-Zustand |
| `aps.<schlüssel>.cmd.*` | Neustart, Suche |
| `aps.<schlüssel>.health.*` | Startzeit, letzter Neustart und Grund, Absturz-Marke, letzter Absturz, Zahl der Abstürze, Funkmodul nicht online, beobachtete Etiketten, letzte Meldung, keine Meldung |
| `aps.<schlüssel>.update.*` | neueste Firmware-Release, neuere Firmware und Funkmodul-Firmware verfügbar, Seite der Release, letzte Prüfung |
| `tags.<MAC>.info.*` | Typ, Größe, Farben, LED, Taste, NFC, Firmware, angebotene Etikett-Firmware |
| `tags.<MAC>.status.*` | erreichbar, zuletzt gesehen, nächste Meldung, Batterie, Funk, Temperatur, offen, verbindender und zeichnender AP |
| `tags.<MAC>.settings.*` | Alias, Inhaltsmodus, Drehung, LUT, Invertierung, zeichnender AP (wird an den AP geschrieben) |
| `tags.<MAC>.content.*` | Quelle, Layout, Parameter, Auslöser, Zustand der letzten Sendung, Weg, Größe, Sendungen heute, letzter Fehler |
| `tags.<MAC>.cmd.*` | senden, aktualisieren, leeren, neu starten, suchen, Tiefschlaf |
| `tags.<MAC>.preview.*` | Vorschaubild des Adapters und des AP, Grund für eine fehlende AP-Vorschau, Pixelvergleich |
| `settings.sendAllowlist` | Etiketten, die bei eingeschalteter Sendesperre beschrieben werden dürfen (JSON-Liste der MACs) |

## Überwachung

- **Versionen:** Firmware, Commit und Funkmodul-Version jedes Access Points liest der Adapter aus `/sysinfo` beim
  Verbinden, nach einem Neustart, wenn das Funkmodul wieder online meldet, und einmal je Stunde (höchstens sechsmal je
  Stunde). Eine Antwort ohne Funkmodul-Version (Funkmodul startet noch oder wird geflasht) überschreibt die bekannte
  nicht; `info.radioRead` zeigt das letzte gültige Lesen.
- **Keine Meldung:** Ein Etikett ist an einem Access Point überfällig, wenn dessen Uhr nach dem erwarteten Check-in plus
  Puffer steht (automatisch `maxsleep` + 5 min, mindestens 10 min). Sind alle Etiketten überfällig, die sich in den
  letzten 24 h an dem Access Point gemeldet haben, wird `health.noCheckin` true, mit einer Warnung; die nächste Meldung
  nimmt das zurück. Etiketten, die zu einem anderen Access Point gewandert sind, zählen hier mit ihrer letzten Meldung
  weiter, so fällt ein totes Funkmodul auf. Einstellung "Warnen, wenn sich an einem AP kein Etikett meldet": 0
  automatisch, Zahl in Minuten, -1 aus.
- **Neustarts und Abstürze:** Einen Neustart erkennt der Adapter an der Startzeit des Access Points (Uhr des Adapters
  minus Laufzeit), auch über einen stummen Verbindungsabbruch und einen Neustart des Adapters hinweg. Den Grund liefern
  `/sysinfo` und das Log des Access Points (`/log.txt`, höchstens zweimal je Stunde gelesen). Ein Absturz (Panic,
  Watchdog, Brownout) setzt `health.crashed`, `lastCrash`, `lastCrashText` und `crashCount` mit einer Warnung; nächtliche
  Neustarts, Neustarts auf Wunsch und Updates stehen nur im Log. Abstürze aus der Zeit, bevor der Adapter den Access
  Point kannte, meldet er nicht. Ist das Funkmodul länger als 10 min nicht online, wird `health.radioDown` true. Im
  Abfrage-Modus fällt nur eine neue Absturz-Marke auf.
- **Benachrichtigungen:** Keine Meldung, Absturz und Funkmodul nicht online gehen zusätzlich an das Benachrichtigungssystem
  von ioBroker (Scope `openepaperlink`, Kategorien `apNoCheckin`, `apCrash`, `apRadioDown`), eine je Ereignis; der
  Adapter `notification-manager` kann sie weiterleiten, etwa an Telegram.
- **Firmware-Hinweise (Schalter "Hinweis auf neue Firmware", Vorgabe aus):** Einmal am Tag fragt der Adapter GitHub ohne
  Zugangsdaten nach der neuesten Release (ohne Entwürfe und Vorabversionen) des im Access Point eingestellten Repositorys
  und nach der Liste der Etikett-Firmware, zusammen drei Anfragen; GitHub sieht dabei die Adresse des Hosts. Ergebnisse
  stehen in `aps.<schlüssel>.update.*` und `tags.<MAC>.info.firmwareLatest`/`firmwareUpdate`. **Der Adapter lädt und
  spielt nie Firmware ein**; das Update machst du selbst am Access Point.

## Fehlerberichte (Sentry)

Ab Version 0.1.9 meldet der Adapter Abstürze und unerwartete Programmfehler über das Sentry-Plugin von ioBroker an die
Entwickler. Erwartete Zustände meldet er nie: einen Access Point, der fehlt oder neu startet, Funkstille, Netzfehler und
Zeitüberschreitungen, Schreibsperren und Fehler in deinen Layouts oder Eingaben. Sie bleiben im Log, in `health.*` und
in den Meldungen.

- **Gesendet:** Fehlertyp, die Fehlermeldung mit Platzhaltern statt Werten, die Fehlerzeilen im Code des Adapters,
  Version von Adapter, js-controller und Node.js, Betriebssystem, Art der Installation (npm, GitHub, URL oder Datei,
  ohne Pfad), die anonyme Installations-ID von ioBroker und je Version die Zahl der Läufe mit und ohne Absturz.
- **Nicht gesendet:** IP- und MAC-Adressen, Hostnamen, Datenpunkt-IDs, Dateipfade, Namen und Inhalte der Etiketten,
  Bilder, das Log. Der Adapter entfernt sie vor dem Senden; das Sentry-Projekt verwirft IP-Adressen zusätzlich.
- **Grenze:** Jede Instanz sendet denselben Fehler höchstens einmal am Tag, insgesamt höchstens 3 Berichte je Stunde und
  10 je Tag.
- **Für diese Instanz abschalten:** `iobroker plugin disable sentry --instance openepaperlink.0` oder das Sentry-Symbol der
  Instanz im Admin. **Für das ganze System:** in den Systemeinstellungen die Diagnosedaten (Statistik) auf "keine"
  stellen; dann meldet kein Adapter mehr etwas. Nach einer Änderung die Instanz neu starten. War das Plugin bei einem
  Start aus, schaltest du es mit `iobroker plugin enable sentry --instance openepaperlink.0` wieder ein.

## Skript-Schnittstelle

Alle Befehle antworten mit `{ok, error?, ...}`. `help` listet alle Befehle.

```js
// gespeichertes Layout jetzt an ein Etikett senden
sendTo('openepaperlink.0', 'render', { mac: '0000021EAABBCCDD', layout: 'mein-layout', params: { raum: 'Küche' } }, answer => log(JSON.stringify(answer)));

// Etikett-Befehle: refresh, clear, reboot, scan, deepsleep
sendTo('openepaperlink.0', 'tagCmd', { mac: '0000021EAABBCCDD', cmd: 'refresh' });

// Etiketten und Access Points auflisten
sendTo('openepaperlink.0', 'getTags', {}, answer => log(JSON.stringify(answer)));
```

## Hinweise

- **Sendesperre:** Für einen Umzug oder einen Probelauf lässt die Instanzeinstellung "Sendesperre" Inhalte,
  Etikett-Einstellungen und Befehle nur zu den Etiketten in `settings.sendAllowlist`; AP-Einstellungen, AP-Neustarts und
  das Hochladen von Schriften sind gesperrt.
- **Hängende Übertragungen:** Geht die Benachrichtigung vom zeichnenden an den verbindenden Access Point verloren, hängt
  eine Übertragung. Der Adapter erkennt das nach der nächsten Meldung des Etiketts und stößt sie erneut an, höchstens
  einmal je Meldung und dreimal je Etikett und Tag (abschaltbar).
- **Zeichnender Access Point:** Beim Zuweisen eines Layouts wird der Access Point vorgeschlagen, mit dem das Etikett
  verbunden ist; dann ist keine Benachrichtigung zwischen den Access Points nötig.
- **Vorschau auf den Etikett-Kacheln:** Die Kachel zeigt die Vorschau des Access Points (auch G5-komprimiert). Fehlt sie,
  zeigt sie die Vorschau des Adapters mit der Marke "Vorschau Adapter", aber nur, solange dessen Layout der Inhalt des
  Etiketts ist. Den Grund für eine fehlende AP-Vorschau nennen die Kachel und `preview.apError`. "Angezeigt" steht nur
  bei Inhalt, den der Adapter gesendet hat; steht das Etikett am Access Point auf einer anderen Inhaltsart (etwa nach
  dem Neuanlernen), zeigt die Kachel "Inhalt vom AP".
- Kein Bezug zum archivierten Paket `iobroker.open-epaper-link`.

## Schriften und Symbole von Dritten

Der Adapter bringt Schriften mit, die auf Wunsch auf die Access Points geladen werden:

- Barlow und Signika: SIL Open Font License 1.1 (`fonts/barlow/OFL.txt`, `fonts/signika/OFL.txt`)
- Barlow Pixel (Bitmap-Schriften aus Barlow und die VLW-Dateien, die der Adapter daraus erzeugt): SIL Open Font License 1.1 (`fonts/barlow-pixel/`)
- Material Design Icons (Auszug): Apache License 2.0 (`fonts/mdi/LICENSE`, `fonts/mdi/NOTICE`)
- Weather Icons: SIL Open Font License 1.1, Namen MIT (`fonts/weathericons/`)

Lizenz und ältere Versionshinweise stehen in der [englischen README](../../README.md).

## Änderungen

### 0.1.9 (2026-12-04)
- Fehlerberichte über das Sentry-Plugin von ioBroker: Abstürze und unerwartete Programmfehler, ohne persönliche Daten,
  höchstens 3 Berichte je Stunde und Instanz; siehe [Fehlerberichte](#fehlerberichte-sentry)

### 0.1.8 (2026-12-03)
- Firmware-Hinweise: Überlappende Vergleiche (zwei Firmware-Lesungen kurz nacheinander) laufen nacheinander, damit
  ein älterer Vergleich `update.firmwareAvailable` nach dem Update des Access Points nicht mehr auf true stehen lässt

### 0.1.7 (2026-12-03)
- Pixelschriften können den JSON-Weg gehen: Der Adapter erzeugt je Größe (10 bis 40 px) eine VLW-Datei und lädt sie nach
  Rückfrage hoch; ein Layout geht als JSON, wenn alle Access Points des Etiketts die Dateien und Firmware 3.01 oder neuer
  haben, sonst als Bild. Nach einem Update mit neuer Dateifassung gehen solche Layouts als Bild, bis die neuen Dateien
  hochgeladen sind

### 0.1.6 (2026-12-03)
- Überwachung der Access Points: Versionen werden nach einem Neustart, wenn das Funkmodul wieder online meldet, und
  einmal je Stunde neu gelesen; eine Antwort ohne Funkmodul-Version überschreibt die bekannte nicht mehr
  (`info.radioRead`)
- Warnung und `health.noCheckin`, wenn sich an einem Access Point kein Etikett meldet (Einstellung "Warnen, wenn sich an
  einem AP kein Etikett meldet")
- Neustarts und Abstürze je Access Point aus Startzeit, `/sysinfo` und dem Log des Access Points (`health.*`), Funkmodul
  länger als 10 min nicht online (`health.radioDown`)
- Benachrichtigungen von ioBroker für keine Meldung, Absturz und Funkmodul nicht online (Scope `openepaperlink`)
- Wahlweise Hinweis auf neue Access-Point- und Etikett-Firmware von GitHub (Schalter "Hinweis auf neue Firmware", Vorgabe
  aus, `update.*`); der Adapter spielt nie Firmware ein
- Die Access-Point-Karten zeigen keine Meldung, Absturz, Funkmodul nicht online und Firmware-Hinweise

Frühere Versionen: siehe [Changelog der englischen README](../../README.md#changelog).
