"""从四格样板拼图的单件方图裁出局部图（原分辨率，不插值放大）。

裁切框以 627×627 的单件方图为坐标系，来源与用途记录在同名 .webp.json 与 catalog.json 中。
"""
import os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "client/src/assets/products")
DAILY = os.path.join(ROOT, "client/src/assets/home/daily.webp")

# 局部图裁切框：(left, top, right, bottom)，落在对应的 627×627 面板内。
CROPS = {
    "lm-spu-06": dict(panel=(627, 627), box=(140, 150, 440, 350), name="lm-spu-06-detail"),
    "lm-spu-11": dict(panel=(0, 0), box=(120, 130, 550, 430), name="lm-spu-11-detail"),
    "lm-spu-07": dict(panel=(0, 627), box=(40, 340, 400, 580), name="lm-spu-07-detail"),
}

image = Image.open(DAILY).convert("RGB")
for spu, spec in CROPS.items():
    px, py = spec["panel"]
    left, top, right, bottom = spec["box"]
    panel = image.crop((px, py, px + 627, py + 627))
    detail = panel.crop((left, top, right, bottom))
    path = os.path.join(SRC, spec["name"] + ".webp")
    detail.save(path, "WEBP", quality=92, method=6)
    print(f"{path} {detail.size} {os.path.getsize(path)} bytes  crop={spec['box']}")
