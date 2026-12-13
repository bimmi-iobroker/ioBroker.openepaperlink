# Installation

[Zurück zur Übersicht](README.md) | Zurück: [Voraussetzungen](01-requirements.md) | Weiter:
[Instanz und Access Points](03-instance-and-access-points.md)

Der Adapter steht im Beta-Repository von ioBroker ("Beta (latest)"). Im Stable-Repository erscheint er, sobald eine
Version dorthin übernommen ist.

## Beta-Repository einschalten

1. Im Admin links im Menü auf **System** klicken.
2. Im Reiter **Allgemeine Einstellungen** bei **Aktives Repository** den Eintrag **Beta (latest)** wählen.
3. Speichern und das Fenster schließen.

Das Beta-Repository zeigt für alle Adapter die neueste veröffentlichte Version. Wer sonst nur stabile Versionen
installieren will, stellt nach der Installation wieder auf **Stable (default)** zurück. Ein Update dieses Adapters
erscheint dann erst wieder, wenn du das Beta-Repository einschaltest oder der Adapter in Stable steht.

## Adapter installieren

1. Links im Menü **Adapter** öffnen.
2. Im Suchfeld `openepaperlink` eingeben.
   Findet die Suche nichts, ist das Beta-Repository nicht aktiv oder die Liste des Repositorys noch nicht neu erstellt
   (ioBroker erneuert sie regelmäßig; danach im Admin die Adapterliste neu laden).
3. Auf der Karte **OpenEPaperLink** das Pluszeichen (**Instanz hinzufügen**) drücken.
4. Nach der Installation legt der Admin eine Instanz `openepaperlink.0` an und öffnet ihre Einstellungen. Wenn nicht:
   siehe [Instanz anlegen](03-instance-and-access-points.md#instanz-anlegen).

## Update

Eine neue Version erscheint unter **Adapter** mit einem Update-Hinweis auf der Karte. Das Update übernimmt Layouts,
Zuweisungen und Einstellungen. Die Änderungen jeder Version stehen im
[Changelog](../../README.md#changelog).

## Deinstallieren

Unter **Adapter** auf der Karte **OpenEPaperLink** den Papierkorb wählen. Dabei gehen alle Objekte des Adapters
verloren, auch die Layouts in der Dateiablage `openepaperlink.0.layouts`. Wichtige Layouts vorher im Editor
exportieren (siehe [Layout-Editor](05-layout-editor.md#export-und-import)). Die Etiketten behalten ihren letzten
Inhalt; der AP sendet ihnen nichts Neues, bis du am AP eine andere Inhaltsart wählst.

## Sicherung

Die Sicherung von ioBroker (`iobroker backup`, ebenso die ioBroker-Sicherung von `backitup`) enthält alles, was der
Adapter braucht:

- Einstellungen der Instanz, Etiketten, Zuweisungen und Auslöser (Objekte und Datenpunkte)
- Layouts und eigene Vorlagen (Dateiablage `openepaperlink.0.layouts`), Bilder (`openepaperlink.0.images`) und
  KI-Bilder (`openepaperlink.0`)

Nicht in der Sicherung:

- **Vorschauen** (`openepaperlink.0.previews`). Nach dem Wiederherstellen fehlen sie bis zur nächsten Sendung. Die erste
  automatische Sendung je Etikett geht einmal raus, auch wenn sich der Inhalt nicht geändert hat.
- **Was auf den APs liegt**, zum Beispiel hochgeladene Schriften. Nach einem Tausch des AP die Schriften im Reiter
  **AP-Einstellungen** unter **Schriften und Platz** erneut hochladen.

Nach dem Wiederherstellen nichts von Hand senden: Zuweisungen und Auslöser stehen wieder in den Datenpunkten.

Eine Sicherung enthält auch Zugangsdaten anderer Instanzen und den Schlüssel für das KI-Bild. Bewahre sie so sicher auf
wie ein Passwort.
