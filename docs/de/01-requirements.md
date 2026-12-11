# Voraussetzungen

[Zurück zur Übersicht](README.md) | Weiter: [Installation](02-installation.md)

## ioBroker

| Teil | Mindestens |
|---|---|
| js-controller | 6.0.11 |
| Admin | 7.6.20 |
| Node.js | 22 |

Die Einstellungen des Adapters laufen in den Instanzeinstellungen des Admins. Einen eigenen Reiter im Menü gibt es nicht.

## Access Point

- Ein oder mehrere [OpenEPaperLink](https://github.com/OpenEPaperLink/OpenEPaperLink)-Access-Points (AP) mit Firmware
  ab 2.85. Getestet ist der Adapter mit 2.85 und 3.01.
- Der AP muss vom ioBroker-Host über das Netz erreichbar sein (HTTP und WebSocket, im Normalfall Port 80). Für die
  Suche nach Access Points schickt der Adapter eine UDP-Anfrage (Port 16033, Broadcast und Multicast) ins lokale Netz. Steht der AP in einem
  anderen Netz oder läuft ioBroker in einem Container ohne Host-Netz, trägst du seine Adresse von Hand ein.
- Pixelschriften im JSON-Weg brauchen Firmware ab 3.01, der Textsatz mit TinyTTF Firmware ab 2.95. Mit älterer
  Firmware gehen solche Layouts als Bild (siehe [Layout-Editor](05-layout-editor.md)).

## Etiketten

Alle Etiketten, die ein AP kennt, erscheinen im Adapter. Angelernt werden sie wie gewohnt am AP; der Adapter koppelt
keine Etiketten.

## Was der Adapter nicht tut

- Er spielt keine Firmware ein, weder auf APs noch auf Etiketten. Auf Wunsch meldet er nur, dass es eine neuere gibt
  (siehe [Überwachung](09-monitoring.md)).
- Er ersetzt nicht die Weboberfläche des AP. Einstellungen, die der Adapter nicht kennt, änderst du dort.

## Optional

- **KI-Bild:** ein API-Schlüssel von Google Gemini (Projekt mit Abrechnung) oder OpenAI (experimentell, nicht
  getestet). Siehe [KI-Bild](07-ai-picture.md).
- **Kurven aus dem Verlauf:** eine Instanz von `history`, `sql` oder `influxdb`, die den Datenpunkt aufzeichnet.
