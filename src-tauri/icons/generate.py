"""Run with Python 3 to regenerate the Echo app icons."""
from pathlib import Path
from struct import pack
from zlib import compress, crc32

folder = Path(__file__).parent

def chunk(tag, data):
    return pack('>I', len(data)) + tag + data + pack('>I', crc32(tag + data))

def pixel(x, y):
    # Coordinates on a 32 by 32 grid
    if max(0, abs(x-16)-9)**2 + max(0, abs(y-16)-9)**2 > 49:
        return bytes(4)
    i, j = int(x), int(y)
    if (10 <= i < 24 and 10 - (i-10)//4 <= j < 14 - (i-10)//4
        or 10 <= i < 13 and 11 <= j < 23 or 21 <= i < 24 and 8 <= j < 20
        or (i-9)**2 + (j-23)**2 <= 10 or (i-20)**2 + (j-20)**2 <= 10):
        return bytes((250, 252, 255, 255))
    if i in (5, 7) and 10-((i-5)*2) <= j <= 13-((i-5)*2):
        return bytes((167, 153, 255, 255))
    return bytes((24, 23, 36, 255))

def png(n):
    data = b''.join(b'\0' + b''.join(pixel((x+.5)*32/n, (y+.5)*32/n)
                      for x in range(n)) for y in range(n))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', pack('>IIBBBBB', n,n,8,6,0,0,0))
            + chunk(b'IDAT', compress(data, 9)) + chunk(b'IEND', b''))

for size, name in [(32,'32x32'), (128,'128x128'), (256,'128x128@2x'), (512,'icon')]:
    (folder / (name+'.png')).write_bytes(png(size))
image = png(256)
(folder / 'icon.ico').write_bytes(pack('<HHHBBBBHHII', 0,1,1,0,0,0,0,1,32,len(image),22) + image)
