# Examples

[Back to the overview](README.md) | Previous: [Troubleshooting](12-troubleshooting.md)

The examples connect a library template with data from other adapters: shopping lists, calendars, Telegram, weather. Where the
data does not come in a suitable form, a small script prepares it and writes it into its own folder below
`0_userdata.0`. The template reads this folder. Every script comes as JavaScript and as Blockly with the same effect.

| Example | Template | Data from | Script |
|---|---|---|---|
| [Meal plan](#meal-plan) | Meal plan | calendar (`ical`), Telegram | `oepl-meal-plan` |
| [Shopping list Bring](#shopping-lists-bring-and-alexa) | Shopping list Bring | `bring` | `oepl-shopping-bring` |
| [Shopping list Alexa](#shopping-lists-bring-and-alexa) | Shopping list Alexa | `alexa2` | `oepl-shopping-alexa` |
| [Pinboard](#pinboard) | Pinboard | Telegram | `oepl-pinboard` |
| [Waste and appointments](#waste-and-appointments) | Waste and appointments | calendar (`ical`), `feiertage`, `schoolfree` | `oepl-waste-agenda` |
| [Weather of the day](#weather-of-the-day) | Weather of the day | weather adapter, optionally `iceroad` | no script |
| [Countdown](#countdown) | Countdown | own events, optionally `schoolfree` | `oepl-countdown` |

The scripts are in the repository under
[`docs/examples/scripts/`](https://github.com/bimmi-iobroker/ioBroker.openepaperlink/tree/main/docs/examples/scripts):
`<name>.js` for JavaScript, `<name>.blockly.xml` for Blockly.

## Before the first example

1. **Upload the symbol font.** The new templates use symbols from the second symbol font `oepl-mdi-2.ttf` (cutlery,
   shopping cart, pin and others). For the JSON transfer it must be on all APs: upload it in the tab **AP settings**
   under **Fonts and space**, or in the editor from the hint "Symbol fonts not on all APs". Without it, the layout goes
   as an image.
2. **Create the script.** Create a new script in the adapter `javascript` (version 7 or newer):
   - **JavaScript:** type "JavaScript", paste the content of `<name>.js`.
   - **Blockly:** type "Blockly", choose **Import blocks** in the toolbar and paste the content of `<name>.blockly.xml`.
     The Blockly version reads states with the standard blocks; for this the option "Do not subscribe all states on
     start" in the settings of the adapter `javascript` must be off (default).
3. **Adjust the settings.** At the top of the script is `CONFIG` (in Blockly the first "set ... to" blocks). The head of
   the script explains every setting. `folder` is the target folder and must be below `0_userdata.0`.
4. **Start the script.** The script creates its states in the target folder and fills them. Errors and hints are in the
   log of the adapter `javascript`; the script never writes texts from lists and messages into the log.
5. **Copy the template.** In the tab **Layouts**, copy the template in the size of the tag with **From library**
   ([Layout editor](05-layout-editor.md#library)). The parameter **folder** names the folder the template reads
   (default as in the script). If you change `folder` in the script, enter the same folder as parameter in the tag
   dialog.
6. **Assign the tag** with the recommended trigger ([Tags](04-tags.md#triggers)), then **Send probe**.

**Long lists go as an image.** Every TrueType line costs the AP time to draw. From about eight lines on, the adapter
estimates the render time above the limit and sends the layout as an image. This is intended and looks the same.

**Most lines:** Wrapped texts have the field **Most lines** in the editor. If a text does not fit into this number of
lines, the last one ends with `...`. The templates use it for meals and pinboard texts. Adapters up to 0.6.1 do not know
the field and draw all lines.

**Export:** The templates read states like `{{param.folder}}.item1`. **Export** turns them into a parameter without
default, as it does with every state ([Export and import](05-layout-editor.md#export-and-import)). If you import an
exported example, choose the states again in the tag dialog or copy the template from the library again.

## Telegram: who may write

Pinboard and meal plan take messages from the adapter `telegram`. This keeps strangers from writing on the tag:

- **In the script:** fill `allowedUserIds` with the Telegram user ids, for example `['123456789']`. The state
  `telegram.0.communicate.requestUserId` shows the id of the last message. Only these users may write.
- **Or in the adapter `telegram`:** switch on "Do not accept new users". Then, with an empty list, every user the
  adapter already knows may write.

With an empty list and "Do not accept new users" off, the script takes no message and warns at the start. A password
in the adapter `telegram` alone is not enough for the script: scripts cannot see whether one is set.

Every Telegram message also goes to `text2command` if the adapter `telegram` is set up so. A word of a rule can then
switch something, and for unknown text `text2command` may answer in the chat. So choose keywords like `Board:` and
`Meal` that none of your rules reacts to, and write the messages without words from the rules.

If the bot answers `Board: ...` with "I don't understand ...", the answer comes from `text2command`, not from the
script. You can ignore it: the script has taken the message anyway. To hide it, switch on "Do not answer "I don't
understand" if no rules found" in `text2command`. This then applies to all messages.

## Meal plan

![Meal plan in 296x128, 400x300 and 640x384](../../docs/images/examples/meal-plan.png)

**What for:** Today's and tomorrow's meal, with a matching symbol.

**Adapters:** `ical` with an own calendar for the meal plan, optionally `telegram`.

**Steps:**

1. Create an own calendar (for example "Meal plan" in Google Calendar), one all-day appointment per day, title = meal.
2. Enter the iCal address of the calendar as another calendar in the adapter `ical`, name "Meal plan". The secret
   address is only stored there.
3. Create the script `oepl-meal-plan`. The defaults in `CONFIG` are English (`keyword: 'Meal'`, `today`, `tomorrow`,
   `Sun` to `Sat`); `calendarName` must match the name in the `ical` settings. Add your own words to `icons`.
4. Copy the template "Meal plan".

**Telegram adds and wins:** `Meal today: Pizza`, `Meal tomorrow: Soup`, `Meal Fri: Fish` (a weekday means the next such
day from today on). `Meal Fri: -` takes the addition back. The script never writes into the calendar; additions are kept
in the state `overrides` and are dropped after their day.

**Trigger:** On change, **Triggering states** `0_userdata.0.oepl.meal_plan.today` and
`0_userdata.0.oepl.meal_plan.tomorrow`, **At most per day** 10.

**Script:** [`oepl-meal-plan.js`](https://github.com/bimmi-iobroker/ioBroker.openepaperlink/blob/main/docs/examples/scripts/oepl-meal-plan.js),
[`oepl-meal-plan.blockly.xml`](https://github.com/bimmi-iobroker/ioBroker.openepaperlink/blob/main/docs/examples/scripts/oepl-meal-plan.blockly.xml)

## Shopping lists Bring and Alexa

![Shopping list in 296x128, 400x300 and 640x384](../../docs/images/examples/shopping-bring.png)

**What for:** The open entries of a shopping list with their number in the header. Small tags show fewer rows, large
ones show them larger or in two columns.

**Adapters:** `bring` (log in with the Bring! account in the instance settings) or `alexa2` with the option
"Synchronize Lists (e.g. Todo)".

**Steps:**

1. **Bring:** In the tab Objects, find the list below `bring.0` and enter the id of its state `content` in
   `CONFIG.source` of `oepl-shopping-bring`.
   **Alexa:** Switch on "Synchronize Lists (e.g. Todo)" in the adapter `alexa2`. Find the list below `alexa2.0.Lists`
   and enter the id of its state `json` in `CONFIG.source` of `oepl-shopping-alexa`. The script does not show completed
   entries.
2. Start the script. It writes `item1` to `item12` and `count`.
3. Copy the template "Shopping list Bring" or "Shopping list Alexa"; change the title in the tag dialog as parameter
   **title**.

**Trigger:** On change, **Collection pause** 120 s, **Minimum interval** 15 min, **Quiet time** 22:00 to 06:00,
**At most per day** 20. So not every single entry is sent while shopping.

**Script:** [`oepl-shopping-bring.js`](https://github.com/bimmi-iobroker/ioBroker.openepaperlink/blob/main/docs/examples/scripts/oepl-shopping-bring.js),
[`oepl-shopping-bring.blockly.xml`](https://github.com/bimmi-iobroker/ioBroker.openepaperlink/blob/main/docs/examples/scripts/oepl-shopping-bring.blockly.xml),
[`oepl-shopping-alexa.js`](https://github.com/bimmi-iobroker/ioBroker.openepaperlink/blob/main/docs/examples/scripts/oepl-shopping-alexa.js),
[`oepl-shopping-alexa.blockly.xml`](https://github.com/bimmi-iobroker/ioBroker.openepaperlink/blob/main/docs/examples/scripts/oepl-shopping-alexa.blockly.xml)

## Pinboard

![Pinboard in 296x128, 400x300 and 640x384](../../docs/images/examples/pinboard.png)

**What for:** A short message for everybody at home, written by Telegram, with sender and time.

**Adapters:** `telegram` (see [Telegram: who may write](#telegram-who-may-write)).

**Steps:**

1. Create the script `oepl-pinboard`. Enter the allowed users in `allowedUserIds`. `keyword` is `Board:` by default.
2. Copy the template "Pinboard", change the title as parameter **title**.
3. Write a message: `Board: Back at 6 pm, dinner is in the fridge.` `Board: -` clears the board. The script ignores
   other messages.

The script removes control and direction characters and shortens long texts (`textLength`, default 200 characters). If
the text does not fit the tag, it ends with `...`.

**Trigger:** On change, **Collection pause** 10 s, **At most per day** 20.

**Script:** [`oepl-pinboard.js`](https://github.com/bimmi-iobroker/ioBroker.openepaperlink/blob/main/docs/examples/scripts/oepl-pinboard.js),
[`oepl-pinboard.blockly.xml`](https://github.com/bimmi-iobroker/ioBroker.openepaperlink/blob/main/docs/examples/scripts/oepl-pinboard.blockly.xml)

## Waste and appointments

![Waste and appointments in 296x128, 400x300 and 640x384](../../docs/images/examples/waste-agenda.png)

**What for:** Which bin is collected tomorrow (in the colour accent), public or school holidays and today's and
tomorrow's appointments.

**Adapters:** `ical` with waste and appointment calendars, optionally `feiertage` and `schoolfree`.

**Steps:**

1. Create the script `oepl-waste-agenda`. In `CONFIG`:
   - `calendars`: names of the calendars from the `ical` settings, empty = all
   - `excludeCalendars`: calendars never shown, for example `['Meal plan']`
   - `wasteWords`: words of the waste appointments, for example `['bin', 'waste', 'recycling']`
   - `labels`: texts on the tag
   - `holidays`, `schoolHolidays`: instances of `feiertage` and `schoolfree`, `''` without
2. Start the script. It calculates at the start, on every change of the calendars and every 15 minutes.
3. Copy the template "Waste and appointments", change the title as parameter **title**.

**Trigger:** On change, **Quiet time** 22:00 to 05:00, **At most per day** 10.

**Script:** [`oepl-waste-agenda.js`](https://github.com/bimmi-iobroker/ioBroker.openepaperlink/blob/main/docs/examples/scripts/oepl-waste-agenda.js),
[`oepl-waste-agenda.blockly.xml`](https://github.com/bimmi-iobroker/ioBroker.openepaperlink/blob/main/docs/examples/scripts/oepl-waste-agenda.blockly.xml)

## Weather of the day

![Weather of the day in 296x128, 400x300 and 640x384](../../docs/images/examples/weather-day.png)

**What for:** Highest and lowest value, description and chance of rain of the day. From the rain limit on the symbol
shows rain. If there is a risk of ice, "Ice" with a warning symbol appears at the bottom in the colour accent.

**Adapters:** a weather adapter with a daily forecast, for example `daswetter` (states below
`daswetter.0.location_1.ForecastDaily.Day_1`), optionally `iceroad` for ice. No script is needed: the template reads
the states directly.

**Steps:**

1. Copy the template "Weather of the day".
2. Set the parameters in the tag dialog:
   - **max**, **min**: highest and lowest value (with `daswetter` `Temperature_Max`, `Temperature_Min`)
   - **description**: description (`symbol_description`)
   - **rain**: chance of rain in percent (`Rain_Probability`), **rainLimit**: from this value on the rain symbol
     (default 50)
   - **ice**: state that is `true` with ice, for example `iceroad.0.<n>.forecastIsIce`
   - **unit**: unit, default ` °C`
3. Without `iceroad`: delete the symbol `ice-icon`, the text `ice-text` and the parameter **ice** in the editor. Every
   parameter is required as long as the layout uses it.

The rain limit compares numbers. If the weather adapter gives the chance as text, it does not work reliably.

**Trigger:** In an interval, **Schedule** "Cron expression" `0 5,11,16 * * *`, **At most per day** 3.

## Countdown

![Countdown in 296x128, 400x300 and 640x384](../../docs/images/examples/countdown.png)

**What for:** Days until the next event, large in the middle, below the event and the date. Birthdays repeat every
year; the next school holidays come from `schoolfree` if wanted.

**Adapters:** none needed, optionally `schoolfree`.

**Steps:**

1. Create the script `oepl-countdown`. In `CONFIG`:
   - `events`: list of events, for example `[{ title: 'Summer party', date: '2027-07-18' }, { title: 'Birthday Alex', date: '03-21' }]`.
     `YYYY-MM-DD` counts once, `MM-DD` every year (29 February on 1 March in other years). In Blockly each event is a
     list of title and date: `[['Summer party', '2027-07-18'], ['Birthday Alex', '03-21']]`.
   - `schoolHolidays`: instance of `schoolfree`, `''` without
   - `labels`: texts on the tag
2. Start the script. It calculates at the start, every day at 00:01 and when `schoolfree` changes the next holidays. An
   event without a valid date is named by its number in a warning in the log.
3. Copy the template "Countdown". Without an upcoming event the script writes `days` -1; the template then shows only
   the title.

**Trigger:** On change, **At most per day** 2.

**Script:** [`oepl-countdown.js`](https://github.com/bimmi-iobroker/ioBroker.openepaperlink/blob/main/docs/examples/scripts/oepl-countdown.js),
[`oepl-countdown.blockly.xml`](https://github.com/bimmi-iobroker/ioBroker.openepaperlink/blob/main/docs/examples/scripts/oepl-countdown.blockly.xml)

The pictures are drawn by the renderer of the adapter with invented test values of the templates.
