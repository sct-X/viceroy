"""Generate Viceroy app icons. Run once, commit the PNGs: python3 tools/make_icons.py"""
import os

from PIL import Image, ImageDraw

BG, CORAL, GOLD = (14, 15, 19, 255), (255, 122, 100, 255), (255, 210, 95, 255)


def make(size, maskable=False, name='icon'):
    s = size / 512
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    r = 0 if maskable else int(116 * s)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=r, fill=BG)
    k = 0.78 if maskable else 1.0  # shrink art into maskable safe zone

    def pt(x, y):
        return (256 + (x - 256) * k) * s, (256 + (y - 256) * k) * s

    d.polygon([pt(256, 150), pt(116, 330), pt(196, 330), pt(256, 252)], fill=CORAL)  # left wing
    d.polygon([pt(256, 150), pt(396, 330), pt(316, 330), pt(256, 252)], fill=CORAL)  # right wing
    d.ellipse([*pt(238, 318), *pt(274, 354)], fill=GOLD)  # body dot
    img.save(f'public/icons/{name}.png')


if __name__ == '__main__':
    os.makedirs('public/icons', exist_ok=True)
    for sz in (180, 192, 512):
        make(sz, name=f'icon-{sz}')
    make(512, maskable=True, name='icon-512-maskable')
    print('icons written to public/icons/')
