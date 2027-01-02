"""Run with the universal iOS AppIcon-1024.png as argument (requires Pillow)."""
import argparse
from pathlib import Path

CORNER_RADIUS_RATIO = 0.22
SUPERSAMPLE = 4


def apply_rounded_corners(icon, ratio=CORNER_RADIUS_RATIO):
    from PIL import Image, ImageChops, ImageDraw

    width, height = icon.size
    radius = round(min(width, height) * ratio)
    hi_w, hi_h = width * SUPERSAMPLE, height * SUPERSAMPLE
    hi_r = radius * SUPERSAMPLE

    mask = Image.new("L", (hi_w, hi_h), 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle((0, 0, hi_w - 1, hi_h - 1), radius=hi_r, fill=255)
    mask = mask.resize((width, height), Image.Resampling.LANCZOS)

    rounded = icon.convert("RGBA")
    existing_alpha = rounded.getchannel("A")
    rounded.putalpha(ImageChops.multiply(existing_alpha, mask))
    return rounded


def generate(source):
    from PIL import Image

    output = Path(__file__).resolve().parent
    project_root = output.parent.parent
    with Image.open(source) as original:
        if original.size != (1024, 1024):
            raise ValueError(f"Expected a 1024x1024 icon, got {original.width}x{original.height}")
        icon = apply_rounded_corners(original)

    for name, size in (("32x32", 32), ("128x128", 128), ("128x128@2x", 256), ("icon", 512)):
        icon.resize((size, size), Image.Resampling.LANCZOS).save(output / f"{name}.png")
    icon.save(output / "icon.ico", sizes=[(n, n) for n in (16, 24, 32, 48, 64, 128, 256)])
    icon.save(output / "icon.icns")

    web_outputs = (
        (project_root / "public" / "favicon.png", 128),
        (project_root / "src" / "assets" / "app-icon.png", 256),
    )
    for target, size in web_outputs:
        target.parent.mkdir(parents=True, exist_ok=True)
        icon.resize((size, size), Image.Resampling.LANCZOS).save(target)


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
