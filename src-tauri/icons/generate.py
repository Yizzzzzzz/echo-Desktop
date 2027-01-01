"""Run with the universal iOS AppIcon-1024.png as argument (requires Pillow)."""
import argparse
from pathlib import Path


def generate(source):
    from PIL import Image

    output = Path(__file__).resolve().parent
    with Image.open(source) as original:
        if original.size != (1024, 1024):
            raise ValueError(f"Expected a 1024x1024 icon, got {original.width}x{original.height}")
        icon = original.convert("RGBA")

    for name, size in (("32x32", 32), ("128x128", 128), ("128x128@2x", 256), ("icon", 512)):
        icon.resize((size, size), Image.Resampling.LANCZOS).save(output / f"{name}.png")
    icon.save(output / "icon.ico", sizes=[(n, n) for n in (16, 24, 32, 48, 64, 128, 256)])
    icon.save(output / "icon.icns")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, metavar="AppIcon-1024.png", help="1024x1024 source icon")
    args = parser.parse_args()
    try:
        generate(args.source)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    from multiprocessing import freeze_support

    freeze_support()
    main()
