# Spezifikation ioBroker.openepaperlink

Status: freigegeben 30.11.2026

Stand: Etappe 0 (Recherche, Probe, Spec), 30.11.2026. Sprache der Spec: Deutsch. README und Code des Adapters sind Englisch.

| Datei | Inhalt |
|---|---|
| [01-api-bestand.md](01-api-bestand.md) | Endpunkte, WebSocket, Mehr-AP-Logik, Tasten, Schriften des AP mit Fundstellen im Firmware-Quelltext |
| [02-marktsichtung.md](02-marktsichtung.md) | Home-Assistant-Integration, JSON-Designer, weitere Lösungen, Lizenzen |
| [03-spezifikation.md](03-spezifikation.md) | Architektur, Datenmodell, Layoutmodell, Bildweg, Editor, Bedienung, Zusätze, Umzug, Repo, Entscheidungen |
| [04-etappenplan.md](04-etappenplan.md) | Etappen mit Abnahme und Aufwand |

## Anforderungen (Entscheidungen des Auftraggebers vom 30.11.2026)

1. **Übertragung hybrid, JSON zuerst:** eigenes Layoutmodell, als Firmware-JSON an den AP (AP zeichnet scharf wie seine
   eingebauten Inhalte); Bild nur als Notweg, dann in nativer Auflösung, exakter Palette, ohne Raster bei Text und Linien,
   im verlustärmsten Format, belegt per Pixelvergleich mit der AP-Vorschau.
2. **Editor und Einstellungen im ioBroker-Admin**, seit 01.12.2026 in den Instanzeinstellungen statt in einem eigenen
   Reiter (Entscheidung Betreiber), Editor eingebettet mit Umschalter auf Vollbild; Einstellungen wie in der Weboberfläche
   des AP, je Etikett und je AP. VIS-Widget höchstens später.
3. **Beide Richtungen:** AP auswählen oder finden, alles Weitere vom AP holen (Etiketten, Typen, Auflösungen, Farben,
   Einstellungen, Live-Zustand); Änderungen im Adapter zum AP, Änderungen am AP in den Adapter; zeichnender AP je Etikett
   vom AP übernehmen, anzeigen und änderbar.
4. **Editor-Elemente Version 1:** Text und Werte aus Datenpunkten (Format, Einheit, Datum/Uhrzeit, Farbe nach Schwellwert),
   Symbole und Bilder (auch Trendpfeile), Formen und Linien (Rahmen, Kästen, Kreise, Füllstand), Kurven aus dem Verlauf.
5. **Auslöser je Etikett:** bei Änderung (gebremst: nur bei geändertem Ergebnis, Sammelpause, Mindestabstand, Ruhezeit),
   im festen Takt oder nur per Befehl.
6. **Zusätze später:** LED, Tasten-Ereignisse, Vorschau als PNG-Datenpunkt, Skript-Schnittstelle (sendTo, Blockly).
7. **Schriften** auf die APs nur nach Rückfrage je Upload, vorher Anzeige von Bedarf und Platz. Beim Abgleich der APs gilt
   seit 27.12.2026 eine Rückfrage für die ganze gezeigte Liste: Jede Datei steht mit Größe, Ziel-APs und Haken darin, ohne
   Klick wird nichts geladen.
8. **Umzug** aller bestehenden Screenshot-Ansichten, Import einfacher VIS-Widgets als Startlayout; Altbestand nach
   Zustimmung erst sichern und deaktivieren, nach Probezeit löschen.
9. **Bedienung:** Etikettenliste als Kacheln; Klick öffnet Einstellungen wie im AP mit Inhaltsart "eingebaut" oder "Layout
   aus ioBroker"; Editor als Baukasten plus freie Ebene; Objektbrowser, "sichtbar wenn"; Ampel je Element (JSON oder Bild)
   mit Größenanzeige; Vorschau mit Live- oder Testwerten; Schriften nur, wenn auf allen APs; Zuweisen, Senden, Status;
   Liste und Status auch am Handy, Editor nur am PC.
10. **Weitere Funktionen:** Vorlagen mit Parametern und Bibliothek, Export/Import; mehrere Seiten je Etikett nach
    Zeitplan oder Taste; Hinweisseite mit Ablaufzeit (optional LED); Überwachung (Batterie, Etikett offline, AP offline,
    passend für device-watcher, optional Telegram).
11. **Repo erst privat**, öffentlich nach erster laufender Version; Ziel offizielles ioBroker-Repository.
12. **Sprache:** README und Code Englisch, Oberfläche und Hilfen mindestens Deutsch und Englisch, zusätzlich deutsche README.
13. Keine Hinweise auf Werkzeuge der Entstehung im Repo; keine persönlichen Daten im Repo.
