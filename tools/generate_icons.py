from pathlib import Path
import struct
import zlib

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "icons"
SCALE = 8


def put(pixels, size, x, y):
    if 0 <= x < size and 0 <= y < size:
        pixels[y][x] = [0, 0, 0, 255]


def line(pixels, size, x0, y0, x1, y1, thickness):
    steps = int(max(abs(x1 - x0), abs(y1 - y0)) * 2) + 1
    radius = max(0, thickness // 2)
    for step in range(steps + 1):
        x = round(x0 + (x1 - x0) * step / steps)
        y = round(y0 + (y1 - y0) * step / steps)
        for dx in range(-radius, radius + 1):
            for dy in range(-radius, radius + 1):
                put(pixels, size, x + dx, y + dy)


def draw(size):
    n = size * SCALE
    pixels = [[[255, 255, 255, 255] for _ in range(n)] for _ in range(n)]
    top_y, bottom_y = 0.22 * n, 0.78 * n
    top_left, top_right = 0.18 * n, 0.82 * n
    bottom_left, bottom_right = 0.32 * n, 0.68 * n
    thickness = max(SCALE, 1)

    line(pixels, n, top_left, top_y, top_right, top_y, thickness)
    line(pixels, n, top_right, top_y, bottom_right, bottom_y, thickness)
    line(pixels, n, bottom_right, bottom_y, bottom_left, bottom_y, thickness)
    line(pixels, n, bottom_left, bottom_y, top_left, top_y, thickness)
    line(pixels, n, top_left, top_y, bottom_right, bottom_y, thickness)
    line(pixels, n, top_right, top_y, bottom_left, bottom_y, thickness)
    line(pixels, n, 0.5 * n, top_y, 0.5 * n, bottom_y, thickness)

    for ratio in (0.34, 0.67):
        y = top_y + (bottom_y - top_y) * ratio
        left = top_left + (bottom_left - top_left) * ratio
        right = top_right + (bottom_right - top_right) * ratio
        line(pixels, n, left, y, right, y, thickness)

    result = []
    for y in range(size):
        row = []
        for x in range(size):
            block = [pixels[y * SCALE + dy][x * SCALE + dx] for dy in range(SCALE) for dx in range(SCALE)]
            row.append([round(sum(channel) / len(block)) for channel in zip(*block)])
        result.append(row)
    return result


def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)


def write_png(path, pixels):
    height = len(pixels)
    width = len(pixels[0])
    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    raw = b"".join(b"\x00" + bytes(value for pixel in row for value in pixel) for row in pixels)
    path.write_bytes(
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for icon_size in (16, 48, 128):
        write_png(OUT / f"icon{icon_size}.png", draw(icon_size))
