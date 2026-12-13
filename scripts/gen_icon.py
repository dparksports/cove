#!/usr/bin/env python3
"""Generate a placeholder app icon (1024x1024 PNG) for `cargo tauri icon`.

Pure stdlib PNG writer: rounded-square badge in Cove accent blue with a
lighter folder-tab band. Replace with real art before v1.0.
"""
import struct, zlib, math, os

S = 1024
ACCENT = (10, 132, 255)     # #0a84ff
LIGHT = (64, 170, 255)
TRANSPARENT = (0, 0, 0, 0)

def rounded(px, py, x0, y0, x1, y1, r):
    if px < x0 or px > x1 or py < y0 or py > y1:
        return False
    cx = min(max(px, x0 + r), x1 - r)
    cy = min(max(py, y0 + r), y1 - r)
    return (px - cx) ** 2 + (py - cy) ** 2 <= r * r

def pixel(x, y):
    # outer rounded badge
    if not rounded(x, y, 96, 96, S - 96, S - 96, 220):
        return TRANSPARENT
    # folder tab: lighter band across the upper third
    if 260 <= y <= 380 and rounded(x, 260, 200, 260, S - 200, 380, 60):
        t = (y - 260) / 120.0
        c = tuple(int(ACCENT[i] + (LIGHT[i] - ACCENT[i]) * t) for i in range(3))
        return (*c, 255)
    # subtle vertical shade on the badge
    t = y / S
    c = tuple(int(ACCENT[i] * (1.0 - 0.25 * t)) for i in range(3))
    return (*c, 255)

def main():
    rows = []
    for y in range(S):
        row = bytearray([0])  # filter type 0
        for x in range(S):
            row.extend(pixel(x, y))
        rows.append(bytes(row))
    raw = b"".join(rows)

    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", S, S, 8, 6, 0, 0, 0)
    png = (b"\x89PNG\r\n\x1a\n"
           + chunk(b"IHDR", ihdr)
           + chunk(b"IDAT", zlib.compress(raw, 9))
           + chunk(b"IEND", b""))
    out = os.path.join(os.path.dirname(__file__), "icon-1024.png")
    with open(out, "wb") as f:
        f.write(png)
    print(f"wrote {out} ({len(png)} bytes)")

if __name__ == "__main__":
    main()
