#!/usr/bin/env python3
"""Builds the Barlow pixel fonts (`fonts/barlow-pixel/BarlowPixel-*.bin`).

Every glyph of Barlow is rasterised at each size with the FreeType autohinter in monochrome mode, accents that touch
their base letter are lifted, an accented letter that loses or merges a stroke is set again from its finished base
letter and its marks, then hand corrections from `scripts/pixelfont/fixes-<cut>.txt` replace single glyphs.
The cut SemiBoldStrong is SemiBold with horizontal strokes one pixel thicker, from 16 px up: it starts from the finished
SemiBold glyph and adds each connected piece of the emboldened outline only if holes and parts stay the same.

Usage:
    python scripts/build-pixel-font.py            write all files
    python scripts/build-pixel-font.py --check    rebuild in memory, compare with the files (exit 1 on difference)

File format `OEPF` version 1 (little endian), the whole file compressed with zlib:
    "OEPF", u8 version, 32 bytes SHA-256 of everything after it,
    u8 name length, name (UTF-8), u8 number of sizes, per size:
        u8 size, u8 ascent, u8 descent, u16 glyphs, u32 bitmap bytes,
        per glyph (ascending code points): u16 code point, u8 width, u8 height, i8 left, i8 top, u8 advance,
        bitmap bytes: the rows of all glyphs in the same order, each row padded to whole bytes, most significant bit
        first (a glyph takes `height * ceil(width / 8)` bytes).
    `top` is the distance from the base line up to the first row, `left` the offset from the pen position.
"""
import argparse
import hashlib
import re
import struct
import sys
import unicodedata
import zlib
from pathlib import Path

import freetype

REPO = Path(__file__).resolve().parents[1]
SOURCE = REPO / 'fonts' / 'barlow'
TARGET = REPO / 'fonts' / 'barlow-pixel'
FIXES = REPO / 'scripts' / 'pixelfont'
SIZES = list(range(10, 41)) + [41, 45, 46, 52, 60, 64, 80]
CUTS = {
    'SemiBold': ('Barlow-SemiBold.ttf', 0, 10, None),
    'Regular': ('Barlow-Regular.ttf', 0, 10, None),
    'SemiBoldStrong': ('Barlow-SemiBold.ttf', 1, 16, 'SemiBold'),
}
LOAD = freetype.FT_LOAD_FORCE_AUTOHINT | freetype.FT_LOAD_TARGET_MONO | freetype.FT_LOAD_NO_BITMAP
EIGHT = [(dx, dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1) if dx or dy]
FOUR = [(1, 0), (-1, 0), (0, 1), (0, -1)]


class Glyph:
    """Monochrome glyph: set pixels in absolute coordinates (x right of the pen, y up from the base line)."""

    def __init__(self, pixels, advance):
        self.pixels = set(pixels)
        self.advance = advance

    def box(self):
        if not self.pixels:
            return 0, 0, 0, 0
        xs = [p[0] for p in self.pixels]
        ys = [p[1] for p in self.pixels]
        return min(xs), max(ys), max(xs) - min(xs) + 1, max(ys) - min(ys) + 1


def render(face, code, bold_y):
    """Rasterises one glyph with the autohinter, optionally with horizontal strokes `bold_y` pixels thicker."""
    face.load_char(chr(code), LOAD)
    slot = face.glyph
    if bold_y:
        freetype.raw.FT_Outline_EmboldenXY(freetype.ctypes.byref(slot.outline._FT_Outline), 0, 64 * bold_y)
    freetype.raw.FT_Render_Glyph(slot._FT_GlyphSlot, freetype.FT_RENDER_MODE_MONO)
    bitmap = slot.bitmap
    buffer = bitmap.buffer
    pixels = []
    for row in range(bitmap.rows):
        for col in range(bitmap.width):
            if buffer[row * bitmap.pitch + (col >> 3)] & (0x80 >> (col & 7)):
                pixels.append((slot.bitmap_left + col, slot.bitmap_top - 1 - row))
    return Glyph(pixels, (slot.advance.x + 32) >> 6)


def parts(pixels, steps=EIGHT):
    """Number of connected areas (8-connected by default)."""
    left = set(pixels)
    count = 0
    while left:
        count += 1
        stack = [left.pop()]
        while stack:
            x, y = stack.pop()
            for dx, dy in steps:
                p = (x + dx, y + dy)
                if p in left:
                    left.remove(p)
                    stack.append(p)
    return count


def holes(pixels, steps=None):
    """Number of background areas enclosed by the glyph (background 4-connected by default)."""
    if not pixels:
        return 0
    steps = steps or FOUR
    xs = [p[0] for p in pixels]
    ys = [p[1] for p in pixels]
    x0, x1, y0, y1 = min(xs) - 1, max(xs) + 1, min(ys) - 1, max(ys) + 1
    free = {(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)} - set(pixels)
    count = 0
    while free:
        count += 1
        stack = [free.pop()]
        while stack:
            x, y = stack.pop()
            for dx, dy in steps:
                p = (x + dx, y + dy)
                if p in free:
                    free.remove(p)
                    stack.append(p)
    return count - 1


def shape(pixels):
    """Topology of a glyph: (enclosed holes, connected areas)."""
    return holes(pixels), parts(pixels)


def topology(pixels):
    """Holes and parts read both ways: (holes 4-connected background, holes 8, parts 8-connected strokes, parts 4)."""
    return holes(pixels), holes(pixels, EIGHT), parts(pixels), parts(pixels, FOUR)


def same_shape(pixels, reference):
    """True when no stroke is lost, broken or merged. Read with 8-connected strokes and 4-connected background, holes
    and parts equal the reference; where separate parts touch only at corners, the holes with 8-connected background
    equal the reference and its parts lie between the 8-connected count (nothing broken) and the 4-connected count
    (nothing merged along an edge)."""
    want_holes, want_parts = reference
    if holes(pixels) == want_holes and parts(pixels) == want_parts:
        return True
    return holes(pixels, EIGHT) == want_holes and parts(pixels) <= want_parts <= parts(pixels, FOUR)


def lift_accent(glyph, base, code, reference):
    """Moves the part of an accented letter above (or below) its base letter away by 1 or 2 pixels until the
    topology matches the large reference; returns the glyph unchanged when that does not help."""
    if not base.pixels or same_shape(glyph.pixels, reference):
        return glyph
    base_top = max(p[1] for p in base.pixels)
    base_bottom = min(p[1] for p in base.pixels)
    above = {p for p in glyph.pixels if p[1] > base_top}
    below = {p for p in glyph.pixels if p[1] < base_bottom}
    for marks, step in ((above, 1), (below, -1)):
        if not marks:
            continue
        rest = glyph.pixels - marks
        for shift in (1, 2):
            moved = rest | {(x, y + step * shift) for x, y in marks}
            if same_shape(moved, reference):
                return Glyph(moved, glyph.advance)
    return glyph


DOTLESS = {ord('i'): 0x131, ord('j'): 0x237}
DIAERESIS = 0x308


def base_letter(code):
    """Base letter for the accent rules: the first character of the canonical decomposition, dotless for i and j."""
    if code in DOTLESS:
        return DOTLESS[code]
    decomposed = unicodedata.normalize('NFD', chr(code))
    if len(decomposed) < 2 or decomposed[0] == chr(code):
        return None
    base = ord(decomposed[0])
    return DOTLESS.get(base, base)


def has_diaeresis(code):
    return code == 0xA8 or chr(DIAERESIS) in unicodedata.normalize('NFD', chr(code))


def runs(values):
    """Lengths of alternating runs, starting with a set run: [set, clear, set, ...]."""
    out = []
    current = None
    for value in values:
        if value != current:
            out.append(0)
            current = value
        out[-1] += 1
    if values and not values[0]:
        out = out[1:]
    if out and len(out) % 2 == 0:
        out = out[:-1]
    return out


def diaeresis_geometry(face):
    """Width of one dot and of the gap of the diaeresis at 200 px."""
    glyph = render(face, 0xA8, 0)
    left, top, width, _ = glyph.box()
    columns = [any((left + c, y) in glyph.pixels for y in range(top - 200, top + 1)) for c in range(width)]
    parts_of = runs(columns)
    return (parts_of[0], parts_of[1]) if len(parts_of) >= 3 else (width // 3, width // 3)


def split_diaeresis(glyph, base, size, geometry):
    """Redraws two diaeresis dots merged into one bar as two dots with the gap of the large size."""
    base_top = max(p[1] for p in base.pixels) if base and base.pixels else min(p[1] for p in glyph.pixels) - 1
    band = {p for p in glyph.pixels if p[1] > base_top}
    if not band or parts(band) != 1:
        return glyph
    dot = max(1, round(geometry[0] * size / 200))
    gap = max(1, round(geometry[1] * size / 200))
    xs = [p[0] for p in band]
    ys = sorted({p[1] for p in band})
    centre2 = min(xs) + max(xs) + 1
    start = (centre2 - (2 * dot + gap)) // 2
    columns = list(range(start, start + dot)) + list(range(start + dot + gap, start + 2 * dot + gap))
    return Glyph((glyph.pixels - band) | {(x, y) for x in columns for y in ys}, glyph.advance)


GUILLEMETS = {0xAB: (2, -1), 0xBB: (2, 1), 0x2039: (1, -1), 0x203A: (1, 1)}


def draw_guillemet(glyph, count, direction, stem):
    """Redraws a guillemet as `count` chevrons of 45 degrees with the stem width, one pixel apart, in the box of the
    autohinter glyph (pointing left for `direction` -1)."""
    left, top, _, height = glyph.box()
    middle = (height - 1) / 2
    reach = int(middle + 0.5)
    pixels = set()
    for index in range(count):
        start = left + index * (stem + 1)
        for row in range(height):
            offset = int(abs(row - middle) + 0.5)
            shift = offset if direction < 0 else reach - offset
            pixels.update((start + shift + col, top - row) for col in range(stem))
    return Glyph(pixels, glyph.advance)


FIX_HEADER = re.compile(r'^@\s+(\d+)\s+U\+([0-9A-Fa-f]{4,6})(?:\s+left=(-?\d+))?(?:\s+top=(-?\d+))?\s*$')


def read_fixes(path):
    """Hand corrections: `@ <size> U+<code> [left=<x>] [top=<y>]`, then rows of `#` (set) and `.` (clear).
    `top` is the distance from the base line up to the first row and `left` the first column, as in the file format
    (default: as the autohinter)."""
    fixes = {}
    if not path.exists():
        return fixes
    current = None
    for number, line in enumerate(path.read_text(encoding='utf-8').splitlines(), 1):
        if not line.strip() or line.startswith('//'):
            continue
        match = FIX_HEADER.match(line)
        if match:
            size, code = int(match[1]), int(match[2], 16)
            current = {'rows': [], 'left': match[3], 'top': match[4], 'line': number}
            fixes[(size, code)] = current
        elif current is not None and set(line) <= {'#', '.'}:
            current['rows'].append(line)
        else:
            raise ValueError(f'{path.name}:{number}: not a fix line')
    return fixes


def apply_fix(glyph, fix):
    left, top, _, _ = glyph.box()
    if fix['left'] is not None:
        left = int(fix['left'])
    if fix['top'] is not None:
        top = int(fix['top']) - 1
    pixels = [(left + col, top - row) for row, line in enumerate(fix['rows']) for col, c in enumerate(line) if c == '#']
    return Glyph(pixels, glyph.advance)


def build_glyphs(font_path, sizes, bold_y=0, fixes=None, rules=True):
    """Returns `{size: (ascent, descent, {code: Glyph})}`."""
    face = freetype.Face(str(font_path))
    face.select_charmap(freetype.FT_ENCODING_UNICODE)
    codes = sorted(code for code, _ in face.get_chars() if code >= 0x20 and code != 0xA0)
    reference = {}
    geometry = (0, 0)
    if rules:
        face.set_pixel_sizes(0, 200)
        reference = {code: shape(render(face, code, 0).pixels) for code in codes
                     if base_letter(code) is not None or has_diaeresis(code) or code in GUILLEMETS}
        geometry = diaeresis_geometry(face)
    strikes = {}
    for size in sizes:
        face.set_pixel_sizes(0, size)
        ascent = face.size.ascender >> 6
        descent = -(face.size.descender >> 6)
        glyphs = {code: render(face, code, bold_y) for code in codes}
        glyphs[0xA0] = Glyph([], glyphs[0x20].advance)
        if rules:
            plain = dict(glyphs)
            for code, ref in reference.items():
                base = plain.get(base_letter(code))
                if has_diaeresis(code):
                    glyphs[code] = split_diaeresis(glyphs[code], base, size, geometry)
                if base is not None:
                    glyphs[code] = lift_accent(glyphs[code], base, code, ref)
            stem = plain[ord('l')].box()[2]
            for code, (count, direction) in GUILLEMETS.items():
                if code in glyphs and not same_shape(glyphs[code].pixels, reference[code]):
                    glyphs[code] = draw_guillemet(glyphs[code], count, direction, stem)
        fixed = {}
        for (fix_size, code), fix in (fixes or {}).items():
            if fix_size == size and code in glyphs:
                fixed[code] = apply_fix(glyphs[code], fix)
        if rules:
            for code in reference:
                base = base_letter(code)
                if code in fixed or base not in plain or not plain[base].pixels:
                    continue
                if base not in fixed and same_shape(glyphs[code].pixels, reference[code]):
                    continue
                old_base = plain[base].pixels
                top, bottom = max(p[1] for p in old_base), min(p[1] for p in old_base)
                marks = {p for p in glyphs[code].pixels if p[1] > top or p[1] < bottom}
                rebuilt = Glyph(fixed.get(base, plain[base]).pixels | marks, glyphs[code].advance)
                if base in fixed or same_shape(rebuilt.pixels, reference[code]):
                    glyphs[code] = rebuilt
        glyphs.update(fixed)
        strikes[size] = (ascent, descent, glyphs)
    return strikes


def pack(name, strikes):
    """Raw (uncompressed) `OEPF` content."""
    body = bytearray()
    encoded = name.encode('utf-8')
    body += struct.pack('<B', len(encoded)) + encoded + struct.pack('<B', len(strikes))
    for size in sorted(strikes):
        ascent, descent, glyphs = strikes[size]
        records = bytearray()
        data = bytearray()
        for code in sorted(glyphs):
            glyph = glyphs[code]
            left, top, width, height = glyph.box()
            if width > 255 or height > 255 or glyph.advance > 255:
                raise ValueError(f'glyph U+{code:04X} at {size} px too large')
            records += struct.pack('<HBBbbB', code, width, height, left, top + 1 if height else 0, glyph.advance)
            for row in range(height):
                y = top - row
                for start in range(0, width, 8):
                    byte = 0
                    for bit in range(8):
                        if start + bit < width and (left + start + bit, y) in glyph.pixels:
                            byte |= 0x80 >> bit
                    data.append(byte)
        body += struct.pack('<BBBHI', size, ascent, descent, len(glyphs), len(data)) + records + data
    return b'OEPF' + struct.pack('<B', 1) + hashlib.sha256(body).digest() + bytes(body)


def source_name(cut):
    """Stem of the TrueType source of a cut, e.g. `semibold` for SemiBold and SemiBoldStrong."""
    return CUTS[cut][0][len('Barlow-'):-len('.ttf')].lower()


def cut_sizes(cut, sizes=SIZES):
    """The sizes a cut is built in: the given sizes from its smallest size up."""
    return [size for size in sizes if size >= CUTS[cut][2]]


def reference_shapes(cut):
    """Holes and parts of every glyph at 200 px (the test reference of `test` 3 in the spec), as JSON text."""
    face = freetype.Face(str(SOURCE / CUTS[cut][0]))
    face.select_charmap(freetype.FT_ENCODING_UNICODE)
    face.set_pixel_sizes(0, 200)
    codes = sorted(code for code, _ in face.get_chars() if code > 0x20 and code != 0xA0)
    entries = [f'"{code:04X}": [{h}, {p}]' for code in codes for h, p in [shape(render(face, code, 0).pixels)]]
    return '{\n  ' + ',\n  '.join(entries) + '\n}\n'


def unpack_raw(data):
    return zlib.decompress(data)


def thicken(glyph, bold):
    """Adds the connected pieces of `bold` that `glyph` lacks, one by one, as long as holes and parts stay the same
    (read with 4- and 8-connected strokes and background)."""
    pixels = set(glyph.pixels)
    target = topology(pixels)
    for piece in sorted(pieces(bold.pixels - pixels), key=lambda piece: (-max(p[1] for p in piece), min(piece))):
        if topology(pixels | piece) == target:
            pixels |= piece
    return Glyph(pixels, glyph.advance)


def pieces(pixels):
    """Connected pieces (8 neighbours) of a pixel set."""
    left = set(pixels)
    found = []
    while left:
        stack = [left.pop()]
        piece = set(stack)
        while stack:
            x, y = stack.pop()
            for dx, dy in EIGHT:
                if (x + dx, y + dy) in left:
                    left.discard((x + dx, y + dy))
                    piece.add((x + dx, y + dy))
                    stack.append((x + dx, y + dy))
        found.append(frozenset(piece))
    return found


def build_strikes(cut, sizes=SIZES, bold_y=0, fixes=True, rules=True):
    """Glyphs of a cut: `{size: (ascent, descent, {code: Glyph})}`."""
    source, cut_bold_y, _, base = CUTS[cut]
    sizes = cut_sizes(cut, sizes)
    fix_table = read_fixes(FIXES / f'fixes-{cut.lower()}.txt') if fixes else {}
    if base is None:
        return build_glyphs(SOURCE / source, sizes, bold_y + cut_bold_y, fix_table, rules)
    strikes = build_strikes(base, sizes, bold_y, fixes, rules)
    bold = build_glyphs(SOURCE / source, sizes, bold_y + cut_bold_y, None, False)
    for size, (_, _, glyphs) in strikes.items():
        for code, glyph in glyphs.items():
            glyphs[code] = thicken(glyph, bold[size][2][code])
        for (fix_size, code), fix in fix_table.items():
            if fix_size == size and code in glyphs:
                glyphs[code] = apply_fix(glyphs[code], fix)
    return strikes


def build(cut, sizes=SIZES, bold_y=0, fixes=True, rules=True):
    return pack(f'BarlowPixel-{cut}', build_strikes(cut, sizes, bold_y, fixes, rules))


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--check', action='store_true', help='compare with the files instead of writing them')
    parser.add_argument('--out', type=Path, default=TARGET, help='target folder')
    parser.add_argument('--cut', choices=sorted(CUTS), action='append', help='only this cut (repeatable)')
    parser.add_argument('--sizes', help='comma separated sizes instead of all')
    parser.add_argument('--bold-y', type=int, default=0, help='make horizontal strokes this many pixels thicker')
    parser.add_argument('--suffix', default='', help='file name suffix, e.g. -bold')
    args = parser.parse_args()
    sizes = [int(s) for s in args.sizes.split(',')] if args.sizes else SIZES
    failed = False
    references = {}
    for cut in args.cut or sorted(CUTS):
        raw = build(cut, sizes, args.bold_y)
        path = args.out / f'BarlowPixel-{cut}{args.suffix}.bin'
        shapes_path = FIXES / f'reference-{source_name(cut)}.json'
        shapes = None
        if not args.suffix and shapes_path not in references:
            shapes = references[shapes_path] = reference_shapes(cut)
        if args.check:
            same = path.exists() and unpack_raw(path.read_bytes()) == raw
            print(f'{path.relative_to(REPO) if path.is_relative_to(REPO) else path}: {"same" if same else "DIFFERENT"}')
            failed = failed or not same
            if shapes is not None:
                same_shapes = shapes_path.exists() and shapes_path.read_text(encoding='utf-8') == shapes
                print(f'{shapes_path.relative_to(REPO)}: {"same" if same_shapes else "DIFFERENT"}')
                failed = failed or not same_shapes
        else:
            args.out.mkdir(parents=True, exist_ok=True)
            path.write_bytes(zlib.compress(raw, 9))
            print(f'{path}: {path.stat().st_size} bytes, raw {len(raw)} bytes')
            if shapes is not None:
                shapes_path.write_text(shapes, encoding='utf-8')
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
