#!/usr/bin/env python3
"""Resolves every composite glyph of a TrueType font into a simple glyph.

The TrueType reader of the OpenEPaperLink access point firmware reads every component of a composite glyph as a
simple glyph and ignores scale factors, so nested composites or scaled components corrupt its memory. This tool
writes a copy of the font without composite glyphs; outlines stay the same.

Usage: python3 scripts/decompose-font.py <source.ttf> <target.ttf>
Needs fontTools (build time only).
"""
import sys

from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables import ttProgram


def decompose(source: str, target: str) -> int:
    font = TTFont(source)
    glyf = font["glyf"]
    glyph_set = TTFont(source).getGlyphSet()
    changed = 0
    for name in font.getGlyphOrder():
        glyph = glyf[name]
        if not glyph.isComposite():
            continue
        recording = DecomposingRecordingPen(glyph_set)
        glyph_set[name].draw(recording)
        pen = TTGlyphPen(None)
        recording.replay(pen)
        simple = pen.glyph()
        simple.program = ttProgram.Program()
        simple.program.fromBytecode(b"")
        glyf[name] = simple
        changed += 1
    font["head"].modified = font["head"].created
    font.save(target)
    check = TTFont(target)
    remaining = [n for n in check.getGlyphOrder() if check["glyf"][n].isComposite()]
    if remaining:
        raise SystemExit(f"composite glyphs left: {remaining[:5]}")
    return changed


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    print(f"{decompose(sys.argv[1], sys.argv[2])} composite glyphs resolved")
