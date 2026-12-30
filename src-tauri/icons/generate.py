"""Generate the desktop bundle icons using only the Python standard library."""
from pathlib import Path
from struct import pack
import math
import zlib

HERE = Path(__file__).resolve().parent


def chunk(kind, data):
    return pack(">I", len(data)) + kind + data + pack(">I", zlib.crc32(kind + data))


def pixel(x, y, size):
    x, y = (x + .5) / size, (y + .5) / size
    d = math.hypot(max(0, abs(x - .5) - .27), max(0, abs(y - .5) - .27)) - .21
    alpha = max(0, min(1, .5 - size * d))
    # Five rounded waveform strokes on a blue/violet tile.
    wave = min(math.hypot(x - .5 - .126 * (i - 2), max(0, abs(y - .5) - h))
               for i, h in enumerate((.046, .152, .244, .119, .052)))
    ink = max(0, min(1, .5 - size * (wave - .041)))
    color = (53 + 85 * y, 53 + 98 * (1 - x), 231 + 19 * x)
    return bytes([round(v * (1 - ink) + 255 * ink) for v in color] + [round(alpha * 255)])


def png(n):
    raster = b"".join(b"\0" + b"".join(pixel(x, y, n) for x in range(n)) for y in range(n))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", pack(">IIBBBBB", n, n, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raster, 9)) + chunk(b"IEND", b""))


def main():
    images = {n: png(n) for n in (16, 32, 48, 64, 128, 256, 512)}
    for name, n in (("32x32", 32), ("128x128", 128), ("128x128@2x", 256), ("icon", 512)):
        (HERE / (name + ".png")).write_bytes(images[n])
    sizes = [16, 32, 48, 64, 128, 256]
    header = pack("<HHH", 0, 1, len(sizes))
    data = b""
    for n in sizes:
        header += pack("<BBBBHHII", n % 256, n % 256, 0, 0, 1, 32, len(images[n]),
                       6 + 16 * len(sizes) + len(data))
        data += images[n]
    (HERE / "icon.ico").write_bytes(header + data)
    entries = [(b"icp4", 16), (b"icp5", 32), (b"icp6", 64), (b"ic07", 128), (b"ic08", 256), (b"ic09", 512)]
    body = b"".join(tag + pack(">I", 8 + len(images[n])) + images[n] for tag, n in entries)
    (HERE / "icon.icns").write_bytes(b"icns" + pack(">I", len(body) + 8) + body)


if __name__ == "__main__":
    main()
