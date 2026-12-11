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
