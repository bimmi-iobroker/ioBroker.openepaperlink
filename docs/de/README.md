![Logo](../../admin/openepaperlink.png)

# ioBroker.openepaperlink

**Dieser Adapter verwendet Sentry-Bibliotheken, um Ausnahmen und Programmfehler automatisch an die Entwickler zu
melden.** Einzelheiten und das Abschalten der Fehlerberichte beschreibt die
[Dokumentation des Sentry-Plugins](https://github.com/ioBroker/plugin-sentry#plugin-sentry). Sentry-Berichte gibt es ab
js-controller 3.0. Dieser Adapter braucht js-controller ab 6.0.11. Was dieser Adapter sendet und wie du es abschaltest: [Fehlerberichte](#fehlerberichte-sentry).

## OpenEPaperLink-Adapter für ioBroker

Der Adapter verbindet [OpenEPaperLink](https://github.com/OpenEPaperLink/OpenEPaperLink)-Access-Points (AP) und ihre
elektronischen Preisschilder (E-Paper-Etiketten) mit ioBroker. Was ein Etikett zeigt, gestaltest du in den
Instanzeinstellungen; Texte und Werte bindest du an ioBroker-Datenpunkte, und der Adapter sendet den Inhalt, wenn sich
die Datenpunkte ändern, mit Rücksicht auf die Batterien der Etiketten.

[English description](../../README.md)

**Stand:** Beta. Der Adapter läuft im Alltag mit zwei Access Points und rund 15 Etiketten. Rückmeldungen gern in den
[Issues](https://github.com/bimmi-iobroker/ioBroker.openepaperlink/issues).

## Funktionen

- Ein oder mehrere Access Points, gefunden per UDP-Suche oder von Hand eingetragen; Verbindung per WebSocket oder
  Abfrage im Takt.
- Jedes Etikett und jeder Access Point als Objekte: Batterie, Funk, letzte Meldung, offene Übertragungen, Einstellungen
  in beide Richtungen (Alias, Inhaltsmodus, Drehung, Aktualisierungsart, Invertierung, AP-Einstellungen mit Rücklesen).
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
- Pixelschriften aus Barlow für kleine Texte: im Bildweg in ganzen Pixeln gezeichnet, im JSON-Weg als VLW-Dateien, die
  der Adapter erzeugt (Firmware ab 3.01).
- Textsatz, der der Firmware des zeichnenden Access Points folgt (TinyTTF ab Firmware 2.95), in der Vorschau und auf
  beiden Wegen.
- Überwachung der Access Points: Versionen, keine Meldung der Etiketten, Neustarts und Abstürze, Funkmodul nicht online,
  mit Benachrichtigungen von ioBroker; wahlweise Hinweis auf neue Firmware (Vorgabe aus, der Adapter spielt nie
  Firmware ein).
- Fehlerberichte über Sentry für Abstürze und unerwartete Programmfehler, ohne persönliche Daten und abschaltbar.
- KI-Bild: ein Bild von Google Gemini oder OpenAI (experimentell, nicht getestet), per Regeln aus einem Datenpunkt
  gewählt und in den Farben des Etiketts gezeichnet, mit Tagesgrenze, Kostenschätzung und Wiederverwendung gespeicherter
  Bilder (siehe unten).
- Vorlagen mit Parametern und eine Bibliothek mit 15 fertigen Layouts für 296x128 und 384x168 (siehe unten), Export
  und Import als JSON-Datei ohne private Datenpunkt-Pfade.
- Import von VIS-1-Ansichten als Startlayouts, mit Bildern und Vorlagen für gleich aufgebaute Ansichten.
- Skript-Schnittstelle per `sendTo`.

## Voraussetzungen

- js-controller ab 6.0.11, Admin ab 7.6.20, Node.js ab 22
- OpenEPaperLink-Access-Point mit Firmware ab 2.85 (getestet mit 2.85 und 3.01)

## Installation

Bis zur Aufnahme des Adapters ins ioBroker-Repository wird er aus npm installiert. Im Admin den Expertenmodus einschalten (Doktorhut unten im Menü), unter "Adapter" in der Werkzeugleiste das Symbol mit dem Pfeil auf einen Strich ("Installieren aus eigener URL") drücken, den Reiter "Von npm" wählen, `iobroker.openepaperlink` eintragen und "Installieren" drücken. Auf der Kommandozeile:

```
iob url iobroker.openepaperlink
```

Nach der Aufnahme steht der Adapter ganz normal im Beta-Repository (`latest`).

## Instanz anlegen

Nach der Installation im Reiter "Instanzen" beim Adapter "openepaperlink" das Pluszeichen ("Instanz hinzufügen") drücken und die Einstellungen der neuen Instanz öffnen.

## Erste Schritte

1. In den Einstellungen der Instanz im Reiter "Access Points" auf "Access Points suchen" drücken (die Suche trägt gefundene
   Access Points in die Tabelle ein, die Instanz muss laufen) oder die Adresse jedes Access Points (Host oder Host:Port)
   mit einem kurzen Schlüssel wie `ap1` eintragen.
2. Nach dem Speichern verbindet sich die Instanz und legt `aps.<schlüssel>.*` und `tags.<MAC>.*` an. Die Etiketten
   erscheinen im Reiter "Etiketten".
3. Unter "Layouts" mit einer Vorlage aus der Bibliothek oder einem leeren Layout beginnen, Elemente platzieren und an
   Datenpunkte binden.
4. Im Reiter "Etiketten" das Etikett öffnen, als "Inhaltsart" den ersten Eintrag "Layout aus ioBroker" wählen, das
   Layout und den Auslöser (z. B. "Nur per Befehl") einstellen und "Zuweisung speichern" drücken. "Probe senden" sendet,
   wenn sich der Inhalt geändert hat, und zeigt den Weg (JSON oder Bild), die Größe und die geschätzte Renderzeit;
   danach verfolgt der Dialog das Etikett, bis es den Inhalt zeigt (höchstens 10 Minuten).

Jedes neue Etikett beginnt mit dem Inhalt des AP und dem Auslöser "Nur per Befehl"; gesendet wird also erst, wenn du
ein Layout zuweist.

## Layout-Bibliothek

Die Bibliothek im Layout-Editor enthält allgemeine Bausteine (Datum, Wert mit Trend, 2 und 4 Felder, Füllstand, Kurve,
Hinweis), vollständige Beispiele (Pegel, Pflanzenpflege, Gruß mit Erinnerung, Spruch des Tages, Türen und Fenster,
Gerätestatus, Gerade läuft) und das KI-Wetterbild mit Temperatur (siehe "KI-Bild"). Jedes gibt es in 296x128 und
384x168; kopieren, dann die eigenen Datenpunkte wählen. Die Bilder zeigen die ersten 14 in 296x128 mit Beispielwerten,
gezeichnet vom Renderer des Adapters.

![Layout-Bibliothek](../images/library.png)

Beispiele mit Symbolen brauchen für den JSON-Weg die Symbolschrift `oepl-mdi.ttf` auf dem Access Point (Hochladen im
Editor); ohne sie gehen sie als Bild.

Für kleine Texte bietet der Editor Pixelschriften an (Barlow SemiBold Pixel, Barlow Regular Pixel und ab 16 px ein
kräftiges SemiBold): Bitmap-Schriften aus Barlow, in ganzen Pixeln gezeichnet, ohne dass Striche wegfallen. Ein Layout mit
Pixelschrift kann ab Firmware 3.01 den JSON-Weg gehen: Der Adapter erzeugt je Größe (10 bis 40 px) eine VLW-Datei und
lädt sie nach Rückfrage hoch (Größenanzeige im Editor oder "Schriften und Platz" des Access Points). Fehlen diese Dateien
auf einem Access Point des Etiketts, geht das Layout als Bild. Gewählt wird je Text und Wert unter "Pixelschriften", die
Größe aus der Liste der vorhandenen Größen.

## Bilder und Hintergründe

Das Layout-Element **Bild** zeichnet eine PNG- oder JPEG-Datei aus dem Dateispeicher von ioBroker. Für einen Hintergrund
setzt du es auf X 0, Y 0 in der Größe des Etiketts und schiebst es in der Ebenenliste ganz nach unten. Mit "Bild
hochladen" in den Eigenschaften des Elements legst du eine Datei von deinem Rechner (höchstens 2 MB und 2048 Pixel je
Seite) unter `openepaperlink.0.images/uploads/` ab; Adapter und Pfad werden eingetragen. Selbst nach `0_userdata.0` oder
in die VIS-Adapter hochgeladene Dateien gehen genauso. Ein Layout mit Bild-Element geht immer den Bildweg (Ampel im
Editor rot). Farben: Rot und Gelb, wo das Etikett sie hat, sonst über die Helligkeitsschwelle. "Dithering" mischt die
Farben des Etiketts als Punktmuster (Fotos), "Nächste Farbe des Etiketts, ohne Punktmuster" nimmt je Bildpunkt die
ähnlichste Farbe des Etiketts (Logos und Grafiken mit flachen Farben; Dithering geht vor, wenn beide an sind).
"Anpassung" bestimmt, wie das Bild seine Fläche füllt: strecken (verzerrt), ganzes Bild mit Seitenverhältnis (zentriert)
oder Fläche füllen und die Mitte zuschneiden.

## KI-Bild

Das Layout-Element **KI-Bild** bekommt sein Bild von einem Bild-KI-Dienst: Google Gemini oder OpenAI
(**experimentell, nicht getestet**). Ohne Schlüssel wird nichts gesendet und die Fläche bleibt weiß. Das Bild wird auf
die Größe des Elements zugeschnitten und wie jedes Bild in den Farben des Etiketts gezeichnet (Rot und Gelb, wo das
Etikett sie hat, sonst über die Helligkeitsschwelle, wahlweise gerastert); ein Layout mit KI-Bild geht immer den Bildweg.

**Einrichtung:** In den Instanzeinstellungen im Reiter "KI-Bild" den Anbieter wählen und seinen API-Schlüssel eintragen.
Die Bildmodelle von Gemini haben keinen kostenlosen Zugang: Der Schlüssel muss zu einem Projekt in Google AI Studio mit
Abrechnung gehören. Im Reiter stehen auch Modell, Qualität bei OpenAI und die Tagesgrenze der Anfragen (Vorgabe 6, für
alle Etiketten zusammen, getrennt vom Batterieschutz).

**Prompt:** Im Editor legt "KI-Bild" in der Elementleiste das Element über das ganze Etikett. Ein Datenpunkt als Quelle
liefert den Wert `{{value}}`; Regeln wählen den Prompt: Es gilt die erste Regel mit einem Wort, das im Wert vorkommt
(Wörter mit `|` getrennt, Vergleich in Kleinbuchstaben), eine Regel ohne Wörter passt immer. Die Vorlage "KI-Wetterbild mit Temperatur"
bringt acht Regeln für Wettertexte auf Englisch und Deutsch. Platzhalter: `{{value}}`, `{{state:<id>}}`,
`{{param.<key>}}`, `{{colors}}` und `{{colorsRgb}}` (die Farben des Etiketts). Der Adapter hängt einen festen Hinweis für
flache Flächen ohne Grautöne an. Der Editor zeigt den fertigen Prompt und einen Knopf "Bild jetzt erzeugen" (mit
Kostenschätzung vor der Anfrage).

**Wann ein neues Bild entsteht:** Wann gesendet wird, bestimmen die Auslöser des Etiketts. Beim Senden baut der Adapter
den fertigen Prompt; ist er gleich dem Prompt des Bildes, das dieses Etikett zeigt, bleibt das Bild, und es gibt keine
Anfrage (jedes Etikett behält sein eigenes Bild, auch wenn mehrere Etiketten dasselbe Layout nutzen). Ist für denselben
Prompt ein Bild entstanden, nachdem das Etikett sein Bild bekam (Knopf "Bild jetzt erzeugen" oder Sendung an ein anderes
Etikett), übernimmt das Etikett es ohne Anfrage; Etiketten mit denselben Farben und demselben Prompt zeigen so meist dasselbe Motiv.
Ein per "Sichtbar wenn" ausgeblendetes Bild fragt nie an. Ein neues
Bild wird nur bei einer Sendung angefragt, die hinausgehen darf (nicht über dem Tageslimit des Etiketts, nie in der
Vorschau), mit Schlüssel, unter der Tagesgrenze und ohne Sperre nach Fehlern. Ohne Wert des Quell-Datenpunkts (oder ohne Quelle bei
einem Prompt mit `{{value}}`) gibt es keinen Prompt und keine Anfrage. Sonst bleibt das letzte Bild.

- **Schalter "Gespeicherte Bilder wiederverwenden"** (je Element, Vorgabe aus). Aus: Jeder geänderte Prompt kostet ein
  neues Bild, auch bei schon einmal dagewesenem Wetter. An: Ein bekannter Prompt nimmt sein gespeichertes Bild ohne
  Anfrage; wiederkehrendes Wetter kostet dann nichts, aber die Motive wiederholen sich.
- **Kosten:** Der Adapter zeigt eine Schätzung (`ai.costToday`, Editor); die echten Kosten stehen im Konto beim Anbieter.
  Gemini `gemini-3.1-flash-lite-image`: etwa 0,03 USD je Bild (gemessen 0,034 USD). Mit der Grenze von 6 am Tag höchstens
  etwa 0,20 USD am Tag.
- **Beispiel, sparsam wie ein Wetter-Skript:** "KI-Wetterbild mit Temperatur" aus der Bibliothek kopieren, den Wettertext
  des Tages (zum Beispiel `daswetter.0.location_1.ForecastDaily.Day_1.symbol_description`) und die Temperatur zuordnen,
  "Gespeicherte Bilder wiederverwenden" aus lassen und als Auslöser des Etiketts Cron `0 5 * * *` setzen. Das Etikett
  bekommt dann höchstens einmal am Tag um 05:00 ein neues Bild, und nur, wenn sich der Wettertext geändert hat. Zahlen wie
  die Temperatur in ein Wertfeld legen, nicht in den Prompt: Jede neue Zahl ergäbe ein neues Bild.
- **Fehler:** Ein falscher Schlüssel, ein erschöpftes Kontingent oder ein unbekanntes Modell sperren den Anbieter (bis zum
  Neustart der Instanz oder bis Mitternacht) und lösen einmal eine ioBroker-Benachrichtigung aus (Kategorie `aiImage`);
  Ratenlimits und Netzfehler sperren 15 Minuten; ein abgelehnter Prompt wird an diesem Tag nicht erneut angefragt. Das
  letzte Bild bleibt in jedem Fall; `ai.lastError` nennt den Grund.
- **Dateien:** Die Bilder liegen unter `openepaperlink.0/ai/` (höchstens 20 MB, älteste zuerst), das gezeigte Bild je
  Element als `ai/<layout>-<element>.png`. Ältere Adapter-Versionen zeigen dieses letzte Bild als normales Bild.

**Datenschutz:** An den Anbieter gehen der fertige Prompt (der Regeltext mit den eingesetzten Werten der Datenpunkte),
Modell, Größe, dein API-Schlüssel und, wie bei jeder Web-Anfrage, die Adresse deines ioBroker-Hosts. Keine Bilder, keine
Adressen von Etiketten oder Access Points. Keine persönlichen Werte in Prompts einsetzen.

- OpenAI: API-Daten werden nicht zum Training verwendet; sie werden bis zu 30 Tage zur Missbrauchskontrolle aufbewahrt;
  die Modelle 2.6 laufen nur in den USA.
- Google Gemini: Daten bezahlter Nutzung werden nicht zur Produktverbesserung verwendet; Prompts und Bilder werden 55 Tage
  zur Missbrauchskontrolle aufbewahrt, markierte Inhalte können von berechtigtem Personal gelesen werden; Google
  protokolliert Nutzungsdaten samt IP-Adressen. Im EWR, in der Schweiz und im Vereinigten Königreich gelten für jede
  Nutzung die Regeln bezahlter Dienste. Laut Bedingungen von Google ist die Gemini-API für berufliche oder geschäftliche
  Zwecke gedacht, nicht für Verbraucher (Hinweis, keine Rechtsberatung). Gemini-Bilder tragen ein unsichtbares
  SynthID-Wasserzeichen.

## Objekte

| Objekt | Inhalt |
|---|---|
| `aps.<schlüssel>.info.*` | Firmware, Funkmodul, Laufzeit, freier Speicher, WLAN-Signal, Etikettenzahlen, AP-Zustand |
| `aps.<schlüssel>.cmd.*` | Neustart, Suche |
| `aps.<schlüssel>.health.*` | Startzeit, letzter Neustart und Grund, Absturz-Marke, letzter Absturz, Zahl der Abstürze, Funkmodul nicht online, beobachtete Etiketten, letzte Meldung, keine Meldung |
| `aps.<schlüssel>.update.*` | neueste Firmware-Release, neuere Firmware und Funkmodul-Firmware verfügbar, Seite der Release, letzte Prüfung |
| `tags.<MAC>.info.*` | Typ, Größe, Farben, LED, Taste, NFC, Firmware, angebotene Etikett-Firmware |
| `tags.<MAC>.status.*` | erreichbar, zuletzt gesehen, nächste Meldung, Batterie, Funk, Temperatur, offen, verbindender und zeichnender AP |
| `tags.<MAC>.settings.*` | Alias, Inhaltsmodus, Drehung, Aktualisierungsart, Invertierung, zeichnender AP (wird an den AP geschrieben) |
| `tags.<MAC>.content.*` | Quelle, Layout, Parameter, Auslöser, Zustand der letzten Sendung, Weg, Größe, Sendungen heute, letzter Fehler, Hinweis (Datenpunkt ohne Objekt oder Wert, fehlendes Layout) |
| `tags.<MAC>.cmd.*` | senden (auch ohne Änderung des Inhalts; eine solche Sendung zählt gegen das Tageslimit und entfällt darüber), aktualisieren, leeren, neu starten, suchen, Tiefschlaf |
| `tags.<MAC>.preview.*` | Vorschaubild des Adapters und des AP, Grund für eine fehlende AP-Vorschau, Pixelvergleich |
| `settings.sendAllowlist` | Etiketten, die bei eingeschalteter Sendesperre beschrieben werden dürfen (JSON-Liste der MACs) |
| `ai.*` | KI-Anfragen und geschätzte Kosten heute, Zeit des letzten Bildes, letzter Fehler, Sperre des Anbieters (-1 bis zum Neustart) |

Der Admin zeigt "(null)" für einen Datenpunkt ohne Wert, zum Beispiel `preview.pixelMatch`, wenn das Layout als JSON ging, oder
`info.firmwareLatest` ohne Firmware-Prüfung.

## Überwachung

Der Adapter beobachtet Access Points und Etiketten und warnt im Log und in den Benachrichtigungen von ioBroker, wenn ein
Access Point abstürzt, sein Funkmodul offline bleibt, sich an einem Access Point kein Etikett mehr meldet oder ein
einzelnes Etikett still bleibt. Einrichten musst du nichts; die Schalter stehen im Reiter "Überwachung" der
Instanzeinstellungen. Die Einzelheiten unten sind für Skripte und die Fehlersuche.

**Einzelheiten:**

- **Versionen:** Firmware, Commit und Funkmodul-Version jedes Access Points liest der Adapter aus `/sysinfo` beim
  Verbinden, nach einem Neustart, wenn das Funkmodul wieder online meldet, und einmal je Stunde (höchstens sechsmal je
  Stunde). Eine Antwort ohne Funkmodul-Version (Funkmodul startet noch oder wird geflasht) überschreibt die bekannte
  nicht; `info.radioRead` zeigt das letzte gültige Lesen.
- **Keine Meldung:** Ein Etikett ist an einem Access Point überfällig, wenn dessen Uhr nach dem erwarteten Check-in plus
  Puffer steht (automatisch längste Schlafzeit laut Access Point, `maxsleep`, + 5 min, mindestens 10 min). Erwartet ist das `nextcheckin`, das der Access Point
  mit der Meldung genannt hat; spätere Verschiebungen der Firmware ohne Meldung (nach einem Neustart des Access Points,
  im Leerlauf) zählen nicht. Sind alle beobachteten Etiketten überfällig, wird `health.noCheckin` true, mit einer Warnung;
  nur eine neuere Meldung nimmt das zurück, ein Neustart des Access Points wiederholt sie nicht. Beobachtet sind die
  Etiketten, die sich in den letzten 24 h an dem Access Point gemeldet haben, und die, die seit ihrer letzten Meldung dort
  still sind. Etiketten, die zu einem anderen Access Point gewandert sind, zählen hier 24 h mit ihrer letzten Meldung
  weiter, so fällt ein totes Funkmodul auf. Einstellung "Warnen, wenn sich an einem AP kein Etikett meldet": 0
  automatisch, Zahl in Minuten, -1 aus.
- **Ein einzelnes stilles Etikett:** Meldet sich ein Etikett 60 min nach seinem erwarteten Check-in nicht (oder nach
  seinem üblichen Abstand, wenn der länger ist, höchstens 24 h), während sich andere Etiketten seines Access Points weiter
  melden, wird `tags.<MAC>.status.noCheckin` true, mit einer Warnung, einmal je Etikett bis zur nächsten Meldung.
- **Neustarts und Abstürze:** Einen Neustart erkennt der Adapter an der Startzeit des Access Points (Uhr des Adapters
  minus Laufzeit, geprüft gegen die Uhr des Access Points, sobald dieser die Zeit hat), auch über einen stummen
  Verbindungsabbruch und einen Neustart des Adapters hinweg; eine verzögerte Verbindung ist kein Neustart. Den Grund liefern
  `/sysinfo` und das Log des Access Points (`/log.txt`, höchstens zweimal je Stunde gelesen). Ein Absturz (Panic,
  Watchdog, Brownout) setzt `health.crashed`, `lastCrash`, `lastCrashText` und `crashCount` mit einer Warnung; nächtliche
  Neustarts, Neustarts auf Wunsch und Updates stehen nur im Log. Abstürze aus der Zeit, bevor der Adapter den Access
  Point kannte, meldet er nicht. Ist das Funkmodul länger als 10 min nicht online, wird `health.radioDown` true. Im
  Abfrage-Modus fällt nur eine neue Absturz-Marke auf.
- **Benachrichtigungen:** Keine Meldung, Absturz, Funkmodul nicht online und ein einzelnes stilles Etikett gehen
  zusätzlich an das Benachrichtigungssystem von ioBroker (Scope `openepaperlink`, Kategorien `apNoCheckin`, `apCrash`,
  `apRadioDown`, `tagNoCheckin`), eine je Ereignis; der Adapter `notification-manager` kann sie weiterleiten, etwa an
  Telegram. Hinweis: `notification-manager` entfernt eine Meldung nach dem Weiterleiten aus dem Admin, und `telegram`
  stellt sie nur Nutzern mit eingeschalteten Systemmeldungen zu; sonst geht sie ohne Fehler verloren.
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
  ohne Pfad), die anonyme Installations-ID von ioBroker und, zusammen mit einem Fehlerbericht, ob der aktuelle Lauf
  abgestürzt ist (Sentry-Sitzung).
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

// KI-Bild: Zustand (nie der Schlüssel), fertiger Prompt, neues Bild jetzt (zählt gegen die Tagesgrenze)
sendTo('openepaperlink.0', 'aiStatus', {}, answer => log(JSON.stringify(answer)));
sendTo('openepaperlink.0', 'aiPrompt', { layout: 'wetter', element: 'picture', mac: '0000021EAABBCCDD' }, answer => log(answer.prompt));
sendTo('openepaperlink.0', 'aiGenerate', { layout: 'wetter', element: 'picture', fresh: true }, answer => log(JSON.stringify(answer)));

// Bild speichern (PNG oder JPEG als Base64, höchstens 2 MB und 2048 Pixel je Seite) unter openepaperlink.0.images/uploads/;
// antwortet {ok, adapter, path, width, height, bytes}, eine vorhandene Datei wird nie ersetzt
sendTo('openepaperlink.0', 'uploadImage', { name: 'hintergrund.png', data: base64 }, answer => log(JSON.stringify(answer)));
```

## Hinweise

- **Einstellungen anderer Adapter:** Entfernt der Adapter die Objekte eines Etiketts ("Löschen" im Etikett-Dialog,
  "Entfernen" unter "Geister"), bleiben Datenpunkte mit Einstellungen anderer Adapter (`common.custom`, etwa eine
  Aufzeichnung mit InfluxDB oder History) stehen. Der Dialog nennt sie vorher; mit dem Haken "Auch diese löschen" gehen
  sie mit.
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

## Schriften und Symbole von Dritten

Der Adapter bringt Schriften mit, die auf Wunsch auf die Access Points geladen werden:

- Barlow und Signika: SIL Open Font License 1.1 (`fonts/barlow/OFL.txt`, `fonts/signika/OFL.txt`)
- Barlow Pixel (Bitmap-Schriften aus Barlow und die VLW-Dateien, die der Adapter daraus erzeugt): SIL Open Font License 1.1 (`fonts/barlow-pixel/`)
- Material Design Icons (Auszug): Apache License 2.0 (`fonts/mdi/LICENSE`, `fonts/mdi/NOTICE`)
- Weather Icons: SIL Open Font License 1.1, Namen MIT (`fonts/weathericons/`)

## Code von Dritten

Der Textsatz für Access Points mit Firmware ab 2.95 (`packages/render/src/tinyttf.ts`) ist aus TinyTTF übertragen,
MIT-Lizenz; der Vermerk steht in `THIRD-PARTY-NOTICES.md` und in den gebauten Dateien. Die Oberfläche bündelt React, MUI,
Emotion, clsx, opentype.js und die Module-Federation-Laufzeit (alle MIT-Lizenz), mit ihren Copyright-Vermerken in
`THIRD-PARTY-NOTICES.md`. Aus der OpenEPaperLink-Firmware ist kein Code übernommen.

Änderungen und Lizenz stehen in der [englischen README](../../README.md#changelog).
