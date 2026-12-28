"""Motifs of scripts/doc-images.py: example data, admin screenshots and tag pictures."""
from __future__ import annotations

import base64
import io
import json
import os
import re
import socket as netsocket
import subprocess
import time
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Iterator

from PIL import Image, ImageDraw
from playwright.sync_api import Page, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
IMAGES = ROOT / "docs" / "images"
SHEET_SCRIPT = Path(__file__).resolve().parent / "library-sheet.ts"
SAMPLE_AI = Path(__file__).resolve().parent / "ai-sample.png"
ADMIN = "http://127.0.0.1:8081"
INSTANCE = "system.adapter.openepaperlink.0"
CONFIG_URL = f"{ADMIN}/#tab-instances/config/{INSTANCE}"
VIEWPORT = {"width": 1280, "height": 860}
LOCALES = {"de": "de-DE", "en": "en-US"}
EXAMPLE_ROOT = "0_userdata.0.example"
GUEST_NETWORK = {"de": "Beispiel-Gast", "en": "Example-Guest"}
MAC_TEXT = r"(?<![0-9A-Fa-f])[0-9A-Fa-f]{16}(?![0-9A-Fa-f])"
MAC = re.compile(MAC_TEXT)
TAB = {"aps": 0, "connection": 1, "monitoring": 2, "limits": 3, "ai": 4, "tags": 5, "apSettings": 6, "ghosts": 7, "layouts": 8}
SMALL = "296x128"
LARGE = "384x168"
LIBRARY_ORDER = (
    "date", "value-trend", "field2", "field4", "level", "chart", "notice", "water-level", "plant-care", "greeting",
    "quote", "doors-windows", "device-status", "now-playing", "ai-weather",
)
EXAMPLES = (
    ("water-level", SMALL), ("plant-care", SMALL), ("doors-windows", SMALL), ("ai-weather", SMALL),
    ("device-status", LARGE), ("now-playing", LARGE),
)
ASSIGNED_SMALL = (
    "water-level", "quote", "plant-care", "notice", "doors-windows", "greeting", "field2", "level", "value-trend",
    "date", "field4",
)
ASSIGNED_LARGE = "device-status-large"
OBJECTS_EXPAND_BUTTON = 8
PICTURE_LAYOUT = "picture-example"
UPLOAD_NAME = "example-picture.png"

SOCKET_JS = """async ([event, args]) => {
    if (!window.__docSocket) {
        window.__docSocket = io.connect(location.origin, {name: 'doc-images'});
        await new Promise(resolve => {
            const timer = setInterval(() => { if (window.__docSocket.connected) { clearInterval(timer); resolve(); } }, 100);
            setTimeout(resolve, 8000);
        });
    }
    return await new Promise(resolve => window.__docSocket.emit(event, ...args, (...answer) => resolve(answer)));
}"""

MASK_JS = """(pattern) => {
    const find = new RegExp(pattern);
    const all = new RegExp(pattern, 'g');
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
        if (find.test(node.nodeValue)) {
            node.nodeValue = node.nodeValue.replace(all, '<MAC>');
        }
    }
    for (const field of document.querySelectorAll('input, textarea')) {
        if (find.test(field.value)) {
            field.value = field.value.replace(all, '<MAC>');
        }
    }
    for (const element of document.querySelectorAll('[title], [aria-label]')) {
        for (const name of ['title', 'aria-label']) {
            const value = element.getAttribute(name);
            if (value && find.test(value)) {
                element.setAttribute(name, value.replace(all, '<MAC>'));
            }
        }
    }
}"""

VISIBLE_TEXT_JS = """() => {
    const values = Array.from(document.querySelectorAll('input, textarea'))
        .filter(field => field.offsetParent !== null)
        .map(field => field.value);
    return document.body.innerText + '\\n' + values.join('\\n');
}"""


@dataclass
class Context:
    """Helpers handed over by scripts/doc-images.py."""

    iob: Callable[..., str]
    set_language: Callable[[str], None]
    log: Callable[[str], None]


class Admin:
    """One browser page on the admin of the dev-server."""

    def __init__(self, page: Page, ctx: Context, lang: str):
        self.page = page
        self.ctx = ctx
        self.lang = lang
        self.hostname = netsocket.gethostname()
        self.out = IMAGES / lang

    def emit(self, event: str, *args):
        return self.page.evaluate(SOCKET_JS, [event, list(args)])

    def send(self, command: str, message: dict) -> dict:
        answer = self.emit("sendTo", "openepaperlink.0", command, message)
        result = answer[0] if answer else None
        if not isinstance(result, dict):
            raise RuntimeError(f"sendTo {command}: no answer")
        return result

    def clear_bell(self) -> None:
        answer = self.emit(
            "getObjectView", "system", "host", {"startkey": "system.host.", "endkey": "system.host.\u9999"}
        )
        rows = (answer[1] or {}).get("rows", []) if len(answer) > 1 else []
        for row in rows:
            self.emit("sendToHost", row["id"], "clearNotifications", {})

    def open_config(self, tab: str) -> None:
        self.page.goto(f"{ADMIN}/", wait_until="load")
        self.clear_bell()
        self.page.goto(f"{ADMIN}/", wait_until="load")
        self.page.evaluate(f"location.hash = '#tab-instances/config/{INSTANCE}'")
        self.page.get_by_role("tab").nth(TAB[tab]).wait_for(timeout=60000)
        time.sleep(2)
        self.page.get_by_role("tab").nth(TAB[tab]).click()
        time.sleep(3)

    def open_editor(self, layout_id: str | None = None) -> None:
        self.open_config("layouts")
        self.page.locator('[data-testid="editor-root"]').wait_for(timeout=60000)
        time.sleep(2)
        if layout_id:
            self.page.locator(f'[data-testid="editor-layout-{layout_id}"]').click()
            time.sleep(3)

    def shot(self, name: str, clip: dict | None = None) -> None:
        self.page.evaluate(MASK_JS, MAC_TEXT)
        time.sleep(0.3)
        text = self.page.evaluate(VISIBLE_TEXT_JS)
        if MAC.search(text):
            raise RuntimeError(f"{name}: a MAC address is still visible")
        if self.hostname and self.hostname.lower() in text.lower():
            raise RuntimeError(f"{name}: the host name of the dev-server is visible")
        self.out.mkdir(parents=True, exist_ok=True)
        target = self.out / f"{name}.png"
        self.page.screenshot(path=str(target), clip=clip)
        shrink(target)
        self.ctx.log(f"{self.lang}: {target.relative_to(ROOT)}")


def shrink(path: Path) -> None:
    image = Image.open(path).convert("RGB")
    image.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(path, optimize=True)


_LIBRARY: dict[str, list[dict]] = {}
# Templates with one picture per kind in three sizes (user guide, examples with scripts)
SHEET_EXAMPLES = (
    "mealPlan", "shoppingBring", "pinboard", "wasteAgenda", "weatherDay", "countdown", "pvBoard", "heatingRooms",
    "ventilate", "batteryWatch", "grill", "serverStatus",
)


def library(admin: Admin, name: str, size: str) -> dict:
    """Library entry of a template in a size as the adapter answers it (built when asked)."""
    if size not in _LIBRARY:
        w, h = (int(part) for part in size.split("x"))
        answer = admin.send("getLibrary", {"size": {"w": w, "h": h}})
        if not answer.get("ok"):
            raise RuntimeError(f"getLibrary {size}: {answer.get('error')}")
        _LIBRARY[size] = answer["items"]
    return next(item for item in _LIBRARY[size] if item["id"] == f"{name}-{size}")


def layout_id(name: str, size: str) -> str:
    return name if size == SMALL else f"{name}-large"


def example_state(name: str, key: str) -> str:
    return f"{EXAMPLE_ROOT}.{name.replace('-', '_')}.{key}"


def raster_png(answer: dict, scale: int = 2) -> Image.Image:
    width, height = answer["width"], answer["height"]
    indices = base64.b64decode(answer["indices"])
    colors = [tuple(color[:3]) for color in answer["colors"]]
    image = Image.new("RGB", (width, height))
    image.putdata([colors[index] for index in indices])
    return image.resize((width * scale, height * scale), Image.Resampling.NEAREST)


def neutral_picture() -> bytes:
    image = Image.new("RGB", (480, 270), (250, 250, 250))
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 190, 480, 270), fill=(40, 40, 40))
    draw.polygon([(40, 190), (170, 60), (300, 190)], fill=(200, 30, 30))
    draw.polygon([(220, 190), (330, 90), (440, 190)], fill=(60, 60, 60))
    draw.ellipse((360, 20, 430, 90), fill=(240, 200, 0))
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def prepare(admin: Admin) -> list[dict]:
    """Example layouts, states and assignments; returns the mock tags."""
    log = admin.ctx.log
    for old in admin.send("listLayouts", {}).get("layouts", []):
        admin.send("deleteLayout", {"id": old["id"], "confirmed": True})
    wanted = {(name, SMALL) for name in LIBRARY_ORDER} | set(EXAMPLES) | {("device-status", LARGE)}
    for name, size in sorted(wanted):
        template = library(admin, name, size)
        answer = admin.send("copyFromLibrary", {"libraryId": template["id"], "id": layout_id(name, size)})
        if not answer.get("ok"):
            raise RuntimeError(f"copyFromLibrary {template['id']}: {answer.get('error')}")
        for param in template.get("params", []):
            if param.get("type") != "state":
                continue
            state = example_state(name, param["key"])
            value = (template.get("testValues") or {}).get(f"{{{{param.{param['key']}}}}}", "")
            common = {"name": param["key"], "type": "number" if isinstance(value, (int, float)) else "string",
                      "role": "value" if isinstance(value, (int, float)) else "text", "read": True, "write": True}
            admin.emit("setObject", state, {"type": "state", "common": common, "native": {}})
            admin.emit("setState", state, {"val": value, "ack": True})
    log(f"{len(wanted)} example layouts copied from the library")

    ai_target = f"/openepaperlink.0/ai/{layout_id('ai-weather', SMALL)}-picture.png"
    admin.ctx.iob("file", "write", str(SAMPLE_AI), ai_target)

    upload = admin.send("uploadImage", {"name": UPLOAD_NAME, "data": base64.b64encode(neutral_picture()).decode()})
    if not upload.get("ok"):
        raise RuntimeError(f"uploadImage: {upload.get('error')}")
    picture = {
        "schema": 1, "id": PICTURE_LAYOUT, "name": "Picture example", "size": {"w": 296, "h": 128},
        "elements": [
            {"id": "background", "type": "image", "x": 0, "y": 0, "w": 296, "h": 128,
             "adapter": upload["adapter"], "path": upload["path"], "fit": "cover", "nearest": True},
        ],
    }
    saved = admin.send("saveLayout", {"layout": picture, "create": True})
    if not saved.get("ok"):
        raise RuntimeError(f"saveLayout {PICTURE_LAYOUT}: {saved.get('error')}")

    tags = name_tags(admin)
    small = iter(ASSIGNED_SMALL)
    for tag in tags:
        if (tag["width"], tag["height"]) == (296, 128):
            layout = next(small, None)
        elif (tag["width"], tag["height"]) == (384, 168):
            layout = ASSIGNED_LARGE
        else:
            layout = None
        if not layout:
            continue
        name = layout.replace("-large", "")
        size = LARGE if layout.endswith("-large") else SMALL
        answer = admin.send("setAssignment", {"mac": tag["mac"], "source": "layout", "layout": layout,
                                              "params": bound_params(admin, name, size),
                                              "trigger": {"mode": "command"}})
        if not answer.get("ok"):
            raise RuntimeError(f"setAssignment {tag['alias']}: {answer.get('error')}")
        admin.send("sendProbe", {"mac": tag["mac"]})
        tag["layout"] = layout
    log("example layouts assigned to four mock tags and sent to the mock access points")
    return tags


def bound_params(admin: Admin, name: str, size: str) -> dict:
    return {
        param["key"]: example_state(name, param["key"])
        for param in library(admin, name, size).get("params", []) if param.get("type") == "state"
    }


def name_tags(admin: Admin) -> list[dict]:
    """Names the mock tags "Tag 01" and so on in the order of their MACs, on all access points."""
    found = sorted(admin.send("getTags", {}).get("tags", []), key=lambda tag: tag["mac"])
    tags = []
    for number, tag in enumerate(found, start=1):
        alias = f"Tag {number:02d}"
        admin.send("setTagConfig", {"mac": tag["mac"], "alias": alias})
        tags.append({"mac": tag["mac"], "alias": alias, "width": tag["width"], "height": tag["height"]})
    return tags


def first_tag(tags: list[dict], layout: str) -> str:
    return next(tag["mac"] for tag in tags if tag.get("layout") == layout)


def bound_layout(admin: Admin, stored: dict, name: str, size: str) -> dict:
    text = json.dumps(stored)
    bound = bound_params(admin, name, size)
    for key, state in bound.items():
        text = text.replace(f"{{{{param.{key}}}}}", state)
    layout = json.loads(text)
    layout["params"] = [param for param in layout.get("params", []) if param.get("key") not in bound]
    layout.pop("testValues", None)
    return layout


def image_base(lang: str) -> Path:
    """Folder of the pictures without admin: English ones are shared, other languages have their own folder."""
    return IMAGES if lang == "en" else IMAGES / lang


def sheet(lang: str, *args: str) -> None:
    subprocess.run(["npx", "ts-node", "--transpile-only", str(SHEET_SCRIPT), *args],
                   cwd=ROOT, check=True, timeout=300, env={**os.environ, "LIBRARY_LANGUAGE": lang})


def render_examples(admin: Admin, tags: list[dict], lang: str) -> None:
    base = image_base(lang)
    out = base / "examples"
    out.mkdir(parents=True, exist_ok=True)
    targets = {SMALL: first_tag(tags, ASSIGNED_SMALL[0]), LARGE: first_tag(tags, ASSIGNED_LARGE)}
    rendered: dict[str, Image.Image] = {}
    for name in sorted({name for name in LIBRARY_ORDER} | {name for name, _ in EXAMPLES}):
        for size in (SMALL, LARGE):
            if size == LARGE and (name, LARGE) not in EXAMPLES:
                continue
            stored = admin.send("getLayout", {"id": layout_id(name, size)})
            answer = admin.send("renderPreview", {
                "layout": bound_layout(admin, stored["layout"], name, size), "values": {}, "mac": targets[size],
            })
            if not answer.get("ok") or not answer.get("indices"):
                raise RuntimeError(f"renderPreview {name}-{size}: {answer.get('error')}")
            image = raster_png(answer)
            rendered[f"{name}-{size}"] = image
            if (name, size) in EXAMPLES:
                image.save(out / f"{name}-{size}.png", optimize=True)
            if answer.get("missingFonts"):
                admin.ctx.log(f"{name}-{size}: fonts missing on the target: {answer['missingFonts']}")
    gap, columns = 16, 2
    sheet_names = [name for name in LIBRARY_ORDER if name != "chart"]
    cells = [rendered[f"{name}-{SMALL}"].resize((296, 128), Image.Resampling.NEAREST) for name in sheet_names]
    rows = (len(cells) + columns - 1) // columns
    overview = Image.new("RGB", (columns * 296 + (columns + 1) * gap, rows * 128 + (rows + 1) * gap), (225, 225, 225))
    for index, cell in enumerate(cells):
        overview.paste(cell, (gap + (index % columns) * (296 + gap), gap + (index // columns) * (128 + gap)))
    overview.save(base / ("library.png" if lang == "en" else "library-templates.png"), optimize=True)
    admin.ctx.log(f"{lang}: {len(EXAMPLES)} example pictures and the overview of the library rendered by the adapter")
    sheet(lang, "--doc", str(base / "library-sizes.png"))
    shrink(base / "library-sizes.png")
    sheet(lang, "--examples", str(out), *SHEET_EXAMPLES)
    for kind in SHEET_EXAMPLES:
        shrink(out / f"{re.sub('[A-Z]', lambda match: '-' + match[0].lower(), kind)}.png")
    sheet(lang, "--acknowledge", str(out / "acknowledge.png"))
    shrink(out / "acknowledge.png")
    (IMAGES / lang).mkdir(parents=True, exist_ok=True)
    sheet(lang, "--turned", str(IMAGES / lang / "library-turned.png"))
    shrink(IMAGES / lang / "library-turned.png")
    sheet(lang, "--qr", str(IMAGES / lang / "qr-templates.png"))
    shrink(IMAGES / lang / "qr-templates.png")
    admin.ctx.log(f"{lang}: sheets rendered with the tag palettes")


def motif_access_points(admin: Admin, tags: list[dict]) -> None:
    admin.open_config("aps")
    admin.shot("access-points")


def motif_ap_settings(admin: Admin, tags: list[dict]) -> None:
    admin.open_config("apSettings")
    time.sleep(3)
    admin.shot("ap-settings")


def motif_ap_fonts(admin: Admin, tags: list[dict]) -> None:
    admin.open_config("apSettings")
    admin.page.locator(".MuiCardActionArea-root:visible").first.click()
    admin.page.locator('[data-testid="font-table"]').wait_for(timeout=30000)
    scroll_to(admin, '[data-testid="ap-fonts"]')
    admin.page.mouse.move(5, 5)
    admin.shot("ap-fonts")
    admin.page.keyboard.press("Escape")


def motif_tags(admin: Admin, tags: list[dict]) -> None:
    admin.open_config("tags")
    time.sleep(4)
    admin.shot("tags")


def motif_tag_dialog(admin: Admin, tags: list[dict]) -> None:
    admin.open_config("tags")
    time.sleep(3)
    admin.page.locator(f'[data-testid="tag-preview-adapter-{first_tag(tags, ASSIGNED_SMALL[0])}"]').click()
    admin.page.locator('[data-testid="tag-layout-section"]').wait_for(timeout=30000)
    time.sleep(3)
    admin.shot("tag-dialog")
    admin.page.keyboard.press("Escape")


def open_actions(admin: Admin, tags: list[dict], section: str, message: dict) -> None:
    mac = first_tag(tags, ASSIGNED_LARGE)
    admin.open_config("tags")
    answer = admin.send("setTagActions", {"mac": mac, **message})
    if not answer.get("ok"):
        raise RuntimeError(f"setTagActions: {answer.get('error')}")
    time.sleep(3)
    tag = next(tag for tag in tags if tag["mac"] == mac)
    admin.page.locator(f'img[alt="{tag.get("alias") or mac}"]').click()
    admin.page.locator(f'[data-testid="{section}"]').wait_for(timeout=30000)
    time.sleep(3)


def motif_tag_buttons(admin: Admin, tags: list[dict]) -> None:
    switch = f"{EXAMPLE_ROOT}.light"
    admin.open_config("tags")
    admin.emit("setObject", switch, {"type": "state", "native": {}, "common": {
        "name": "light", "type": "boolean", "role": "switch", "read": True, "write": True}})
    open_actions(admin, tags, "tag-buttons", {
        "buttons": {"1": {"acknowledge": True, "set": {"id": switch, "mode": "toggle"}}}})
    if not admin.page.locator('[data-testid="tag-button-1-acknowledge"]').is_visible():
        admin.page.locator('[data-testid="tag-button-1"] button').first.click()
        time.sleep(1)
    scroll_to(admin, '[data-testid="tag-buttons"]')
    admin.shot("tag-buttons")
    admin.page.keyboard.press("Escape")
    admin.send("setTagActions", {"mac": first_tag(tags, ASSIGNED_LARGE), "buttons": {}})


def motif_tag_led(admin: Admin, tags: list[dict]) -> None:
    open_actions(admin, tags, "tag-led", {"led": {
        "when": {"source": {"state": f"{EXAMPLE_ROOT}.alarm"}, "op": "==", "value": True}, "quiet": True}})
    scroll_to(admin, '[data-testid="tag-led"]')
    admin.shot("tag-led")
    admin.page.keyboard.press("Escape")
    admin.send("setTagActions", {"mac": first_tag(tags, ASSIGNED_LARGE), "led": None})


def motif_tag_pages(admin: Admin, tags: list[dict]) -> None:
    mac = first_tag(tags, ASSIGNED_LARGE)
    admin.open_config("tags")
    pages = {
        "pages": [{
            "name": "Now playing",
            "layout": "now-playing-large",
            "params": bound_params(admin, "now-playing", LARGE),
            "trigger": {"mode": "change"},
            "when": {"source": {"state": f"{EXAMPLE_ROOT}.alarm"}, "op": "==", "value": False},
        }],
        "startName": "Devices",
        "plan": {"mode": "times", "times": [
            {"page": 1, "at": "06:00"},
            {"page": 2, "at": "18:00", "days": [1, 2, 3, 4, 5]},
        ]},
        "buttons": {"1": "next", "2": "prev"},
        "homeAfterMin": 10,
    }
    answer = admin.send("setPages", {"mac": mac, "pages": pages})
    if not answer.get("ok"):
        raise RuntimeError(f"setPages: {answer.get('error')}")
    time.sleep(3)
    tag = next(tag for tag in tags if tag["mac"] == mac)
    admin.page.locator(f'img[alt="{tag.get("alias") or mac}"]').click()
    admin.page.locator('[data-testid="tag-pages"]').wait_for(timeout=30000)
    time.sleep(4)
    admin.page.locator('[data-testid="tag-pages-budget"]').first.evaluate(
        "element => element.scrollIntoView({block: 'center'})"
    )
    time.sleep(1)
    admin.shot("tag-pages")
    admin.page.keyboard.press("Escape")
    admin.send("setPages", {"mac": mac, "pages": ""})


def motif_limits(admin: Admin, tags: list[dict]) -> None:
    admin.open_config("limits")
    admin.shot("limits")


def motif_monitoring(admin: Admin, tags: list[dict]) -> None:
    admin.open_config("monitoring")
    admin.shot("monitoring")


MESSAGES_TEXTS = {
    "de": ("Nur ioBroker-Benachrichtigungen", "Eigene Nachrichten über einen Melder-Adapter", "Empfänger", "Meldungen"),
    "en": ("Only ioBroker notifications", "Own messages through a messaging adapter", "Recipient", "Messages"),
}


def motif_monitoring_messages(admin: Admin, tags: list[dict]) -> None:
    bell, own, recipient, header = MESSAGES_TEXTS[admin.lang]
    admin.open_config("monitoring")
    admin.page.locator('[role="combobox"], [aria-haspopup="listbox"]').filter(has_text=bell).first.click()
    admin.page.get_by_role("option", name=own).click()
    time.sleep(2)
    admin.page.get_by_role("textbox", name=recipient).fill("Alex")
    admin.page.get_by_text(header, exact=True).first.evaluate("element => element.scrollIntoView({block: 'start'})")
    time.sleep(1)
    admin.shot("monitoring-messages")
    admin.page.once("dialog", lambda dialog: dialog.accept())


def motif_battery_radio(admin: Admin, tags: list[dict]) -> None:
    admin.open_config("tags")
    time.sleep(3)
    admin.page.locator(f'[data-testid="tag-preview-adapter-{first_tag(tags, ASSIGNED_SMALL[0])}"]').click()
    section = admin.page.locator('[data-testid="tag-battery-radio"]')
    section.wait_for(timeout=30000)
    section.evaluate("element => element.scrollIntoView({block: 'center'})")
    time.sleep(1)
    box = section.bounding_box()
    if not box:
        raise RuntimeError("section 'Battery and radio' not visible")
    margin = 12
    admin.shot("battery-radio", clip={
        "x": max(0, box["x"] - margin), "y": max(0, box["y"] - margin),
        "width": box["width"] + 2 * margin, "height": box["height"] + 2 * margin,
    })
    admin.page.keyboard.press("Escape")


def motif_ai_settings(admin: Admin, tags: list[dict]) -> None:
    admin.open_config("ai")
    admin.shot("ai-settings")


def select_layer(admin: Admin, element_id: str) -> None:
    admin.page.locator(f'[data-testid="editor-layer-{element_id}"]').click()
    time.sleep(2)


def choose_target(admin: Admin, tags: list[dict], layout: str, live: bool) -> None:
    alias = next(tag["alias"] for tag in tags if tag.get("layout") == layout)
    admin.page.locator('[data-testid="editor-target"]').click()
    time.sleep(1)
    admin.page.get_by_role("option").filter(has_text=alias).first.click()
    time.sleep(2)
    mode = "live" if live else "test"
    admin.page.locator(f'[data-testid="editor-values-{mode}"]').click()
    time.sleep(3)


def scroll_to(admin: Admin, selector: str) -> None:
    admin.page.locator(selector).first.evaluate("element => element.scrollIntoView({block: 'start'})")
    time.sleep(1)


def motif_editor(admin: Admin, tags: list[dict]) -> None:
    admin.open_editor("doors-windows")
    choose_target(admin, tags, "doors-windows", live=False)
    select_layer(admin, "open-text2")
    admin.shot("editor")


def motif_symbol_picker(admin: Admin, tags: list[dict]) -> None:
    admin.open_editor("doors-windows")
    admin.page.locator('[data-testid="editor-add-symbol"]').click()
    admin.page.locator('[data-testid="symbol-open"]').first.click()
    admin.page.locator('[data-testid="symbol-group-animals"]').click()
    time.sleep(1)
    admin.page.mouse.move(5, 5)
    admin.shot("symbol-picker")
    admin.page.keyboard.press("Escape")


def motif_library(admin: Admin, tags: list[dict]) -> None:
    admin.open_editor()
    wide = next(tag["alias"] for tag in tags if (tag["width"], tag["height"]) == (296, 128))
    admin.page.locator('[data-testid="editor-target"]').click()
    time.sleep(1)
    admin.page.get_by_role("option").filter(has_text=wide).first.click()
    time.sleep(2)
    admin.page.locator('[data-testid="editor-library"]').click()
    admin.page.locator('[data-testid="editor-library-water-level"]').wait_for(timeout=30000)
    time.sleep(1)
    admin.page.locator('[data-testid="editor-library-water-level"]').click()
    time.sleep(2)
    admin.shot("library")
    admin.page.keyboard.press("Escape")


def motif_image_upload(admin: Admin, tags: list[dict]) -> None:
    admin.open_editor(PICTURE_LAYOUT)
    choose_target(admin, tags, ASSIGNED_SMALL[0], live=False)
    select_layer(admin, "background")
    scroll_to(admin, '[data-testid="editor-props"] input[value="openepaperlink.0.images"]')
    admin.shot("image-upload")


def motif_ai_element(admin: Admin, tags: list[dict]) -> None:
    admin.open_editor("ai-weather")
    choose_target(admin, tags, ASSIGNED_SMALL[0], live=False)
    select_layer(admin, "picture")
    scroll_to(admin, '[data-testid="editor-ai"]')
    admin.shot("ai-element")


QR_LAYOUT = "guest-wifi"


@contextmanager
def guest_wifi(admin: Admin) -> Iterator[None]:
    """Layout from the template "Guest Wi-Fi", only there while its pictures are made."""
    answer = admin.send("copyFromLibrary", {"libraryId": library(admin, "guest-wifi", SMALL)["id"], "id": QR_LAYOUT})
    if not answer.get("ok"):
        raise RuntimeError(f"copyFromLibrary {QR_LAYOUT}: {answer.get('error')}")
    try:
        yield
    finally:
        admin.send("deleteLayout", {"id": QR_LAYOUT, "confirmed": True})


def motif_qr_element(admin: Admin, tags: list[dict]) -> None:
    with guest_wifi(admin):
        admin.open_editor(QR_LAYOUT)
        choose_target(admin, tags, ASSIGNED_SMALL[0], live=False)
        select_layer(admin, "code")
        scroll_to(admin, '[data-testid="editor-qr-fit"]')
        admin.shot("qr-element")


def motif_qr_dialog(admin: Admin, tags: list[dict]) -> None:
    mac = first_tag(tags, ASSIGNED_SMALL[0])
    password = f"{EXAMPLE_ROOT}.guest_password"
    admin.open_config("tags")
    with guest_wifi(admin):
        admin.emit("setObject", password, {"type": "state", "native": {}, "common": {
            "name": "guest_password", "type": "string", "role": "text", "read": True, "write": True}})
        admin.emit("setState", password, {"val": "12345678", "ack": True})
        assign(admin, mac, QR_LAYOUT, {"ssid": GUEST_NETWORK[admin.lang], "password": f"{{{{state:{password}}}}}"}, "change")
        time.sleep(3)
        tag = next(tag for tag in tags if tag["mac"] == mac)
        admin.page.locator("button.MuiCardActionArea-root", has_text=tag["alias"]).first.click()
        admin.page.locator('[data-testid="tag-qr-notice"]').wait_for(timeout=30000)
        time.sleep(3)
        admin.shot("qr-dialog")
        admin.page.keyboard.press("Escape")
        assign(admin, mac, ASSIGNED_SMALL[0], bound_params(admin, ASSIGNED_SMALL[0], SMALL), "command")
        admin.emit("delObject", password)


def assign(admin: Admin, mac: str, layout: str, params: dict, trigger: str) -> None:
    answer = admin.send("setAssignment", {"mac": mac, "source": "layout", "layout": layout, "params": params,
                                          "trigger": {"mode": trigger}})
    if not answer.get("ok"):
        raise RuntimeError(f"setAssignment {layout}: {answer.get('error')}")


def motif_objects(admin: Admin, tags: list[dict]) -> None:
    mac = first_tag(tags, ASSIGNED_SMALL[0])
    admin.page.goto(f"{ADMIN}/", wait_until="load")
    admin.page.evaluate("location.hash = '#tab-objects'")
    time.sleep(6)
    expand = admin.page.locator("button").nth(OBJECTS_EXPAND_BUTTON).element_handle()
    if not expand or not expand.get_attribute("aria-label"):
        raise RuntimeError("button 'Expand one level' of the object browser not found")
    admin.page.locator("input").first.fill(f"openepaperlink.0.tags.{mac}")
    time.sleep(3)
    for _ in range(5):
        expand.click()
        time.sleep(1)
    admin.page.mouse.move(1000, 20)
    time.sleep(1)
    admin.shot("objects")


MOTIFS: dict[str, Callable[..., None]] = {
    "access-points": motif_access_points,
    "ap-settings": motif_ap_settings,
    "ap-fonts": motif_ap_fonts,
    "tags": motif_tags,
    "tag-dialog": motif_tag_dialog,
    "tag-buttons": motif_tag_buttons,
    "tag-led": motif_tag_led,
    "tag-pages": motif_tag_pages,
    "limits": motif_limits,
    "monitoring": motif_monitoring,
    "monitoring-messages": motif_monitoring_messages,
    "battery-radio": motif_battery_radio,
    "ai-settings": motif_ai_settings,
    "editor": motif_editor,
    "symbol-picker": motif_symbol_picker,
    "library": motif_library,
    "image-upload": motif_image_upload,
    "ai-element": motif_ai_element,
    "qr-element": motif_qr_element,
    "qr-dialog": motif_qr_dialog,
    "objects": motif_objects,
}


def cleanup(admin: Admin) -> None:
    admin.ctx.iob("object", "del", f"{EXAMPLE_ROOT}.*", check=False)
    admin.ctx.iob("object", "del", EXAMPLE_ROOT, check=False)


def run(langs, only, context: Context) -> list[str]:
    """Take the pictures; returns the list of failed motifs."""
    failures: list[str] = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            setup_page = browser.new_context(viewport=VIEWPORT).new_page()
            setup_page.goto(f"{ADMIN}/", wait_until="load")
            time.sleep(5)
            setup = Admin(setup_page, context, "setup")
            if setup.send("aiStatus", {}).get("hasKey", {}) != {"gemini": False, "openai": False}:
                raise RuntimeError("an AI key is set in the dev-server")
            for lang in langs:
                context.set_language(lang)
                _LIBRARY.clear()
                tags = prepare(setup)
                time.sleep(25)
                if not only or "examples" in only:
                    render_examples(setup, tags, lang)
                page = browser.new_context(locale=LOCALES.get(lang, "en-US"), viewport=VIEWPORT).new_page()
                admin = Admin(page, context, lang)
                for name, motif in MOTIFS.items():
                    if only and name not in only:
                        continue
                    try:
                        motif(admin, tags)
                    except Exception as error:
                        failures.append(f"{lang}/{name}: {error}")
                        context.log(f"{lang}/{name} FAILED: {error}")
                page.context.close()
            cleanup(setup)
        finally:
            browser.close()
    return failures
