// Generated from src-blockly/ by `npm run build:blockly`, do not edit.
"use strict";
(() => {
  // src-blockly/env.ts
  function blockly() {
    return window.Blockly;
  }
  function knownInstances() {
    var _a, _b;
    return (_b = (_a = window.main) == null ? void 0 : _a.instances) != null ? _b : [];
  }
  function systemLanguage() {
    return window.systemLang || "en";
  }

  // src-blockly/blocks.ts
  var ADAPTER = "openepaperlink";
  function t(word) {
    const env = blockly();
    return env.Translate ? env.Translate(word) : word;
  }
  function instanceOptions() {
    const options = [];
    for (const id of knownInstances()) {
      const match = /^system\.adapter\.openepaperlink\.(\d+)$/.exec(id);
      if (match) {
        options.push([`${ADAPTER}.${match[1]}`, `.${match[1]}`]);
      }
    }
    if (options.length === 0) {
      for (let n = 0; n <= 9; n++) {
        options.push([`${ADAPTER}.${n}`, `.${n}`]);
      }
    }
    return options;
  }
  function register(type, generator) {
    const js = blockly().JavaScript;
    if (js.forBlock) {
      js.forBlock[type] = generator;
    } else {
      js[type] = generator;
    }
  }
  function value(block, name) {
    var _a;
    const js = blockly().JavaScript;
    return js.valueToCode(block, name, (_a = js.ORDER_ATOMIC) != null ? _a : 0);
  }
  function target(block) {
    var _a;
    return `'${ADAPTER}${((_a = block.getFieldValue("INSTANCE")) != null ? _a : ".0").replace(/[^.\d]/g, "")}'`;
  }
  function warnOnError(command) {
    return `function (result) {
    if (!result || !result.ok) {
        log('${ADAPTER} ${command}: ' + (result && result.error ? result.error : 'no answer'), 'warn');
    }
}`;
  }
  function message(entries) {
    return `{ ${entries.filter(([, code]) => code !== "").map(([key, code]) => `${key}: ${code}`).join(", ")} }`;
  }
  function head(block, word) {
    const env = blockly();
    block.appendDummyInput("INSTANCE").appendField(t(word)).appendField(new env.FieldDropdown(instanceOptions()), "INSTANCE");
    block.appendValueInput("TAG").setCheck("String").appendField(t("oepl_tag"));
  }
  function finish(block, tooltip) {
    const env = blockly();
    block.setInputsInline(false);
    block.setPreviousStatement(true, null);
    block.setNextStatement(true, null);
    block.setColour(env.Sendto.HUE);
    block.setTooltip(t(tooltip));
    block.setHelpUrl(t("oepl_help"));
  }
  function shadowText(name, text = "") {
    return `<value name="${name}"><shadow type="text"><field name="TEXT">${text}</field></shadow></value>`;
  }
  function shadowNumber(name, number) {
    return `<value name="${name}"><shadow type="math_number"><field name="NUM">${number}</field></shadow></value>`;
  }
  function toolbox(type, inner) {
    return `<block type="${type}"><field name="INSTANCE">.0</field>${inner}</block>`;
  }
  function paramsCode(block, send) {
    const params = value(block, "PARAMS");
    if (params === "") {
      return send("{}");
    }
    return `(async function () {
    var params;
    try {
        params = JSON.parse(${params} || '{}');
    } catch (e) {
        log('${ADAPTER}: parameters are not valid JSON', 'warn');
        return;
    }
    ${send("params")}
})();
`;
  }
  function installNotice(env) {
    env.Sendto.blocks.oepl_notice = toolbox(
      "oepl_notice",
      `${shadowText("TAG")}${shadowText("TEXT")}${shadowNumber("SECONDS", 120)}<field name="LED">FALSE</field>`
    );
    env.Blocks.oepl_notice = {
      init() {
        head(this, "oepl_notice");
        this.appendValueInput("TEXT").setCheck("String").appendField(t("oepl_notice_text"));
        this.appendValueInput("TITLE").setCheck("String").appendField(t("oepl_notice_title"));
        this.appendValueInput("ICON").setCheck("String").appendField(t("oepl_notice_icon"));
        this.appendValueInput("SECONDS").setCheck("Number").appendField(t("oepl_notice_seconds"));
        this.appendDummyInput("LED").appendField(t("oepl_notice_led")).appendField(new env.FieldCheckbox("FALSE"), "LED");
        finish(this, "oepl_notice_tooltip");
      }
    };
    register("oepl_notice", (block) => {
      const fields = message([
        ["tag", value(block, "TAG")],
        ["text", value(block, "TEXT")],
        ["title", value(block, "TITLE")],
        ["icon", value(block, "ICON")],
        ["seconds", value(block, "SECONDS")],
        ["led", block.getFieldValue("LED") === "TRUE" ? "true" : ""]
      ]);
      return `sendTo(${target(block)}, 'notice', ${fields}, ${warnOnError("notice")});
`;
    });
    env.Sendto.blocks.oepl_notice_end = toolbox("oepl_notice_end", shadowText("TAG"));
    env.Blocks.oepl_notice_end = {
      init() {
        head(this, "oepl_notice_end");
        finish(this, "oepl_notice_end_tooltip");
      }
    };
    register(
      "oepl_notice_end",
      (block) => `sendTo(${target(block)}, 'noticeEnd', ${message([["tag", value(block, "TAG")]])}, ${warnOnError("noticeEnd")});
`
    );
  }
  function installPage(env) {
    env.Sendto.blocks.oepl_page = toolbox(
      "oepl_page",
      `<field name="TARGET">next</field>${shadowText("TAG")}${shadowNumber("PAGE", 2)}`
    );
    env.Blocks.oepl_page = {
      init() {
        head(this, "oepl_page");
        this.appendValueInput("PAGE").setCheck("Number").appendField(
          new env.FieldDropdown([
            [t("oepl_page_next"), "next"],
            [t("oepl_page_prev"), "prev"],
            [t("oepl_page_home"), "home"],
            [t("oepl_page_number"), "number"]
          ]),
          "TARGET"
        );
        finish(this, "oepl_page_tooltip");
      }
    };
    register("oepl_page", (block) => {
      var _a;
      const choice = (_a = block.getFieldValue("TARGET")) != null ? _a : "next";
      const page = choice === "number" ? value(block, "PAGE") || "1" : `'${choice.replace(/[^a-z]/g, "")}'`;
      return `sendTo(${target(block)}, 'page', ${message([
        ["tag", value(block, "TAG")],
        ["page", page]
      ])}, ${warnOnError("page")});
`;
    });
  }
  function installSend(env) {
    env.Sendto.blocks.oepl_send = toolbox("oepl_send", shadowText("TAG"));
    env.Blocks.oepl_send = {
      init() {
        head(this, "oepl_send");
        this.appendValueInput("LAYOUT").setCheck("String").appendField(t("oepl_layout"));
        this.appendValueInput("PARAMS").setCheck("String").appendField(t("oepl_params"));
        finish(this, "oepl_send_tooltip");
      }
    };
    register("oepl_send", (block) => {
      const tag = value(block, "TAG");
      const layout = value(block, "LAYOUT");
      if (layout === "") {
        return `sendTo(${target(block)}, 'send', ${message([["tag", tag]])}, ${warnOnError("send")});
`;
      }
      const inner = paramsCode(
        block,
        (params) => `if (layout) {
    sendTo(${target(block)}, 'render', ${message([
          ["tag", tag],
          ["layout", "layout"],
          ["params", params]
        ])}, ${warnOnError("render")});
} else {
    sendTo(${target(block)}, 'send', ${message([["tag", tag]])}, ${warnOnError("send")});
}
`
      );
      return `(async function (layout) {
${inner}})(${layout});
`;
    });
    env.Sendto.blocks.oepl_assign = toolbox("oepl_assign", `${shadowText("TAG")}${shadowText("LAYOUT")}`);
    env.Blocks.oepl_assign = {
      init() {
        head(this, "oepl_assign");
        this.appendValueInput("LAYOUT").setCheck("String").appendField(t("oepl_layout_id"));
        this.appendValueInput("PARAMS").setCheck("String").appendField(t("oepl_params"));
        finish(this, "oepl_assign_tooltip");
      }
    };
    register(
      "oepl_assign",
      (block) => paramsCode(
        block,
        (params) => `sendTo(${target(block)}, 'setAssignment', ${message([
          ["tag", value(block, "TAG")],
          ["source", `'layout'`],
          ["layout", value(block, "LAYOUT") || `''`],
          ["params", params]
        ])}, ${warnOnError("setAssignment")});
`
      )
    );
  }
  function installLed(env) {
    env.Sendto.blocks.oepl_led = toolbox(
      "oepl_led",
      `${shadowText("TAG")}${shadowText("COLOR", "#ff0000")}${shadowNumber("COUNT", 3)}${shadowNumber("REPEATS", 1)}`
    );
    env.Blocks.oepl_led = {
      init() {
        head(this, "oepl_led");
        this.appendValueInput("COLOR").setCheck("String").appendField(t("oepl_led_color"));
        this.appendValueInput("COUNT").setCheck("Number").appendField(t("oepl_led_count"));
        this.appendValueInput("REPEATS").setCheck("Number").appendField(t("oepl_led_repeats"));
        finish(this, "oepl_led_tooltip");
      }
    };
    register(
      "oepl_led",
      (block) => `sendTo(${target(block)}, 'led', ${message([
        ["tag", value(block, "TAG")],
        ["color", value(block, "COLOR")],
        ["count", value(block, "COUNT")],
        ["repeats", value(block, "REPEATS")]
      ])}, ${warnOnError("led")});
`
    );
    env.Sendto.blocks.oepl_tag_cmd = toolbox("oepl_tag_cmd", `<field name="CMD">refresh</field>${shadowText("TAG")}`);
    env.Blocks.oepl_tag_cmd = {
      init() {
        head(this, "oepl_tag_cmd");
        this.appendDummyInput("CMD").appendField(
          new env.FieldDropdown([
            [t("oepl_cmd_refresh"), "refresh"],
            [t("oepl_cmd_clear"), "clear"],
            [t("oepl_cmd_reboot"), "reboot"],
            [t("oepl_cmd_scan"), "scan"],
            [t("oepl_cmd_deepsleep"), "deepsleep"]
          ]),
          "CMD"
        );
        finish(this, "oepl_tag_cmd_tooltip");
      }
    };
    register(
      "oepl_tag_cmd",
      (block) => {
        var _a;
        return `sendTo(${target(block)}, 'tagCmd', ${message([
          ["tag", value(block, "TAG")],
          ["cmd", `'${((_a = block.getFieldValue("CMD")) != null ? _a : "refresh").replace(/[^a-z]/g, "")}'`]
        ])}, ${warnOnError("tagCmd")});
`;
      }
    );
  }
  function variableName(id) {
    const js = blockly().JavaScript;
    if (js.getVariableName) {
      return js.getVariableName(id);
    }
    return js.nameDB_ ? js.nameDB_.getName(id, "VARIABLE") : id;
  }
  function installTagImage(env) {
    env.Sendto.blocks.oepl_tag_image = toolbox(
      "oepl_tag_image",
      `${shadowText("TAG")}${shadowNumber("SCALE", 2)}<field name="VAR">oeplImage</field>`
    );
    env.Blocks.oepl_tag_image = {
      init() {
        head(this, "oepl_tag_image");
        this.appendValueInput("SCALE").setCheck("Number").appendField(t("oepl_scale"));
        this.appendDummyInput("VAR").appendField(t("oepl_store_in")).appendField(new env.FieldVariable("oeplImage"), "VAR");
        this.appendStatementInput("DO").appendField(t("oepl_then"));
        finish(this, "oepl_tag_image_tooltip");
      }
    };
    register("oepl_tag_image", (block) => {
      var _a;
      const variable = variableName((_a = block.getFieldValue("VAR")) != null ? _a : "");
      const then = blockly().JavaScript.statementToCode(block, "DO");
      return `sendTo(${target(block)}, 'getTagImage', ${message([
        ["tag", value(block, "TAG")],
        ["scale", value(block, "SCALE")]
      ])}, async function (result) {
    ${variable} = result && result.ok ? result.path : '';
    if (!result || !result.ok) {
        log('${ADAPTER} getTagImage: ' + (result && result.error ? result.error : 'no answer'), 'warn');
    }
${then}});
`;
    });
  }
  function installBlocks() {
    const env = blockly();
    installNotice(env);
    installPage(env);
    installSend(env);
    installLed(env);
    installTagImage(env);
  }

  // src-blockly/words.ts
  var HELP_URL = "https://github.com/bimmi-iobroker/ioBroker.openepaperlink/blob/main/docs/en/16-notice-blockly-image.md#blockly";
  var WORDS = {
    oepl_tag: {
      en: "tag (name or MAC)",
      de: "Etikett (Name oder MAC)",
      ru: "метка (имя или MAC)",
      pt: "etiqueta (nome ou MAC)",
      nl: "label (naam of MAC)",
      fr: "étiquette (nom ou MAC)",
      it: "etichetta (nome o MAC)",
      es: "etiqueta (nombre o MAC)",
      pl: "etykieta (nazwa lub MAC)",
      uk: "мітка (ім’я або MAC)",
      "zh-cn": "价签（名称或 MAC）"
    },
    oepl_notice: {
      en: "show notice",
      de: "Hinweis zeigen",
      ru: "показать уведомление",
      pt: "mostrar aviso",
      nl: "melding tonen",
      fr: "afficher un avis",
      it: "mostra avviso",
      es: "mostrar aviso",
      pl: "pokaż komunikat",
      uk: "показати сповіщення",
      "zh-cn": "显示通知"
    },
    oepl_notice_text: {
      en: "text",
      de: "Text",
      ru: "текст",
      pt: "texto",
      nl: "tekst",
      fr: "texte",
      it: "testo",
      es: "texto",
      pl: "tekst",
      uk: "текст",
      "zh-cn": "文本"
    },
    oepl_notice_title: {
      en: "title (optional)",
      de: "Titel (optional)",
      ru: "заголовок (необязательно)",
      pt: "título (opcional)",
      nl: "titel (optioneel)",
      fr: "titre (facultatif)",
      it: "titolo (facoltativo)",
      es: "título (opcional)",
      pl: "tytuł (opcjonalnie)",
      uk: "заголовок (необов’язково)",
      "zh-cn": "标题（可选）"
    },
    oepl_notice_icon: {
      en: "symbol (optional)",
      de: "Symbol (optional)",
      ru: "символ (необязательно)",
      pt: "símbolo (opcional)",
      nl: "symbool (optioneel)",
      fr: "symbole (facultatif)",
      it: "simbolo (facoltativo)",
      es: "símbolo (opcional)",
      pl: "symbol (opcjonalnie)",
      uk: "символ (необов’язково)",
      "zh-cn": "符号（可选）"
    },
    oepl_notice_seconds: {
      en: "seconds (0 = until ended)",
      de: "Sekunden (0 = bis beendet)",
      ru: "секунды (0 = до завершения)",
      pt: "segundos (0 = até terminar)",
      nl: "seconden (0 = tot beëindigd)",
      fr: "secondes (0 = jusqu’à la fin)",
      it: "secondi (0 = fino al termine)",
      es: "segundos (0 = hasta finalizar)",
      pl: "sekundy (0 = do zakończenia)",
      uk: "секунди (0 = до завершення)",
      "zh-cn": "秒数（0 = 直到结束）"
    },
    oepl_notice_led: {
      en: "flash LED",
      de: "LED blinken",
      ru: "мигать светодиодом",
      pt: "piscar LED",
      nl: "LED laten knipperen",
      fr: "faire clignoter la LED",
      it: "fai lampeggiare il LED",
      es: "parpadear LED",
      pl: "miganie diodą LED",
      uk: "блимати світлодіодом",
      "zh-cn": "LED 闪烁"
    },
    oepl_notice_tooltip: {
      en: "Shows a notice on the tag for a while, then the tag returns to its page",
      de: "Zeigt eine Zeit lang einen Hinweis auf dem Etikett, danach kehrt es zu seiner Seite zurück",
      ru: "Некоторое время показывает уведомление на метке, затем метка возвращается на свою страницу",
      pt: "Mostra um aviso na etiqueta durante algum tempo; depois a etiqueta volta à sua página",
      nl: "Toont een tijdje een melding op het label, daarna keert het label terug naar zijn pagina",
      fr: "Affiche un avis sur l’étiquette pendant un moment, puis l’étiquette revient à sa page",
      it: "Mostra per un po’ un avviso sull’etichetta, poi l’etichetta torna alla sua pagina",
      es: "Muestra un aviso en la etiqueta durante un tiempo y después la etiqueta vuelve a su página",
      pl: "Wyświetla przez pewien czas komunikat na etykiecie, po czym etykieta wraca do swojej strony",
      uk: "Деякий час показує сповіщення на мітці, після чого мітка повертається до своєї сторінки",
      "zh-cn": "在价签上显示一段时间的通知，之后价签返回其页面"
    },
    oepl_notice_end: {
      en: "end notice",
      de: "Hinweis beenden",
      ru: "завершить уведомление",
      pt: "encerrar aviso",
      nl: "melding beëindigen",
      fr: "terminer l’avis",
      it: "termina avviso",
      es: "finalizar aviso",
      pl: "zakończ komunikat",
      uk: "завершити сповіщення",
      "zh-cn": "结束通知"
    },
    oepl_notice_end_tooltip: {
      en: "Ends the notice of the tag now and returns to its page",
      de: "Beendet den Hinweis des Etiketts sofort und kehrt zu seiner Seite zurück",
      ru: "Немедленно завершает уведомление метки и возвращает её на свою страницу",
      pt: "Encerra agora o aviso da etiqueta e volta à sua página",
      nl: "Beëindigt de melding van het label nu en keert terug naar zijn pagina",
      fr: "Termine immédiatement l’avis de l’étiquette et revient à sa page",
      it: "Termina subito l’avviso dell’etichetta e torna alla sua pagina",
      es: "Finaliza ahora el aviso de la etiqueta y vuelve a su página",
      pl: "Natychmiast kończy komunikat etykiety i wraca do jej strony",
      uk: "Негайно завершує сповіщення мітки та повертає її до своєї сторінки",
      "zh-cn": "立即结束价签的通知并返回其页面"
    },
    oepl_page: {
      en: "change page",
      de: "Seite wechseln",
      ru: "сменить страницу",
      pt: "mudar de página",
      nl: "pagina wisselen",
      fr: "changer de page",
      it: "cambia pagina",
      es: "cambiar de página",
      pl: "zmień stronę",
      uk: "змінити сторінку",
      "zh-cn": "切换页面"
    },
    oepl_page_next: {
      en: "next page",
      de: "nächste Seite",
      ru: "следующая страница",
      pt: "página seguinte",
      nl: "volgende pagina",
      fr: "page suivante",
      it: "pagina successiva",
      es: "página siguiente",
      pl: "następna strona",
      uk: "наступна сторінка",
      "zh-cn": "下一页"
    },
    oepl_page_prev: {
      en: "previous page",
      de: "vorige Seite",
      ru: "предыдущая страница",
      pt: "página anterior",
      nl: "vorige pagina",
      fr: "page précédente",
      it: "pagina precedente",
      es: "página anterior",
      pl: "poprzednia strona",
      uk: "попередня сторінка",
      "zh-cn": "上一页"
    },
    oepl_page_home: {
      en: "page of the plan",
      de: "Seite des Plans",
      ru: "страница плана",
      pt: "página do plano",
      nl: "pagina van het plan",
      fr: "page du plan",
      it: "pagina del piano",
      es: "página del plan",
      pl: "strona planu",
      uk: "сторінка плану",
      "zh-cn": "计划页面"
    },
    oepl_page_number: {
      en: "page number",
      de: "Seite Nummer",
      ru: "номер страницы",
      pt: "número da página",
      nl: "paginanummer",
      fr: "numéro de page",
      it: "numero di pagina",
      es: "número de página",
      pl: "numer strony",
      uk: "номер сторінки",
      "zh-cn": "页码"
    },
    oepl_page_tooltip: {
      en: "Changes the page of a tag with pages",
      de: "Wechselt die Seite eines Etiketts mit Seiten",
      ru: "Меняет страницу метки с несколькими страницами",
      pt: "Muda a página de uma etiqueta com páginas",
      nl: "Wisselt de pagina van een label met pagina’s",
      fr: "Change la page d’une étiquette à plusieurs pages",
      it: "Cambia la pagina di un’etichetta con più pagine",
      es: "Cambia la página de una etiqueta con páginas",
      pl: "Zmienia stronę etykiety ze stronami",
      uk: "Змінює сторінку мітки з кількома сторінками",
      "zh-cn": "切换带有多页的价签的页面"
    },
    oepl_send: {
      en: "send tag",
      de: "Etikett senden",
      ru: "отправить метку",
      pt: "enviar etiqueta",
      nl: "label verzenden",
      fr: "envoyer l’étiquette",
      it: "invia etichetta",
      es: "enviar etiqueta",
      pl: "wyślij etykietę",
      uk: "надіслати мітку",
      "zh-cn": "发送价签"
    },
    oepl_layout: {
      en: "layout (empty = assigned)",
      de: "Layout (leer = zugewiesen)",
      ru: "макет (пусто = назначенный)",
      pt: "layout (vazio = atribuído)",
      nl: "layout (leeg = toegewezen)",
      fr: "mise en page (vide = attribuée)",
      it: "layout (vuoto = assegnato)",
      es: "diseño (vacío = asignado)",
      pl: "układ (puste = przypisany)",
      uk: "макет (порожньо = призначений)",
      "zh-cn": "布局（留空 = 已分配）"
    },
    oepl_layout_id: {
      en: "layout",
      de: "Layout",
      ru: "макет",
      pt: "layout",
      nl: "layout",
      fr: "mise en page",
      it: "layout",
      es: "diseño",
      pl: "układ",
      uk: "макет",
      "zh-cn": "布局"
    },
    oepl_params: {
      en: "parameters (JSON, optional)",
      de: "Parameter (JSON, optional)",
      ru: "параметры (JSON, необязательно)",
      pt: "parâmetros (JSON, opcional)",
      nl: "parameters (JSON, optioneel)",
      fr: "paramètres (JSON, facultatif)",
      it: "parametri (JSON, facoltativo)",
      es: "parámetros (JSON, opcional)",
      pl: "parametry (JSON, opcjonalnie)",
      uk: "параметри (JSON, необов’язково)",
      "zh-cn": "参数（JSON，可选）"
    },
    oepl_send_tooltip: {
      en: "Renders and sends the assigned layout, or the layout given here",
      de: "Rendert und sendet das zugewiesene Layout oder das hier angegebene",
      ru: "Отрисовывает и отправляет назначенный макет или указанный здесь",
      pt: "Renderiza e envia o layout atribuído ou o layout indicado aqui",
      nl: "Rendert en verzendt de toegewezen layout of de hier opgegeven layout",
      fr: "Génère et envoie la mise en page attribuée ou celle indiquée ici",
      it: "Renderizza e invia il layout assegnato o quello indicato qui",
      es: "Renderiza y envía el diseño asignado o el indicado aquí",
      pl: "Renderuje i wysyła przypisany układ lub podany tutaj",
      uk: "Відображає та надсилає призначений макет або вказаний тут",
      "zh-cn": "渲染并发送已分配的布局或此处指定的布局"
    },
    oepl_assign: {
      en: "assign layout",
      de: "Layout zuweisen",
      ru: "назначить макет",
      pt: "atribuir layout",
      nl: "layout toewijzen",
      fr: "attribuer une mise en page",
      it: "assegna layout",
      es: "asignar diseño",
      pl: "przypisz układ",
      uk: "призначити макет",
      "zh-cn": "分配布局"
    },
    oepl_assign_tooltip: {
      en: "Assigns a layout with parameters to the tag; the trigger stays",
      de: "Weist dem Etikett ein Layout mit Parametern zu; der Auslöser bleibt",
      ru: "Назначает метке макет с параметрами; триггер сохраняется",
      pt: "Atribui à etiqueta um layout com parâmetros; o acionador permanece",
      nl: "Wijst een layout met parameters toe aan het label; de trigger blijft behouden",
      fr: "Attribue à l’étiquette une mise en page avec paramètres ; le déclencheur reste",
      it: "Assegna all’etichetta un layout con parametri; il trigger resta",
      es: "Asigna a la etiqueta un diseño con parámetros; el disparador se mantiene",
      pl: "Przypisuje etykiecie układ z parametrami; wyzwalacz pozostaje",
      uk: "Призначає мітці макет із параметрами; тригер зберігається",
      "zh-cn": "为价签分配带参数的布局；触发器保持不变"
    },
    oepl_led: {
      en: "flash LED",
      de: "LED blinken",
      ru: "мигать светодиодом",
      pt: "piscar LED",
      nl: "LED laten knipperen",
      fr: "faire clignoter la LED",
      it: "fai lampeggiare il LED",
      es: "parpadear LED",
      pl: "miganie diodą LED",
      uk: "блимати світлодіодом",
      "zh-cn": "LED 闪烁"
    },
    oepl_led_color: {
      en: "colour (#rrggbb)",
      de: "Farbe (#rrggbb)",
      ru: "цвет (#rrggbb)",
      pt: "cor (#rrggbb)",
      nl: "kleur (#rrggbb)",
      fr: "couleur (#rrggbb)",
      it: "colore (#rrggbb)",
      es: "color (#rrggbb)",
      pl: "kolor (#rrggbb)",
      uk: "колір (#rrggbb)",
      "zh-cn": "颜色 (#rrggbb)"
    },
    oepl_led_count: {
      en: "flashes (1 to 15)",
      de: "Blitze (1 bis 15)",
      ru: "вспышки (от 1 до 15)",
      pt: "piscadas (1 a 15)",
      nl: "knipperingen (1 tot 15)",
      fr: "clignotements (1 à 15)",
      it: "lampeggi (da 1 a 15)",
      es: "destellos (1 a 15)",
      pl: "błyski (od 1 do 15)",
      uk: "спалахи (від 1 до 15)",
      "zh-cn": "闪烁次数（1 至 15）"
    },
    oepl_led_repeats: {
      en: "repeats (1 to 255)",
      de: "Wiederholungen (1 bis 255)",
      ru: "повторы (от 1 до 255)",
      pt: "repetições (1 a 255)",
      nl: "herhalingen (1 tot 255)",
      fr: "répétitions (1 à 255)",
      it: "ripetizioni (da 1 a 255)",
      es: "repeticiones (1 a 255)",
      pl: "powtórzenia (od 1 do 255)",
      uk: "повтори (від 1 до 255)",
      "zh-cn": "重复次数（1 至 255）"
    },
    oepl_led_tooltip: {
      en: "Flashes the LED of the tag",
      de: "Lässt die LED des Etiketts blinken",
      ru: "Мигает светодиодом метки",
      pt: "Faz piscar o LED da etiqueta",
      nl: "Laat de LED van het label knipperen",
      fr: "Fait clignoter la LED de l’étiquette",
      it: "Fa lampeggiare il LED dell’etichetta",
      es: "Hace parpadear el LED de la etiqueta",
      pl: "Miga diodą LED etykiety",
      uk: "Блимає світлодіодом мітки",
      "zh-cn": "使价签的 LED 闪烁"
    },
    oepl_tag_cmd: {
      en: "tag command",
      de: "Etikett-Befehl",
      ru: "команда метки",
      pt: "comando da etiqueta",
      nl: "labelopdracht",
      fr: "commande d’étiquette",
      it: "comando etichetta",
      es: "comando de etiqueta",
      pl: "polecenie etykiety",
      uk: "команда мітки",
      "zh-cn": "价签命令"
    },
    oepl_cmd_refresh: {
      en: "refresh",
      de: "Auffrischen",
      ru: "обновить",
      pt: "atualizar",
      nl: "vernieuwen",
      fr: "actualiser",
      it: "aggiorna",
      es: "actualizar",
      pl: "odśwież",
      uk: "оновити",
      "zh-cn": "刷新"
    },
    oepl_cmd_clear: {
      en: "clear pending",
      de: "Warteschlange leeren",
      ru: "очистить очередь",
      pt: "limpar fila",
      nl: "wachtrij legen",
      fr: "vider la file d’attente",
      it: "svuota coda",
      es: "vaciar cola",
      pl: "wyczyść kolejkę",
      uk: "очистити чергу",
      "zh-cn": "清空队列"
    },
    oepl_cmd_reboot: {
      en: "restart",
      de: "Neustart",
      ru: "перезапуск",
      pt: "reiniciar",
      nl: "herstart",
      fr: "redémarrage",
      it: "riavvio",
      es: "reinicio",
      pl: "restart",
      uk: "перезапуск",
      "zh-cn": "重启"
    },
    oepl_cmd_scan: {
      en: "scan channels",
      de: "Kanäle suchen",
      ru: "искать каналы",
      pt: "procurar canais",
      nl: "kanalen zoeken",
      fr: "rechercher les canaux",
      it: "cerca canali",
      es: "buscar canales",
      pl: "szukaj kanałów",
      uk: "шукати канали",
      "zh-cn": "扫描信道"
    },
    oepl_cmd_deepsleep: {
      en: "deep sleep",
      de: "Tiefschlaf",
      ru: "глубокий сон",
      pt: "suspensão profunda",
      nl: "diepe slaap",
      fr: "veille profonde",
      it: "sospensione profonda",
      es: "suspensión profunda",
      pl: "głęboki sen",
      uk: "глибокий сон",
      "zh-cn": "深度睡眠"
    },
    oepl_tag_cmd_tooltip: {
      en: "Sends a command to the tag, it takes it at its next check-in",
      de: "Schickt einen Befehl an das Etikett, es holt ihn beim nächsten Check-in",
      ru: "Отправляет команду метке, она получит её при следующем выходе на связь",
      pt: "Envia um comando à etiqueta, que o recebe no próximo check-in",
      nl: "Stuurt een opdracht naar het label, dat haar bij de volgende check-in ophaalt",
      fr: "Envoie une commande à l’étiquette, qui la récupère à son prochain check-in",
      it: "Invia un comando all’etichetta, che lo preleva al prossimo check-in",
      es: "Envía un comando a la etiqueta, que lo recoge en su próximo check-in",
      pl: "Wysyła polecenie do etykiety, która pobierze je przy następnym zgłoszeniu",
      uk: "Надсилає команду мітці, вона отримає її під час наступного виходу на зв’язок",
      "zh-cn": "向价签发送命令，价签在下次签到时获取"
    },
    oepl_tag_image: {
      en: "get tag image",
      de: "Etikettbild holen",
      ru: "получить изображение метки",
      pt: "obter imagem da etiqueta",
      nl: "labelafbeelding ophalen",
      fr: "obtenir l’image de l’étiquette",
      it: "ottieni immagine etichetta",
      es: "obtener imagen de la etiqueta",
      pl: "pobierz obraz etykiety",
      uk: "отримати зображення мітки",
      "zh-cn": "获取价签图像"
    },
    oepl_scale: {
      en: "scale (1 to 4)",
      de: "Maßstab (1 bis 4)",
      ru: "масштаб (от 1 до 4)",
      pt: "escala (1 a 4)",
      nl: "schaal (1 tot 4)",
      fr: "échelle (1 à 4)",
      it: "scala (da 1 a 4)",
      es: "escala (1 a 4)",
      pl: "skala (od 1 do 4)",
      uk: "масштаб (від 1 до 4)",
      "zh-cn": "缩放（1 至 4）"
    },
    oepl_store_in: {
      en: "store file path in",
      de: "Dateipfad speichern in",
      ru: "сохранить путь к файлу в",
      pt: "guardar caminho do ficheiro em",
      nl: "bestandspad opslaan in",
      fr: "enregistrer le chemin du fichier dans",
      it: "salva percorso del file in",
      es: "guardar ruta del archivo en",
      pl: "zapisz ścieżkę pliku w",
      uk: "зберегти шлях до файлу в",
      "zh-cn": "将文件路径存入"
    },
    oepl_then: {
      en: "then",
      de: "dann",
      ru: "затем",
      pt: "depois",
      nl: "dan",
      fr: "puis",
      it: "poi",
      es: "luego",
      pl: "następnie",
      uk: "потім",
      "zh-cn": "然后"
    },
    oepl_tag_image_tooltip: {
      en: "Gets the picture the tag shows as PNG file; the variable holds its path, empty after an error",
      de: "Holt das Bild, das das Etikett zeigt, als PNG-Datei; die Variable enthält den Pfad, nach einem Fehler leer",
      ru: "Получает изображение, показываемое меткой, в виде файла PNG; переменная содержит путь к нему, после ошибки пуста",
      pt: "Obtém a imagem mostrada pela etiqueta como ficheiro PNG; a variável contém o caminho, vazia após um erro",
      nl: "Haalt de afbeelding die het label toont op als PNG-bestand; de variabele bevat het pad, leeg na een fout",
      fr: "Récupère l’image affichée par l’étiquette sous forme de fichier PNG ; la variable contient son chemin, vide après une erreur",
      it: "Ottiene l’immagine mostrata dall’etichetta come file PNG; la variabile contiene il percorso, vuota dopo un errore",
      es: "Obtiene la imagen que muestra la etiqueta como archivo PNG; la variable contiene su ruta, vacía tras un error",
      pl: "Pobiera obraz wyświetlany przez etykietę jako plik PNG; zmienna zawiera jego ścieżkę, po błędzie jest pusta",
      uk: "Отримує зображення, яке показує мітка, у вигляді файлу PNG; змінна містить шлях до нього, після помилки порожня",
      "zh-cn": "以 PNG 文件形式获取价签显示的图像；变量保存其路径，出错后为空"
    }
  };
  function installWords() {
    const env = blockly();
    if (!env.Translate) {
      env.Translate = (word, lang) => {
        const entry = env.Words[word];
        return entry ? entry[lang || systemLanguage()] || entry.en : word;
      };
    }
    for (const [key, texts] of Object.entries(WORDS)) {
      env.Words[key] = { ...texts };
    }
    env.Words.oepl_help = { en: HELP_URL };
  }

  // src-blockly/blockly.ts
  installWords();
  installBlocks();
})();
