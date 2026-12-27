#!/usr/bin/env python3
"""Writes the NotWallet icon for each form factor into the places that ship it.
Needs rsvg-convert, iconutil (macOS) and Pillow. Deterministic.
usage: python3 assets/brand/icons.py

The phone icons (src-tauri/icons/ios and android) are not written here."""
import io, subprocess, tempfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]

GRADIENTS = (
    '<linearGradient id="g" x1="0" y1="0" x2="1" y2="1">'
    '<stop offset="0" stop-color="#A650D6"/><stop offset=".45" stop-color="#C792EA"/>'
    '<stop offset="1" stop-color="#9F6DF2"/></linearGradient>'
    '<linearGradient id="d" x1="0" y1="0" x2="1" y2="1">'
    '<stop offset="0" stop-color="#5B1A8A"/><stop offset="1" stop-color="#2A0E52"/></linearGradient>'
)


def svg(body, view="0 0 1024 1024"):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view}"><defs>{GRADIENTS}</defs>{body}</svg>'


def rect(x, y, w, h, fill, r=0):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}"/>'


def bars(heights, x, width, gap, base, fill="#fff"):
    return "".join(rect(x + i * (width + gap), base - h, width, h, fill) for i, h in enumerate(heights))


def mac_tile(fill):  # Apple's Mac grid: an 824 tile inside 1024
    return rect(100, 100, 824, 824, fill, 186)


# Mac: five bars with the dip of the phone icon.
MAC = svg(mac_tile("url(#g)") + bars((280, 340, 240, 440, 540), 232, 80, 40, 782))
# Below 64 px five bars blur, so the small Mac sizes use three.
MAC_SMALL = svg(mac_tile("url(#g)") + bars((230, 360, 500), 262, 130, 55, 762))
# Watch: full square, watchOS cuts the circle.
WATCH = svg(rect(0, 0, 1024, 1024, "url(#g)") + bars((200, 290, 390, 500), 272, 96, 32, 762))
# Browser extensions: three bars.
TOOLBAR = svg(rect(32, 32, 960, 960, "url(#g)", 220) + bars((300, 460, 640), 192, 160, 80, 832))
# Safari: the same on dark, so the beta is never mistaken for the phone app.
SAFARI_TOOLBAR = svg(rect(32, 32, 960, 960, "url(#d)", 220) + bars((300, 460, 640), 192, 160, 80, 832, "#D9B5F5"))
SAFARI_MAC = svg(mac_tile("url(#d)") + bars((260, 390, 530), 262, 130, 55, 777, "#D9B5F5"))


def render(source, size):
    png = subprocess.run(["rsvg-convert", "-w", str(size), "-h", str(size)],
                         input=source.encode(), capture_output=True, check=True).stdout
    return Image.open(io.BytesIO(png)).convert("RGBA")


def store_128(source):  # the Chrome Web Store asks for 96 px of art in 128
    image = Image.new("RGBA", (128, 128))
    image.paste(render(source, 96), (16, 16))
    return image


def extension_icons(source, directory):
    directory.mkdir(exist_ok=True)
    for size in (16, 32, 48):
        render(source, size).save(directory / f"icon-{size}.png")
    store_128(source).save(directory / "icon-128.png")


def main():
    render(MAC, 256).save(ROOT / "assets/brand/readme-icon.png")

    extension = ROOT / "apps/extension"
    extension_icons(TOOLBAR, extension / "public")
    extension_icons(SAFARI_TOOLBAR, extension / "icons-safari")

    appiconset = extension / "safari/NotWallet for Safari/NotWallet for Safari/Assets.xcassets/AppIcon.appiconset"
    for points in (16, 32, 128, 256, 512):
        for scale in (1, 2):
            render(SAFARI_MAC, points * scale).save(appiconset / f"mac-icon-{points}@{scale}x.png")

    with tempfile.TemporaryDirectory() as temp:
        iconset = Path(temp) / "icon.iconset"
        iconset.mkdir()
        for points in (16, 32, 128, 256, 512):
            for scale in (1, 2):
                size = points * scale
                name = f"icon_{points}x{points}{'@2x' if scale == 2 else ''}.png"
                render(MAC if size >= 64 else MAC_SMALL, size).save(iconset / name)
        subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(ROOT / "src-tauri/icons/icon.icns")],
                       check=True)

    # App Store Connect rejects a watch icon with an alpha channel.
    watch = ROOT / "watchOSApp/NotWalletWatchApp Watch App/Assets.xcassets/AppIcon.appiconset/1024.png"
    render(WATCH, 1024).convert("RGB").save(watch)


if __name__ == "__main__":
    main()
