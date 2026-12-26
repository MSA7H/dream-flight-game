import glob
import os
from PIL import Image, ImageDraw

ARTIFACT_DIR = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/0d9bbd4d-bac4-4d3f-8a18-3fb89d631c06"
RES_DIR = "/home/antigravity/dream-flight/android/app/src/main/res"

matches = sorted(glob.glob(os.path.join(ARTIFACT_DIR, "dream_flight_concept_*.jpg")))
if not matches:
    raise FileNotFoundError("Concept art not found")

src = Image.open(matches[-1]).convert("RGBA")
w, h = src.size
# Center-left crop focusing nicely on the flying dreamer + streetlights + crescent moon
side = min(w, h)
left = int((w - side) * 0.36)
square = src.crop((left, 0, left + side, side)).resize((512, 512), Image.Resampling.LANCZOS)

# Add subtle warm amber inner frame border
framed = square.copy()
draw = ImageDraw.Draw(framed)
draw.rectangle([4, 4, 507, 507], outline=(247, 178, 85, 220), width=8)

# Circular mask for ic_launcher_round
mask = Image.new("L", (512, 512), 0)
mdraw = ImageDraw.Draw(mask)
mdraw.ellipse([6, 6, 505, 505], fill=255)
round_icon = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
round_icon.paste(square, (0, 0), mask)
rdraw = ImageDraw.Draw(round_icon)
rdraw.ellipse([6, 6, 505, 505], outline=(247, 178, 85, 230), width=10)

# Adaptive foreground (with safe padding)
fg = Image.new("RGBA", (432, 432), (10, 13, 28, 255))
inner = square.resize((340, 340), Image.Resampling.LANCZOS)
fg.paste(inner, (46, 46))

densities = {
    "mipmap-mdpi": (48, 108),
    "mipmap-hdpi": (72, 162),
    "mipmap-xhdpi": (96, 216),
    "mipmap-xxhdpi": (144, 324),
    "mipmap-xxxhdpi": (192, 432),
}

for folder, (sz, fg_sz) in densities.items():
    out_dir = os.path.join(RES_DIR, folder)
    os.makedirs(out_dir, exist_ok=True)
    framed.resize((sz, sz), Image.Resampling.LANCZOS).save(os.path.join(out_dir, "ic_launcher.png"))
    round_icon.resize((sz, sz), Image.Resampling.LANCZOS).save(os.path.join(out_dir, "ic_launcher_round.png"))
    fg.resize((fg_sz, fg_sz), Image.Resampling.LANCZOS).save(os.path.join(out_dir, "ic_launcher_foreground.png"))

print("Generated custom Dream Flight Android launcher icons!")
