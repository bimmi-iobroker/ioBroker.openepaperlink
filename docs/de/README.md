![Logo](../../admin/openepaperlink.png)

# ioBroker.openepaperlink

**Dieser Adapter verwendet Sentry-Bibliotheken, um Ausnahmen und Programmfehler automatisch an die Entwickler zu
melden.** Einzelheiten und das Abschalten der Fehlerberichte beschreibt die
[Dokumentation des Sentry-Plugins](https://github.com/ioBroker/plugin-sentry#plugin-sentry). Sentry-Berichte gibt es ab
js-controller 3.0. Dieser Adapter braucht js-controller ab 6.0.11. Was dieser Adapter sendet und wie du es abschaltest:
[Sentry und Datenschutz](11-sentry-and-privacy.md).

## OpenEPaperLink-Adapter für ioBroker

Der Adapter verbindet [OpenEPaperLink](https://github.com/OpenEPaperLink/OpenEPaperLink)-Access-Points (AP) und ihre
elektronischen Preisschilder (E-Paper-Etiketten) mit ioBroker. Was ein Etikett zeigt, gestaltest du in den
Instanzeinstellungen; Texte und Werte bindest du an ioBroker-Datenpunkte, und der Adapter sendet den Inhalt, wenn sich
die Datenpunkte ändern, mit Rücksicht auf die Batterien der Etiketten.

[English description](../../README.md)

![Vorlagen der Bibliothek, gezeichnet vom Adapter](../../docs/images/de/library-templates.png)

**Stand:** Beta. Der Adapter läuft im Alltag mit zwei Access Points und rund 15 Etiketten.

## Funktionen

- Ein oder mehrere Access Points, gefunden per UDP-Suche oder von Hand eingetragen; Verbindung per WebSocket oder
  Abfrage im Takt.
- Jedes Etikett und jeder Access Point als Objekte, Einstellungen in beide Richtungen.
- Layout-Editor in den Instanzeinstellungen: Texte, Werte, Datum, Formen, Bilder, Symbole, Kurven aus dem Verlauf,
  Sichtbarkeitsregeln, Vorschau mit Live-Werten.
- Zwei Wege zum Etikett: Firmware-JSON, das der Access Point zeichnet, oder ein Bild, das der Adapter selbst rendert.
- Auslöser je Etikett: bei Änderung, im Takt oder per Cron, oder nur per Befehl.
- Batterieschutz: Sammelpause, Mindestabstand, kein doppeltes Bild, Ruhezeit, Tagesgrenze.
- Tasten der Etiketten: quittieren, Datenpunkt schalten, Nachricht senden; LED auf Befehl oder nach einer Regel.
- Bibliothek mit 31 fertigen Layouts in allen 44 Größen der OpenEPaperLink-Etiketten, Beispiele mit Skripten, Vorlagen mit Parametern, Export und Import, Import von VIS-1-Ansichten.
- Pixelschriften für kleine Texte, Textsatz passend zur Firmware des Access Points.
- QR-Codes für Gäste-WLAN, Links und Texte; das WLAN-Passwort erscheint nicht in Vorschaubildern, Log und Export.
- KI-Bild von Google Gemini oder OpenAI (experimentell, nicht getestet), mit Tagesgrenze und Kostenschätzung.
- Überwachung der Access Points mit Benachrichtigungen, wahlweise Hinweis auf neue Firmware.
- Skript-Schnittstelle per `sendTo`, Blockly-Blöcke, Hinweise auf einem Etikett und das Bild, das ein Etikett zeigt.

## Handbuch

1. [Voraussetzungen](01-requirements.md)
2. [Installation](02-installation.md)
3. [Instanz und Access Points](03-instance-and-access-points.md)
4. [Etiketten](04-tags.md)
5. [Layout-Editor und Bibliothek](05-layout-editor.md)
6. [Bilder](06-images.md)
7. [KI-Bild](07-ai-picture.md)
8. [Datenpunkte](08-states.md)
9. [Überwachung](09-monitoring.md)
10. [Skript-Schnittstelle](10-script-interface.md)
11. [Sentry und Datenschutz](11-sentry-and-privacy.md)
12. [Fehlerbehebung](12-troubleshooting.md)
13. [Beispiele](13-examples.md)
14. [Tasten und LED](14-buttons-and-led.md)
15. [Seiten](15-pages.md)
16. [Hinweis, Blockly und Etikettbild](16-notice-blockly-image.md)
17. [QR-Code](17-qr-code.md)

## Schnellstart

1. Im Admin das Repository "Beta (latest)" einschalten und den Adapter installieren
   ([Installation](02-installation.md)).
2. In den Instanzeinstellungen im Reiter **Access Points** auf **Access Points suchen** drücken oder die Adresse jedes
   AP mit einem kurzen Schlüssel wie `ap1` eintragen, dann speichern
   ([Instanz und Access Points](03-instance-and-access-points.md)).
3. Im Reiter **Layouts** mit **Aus Bibliothek** eine Vorlage kopieren und die eigenen Datenpunkte wählen
   ([Layout-Editor](05-layout-editor.md)).
4. Im Reiter **Etiketten** das Etikett öffnen, als **Inhaltsart** "Layout aus ioBroker" wählen, Layout und Auslöser
   einstellen und **Zuweisung speichern** ([Etiketten](04-tags.md)).
5. **Probe senden** und zusehen, wie das Etikett den Inhalt holt.

## Hilfe

- Fragen und Rückmeldungen im Forum:
  [Test Adapter openepaperlink](https://forum.iobroker.net/topic/86065)
- Fehler und Wünsche: [Issues auf GitHub](https://github.com/bimmi-iobroker/ioBroker.openepaperlink/issues)
- Erst die [Fehlerbehebung](12-troubleshooting.md) lesen; dort steht auch, was in eine Meldung gehört.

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
