"""把四格样板拼图拆成单件方图（原分辨率，不插值放大）。"""
import os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DAILY = os.path.join(ROOT, "client/src/assets/home/daily.webp")
OUT = os.path.join(ROOT, "client/src/assets/products")

PANELS = {
    # 左上、右上、左下、右下
    "lm-spu-11": (0, 0),
    "lm-spu-08": (627, 0),
    "lm-spu-07": (0, 627),
    "lm-spu-06": (627, 627),
}
NAMES = {"lm-spu-11": "cup", "lm-spu-07": "tray", "lm-spu-06": "lamp"}

image = Image.open(DAILY).convert("RGB")
print("source", image.size)
for spu, (x, y) in PANELS.items():
    if spu == "lm-spu-08":
        continue  # 帆布包不属于本轮三件商品
    box = (x, y, x + 627, y + 627)
    panel = image.crop(box)
    path = os.path.join(OUT, f"{spu}-hero.webp")
    panel.save(path, "WEBP", quality=92, method=6)
    print(f"{path} {panel.size} {os.path.getsize(path)} bytes")
