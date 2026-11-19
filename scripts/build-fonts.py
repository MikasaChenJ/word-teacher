#!/usr/bin/env python3
"""Rebuild the PDF fonts in public/fonts/ (only needed if you want to change the character set).

Requires: pip install fonttools
Output:
  public/fonts/NotoSansSC-Regular.subset.ttf   CJK, GB2312 + ASCII, TrueType outlines (~2.3 MB)
  public/fonts/NotoSans-Regular.subset.ttf     Latin + IPA + Greek (~160 KB)

Why TrueType outlines: pdf-lib's font subsetter garbles CFF (.otf) fonts, so the CJK font is converted from
CFF to TrueType quadratic outlines with fontTools (cu2qu). It is still not subsetted again at export time,
because pdf-lib's subsetting also drops glyphs for this font (see docs/HANDOFF.md, section 14).
Both fonts are SIL OFL 1.1.
"""
import os
import sys
import tempfile
import urllib.request

from fontTools import subset
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont, newTable

CJK_URL = "https://raw.githubusercontent.com/notofonts/noto-cjk/main/Sans/SubsetOTF/SC/NotoSansSC-Regular.otf"
LATIN_URL = "https://raw.githubusercontent.com/notofonts/notofonts.github.io/main/fonts/NotoSans/hinted/ttf/NotoSans-Regular.ttf"
OUT = os.path.join(os.path.dirname(__file__), "..", "public", "fonts")


def gb2312_chars() -> str:
    chars = set()
    for hi_range in (range(0xB0, 0xF8), range(0xA1, 0xA8)):  # hanzi levels 1+2, symbols
        for hi in hi_range:
            for lo in range(0xA1, 0xFF):
                try:
                    chars.add(bytes([hi, lo]).decode("gb2312"))
                except UnicodeDecodeError:
                    pass
    chars |= {chr(c) for c in range(0x20, 0x7F)}
    return "".join(sorted(chars))


def otf_to_ttf(src: str, dst: str) -> None:
    font = TTFont(src)
    order = font.getGlyphOrder()
    glyph_set = font.getGlyphSet()
    glyf = newTable("glyf")
    glyf.glyphOrder = order
    glyf.glyphs = {}
    for name in order:
        pen = TTGlyphPen(glyph_set)
        glyph_set[name].draw(Cu2QuPen(pen, 1.0, reverse_direction=True))
        glyf[name] = pen.glyph()
    font["loca"] = newTable("loca")
    font["glyf"] = glyf
    maxp = font["maxp"]
    maxp.tableVersion = 0x00010000
    for attr in ("maxZones", "maxTwilightPoints", "maxStorage", "maxFunctionDefs", "maxInstructionDefs",
                 "maxStackElements", "maxSizeOfInstructions", "maxComponentElements", "maxPoints",
                 "maxContours", "maxCompositePoints", "maxCompositeContours", "maxComponentDepth"):
        setattr(maxp, attr, 0)
    maxp.maxZones = 1
    font["head"].glyphDataFormat = 0
    post = font["post"]
    post.formatType = 2.0
    post.extraNames = []
    post.mapping = {}
    post.glyphOrder = order
    del font["CFF "]
    if "VORG" in font:
        del font["VORG"]
    font.sfntVersion = "\x00\x01\x00\x00"
    font.save(dst)


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        cjk_src = os.path.join(tmp, "cjk.otf")
        latin_src = os.path.join(tmp, "latin.ttf")
        print("downloading fonts...")
        urllib.request.urlretrieve(CJK_URL, cjk_src)
        urllib.request.urlretrieve(LATIN_URL, latin_src)

        chars_file = os.path.join(tmp, "chars.txt")
        with open(chars_file, "w", encoding="utf-8") as f:
            f.write(gb2312_chars())
        cjk_subset = os.path.join(tmp, "cjk-subset.otf")
        subset.main([cjk_src, f"--text-file={chars_file}", "--layout-features=*", f"--output-file={cjk_subset}"])
        otf_to_ttf(cjk_subset, os.path.join(OUT, "NotoSansSC-Regular.subset.ttf"))

        subset.main([
            latin_src,
            "--unicodes=U+0020-007E,U+00A0-024F,U+0250-02FF,U+0300-036F,U+0370-03FF,U+2010-2027,U+2030-203A",
            f"--output-file={os.path.join(OUT, 'NotoSans-Regular.subset.ttf')}",
        ])
    print("done:", OUT)


if __name__ == "__main__":
    sys.exit(main())
