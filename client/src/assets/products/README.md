# 商品素材维护（第四轮基线 / 第六轮更新）

三件样板商品（`LM-SPU-06` 晨光调光台灯、`LM-SPU-11` 白釉手冲咖啡杯、`LM-SPU-07` 原木收纳托盘）的详情素材
统一登记在 [catalog.json](./catalog.json)，页面只消费清单，不在组件里写死文件名。

## 一、加一张图的步骤

1. 把 `<spuCode>-<用途>.webp` 放进本目录，用途取 `hero`（主图）/ `detail`（局部）/ `scene`（场景）。
2. 在 `catalog.json` 对应商品的 `frames` 里登记：`id`、`role`、`srcKey`、`origin`、`size`、`colors`、
   `depicts`、`colorVerified`、`source`、`crop`、`alt`、`pending`。
3. 在 [media.ts](./media.ts) 的 `urls` 里补一行 `srcKey → import`。
4. 跑 `pnpm --filter server test:unit`：`round4-unit.test.mjs` 会核对文件是否存在、
   `size` 与实际 webp 像素是否一致、`spuCode` 是否合规则、清单里有没有本机绝对路径。

## 二、四种画面状态

| 登记方式 | 页面表现 |
| --- | --- |
| `origin: "uploaded"` | 直接用商家图，不加说明 |
| `origin: "photo"` + `colors` + `colorVerified: true` | 「商品实拍 · {颜色}配色实拍图」 |
| `origin: "ai-sample"` + `colors` + 未核实 | 「AI 配色示意：{颜色}」 |
| `colors: null` | 「通用示意图 · 已选{颜色}。图中为{实际颜色}，该颜色暂无实拍」 |

`colors` 为空数组或 `null` 表示**这张图不对应任何可选规格**，界面必须说明「该颜色暂无实拍」，
不允许根据标题、数组位置或颜色名推测对应关系。

## 三、素材来源与已确认的缺口（第六轮更新）

| 商品 | 画面 | 文件 | 来源 | 状态 |
| --- | --- | --- | --- | --- |
| 台灯 | 主图 627×627 | `lm-spu-06-hero.webp` | `assets/home/daily.webp` 右下格原样裁出 | AI 样图，奶油白，未与商家核对色号（单图按 `100%` 比例展示，不再走四宫格 `200%` 放大） |
| 台灯 | 局部 1248×832 | `lm-spu-06-detail.webp` | 第五轮以 `lm-spu-06-hero.webp` 为参考独立生成 3:2 仰视近摄 | 已过目验收；仍标 `AI 样图 / 局部示意`，待补商家实拍核实开关与边缘工艺 |
| 台灯 | 场景 700×700 | `assets/detail/lamp-desk.webp` | 第二轮书桌场景裁切 | 复用；场景里看不到底座开关 |
| 白釉杯 | 主图 627×627 | `lm-spu-11-hero.webp` | `daily.webp` 左上格原样裁出 | AI 样图，白釉 + 细栗色杯口 |
| 白釉杯 | 局部 1536×1024 | `lm-spu-11-macro.webp` | 以白釉杯主图为参考独立生成 | AI 局部示意，原 430×300 裁图不再用于页面 |
| 白釉杯 | 场景 900×540 | `assets/detail/cup-breakfast.webp` | 第二轮早餐场景裁切 | 复用；场景杯盛着咖啡、杯口线条更细 |
| 托盘 | 主图 627×627 | `lm-spu-07-hero.webp` | `daily.webp` 左下格原样裁出 | AI 样图，浅木色 |
| 托盘 | 局部 1248×832 | `lm-spu-07-detail.webp` | 第五轮以 `lm-spu-07-hero.webp` 为参考独立生成 3:2 低角度近摄 | 已过目验收；仍标 `AI 样图 / 局部示意`，待补实拍核实木纹与表面处理 |
| 托盘 | 场景 1448×1086 | `../detail/tray-entryway.webp` | 以托盘主图为参考独立生成 | AI 场景示意图 |
| 台灯 | 岩灰 / 墨黑 1254×1254 | `lm-spu-06-gray.webp`、`lm-spu-06-black.webp` | 参照米白款同机位生成 | AI 配色示意，未核实实际色号 |

`daily.webp` 的生成提示词见 [daily.webp.json](../home/daily.webp.json)，属于 AI 视觉样图，
四格分别是白釉杯、帆布包、原木托盘与奶油白台灯；帆布包不属于本轮三件商品，未参与裁切。

## 四、下一步要商家确认的事

- **台灯**：三色真实色号与色卡；光源类型、功率、色温；调光方式与档位；线长、接口位置；外形尺寸。
- **白釉杯**：容量（ml）、杯口直径；釉色与杯口线条颜色；是否可洗碗机 / 微波炉；重量；杯把内径。
- **托盘**：木种、长宽高、边高、承重、表面处理（木蜡油 / 漆）、是否可水洗；
  以及**为什么一件木质托盘会有「岩灰 / 米白 / 墨黑」三种规格**——这是种子数据的批量套用，页面没有据此做配色样图。
- 正式销售前请按实物替换 AI 样图。另外还需补拍台灯开启后的桌面光斑、盛满咖啡的杯子俯视图和杯底。

## 五、不要做的事

- 不要用同一张图的多次放大、镜像、换背景补画面；不要靠插值把 627px 的方图放大成 1200px 交付。
- 不要在顾客界面写「来源」「重拍」「正式售卖」这类制作说明；它们只留在本文件与 `catalog.json`。
- 不要修改库存、价格、规格名或种子数据去迁就图片。
- 不要把本机绝对路径、凭据或生成工具日志写进 `catalog.json`（单元测试会拦）。

## 六、第六轮生成记录

使用内置 imagegen，每张独立生成并保留原始尺寸，转为 WebP 后接入。AI 配色图仅用于展示，商家实拍与上传相册优先。书桌首屏、列表默认封面与历史订单快照沿用原有逻辑。

### 白釉杯独立近摄

参考图为 `lm-spu-11-hero.webp`。

> New independent lifestyle catalog macro photograph, landscape 3:2. Use this reference as the EXACT ceramic cup design. Very close oblique view looking down 38 degrees across the empty warm ivory glossy cup. Hero is the thin continuous chestnut brown glaze line on lip in crisp focus and the graceful join of a single round right-hand handle. Show oval mouth and upper half, crop lower body. Soft north window reflection, neutral warm gray seamless background, intimate restrained natural Japanese catalog photography. No gold, no props, no lettering, no logo.

### 托盘玄关场景

参考图为 `lm-spu-07-hero.webp`。

> New 4:3 landscape lifestyle editorial photograph. Reproduce this exact honey oak shallow rectangular tray with slim rounded continuous corners, low bent edge, no handles, at home on a pale ash console by a warm off-white plaster entryway wall. From 40 degrees above. Tray fully visible, centered, occupies 65 percent of image width, keep all four corners in central square. Inside the tray a plain ring with two small unbranded silver house keys at left and a pair of folded thin brown eyeglasses right, leaving more than half of the tray empty. Late afternoon side light from left, shadow of nearby window, tactile real lived-in atmosphere, restrained Japanese homewares editorial photograph, no people, no text, no branding, no clutter.

### 台灯岩灰

参考图为 `lm-spu-06-hero.webp`。

> Edit the single reference image. Keep pixel-level framing, square format, exact scale, shape, same light grey seamless backdrop, soft left window reflection, grounding shadow, metal switch, tiny finial and all details exactly unchanged. Only replace ivory lacquer on the dome, thin stem, top cap and round pedestal with medium neutral stone gray, visibly mid-tone gray, not beige lacquer. Same sheen. One lamp, unlit. No text, no additions. This is a matched catalog colorway.

### 台灯墨黑

参考图为 `lm-spu-06-hero.webp`。

> Edit the single reference image. Keep pixel-level framing, square format, exact scale, shape, same light grey seamless backdrop, soft left window reflection, grounding shadow, metal switch, tiny finial and all details exactly unchanged. Only replace ivory lacquer on the dome, thin stem, top cap and round pedestal with deep ink black with graphite highlights lacquer. Same sheen. One lamp, unlit. No text, no additions. This is a matched catalog colorway.
