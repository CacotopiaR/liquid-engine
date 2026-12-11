"""生成 LiquidEngine 的 Android 图标与启动图。

设计：深色底（#0B0E14）+ 一杯液体的几何抽象。
用同心圆环 + 液面渐变表达「液体物理学」，配色取自 app 主题的 accent 橙。
所有尺寸都从一个 1024 主图缩放，保证边缘锐利。
"""

from PIL import Image, ImageDraw
import os

BG = (11, 14, 20)          # #0B0E14 主题底色
ACCENT = (255, 122, 69)     # #FF7A45 主题强调色
GREEN = (61, 220, 151)      # #3DDC97 平衡绿
WATER = (91, 139, 239)      # #5B8DEF 水蓝

OUT = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(OUT, "assets")
os.makedirs(ASSETS, exist_ok=True)


def draw_glass(img: Image.Image, scale: float, offset: tuple[int, int]) -> None:
    """在图上画一个杯子 + 分层液体。

    scale 以 1024 为基准，offset 是左上角。
    """
    d = ImageDraw.Draw(img, "RGBA")
    s = scale
    ox, oy = offset

    cx = ox + 512 * s
    # 图形本地范围是 y ∈ [300, 876]，中心 588 而不是 512 —— 整体上移补偿，
    # 否则图标看着往下坠。
    oy = oy - 76 * s

    # —— 杯身：一个上宽下窄的梯形（马天尼杯轮廓）——
    top_y = oy + 300 * s
    bot_y = oy + 760 * s
    top_half = 300 * s      # 杯口半宽
    bot_half = 120 * s      # 杯底半宽

    body = [
        (cx - top_half, top_y),
        (cx + top_half, top_y),
        (cx + bot_half, bot_y),
        (cx - bot_half, bot_y),
    ]

    # 杯内液体：从底部往上灌，用三层色带表现分层
    layers = [
        (0.00, 0.34, WATER),    # 下层
        (0.34, 0.68, GREEN),    # 中层
        (0.68, 0.94, ACCENT),   # 上层
    ]
    for lo, hi, color in layers:
        # 在梯形内部按高度做线性插值，得到该段的左右边界
        def half_at(f: float) -> float:
            return top_half + (bot_half - top_half) * f

        y_hi = bot_y - (bot_y - top_y) * lo
        y_lo = bot_y - (bot_y - top_y) * hi
        h_hi = half_at(1.0 - lo)
        h_lo = half_at(1.0 - hi)
        poly = [
            (cx - h_hi * 0.92, y_hi),
            (cx + h_hi * 0.92, y_hi),
            (cx + h_lo * 0.92, y_lo),
            (cx - h_lo * 0.92, y_lo),
        ]
        d.polygon(poly, fill=color + (232,))

    # 杯身描边
    d.line(body + [body[0]], fill=(255, 255, 255, 235), width=int(14 * s), joint="curve")

    # 杯脚
    stem_top = bot_y
    stem_bot = oy + 856 * s
    d.line(
        [(cx, stem_top), (cx, stem_bot)],
        fill=(255, 255, 255, 235),
        width=int(18 * s),
    )
    # 杯座
    base_half = 130 * s
    d.line(
        [(cx - base_half, stem_bot), (cx + base_half, stem_bot)],
        fill=(255, 255, 255, 235),
        width=int(20 * s),
    )


def make_icon(size: int = 1024, bg: tuple[int, int, int] | None = BG,
              pad_ratio: float = 0.72) -> Image.Image:
    img = Image.new("RGBA", (size, size), bg + (255,) if bg else (0, 0, 0, 0))
    s = (size / 1024.0) * pad_ratio
    # 居中：先按 1024 基准画，再按 pad 缩放到画布中央
    inner = 1024 * s
    off = int((size - inner) / 2)
    draw_glass(img, s, (off, off))
    return img


# —— 主图标（iOS / 通用，1024 无透明）——
icon = Image.new("RGBA", (1024, 1024), BG + (255,))
draw_glass(icon, 0.78, (int(1024 * 0.11), int(1024 * 0.11)))
icon.convert("RGB").save(os.path.join(ASSETS, "icon.png"), "PNG")

# —— Android adaptive icon 前景：透明底，图形缩到安全区（中心 66%）——
fg = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
draw_glass(fg, 0.56, (int(1024 * 0.22), int(1024 * 0.22)))
fg.save(os.path.join(ASSETS, "adaptive-icon.png"), "PNG")

# —— 启动图：透明底，图形居中 ——
splash = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
draw_glass(splash, 0.62, (int(1024 * 0.19), int(1024 * 0.19)))
splash.save(os.path.join(ASSETS, "splash-icon.png"), "PNG")

# —— favicon（web 用）——
fav = Image.new("RGBA", (48, 48), BG + (255,))
draw_glass(fav, (48 / 1024.0) * 0.86, (int(48 * 0.07), int(48 * 0.07)))
fav.convert("RGB").save(os.path.join(ASSETS, "favicon.png"), "PNG")

for f in ["icon.png", "adaptive-icon.png", "splash-icon.png", "favicon.png"]:
    p = os.path.join(ASSETS, f)
    im = Image.open(p)
    print(f"{f}: {im.size} {im.mode} {os.path.getsize(p)//1024} KB")
