"""Dai Agent banner (run: python scripts/banners/make_dai_banner.py <Roboto-Regular.ttf>; needs Pillow)

 for the Home carousel, drawn from real Dai output.

Content is the real WhatsApp test order of 2026-11-29: 12 x Aashirvaad Iodised
Salt from N Agencies at Rs 15 = Rs 180, delivery Rs 20, total Rs 200.
Canvas = banner box 328x230 dp at 3x. The app draws the title/subtitle band over
the bottom ~60 dp, so all artwork stays above y=490.
"""
import json
from PIL import Image, ImageDraw, ImageFont

import os, sys
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
# Roboto (the app's Android body font): adb pull /system/fonts/Roboto-Regular.ttf
ROBOTO = sys.argv[1] if len(sys.argv) > 1 else '/tmp/Roboto-Regular.ttf'
OUT = f'{ROOT}/docs/design/banners/dai-agent-banner'
W, H = 984, 690
SAFFRON = '#F86E12'; AWNING = '#C43A00'; CREAM = '#FFF0D9'; CREAM2 = '#FBE6C8'
COCOA = '#2E211D'; INK = '#4E3C38'; INK2 = '#6E5A52'; PAPER = '#FFFFFF'; LINE = '#EFE4D8'

baloo = lambda s: ImageFont.truetype(f'{ROOT}/node_modules/@expo-google-fonts/baloo-2/700Bold/Baloo2_700Bold.ttf', s)
def roboto(s, w=400):
    f = ImageFont.truetype(ROBOTO, s)
    try:
        f.set_variation_by_axes([w, 100])  # wght, wdth
    except Exception:
        pass
    return f
icons = json.load(open(f'{ROOT}/node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/MaterialCommunityIcons.json'))
icon_font = lambda s: ImageFont.truetype(f'{ROOT}/node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/Fonts/MaterialCommunityIcons.ttf', s)
def icon(d, name, cx, cy, size, fill):
    ch = chr(icons[name]); f = icon_font(size)
    d.text((cx, cy), ch, font=f, fill=fill, anchor='mm')

img = Image.new('RGB', (W, H), CREAM)
d = ImageDraw.Draw(img)

# Signature: the logo's scalloped awning hanging from the top edge.
band = 34; r = 24
d.rectangle([0, 0, W, band], fill=SAFFRON)
n = 11; step = W / n
for i in range(n):
    cx = step * i + step / 2
    d.pieslice([cx - step / 2, band - r, cx + step / 2, band + r], 0, 180, fill=SAFFRON)

# Left: the three ways to ask Dai (voice, text, photo of a list), language-neutral.
x0, x1 = 48, 404; ch_h = 96; gap = 22; y = 104
def chip(y):
    d.rounded_rectangle([x0, y, x1, y + ch_h], radius=ch_h // 2, fill=PAPER, outline=LINE, width=3)
    d.ellipse([x0 + 14, y + 14, x0 + 14 + 68, y + 14 + 68], fill=SAFFRON)
    return x0 + 14 + 34, y + ch_h // 2

# 1. voice note: mic + waveform
cx, cy = chip(y); icon(d, 'microphone', cx, cy, 40, COCOA)
bars = [18, 34, 52, 28, 44, 60, 36, 22, 46, 30, 16]
bx = x0 + 104
for i, h in enumerate(bars):
    d.rounded_rectangle([bx + i * 24, cy - h // 2, bx + i * 24 + 10, cy + h // 2], radius=5, fill=INK2)
# 2. typed message: the real request
y += ch_h + gap
cx, cy = chip(y); icon(d, 'message-text-outline', cx, cy, 38, COCOA)
d.text((x0 + 104, cy), '12 kg salt', font=roboto(40, 500), fill=COCOA, anchor='lm')
# 3. photo of a handwritten list
y += ch_h + gap
cx, cy = chip(y); icon(d, 'camera-outline', cx, cy, 38, COCOA)
px = x0 + 104
d.rounded_rectangle([px, cy - 34, px + 92, cy + 34], radius=10, fill=CREAM, outline=LINE, width=2)
for i, wl in enumerate([62, 48, 70, 40]):
    d.line([px + 12, cy - 22 + i * 15, px + 12 + wl, cy - 22 + i * 15], fill=INK2, width=4)

# Middle: arrow to Dai's answer.
icon(d, 'chevron-right', 448, 280, 72, AWNING)

# Right: Dai's order summary card (real numbers).
cx0, cy0, cx1, cy1 = 496, 92, 936, 476
d.rounded_rectangle([cx0 + 6, cy0 + 10, cx1 + 6, cy1 + 10], radius=30, fill=CREAM2)  # soft lift
d.rounded_rectangle([cx0, cy0, cx1, cy1], radius=30, fill=PAPER, outline=LINE, width=3)
pad = 30
# header: assistant mark + seller
d.ellipse([cx0 + pad, cy0 + pad, cx0 + pad + 56, cy0 + pad + 56], fill=SAFFRON)
icon(d, 'message-outline', cx0 + pad + 28, cy0 + pad + 29, 34, COCOA)
icon(d, 'cart-outline', cx0 + pad + 27, cy0 + pad + 26, 15, COCOA)
d.text((cx0 + pad + 74, cy0 + pad + 28), 'N Agencies', font=roboto(34, 700), fill=COCOA, anchor='lm')
# line item
ly = cy0 + 112
d.rounded_rectangle([cx0 + pad, ly, cx0 + pad + 72, ly + 72], radius=16, fill=CREAM)
icon(d, 'package-variant-closed', cx0 + pad + 36, ly + 36, 42, INK)
name = 'Aashirvaad Iodised Salt'; ns = 30
while d.textlength(name, font=roboto(ns, 500)) > (cx1 - pad) - (cx0 + pad + 92) and ns > 20: ns -= 1
d.text((cx0 + pad + 92, ly + 6), name, font=roboto(ns, 500), fill=COCOA, anchor='la')
d.text((cx0 + pad + 92, ly + 46), '12 kg × ₹15', font=roboto(28, 400), fill=INK2, anchor='la')
d.text((cx1 - pad, ly + 46), '₹180', font=roboto(30, 600), fill=COCOA, anchor='ra')
d.line([cx0 + pad, ly + 96, cx1 - pad, ly + 96], fill=LINE, width=3)
# delivery + total
icon(d, 'truck-outline', cx0 + pad + 18, ly + 128, 34, INK2)
d.text((cx0 + pad + 46, ly + 128), '+ ₹20', font=roboto(28, 400), fill=INK2, anchor='lm')
# action button (awning, white: 5.3:1), icon + total
bh = 76; by0 = cy1 - 24 - bh
d.rounded_rectangle([cx0 + pad, by0, cx1 - pad, by0 + bh], radius=bh // 2, fill=AWNING)
icon(d, 'cart-check', cx0 + pad + 56, by0 + bh // 2, 40, PAPER)
d.text((cx1 - pad - 36, by0 + bh // 2 + 2), '₹200', font=baloo(46), fill=PAPER, anchor='rm')

img.convert('RGB').save(OUT + '.jpg', quality=88, optimize=True, progressive=True)
print('ok', img.size)
