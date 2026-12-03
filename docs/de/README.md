![Logo](../../admin/openepaperlink.png)

# ioBroker.openepaperlink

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
Pixelschrift geht als Bild; der Access Point braucht dafür keine Schriftdatei. Gewählt wird je Text und Wert unter
"Pixelschriften (Bildweg)", die Größe aus der Liste der vorhandenen Größen.

## Objekte

| Objekt | Inhalt |
|---|---|
| `aps.<schlüssel>.info.*` | Firmware, Funkmodul, Laufzeit, freier Speicher, WLAN-Signal, Etikettenzahlen, AP-Zustand |
| `aps.<schlüssel>.cmd.*` | Neustart, Suche |
| `tags.<MAC>.info.*` | Typ, Größe, Farben, LED, Taste, NFC, Firmware |
| `tags.<MAC>.status.*` | erreichbar, zuletzt gesehen, nächste Meldung, Batterie, Funk, Temperatur, offen, verbindender und zeichnender AP |
| `tags.<MAC>.settings.*` | Alias, Inhaltsmodus, Drehung, LUT, Invertierung, zeichnender AP (wird an den AP geschrieben) |
| `tags.<MAC>.content.*` | Quelle, Layout, Parameter, Auslöser, Zustand der letzten Sendung, Weg, Größe, Sendungen heute, letzter Fehler |
| `tags.<MAC>.cmd.*` | senden, aktualisieren, leeren, neu starten, suchen, Tiefschlaf |
| `tags.<MAC>.preview.*` | Vorschaubild des Adapters und des AP, Grund für eine fehlende AP-Vorschau, Pixelvergleich |
| `settings.sendAllowlist` | Etiketten, die bei eingeschalteter Sendesperre beschrieben werden dürfen (JSON-Liste der MACs) |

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
- Barlow Pixel (Bitmap-Schriften aus Barlow, nur Bildweg): SIL Open Font License 1.1 (`fonts/barlow-pixel/`)
- Material Design Icons (Auszug): Apache License 2.0 (`fonts/mdi/LICENSE`, `fonts/mdi/NOTICE`)
- Weather Icons: SIL Open Font License 1.1, Namen MIT (`fonts/weathericons/`)

Versionshinweise und Lizenz stehen in der [englischen README](../../README.md).
