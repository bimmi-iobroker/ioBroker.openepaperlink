# Skript-Schnittstelle

[Zurück zur Übersicht](README.md) | Zurück: [Überwachung](09-monitoring.md) | Weiter:
[Sentry und Datenschutz](11-sentry-and-privacy.md)

Skripte (zum Beispiel im Adapter `javascript`) steuern den Adapter auf zwei Wegen: über Datenpunkte und über `sendTo`.

## Datenpunkte

Am einfachsten sind die Knöpfe unter `openepaperlink.0.tags.<MAC>.cmd.*`:

```js
setState('openepaperlink.0.tags.<MAC>.cmd.send', true);
```

`cmd.send` rendert das zugewiesene Layout und sendet es, auch ohne Änderung des Inhalts. Ist der Inhalt unverändert,
schickt der Adapter nach dem Upload zusätzlich den AP-Befehl `refresh`, damit das Etikett ihn neu zeichnet, seit Version
0.8.0 auch bei Bildinhalt (Bildweg), wenn der AP `/current/<MAC>.raw` aufhebt; ohne ihn verwirft der AP ein gleiches Bild. Zeichnet der AP geänderten Inhalt genauso wie das Bild, das das Etikett zeigt (zum
Beispiel ein verdecktes Element), schickt der Adapter `refresh` 5 Sekunden, nachdem der AP das meldet. Bei Bildinhalt (Bildweg) geht
das nur, wenn der AP das gezeigte Bild unter `/current/<MAC>.raw` aufhebt (Vorschau am AP an); sonst gilt der Inhalt als
angezeigt, weil das Etikett genau dieses Bild schon zeigt. Über der
Tagesgrenze sendet `cmd.send` unveränderten Inhalt nicht. Daneben gibt es `cmd.refresh`,
`cmd.clear`, `cmd.reboot`, `cmd.scan` und `cmd.deepSleep` (siehe [Datenpunkte](08-states.md)). Die Zuweisung selbst
änderst du über `content.layout`, `content.params` und `content.trigger`. Zeigt ein Etikett noch den Inhalt des AP
(`content.source` = `ap`), senden die Auslöser erst nach der ersten Sendung des Layouts: Nach dem Schreiben der
Zuweisung einmal `cmd.send` auf `true` setzen oder im Etikett-Dialog **Zuweisung speichern**.

## sendTo

Alle Befehle antworten mit `{ok, error?, ...}`. `help` listet alle Befehle; die meisten dienen der Oberfläche. Für
Skripte gedacht sind die folgenden.

### MAC eines Etiketts finden

Die Befehle brauchen die MAC des Etiketts. `getTags` liefert alle Etiketten mit Alias und MAC:

```js
sendTo('openepaperlink.0', 'getTags', {}, answer => {
    const tag = answer.tags.find(t => t.alias === 'Küche');
    log(tag ? tag.mac : 'nicht gefunden');
});
```

Die Antwort enthält je Etikett unter anderem `mac`, `alias`, `width`, `height`, `available`, `linkAp`, `drawingAp`,
`contentState`, `sendsToday` und `lastError`, dazu die Access Points unter `aps`.

### Layout senden

```js
const mac = '<MAC des Etiketts>';
sendTo('openepaperlink.0', 'render', { mac, layout: 'mein-layout', params: { raum: 'Küche' } }, answer => {
    log(JSON.stringify(answer));
});
```

- `layout`: ID eines gespeicherten Layouts.
- `params`: Werte der Parameter des Layouts (optional).
- `force: true` sendet auch ohne Änderung.

Die Antwort nennt unter anderem den Weg (`path`: `json` oder `image`), die Größe (`bytes`) und die geschätzte
Renderzeit. `skipped: 'unchanged'` heißt: Das Etikett zeigt diesen Inhalt schon. `queued: true` heißt: Eine Übertragung
ist noch offen, das Ergebnis wird danach gesendet. Jede Sendung zählt gegen die Tagesgrenze. Über der Tagesgrenze
sendet `render` geänderten Inhalt trotzdem (mit Warnung im Log); gleicher Inhalt mit `force` entfällt dann
(`skipped: 'dailyLimit'`). `render` ändert die Zuweisung nicht: Hat das Etikett Auslöser, sendet der nächste wieder das
zugewiesene Layout.

### Befehle an ein Etikett

```js
sendTo('openepaperlink.0', 'tagCmd', { mac, cmd: 'refresh' });
```

`cmd`: `refresh`, `clear`, `reboot`, `scan` oder `deepsleep`. `reboot` und `scan` gehen nur bei Etiketten, die mit
einem der eingetragenen APs verbunden sind. Befehle erreichen das Etikett beim nächsten Check-in.

### Seiten

`page` wechselt die Seite eines Etiketts (`{ mac, page }`, Zahl, `"next"`, `"prev"` oder `"home"`), `setPages` speichert
`content.pages`, `getPagePlan` zählt die Sendungen eines Plans. Einzelheiten: [Seiten](15-pages.md#aus-skripten).

### LED

```js
sendTo('openepaperlink.0', 'led', { mac, color: '#00ff00', count: 2 });
sendTo('openepaperlink.0', 'ledStop', { mac });
```

Lässt die LED blinken und beendet das Blinken (ab 0.9.0). Felder und Grenzen stehen unter
[LED aus Skripten](14-buttons-and-led.md#led-aus-skripten). Auf Tastendrücke reagiert ein Skript über die Datenpunkte unter
[`events`](14-buttons-and-led.md#ereignisse-in-skripten).

### KI-Bild

```js
sendTo('openepaperlink.0', 'aiStatus', {}, answer => log(JSON.stringify(answer)));
sendTo('openepaperlink.0', 'aiPrompt', { layout: 'wetter', element: 'picture', mac }, answer => log(answer.prompt));
sendTo('openepaperlink.0', 'aiGenerate', { layout: 'wetter', element: 'picture', mac, fresh: true }, answer => {
    log(JSON.stringify(answer));
});
```

- `aiStatus`: Anbieter, Modell, ob ein Schlüssel gesetzt ist (nie der Schlüssel selbst), Anfragen heute, Sperren.
- `aiPrompt`: der fertige Prompt für ein Element und ein Etikett.
- `aiGenerate`: fragt jetzt ein Bild an. Kostet Geld und zählt gegen die Tagesgrenze der Anfragen.
- `element`: ID des KI-Bild-Elements (in der Bibliotheksvorlage `picture`). `layout`: ID eines gespeicherten Layouts.
- `mac` (optional) wählt die Farben des Etiketts; ohne `mac` gelten Schwarz, Weiß und Rot. Parameter nimmt der Befehl aus
  den Testwerten des Layouts, nicht aus der Zuweisung.
- `fresh: true` fragt immer neu an (kostet Geld); ohne `fresh` kann ein vorhandenes Bild ohne Anfrage zurückkommen
  (`requested: false`). Bei Fehlern nennt `errorKind` die Art (wie in `ai.lastError`).

### Bild speichern

```js
const base64 = require('fs').readFileSync('/pfad/zum/bild.png').toString('base64');
sendTo('openepaperlink.0', 'uploadImage', { name: 'hintergrund.png', data: base64 }, answer => {
    log(JSON.stringify(answer));
});
```

Speichert ein PNG oder JPEG (als Base64, höchstens 2 MB und 2048 Pixel je Seite) unter
`openepaperlink.0.images/uploads/`. Die Antwort enthält `adapter`, `path`, `width`, `height` und `bytes`; damit trägst du
das Bild in ein Bild-Element ein: `adapter` in **Adapter (Dateispeicher)**, `path` in **Pfad**. Den Dateinamen bereinigt
der Adapter (Umlaute ersetzt, nur Buchstaben, Ziffern, `-` und `_`, höchstens 60 Zeichen). Eine vorhandene Datei wird
nie ersetzt. Das Lesen einer Datei mit `fs` muss der Skript-Adapter erlauben.

## Fehler

Bei `ok: false` steht der Grund in `error`, manchmal mit einem `code`:

| code | Bedeutung |
|---|---|
| `invalid` | Eingabe ungültig (bei Layouts mit Liste `problems`) |
| `unknown` | Etikett oder AP unbekannt |
| `notFound` | Layout, Schrift oder Vorlage nicht gefunden |
| `exists` | Name oder ID schon vergeben |
| `inUse` | Layout ist Etiketten zugewiesen |
| `confirm` | Bestätigung nötig |
| `blocked` | Schreiben gesperrt (Sendesperre) |
| `failed` | sonstiger Fehler |
| `params` | Parameter nicht verwendbar (mit Liste `problems`) |
| `conflict` | Layout wurde inzwischen anderswo geändert |
| `deleted` | Layout wurde inzwischen gelöscht |
| `unreadable` | gespeichertes Layout nicht lesbar |

`render`, `tagCmd`, `uploadImage`, `aiStatus`, `aiPrompt` und `aiGenerate` antworten ohne `code`, nur mit `error`;
`aiGenerate` nennt die Fehlerart in `errorKind`.
