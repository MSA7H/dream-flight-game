import glob
import math
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ARTIFACT_DIR = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/0d9bbd4d-bac4-4d3f-8a18-3fb89d631c06"
OUT_DIR = "/home/antigravity/dream-flight/public/textures"
os.makedirs(OUT_DIR, exist_ok=True)


def find_latest(prefix: str) -> str:
    matches = sorted(glob.glob(os.path.join(ARTIFACT_DIR, f"{prefix}_*.jpg")))
    if not matches:
        matches = sorted(glob.glob(os.path.join(ARTIFACT_DIR, f"{prefix}_*.png")))
    if not matches:
        raise FileNotFoundError(f"Missing generated texture for {prefix}")
    return matches[-1]


def generate_normal_and_roughness(
    src_path: str,
    name: str,
    size: int = 512,
    normal_strength: float = 2.2,
    rough_min: float = 0.45,
    rough_max: float = 0.92,
    invert_rough: bool = False,
):
    img = Image.open(src_path).convert("RGB").resize((size, size), Image.Resampling.LANCZOS)
    img.save(os.path.join(OUT_DIR, f"{name}_albedo.jpg"), quality=88, optimize=True)

    gray = np.asarray(img.convert("L"), dtype=np.float32) / 255.0

    # Tileable Sobel derivatives via np.roll
    tl = np.roll(np.roll(gray, 1, axis=0), 1, axis=1)
    t = np.roll(gray, 1, axis=0)
    tr = np.roll(np.roll(gray, 1, axis=0), -1, axis=1)
    l = np.roll(gray, 1, axis=1)
    r = np.roll(gray, -1, axis=1)
    bl = np.roll(np.roll(gray, -1, axis=0), 1, axis=1)
    b = np.roll(gray, -1, axis=0)
    br = np.roll(np.roll(gray, -1, axis=0), -1, axis=1)

    dx = (tr + 2.0 * r + br) - (tl + 2.0 * l + bl)
    dy = (bl + 2.0 * b + br) - (tl + 2.0 * t + tr)

    nx = -dx * normal_strength
    ny = -dy * normal_strength
    nz = np.ones_like(gray)
    length = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-6
    nx /= length
    ny /= length
    nz /= length

    normal_rgb = np.stack([(nx * 0.5 + 0.5), (ny * 0.5 + 0.5), (nz * 0.5 + 0.5)], axis=-1)
    normal_img = Image.fromarray(np.clip(normal_rgb * 255.0, 0, 255).astype(np.uint8), mode="RGB")
    normal_img.save(os.path.join(OUT_DIR, f"{name}_normal.png"), optimize=True)

    r_val = (1.0 - gray) if invert_rough else gray
    r_val = rough_min + r_val * (rough_max - rough_min)
    rough_img = Image.fromarray(np.clip(r_val * 255.0, 0, 255).astype(np.uint8), mode="L")
    rough_img.save(os.path.join(OUT_DIR, f"{name}_roughness.jpg"), quality=84, optimize=True)
    print(f"Processed PBR set for {name}")


def generate_glow_sprites():
    # Volumetric amber streetlight halo sprite
    size = 256
    y, x = np.mgrid[0:size, 0:size]
    cx = (size - 1) / 2.0
    r = np.sqrt((x - cx) ** 2 + (y - cx) ** 2) / cx
    core = np.exp(-r * r * 14.0)
    mid = np.exp(-r * 3.4) * 0.62
    outer = np.clip(1.0 - r, 0.0, 1.0) ** 2.6 * 0.25
    alpha = np.clip(core + mid + outer, 0.0, 1.0)

    rgb = np.zeros((size, size, 4), dtype=np.float32)
    rgb[..., 0] = np.clip(1.0, 0, 1)
    rgb[..., 1] = np.clip(0.76 + 0.24 * core, 0, 1)
    rgb[..., 2] = np.clip(0.32 + 0.65 * core, 0, 1)
    rgb[..., 3] = alpha
    Image.fromarray((rgb * 255).astype(np.uint8), mode="RGBA").save(
        os.path.join(OUT_DIR, "light_halo.png")
    )

    # Soft air dust mote / magic wind spark
    s2 = 64
    y2, x2 = np.mgrid[0:s2, 0:s2]
    c2 = (s2 - 1) / 2.0
    r2 = np.sqrt((x2 - c2) ** 2 + (y2 - c2) ** 2) / c2
    a2 = np.clip(1.0 - r2, 0.0, 1.0) ** 2.2
    rgba2 = np.zeros((s2, s2, 4), dtype=np.float32)
    rgba2[..., 0] = 1.0
    rgba2[..., 1] = 0.92
    rgba2[..., 2] = 0.78
    rgba2[..., 3] = a2
    Image.fromarray((rgba2 * 255).astype(np.uint8), mode="RGBA").save(
        os.path.join(OUT_DIR, "dust_mote.png")
    )

    # Warm lit Iraqi house window texture (subtle curtains, mullion bars, warm interior gradient)
    w_size = 256
    win = Image.new("RGB", (w_size, w_size), (255, 198, 120))
    draw = ImageDraw.Draw(win)
    # Warm vertical interior light gradient
    for py in range(w_size):
        t = py / w_size
        r_c = int(255 * (0.98 - 0.16 * t))
        g_c = int(214 * (0.92 - 0.25 * t))
        b_c = int(132 * (0.85 - 0.35 * t))
        draw.line([(0, py), (w_size, py)], fill=(r_c, g_c, b_c))
    # Sheer curtain folds on left and right
    for px in range(w_size):
        edge = min(px, w_size - 1 - px) / (w_size * 0.32)
        if edge < 1.0:
            wave = 0.5 + 0.5 * math.sin(px * 0.42)
            darken = 0.62 + 0.28 * edge + 0.08 * wave
            for py in range(w_size):
                pr, pg, pb = win.getpixel((px, py))
                win.putpixel((px, py), (int(pr * darken), int(pg * darken), int(pb * darken)))
    win = win.filter(ImageFilter.GaussianBlur(radius=1.2))
    # Window frame & iron security bars (typical Iraqi house window grille)
    draw = ImageDraw.Draw(win)
    frame_c = (38, 30, 26)
    draw.rectangle([0, 0, w_size - 1, 10], fill=frame_c)
    draw.rectangle([0, w_size - 11, w_size - 1, w_size - 1], fill=frame_c)
    draw.rectangle([0, 0, 10, w_size - 1], fill=frame_c)
    draw.rectangle([w_size - 11, 0, w_size - 1, w_size - 1], fill=frame_c)
    draw.rectangle([w_size // 2 - 4, 0, w_size // 2 + 4, w_size - 1], fill=frame_c)
    draw.rectangle([0, int(w_size * 0.54), w_size - 1, int(w_size * 0.54) + 6], fill=frame_c)
    # Thin security bars
    bar_c = (52, 42, 36)
    for bx in [48, 92, 164, 208]:
        draw.rectangle([bx - 1, 10, bx + 1, w_size - 11], fill=bar_c)
    win.save(os.path.join(OUT_DIR, "window_lit.jpg"), quality=88)
    print("Generated glow sprites and lit window texture")


if __name__ == "__main__":
    generate_normal_and_roughness(
        find_latest("asphalt_albedo_tex"),
        "asphalt",
        size=512,
        normal_strength=2.6,
        rough_min=0.38,
        rough_max=0.86,
        invert_rough=True,
    )
    generate_normal_and_roughness(
        find_latest("iraqi_stucco_tex"),
        "iraqi_stucco",
        size=512,
        normal_strength=1.8,
        rough_min=0.72,
        rough_max=0.95,
    )
    generate_normal_and_roughness(
        find_latest("iraqi_brick_tex"),
        "iraqi_brick",
        size=512,
        normal_strength=2.8,
        rough_min=0.70,
        rough_max=0.96,
    )
    generate_normal_and_roughness(
        find_latest("jacket_fabric_tex"),
        "jacket_fabric",
        size=512,
        normal_strength=1.4,
        rough_min=0.44,
        rough_max=0.74,
    )
    generate_normal_and_roughness(
        find_latest("sidewalk_tiles_tex"),
        "sidewalk_tiles",
        size=512,
        normal_strength=2.4,
        rough_min=0.68,
        rough_max=0.94,
    )
    generate_glow_sprites()
    print("All textures prepared in", OUT_DIR)
