# 04 Etappenplan

Jede Etappe endet mit einer prüfbaren Abnahme, einem Commit und einer kurzen Rückmeldung. Geschrieben wird an APs nur an das
Test-Etikett, solange nicht ausdrücklich anders freigegeben; das ioBroker-Produktivsystem bleibt bis Etappe 7 lesend,
entwickelt wird im `dev-server`. Der Aufwand ist ein Vorschlag; die Werkzeug- und Modellwahl je Etappe ist intern festgehalten.

| Etappe | Inhalt | Abnahme | Aufwand |
|---|---|---|---|
| **0** (erledigt) | Recherche, Probe am Etikett, Spec | Spec mit belegtem API-Bestand, Probe dokumentiert, Etikett wieder auf Datum | hoch |
| **1 Kern** | Gerüst nach 3.17 (create-adapter, TypeScript, jsonConfig, Tests, Actions, Release-Skript); ApClient (HTTP-Warteschlange, WS mit Neuverbindung, Paginierung `get_db`, Tagtypes vom AP mit GitHub-Rückfall, `sysinfo`, `get_ap_config`), Erstsuche per UDP-Listenanfrage und Suche über `apitem`; TagRegistry mit verbindendem und zeichnendem AP; Objekte nach 3.3 (aps, tags, status, settings, cmd); Einstellungen beider Richtungen (`save_cfg`, `save_apcfg` mit Rücklesen) mit Schreib- und Konfliktregel (3.2); Befehle `tag_cmd`; Layout-Compiler für `text`, `value`, `box`, `line`, `circle`, `polygon` und JSON-Push an den zeichnenden AP; Vorschau-Dekoder `.raw` (zlib, roh); Mock-AP | Im dev-server gegen beide echten APs: alle Etiketten mit richtigen Werten und Funkweg; eine Änderung an der AP-Oberfläche erscheint innerhalb von 10 s im State; eine Alias-Änderung im State steht danach im AP; ein einfaches Layout erscheint am Test-Etikett (Sendung über `sendTo('render')`), AP-Vorschau als PNG im Datei-Speicher; Test-Etikett danach wieder auf Datum. Testfälle für Schreibregel (nur zeichnender AP), Konfliktregel, Erstsuche, Sendesperre bei `pending` und Hinweis `sleepWarning`. E1: Nach ausdrücklicher Zustimmung des Betreibers (Klick) stehen an beiden APs `stopsleep` 0 und `maxsleep` 10, geschrieben über den AP-Einstellungsweg des Adapters und rückgelesen; belegt mit den Check-in-Abständen des Test-Etiketts aus `lastseen` vorher und nachher, je Zustand mindestens eine Stunde. Das alte WebSocket-Skript des Bestands bleibt bis Etappe 7 unverändert. Unit-, Package- und Integrationstests lokal grün; der Adapter-Checker läuft gegen öffentliche Repos, gegen das private Repo ist das nicht belegt, daher Checker-Lauf spätestens in Etappe 8 | hoch |
| **2 Bedienung** (erledigt) | Seit 01.12.2026 kein eigener Reiter: Die Oberfläche läuft als `custom`-Elemente in den Instanzeinstellungen (Rückfallweg 3.7 ist der Weg), das Reiter-Gerüst bleibt als Quelle (`npm run build:tab`), der Textentwurf wird nicht gepostet. Gebaut wurde: Reiter-Gerüst (Vite, React 19, MUI 9, gui-components), Etikettenliste als Kacheln, Einstellungen je Etikett wie im AP (Inhaltsarten aus `content_cards.json` des AP), AP-Einstellungen je AP, Zuweisen (Layout, Parameter, Auslöser-Platzhalter), "Probe senden", Status; mobil; Übersetzungen de/en; Reiter als dünne Hülle, Komponenten zusätzlich probeweise als jsonConfig-`custom`-Komponente (Rückfallweg 3.7); Textentwurf für Forum bzw. Issue zur adminTab-Absprache in den internen Unterlagen (veröffentlicht wird er vom Betreiber selbst) | Bedienung am PC und am Handy (schmale Ansicht) durchgespielt mit Bildschirmfotos; Etikettenliste läuft auch in der `custom`-Hülle der Instanzeinstellungen; Textentwurf liegt vor; jede Einstellung des AP-Dialogs ist im Reiter vorhanden und schreibt korrekt (Rücklesen; für die AP-Einstellungen gegen den Mock-AP, am echten AP zeigt der Dialog nur die echten Werte, freigegeben 30.11.2026); keine Konsole-Fehler | mittel |
| **3 Bildweg und Renderer** | gemeinsamer Renderer (`packages/render`), AP-gleicher Textsatz, Formen, Paletten aller Tagtypes, JPEG q100 4:4:4 (jpeg-js; sharp entfällt, 3.5), PNG-Vorschau, Ampel-Regel und Grenzen nach 3.4, automatischer Selbsttest `preview.pixelMatch`, Neusenden nach Hash-Reset beim Bildweg, Messung der JSON-Grenzen (Größe, Elemente, Renderzeit) | Referenzbilder-Tests; am Test-Etikett ein Layout mit rotem Element per Bildweg: `pixelMatch` true; gleiches Layout per JSON: Abweichung unter 3 % nur an Glyphkanten; Laufzeit Rendern 296x128 unter 50 ms auf dem Host; nach `tag_cmd refresh` eines Bild-Inhalts sendet der Adapter selbst neu; Farbtests für Schwarz/Weiß/Rot, Schwarz/Weiß/Gelb und Vier-Farben-Paletten | hoch |
| **4 Editor** | Editor in den Instanzeinstellungen, eingebettet mit Umschalter auf Vollbild (am Handy nur Hinweis), Baukasten-Kacheln in AP-Optik, freie Ebene (Ziehen, Größe, Einrasten, Ebenen, Rückgängig), Elemente aus 3.4 inklusive `symbol`, `trend` (Quelle Verlauf in 5), `bar`, `image`, Objektbrowser, "sichtbar wenn", Farbe nach Schwellwert, Ampel und Größenanzeige, Vorschau mit Live- und Testwerten, Schriftauswahl nur bei Vorhandensein auf allen APs, Speichern in `openepaperlink.0.layouts`; Symbole: Weather Icons und Formen-Ersatz sofort, feste MDI-Teilmenge (3.8) und Barlow Regular/SemiBold (SemiBold als Vorgabeschrift) mit Schrift-Upload auf beide APs nach Rückfrage je Upload (Entscheidung 7) über `/littlefs_put` in dieser Etappe, weil Entscheidung 4 Symbole in der ersten nutzbaren Version verlangt; Schärfe kleiner Texte über den Weg "Bild (Schärfe)" (3.4, 3.5); Reiter entfernt (`adminTab`) | Beispielansicht der Probe im Editor nachgebaut, Ampel grün, Größe wie in der Probe; Vorschau im Editor pixelgleich zum Renderer im Adapter; Senden ans Test-Etikett; Wechsel ins Vollbild und zurück ohne Verlust; kleiner Text in der AP-Vorschau sichtbar schärfer | hoch |
| **5 Auslöser, Kurven, Vorlagen** | TriggerScheduler (Änderung gebremst, Takt, Befehl, Ruhezeit, Tagesgrenze, Ergebnisvergleich), `chart` mit History-Abfrage, `trend` mit Quelle Verlauf, Vorlagen mit Parametern, mitgelieferte Bibliothek, Export/Import | Testfälle für jede Bremse (Sammelpause, Mindestabstand, gleiches Ergebnis, Ruhezeit); Kurve aus `influxdb.0` am Test-Etikett; eine Vorlage für vier gleiche Ansichten mit vier Parametersätzen | mittel |
| **6 Zusätze** | LED (Einheiten am Test-Etikett messen), Tasten-Ereignisse, Seiten mit Zeitplan und Taste, Hinweisseite, Überwachung mit Telegram, sendTo vollständig und Blockly-Blöcke, Schriften: Liste, Abgleich beider APs, weitere Ersatzschriften, MDI-Teilmenge je Installation aus den benutzten Symbolen (aus Etappe 4 verschoben, 01.12.2026) | Jede Funktion einmal am Test-Etikett ausgelöst und belegt; Blockly-Blöcke erzeugen lauffähigen Code; Abgleich zeigt Unterschiede zwischen den APs | hoch |
| **7 Umzug** | Installation auf dem Produktivsystem aus dem Paket (3.17, Rückweg beschrieben), VIS-Importer, Import aller bestehenden Ansichten, Vorlagen bilden, Zuweisung (die Oberfläche schlägt den verbindenden AP als zeichnenden vor, weil dann keine UDP-Benachrichtigung nötig ist: in Etappe 3 gingen drei von vier verloren; bei geändertem Funkweg Hinweis, Wechsel nur auf Klick, 3.2), Parallelbetrieb mit "nur per Befehl", danach nach Ja: Altbestand sichern, deaktivieren, Probezeit, löschen; Zuständigkeit für Etiketten ohne zeichnenden AP | Adapter per `iobroker url` aus dem Paket installiert, Rückweg einmal trocken geprüft (Befehle, Sicherung vorhanden); alle Ansichten laufen über den Adapter; Altbestand gesichert und deaktiviert (Beleg); nach Probezeit gelöscht nach zweitem Ja | mittel |
| **8 Veröffentlichung** | Repo öffentlich, Actions-Matrix auf 22/24/26 mit Ubuntu, Windows und macOS erweitern (bis dahin nur Ubuntu mit Node 22, 3.17), Dependabot, README en und de, Lizenzdateien, npm, Forum, PR latest, PR device-watcher, später stable | Adapter-Checker ohne Errors und Warnings, npm veröffentlicht, PR an `ioBroker.repositories` und an `device-watcher` eingereicht (Annahme durch Dritte ist Folgeschritt) | mittel |

Abhängigkeiten: 1 vor allem; 3 vor 4 (Editor nutzt den Renderer); 2 und 3 können parallel laufen; 5 und 6 nach 4; 7 nach 5;
8 nach 7 (erste Version läuft beim Nutzer).

## Zuordnung der Anforderungen zu Etappen

| Anforderung | Etappe |
|---|---|
| A1 JSON zuerst, Layoutmodell, JSON-Push | 1 (Grundformen), 4 (alle Elemente) |
| A1 Bild als Notweg, pixelgenau, Pixelvergleich | 3 |
| A2 Oberfläche in den Instanzeinstellungen, Einstellungen je Etikett und je AP | 2 (seit 4 ohne eigenen Reiter) |
| A3 AP wählen oder finden, alles vom AP holen, beide Richtungen, zeichnender AP | 1 (Daten), 2 (Bedienung) |
| A4 Text, Werte, Formen, Linien, Füllstand | 4 |
| A4 Symbole und Trendpfeile | 4 (feste MDI-Teilmenge, Trend aus Vorwert), 5 (Trend aus Verlauf), 6 (Teilmenge je Installation) |
| A4 Kurven aus dem Verlauf | 5 |
| A5 Auslöser und Bremsen | 5 (Platzhalter "nur per Befehl" ab 1) |
| A6 LED, Tasten-Ereignisse, sendTo und Blockly | 6 |
| A6 Vorschau als Datenpunkt | 1 (AP-Vorschau), 3 (eigene Vorschau) |
| A7 Schriften hochladen nach Rückfrage | 4 (feste MDI-Teilmenge, Barlow), 6 (Abgleich, Teilmenge je Installation, weitere Ersatzschriften) |
| A8 Umzug, Import, Ablösung | 7 |
| A9 Etikettenliste, Klick auf Einstellungen, Zuweisen, Senden, Status, mobil | 2 |
| A9 Filter und Suche in der Liste | 2 |
| A9 Editor (Baukasten, frei, Objektbrowser, sichtbar wenn, Ampel, Größe, Vorschau, Schriften) | 4 |
| A10 Vorlagen, Bibliothek, Export/Import | 5 |
| A10 Seiten, Hinweisseite | 6 |
| A10 Überwachung, device-watcher, Telegram | 6 (Datenpunkte ab 1), 8 (Eintrag device-watcher) |
| Geister vermeiden (Frist, Entfernen per Knopf), eigenes AP-Display | 1 (Datenmodell), 2 (Knopf) |
| A11 Repo privat, später öffentlich, offizielles Repository | 1 (privat), 8 |
| A12 Sprache, Übersetzungen | ab 1 (en/de), 8 (deutsche README) |
| A13 nichts zu Werkzeugen und keine persönlichen Daten im Repo | jede Etappe (Prüfung vor jedem Commit) |

("A1" bis "A13" sind die Anforderungen 1 bis 13 aus [README.md](README.md); die Entscheidungen E1 bis E9 stehen in 03, 3.19.)
