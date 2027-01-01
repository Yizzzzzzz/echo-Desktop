"""Run with the universal iOS AppIcon-1024.png as argument (requires Pillow)."""
from pathlib import Path
import sys

from PIL import Image

HERE = Path(__file__).resolve().parent


def main(source):
    with Image.open(source) as original:
        if original.size != (1024, 1024):
            raise ValueError("Expected the 1024x1024 mobile icon")
        icon = original.convert("RGBA")

    for name, size in (("32x32", 32), ("128x128", 128), ("128x128@2x", 256), ("icon", 512)):
        icon.resize((size, size), Image.Resampling.LANCZOS).save(HERE / f"{name}.png")
    icon.save(HERE / "icon.ico", sizes=[(n, n) for n in (16, 24, 32, 48, 64, 128, 256)])
    icon.save(HERE / "icon.icns")


if __name__ == "__main__":
    main(sys.argv[1])
