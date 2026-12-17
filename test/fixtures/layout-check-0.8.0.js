// @ts-nocheck
// checkLayout and validateLayout of version 0.8.0, bundled: a stored layout must stay readable after a step back.
"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// e.ts
var e_exports = {};
__export(e_exports, {
  checkLayout: () => checkLayout,
  validateLayout: () => validateLayout
});
module.exports = __toCommonJS(e_exports);

// packages/render/src/ai-prompt.ts
var AI_MAX_PROMPT = 4e3;
var AI_MAX_RULES = 20;
var AI_MAX_WORDS = 200;

// src-admin/components/editor/logic/layout-io.ts
var DEFAULT_COLOR_NAMES = [
  "white",
  "black",
  "red",
  "yellow",
  "lightgray",
  "darkgray",
  "gray",
  "pink",
  "brown",
  "green",
  "blue",
  "orange",
  "accent"
];
var ELEMENT_TYPES = [
  "text",
  "value",
  "box",
  "line",
  "circle",
  "polygon",
  "symbol",
  "trend",
  "bar",
  "image",
  "chart",
  "group"
];
var LAYOUT_ID = /^[a-z0-9_-]{1,40}$/;
var HEX_COLOR = /^#[0-9a-f]{6}$/i;
var COLOR_FIELDS = ["color", "fill", "border", "background"];
var REQUIRED_NUMBERS = {
  text: ["x", "y", "size"],
  value: ["x", "y", "size"],
  symbol: ["x", "y", "size", "code"],
  box: ["x", "y", "w", "h"],
  bar: ["x", "y", "w", "h", "min", "max"],
  trend: ["x", "y", "w", "h"],
  image: ["x", "y", "w", "h"],
  chart: ["x", "y", "w", "h", "hours"],
  line: ["x1", "y1", "x2", "y2"],
  circle: ["x", "y"],
  polygon: [],
  group: ["x", "y"]
};
var REQUIRED_STRINGS = {
  text: ["text", "font"],
  value: ["font"],
  symbol: ["font"],
  image: ["adapter", "path"]
};
var OPTIONS = {
  align: ["left", "center", "right"],
  direction: ["right", "left", "up", "down"],
  mode: ["bool", "previous", "history"],
  style: ["arrow", "diamond"],
  aggregate: ["average", "minmax", "last"]
};
var SERIES_STYLES = ["line", "step"];
var MAX_SERIES = 2;
function isValidLayoutId(id) {
  return LAYOUT_ID.test(id);
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}
var Checker = class {
  issues = [];
  ids = /* @__PURE__ */ new Set();
  colorNames;
  constructor(options) {
    this.colorNames = new Set((options.colorNames ?? DEFAULT_COLOR_NAMES).map((name) => name.toLowerCase()));
  }
  add(key, path) {
    this.issues.push({ key, path });
  }
  color(value, path) {
    if (value === void 0) {
      return;
    }
    if (typeof value !== "string" || !(HEX_COLOR.test(value) || this.colorNames.has(value.toLowerCase()))) {
      this.add("editor_error_bad_color", path);
    }
  }
  numbers(value, path) {
    if (typeof value === "number") {
      if (!Number.isFinite(value)) {
        this.add("editor_error_bad_number", path);
      }
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => this.numbers(item, `${path}[${index}]`));
    } else if (isRecord(value)) {
      for (const [key, item] of Object.entries(value)) {
        if (key !== "elements") {
          this.numbers(item, `${path}.${key}`);
        }
      }
    }
  }
  elements(value, path) {
    if (!Array.isArray(value)) {
      this.add("editor_error_no_elements", path);
      return;
    }
    value.forEach((element, index) => this.element(element, `${path}[${index}]`));
  }
  element(element, path) {
    if (!isRecord(element)) {
      this.add("editor_error_bad_element", path);
      return;
    }
    const type = element.type;
    if (typeof type !== "string" || !ELEMENT_TYPES.includes(type)) {
      this.add("editor_error_unknown_type", `${path}.type`);
      return;
    }
    if (element.id !== void 0) {
      if (typeof element.id !== "string" || element.id === "") {
        this.add("editor_error_bad_element", `${path}.id`);
      } else if (this.ids.has(element.id)) {
        this.add("editor_error_duplicate_element_id", `${path}.id`);
      } else {
        this.ids.add(element.id);
      }
    }
    this.numbers(element, path);
    for (const field of REQUIRED_NUMBERS[type]) {
      if (typeof element[field] !== "number") {
        this.add(
          element[field] === void 0 ? "editor_error_missing_field" : "editor_error_bad_number",
          `${path}.${field}`
        );
      }
    }
    for (const field of REQUIRED_STRINGS[type] ?? []) {
      if (typeof element[field] !== "string") {
        this.add("editor_error_missing_field", `${path}.${field}`);
      }
    }
    for (const [field, allowed] of Object.entries(OPTIONS)) {
      const option = element[field];
      if (option !== void 0 && !allowed.includes(option)) {
        this.add("editor_error_bad_option", `${path}.${field}`);
      }
    }
    for (const field of COLOR_FIELDS) {
      this.color(element[field], `${path}.${field}`);
    }
    this.colorLists(element, path);
    this.typeSpecific(type, element, path);
  }
  colorLists(element, path) {
    for (const field of ["thresholds", "colorIf"]) {
      const list = element[field];
      if (list === void 0) {
        continue;
      }
      if (!Array.isArray(list)) {
        this.add("editor_error_bad_element", `${path}.${field}`);
        continue;
      }
      list.forEach((entry, index) => {
        this.color(isRecord(entry) ? entry.color : null, `${path}.${field}[${index}].color`);
      });
    }
  }
  history(element, path, positive) {
    const value = element[positive];
    if (value !== void 0 && !(isFiniteNumber(value) && value > 0)) {
      this.add("editor_error_bad_number", `${path}.${positive}`);
    }
    if (element.instance !== void 0 && (typeof element.instance !== "string" || element.instance === "")) {
      this.add("editor_error_bad_option", `${path}.instance`);
    }
  }
  chart(element, path) {
    if (element.aggregate === void 0) {
      this.add("editor_error_missing_field", `${path}.aggregate`);
    }
    const series = element.series;
    if (!Array.isArray(series) || series.length === 0 || series.length > MAX_SERIES) {
      this.add("editor_error_bad_element", `${path}.series`);
    } else {
      series.forEach((entry, index) => this.series(entry, `${path}.series[${index}]`));
    }
    if (isFiniteNumber(element.min) && isFiniteNumber(element.max) && element.min >= element.max) {
      this.add("editor_error_bad_number", `${path}.max`);
    }
    const grid = element.grid;
    if (grid !== void 0) {
      if (!isRecord(grid)) {
        this.add("editor_error_bad_element", `${path}.grid`);
      } else {
        if (!isFiniteNumber(grid.lines) || grid.lines < 0) {
          this.add("editor_error_missing_field", `${path}.grid.lines`);
        }
        this.color(grid.color, `${path}.grid.color`);
      }
    }
    const labels = element.labels;
    if (labels !== void 0) {
      if (!isRecord(labels)) {
        this.add("editor_error_bad_element", `${path}.labels`);
      } else {
        if (typeof labels.font !== "string" || labels.font === "") {
          this.add("editor_error_missing_field", `${path}.labels.font`);
        }
        if (!isFiniteNumber(labels.size) || labels.size <= 0) {
          this.add("editor_error_missing_field", `${path}.labels.size`);
        }
        this.color(labels.color, `${path}.labels.color`);
      }
    }
    this.history(element, path, "hours");
  }
  image(element, path) {
    if (element.dither !== void 0 && typeof element.dither !== "boolean") {
      this.add("editor_error_bad_option", `${path}.dither`);
    }
    if (element.nearest !== void 0 && typeof element.nearest !== "boolean") {
      this.add("editor_error_bad_option", `${path}.nearest`);
    }
    if (element.fit !== void 0 && element.fit !== "stretch" && element.fit !== "contain" && element.fit !== "cover") {
      this.add("editor_error_bad_option", `${path}.fit`);
    }
    const ai = element.ai;
    if (ai === void 0) {
      return;
    }
    if (!isRecord(ai)) {
      this.add("editor_error_bad_element", `${path}.ai`);
      return;
    }
    if (typeof element.id !== "string" || element.id === "") {
      this.add("editor_error_missing_field", `${path}.id`);
    }
    const rules = ai.rules;
    if (!Array.isArray(rules) || rules.length === 0) {
      this.add("editor_error_missing_field", `${path}.ai.rules`);
    } else if (rules.length > AI_MAX_RULES) {
      this.add("editor_error_bad_element", `${path}.ai.rules`);
    } else {
      rules.forEach((rule, index) => {
        const ok = isRecord(rule) && typeof rule.prompt === "string" && rule.prompt.length <= AI_MAX_PROMPT && (rule.words === void 0 || typeof rule.words === "string" && rule.words.length <= AI_MAX_WORDS);
        if (!ok) {
          this.add("editor_error_bad_element", `${path}.ai.rules[${index}]`);
        }
      });
    }
    const source = ai.source;
    if (source !== void 0) {
      if (!isRecord(source) || typeof source.state !== "string") {
        this.add("editor_error_missing_field", `${path}.ai.source`);
      } else if (source.use !== void 0 && source.use !== "val") {
        this.add("editor_error_bad_option", `${path}.ai.source.use`);
      }
    }
    if (ai.reuse !== void 0 && typeof ai.reuse !== "boolean") {
      this.add("editor_error_bad_option", `${path}.ai.reuse`);
    }
  }
  series(entry, path) {
    if (!isRecord(entry)) {
      this.add("editor_error_bad_element", path);
      return;
    }
    if (!isRecord(entry.source) || typeof entry.source.state !== "string") {
      this.add("editor_error_missing_field", `${path}.source`);
    }
    this.color(entry.color, `${path}.color`);
    if (entry.width !== void 0 && ![1, 2, 3].includes(entry.width)) {
      this.add("editor_error_bad_option", `${path}.width`);
    }
    if (entry.style !== void 0 && !SERIES_STYLES.includes(entry.style)) {
      this.add("editor_error_bad_option", `${path}.style`);
    }
  }
  typeSpecific(type, element, path) {
    switch (type) {
      case "circle": {
        const hasR = isFiniteNumber(element.r);
        const hasAxes = isFiniteNumber(element.rx) || isFiniteNumber(element.ry);
        if (!hasR && !hasAxes) {
          this.add("editor_error_missing_field", `${path}.r`);
        }
        break;
      }
      case "polygon": {
        const points = element.points;
        if (!Array.isArray(points) || points.some((point) => !Array.isArray(point) || point.length !== 2 || !point.every(isFiniteNumber))) {
          this.add("editor_error_bad_points", `${path}.points`);
        }
        break;
      }
      case "value":
      case "bar":
      case "trend": {
        const source = element.source;
        const ok = isRecord(source) && (typeof source.state === "string" || type !== "trend" && "value" in source);
        if (!ok) {
          this.add("editor_error_missing_field", `${path}.source`);
        }
        if (type === "trend" && element.mode === void 0) {
          this.add("editor_error_missing_field", `${path}.mode`);
        }
        if (type === "trend" && element.style === void 0) {
          this.add("editor_error_missing_field", `${path}.style`);
        }
        if (type === "trend") {
          this.history(element, path, "windowMin");
        }
        break;
      }
      case "chart":
        this.chart(element, path);
        break;
      case "image":
        this.image(element, path);
        break;
      case "group":
        this.elements(element.elements, `${path}.elements`);
        break;
      default:
        break;
    }
  }
};
function validateLayout(layout, options = {}) {
  const checker = new Checker(options);
  if (!isRecord(layout)) {
    checker.add("editor_error_not_object", "");
    return checker.issues;
  }
  if (layout.schema !== 1) {
    checker.add("editor_error_bad_schema", "schema");
  }
  if (typeof layout.id !== "string" || !isValidLayoutId(layout.id)) {
    checker.add("editor_error_bad_id", "id");
  }
  if (layout.name !== void 0 && typeof layout.name !== "string") {
    checker.add("editor_error_bad_name", "name");
  }
  const size = layout.size;
  if (size !== void 0 && size !== "tag") {
    const valid = isRecord(size) && [size.w, size.h].every((value) => isFiniteNumber(value) && Number.isInteger(value) && value > 0);
    if (!valid) {
      checker.add("editor_error_bad_size", "size");
    }
  }
  checker.color(layout.background, "background");
  checker.elements(layout.elements, "elements");
  return checker.issues;
}

// src/lib/ui/layout-api.ts
var ID_PATTERN = /^[a-z0-9_-]{1,40}$/;
var HISTORY_INSTANCE = /^(history|influxdb|sql)\.\d+$/;
var MAX_SIDE = 2048;
var MAX_COORDINATE = 4096;
var GEOMETRY_KEYS = /* @__PURE__ */ new Set([
  "x",
  "y",
  "w",
  "h",
  "x1",
  "y1",
  "x2",
  "y2",
  "r",
  "rx",
  "ry",
  "size",
  "maxWidth",
  "lineHeight",
  "width",
  "borderWidth",
  "radius"
]);
var MAX_ELEMENTS = 2e3;
var ELEMENT_TYPES2 = /* @__PURE__ */ new Set([
  "text",
  "value",
  "box",
  "line",
  "circle",
  "polygon",
  "symbol",
  "trend",
  "bar",
  "image",
  "chart",
  "group"
]);
var CHART_AGGREGATES = /* @__PURE__ */ new Set(["average", "minmax", "last"]);
var TREND_MODES = /* @__PURE__ */ new Set(["bool", "previous", "history"]);
function checkChart(element, where) {
  const problems = [];
  for (const key of ["x", "y", "w", "h", "hours"]) {
    if (typeof element[key] !== "number") {
      problems.push(`${where}.${key} must be a number`);
    }
  }
  if (element.w < 1 || element.h < 1) {
    problems.push(`${where} must be at least 1 pixel wide and high`);
  }
  if (!(element.hours > 0)) {
    problems.push(`${where}.hours must be above 0`);
  }
  if (typeof element.aggregate !== "string" || !CHART_AGGREGATES.has(element.aggregate)) {
    problems.push(`${where}.aggregate must be average, minmax or last`);
  }
  const series = element.series;
  if (!Array.isArray(series) || series.length < 1 || series.length > 2) {
    problems.push(`${where}.series must have 1 or 2 entries`);
  } else {
    series.forEach((entry, index) => {
      const source = entry?.source;
      if (!source || typeof source.state !== "string") {
        problems.push(`${where}.series[${index}].source needs a state`);
      }
    });
  }
  for (const key of ["min", "max"]) {
    if (element[key] !== void 0 && typeof element[key] !== "number") {
      problems.push(`${where}.${key} must be a number`);
    }
  }
  problems.push(...checkInstance(element, where));
  return problems;
}
function checkInstance(element, where) {
  const instance = element.instance;
  if (instance === void 0 || isHistoryInstance(instance)) {
    return [];
  }
  return [`${where}.instance must be history.N, influxdb.N or sql.N`];
}
function isHistoryInstance(instance) {
  return typeof instance === "string" && HISTORY_INSTANCE.test(instance);
}
function checkTrend(element, where) {
  const problems = [];
  if (element.mode !== void 0 && (typeof element.mode !== "string" || !TREND_MODES.has(element.mode))) {
    problems.push(`${where}.mode must be bool, previous or history`);
  }
  if (element.windowMin !== void 0 && !(element.windowMin > 0)) {
    problems.push(`${where}.windowMin must be above 0`);
  }
  problems.push(...checkInstance(element, where));
  return problems;
}
function checkLayout(layout) {
  const problems = [];
  if (!layout || typeof layout !== "object" || Array.isArray(layout)) {
    return ["layout must be an object"];
  }
  const candidate = layout;
  if (candidate.schema !== 1) {
    problems.push("schema must be 1");
  }
  if (typeof candidate.id !== "string" || !ID_PATTERN.test(candidate.id)) {
    problems.push("id must be 1 to 40 characters a-z, 0-9, _ or -");
  }
  if (!Array.isArray(candidate.elements)) {
    problems.push("elements must be a list");
    return problems;
  }
  const size = candidate.size;
  if (size !== void 0 && size !== "tag") {
    const sides = size;
    for (const side of [sides.w, sides.h]) {
      if (typeof side !== "number" || !Number.isInteger(side) || side < 1 || side > MAX_SIDE) {
        problems.push(`size must be 1 to ${MAX_SIDE} pixels per side`);
        break;
      }
    }
  }
  let count = 0;
  const walk = (elements, path) => {
    elements.forEach((element, index) => {
      const where = `${path}[${index}]`;
      if (!element || typeof element !== "object") {
        problems.push(`${where} is not an object`);
        return;
      }
      const typed = element;
      if (typeof typed.type !== "string" || !ELEMENT_TYPES2.has(typed.type)) {
        problems.push(`${where} has an unknown type`);
        return;
      }
      count++;
      for (const [key, value] of Object.entries(element)) {
        if (typeof value === "number" && !Number.isFinite(value)) {
          problems.push(`${where}.${key} is not a finite number`);
        } else if (typeof value === "number" && GEOMETRY_KEYS.has(key) && Math.abs(value) > MAX_COORDINATE) {
          problems.push(`${where}.${key} is outside -${MAX_COORDINATE} to ${MAX_COORDINATE}`);
        }
      }
      if (typed.type === "chart") {
        problems.push(...checkChart(element, where));
      } else if (typed.type === "trend") {
        problems.push(...checkTrend(element, where));
      }
      if (typed.type === "group") {
        if (!Array.isArray(typed.elements)) {
          problems.push(`${where}.elements must be a list`);
        } else {
          walk(typed.elements, `${where}.elements`);
        }
      }
    });
  };
  walk(candidate.elements, "elements");
  if (count > MAX_ELEMENTS) {
    problems.push(`more than ${MAX_ELEMENTS} elements`);
  }
  if (problems.length === 0) {
    for (const issue of validateLayout(layout)) {
      if (issue.key !== "editor_error_bad_color") {
        problems.push(
          `${issue.path || "layout"}: ${issue.key.replace(/^editor_error_/, "").replace(/_/g, " ")}`
        );
      }
    }
  }
  return problems;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  checkLayout,
  validateLayout
});
