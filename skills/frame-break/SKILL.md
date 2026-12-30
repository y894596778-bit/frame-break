---
name: frame-break
license: MIT
description: "从本地人像照片制作人物出框、破框或文字在人物身后的分层封面。适合单图、三张横图竖拼和已等分的三拼底图，支持思源宋体、透明人物前景、可编辑标题 PSD 和多尺寸预览。Use for portrait pop-out covers and type behind the subject."
---

# FrameBreak · 人物出框

先看原图，辨认用户选定的主角、照片顺序、标题、输出比例和可保留的留白。三张图默认按上景、人物、下景排，单图默认横版。保留用户给出的标题与原片质感。没有标题要求时可出无字版。只改封面时不改源照片或视频工程。

## 准备

以本文件所在目录为技能根目录。用绝对路径传入用户照片和工作区内一个新输出目录。路径可能含空格。命令需要 Node.js 20+ 和 npm，PowerShell 中可用 npm.cmd。

1. 缺少依赖时，在技能根目录执行 `npm ci --ignore-scripts --no-audit --no-fund`。目录只读时，复制技能到工作区临时目录再运行。
2. 运行 `node scripts/setup.cjs --check` 检查资源。缺失时执行 `node scripts/setup.cjs`，从上游下载 MODNet 和思源宋体并验证 SHA-256。可用 `--only model` 或 `--only font`。有同尺寸的灰度蒙版或透明抠图时用 `--mask` 跳过模型。无字或自备字体时无需下载默认字体。
3. 提供了离线资源目录时用 `node scripts/setup.cjs --from "<目录>"`。网络不通时也可选 `--mirror`，从 HF Mirror 和 jsDelivr 获取相同校验值的资源。不要上传照片给在线抠图服务。

## 排版与交付

```sh
node scripts/cover.cjs --portrait "人物.jpg" --top "上景.jpg" --bottom "下景.jpg" --title "山野来信" --ratio 3:4 --width 1800 --style air --out "新目录"
node scripts/cover.cjs --portrait "人物.jpg" --title "城市漫游" --ratio 16:9 --frame line --style all --formats jpg --out "新预览目录"
```

- 已经拼好的三张等高无字照片可改用 `--sheet "三拼.png"`，取代三个照片参数。分格高度不同、有边框或已有文字时优先找原图。单图用 `--portrait`，可用 `--frame paper` 让头部跨过纸白色上沿，用 `--frame none` 只保留穿插文字。
- 选 `air` 留白、`bold` 大字或 `side` 侧排。需要备选时先 `--style all --formats jpg`，再按选定方案用相同宽度导出。默认输出 JPG、PNG、PSD。支持 3:4、4:5、9:16、16:9。更多参数见 `node scripts/cover.cjs --help`。
- 头发压入上格的目标高度用 `--lift 0.14` 微调，0 关闭。上下两景垂直裁切用 `--top-y` 和 `--bottom-y`，0 靠顶，1 靠底。浅色背景可指定 `--color "#14282d"`，纯白用 `--color "#ffffff"`。自定义字体同时传 `--font "字体.otf"` 与 `--font-ps "PostScript名称"`。
- 查看 `preview.jpg` 和 `layout.json`，检查头顶、发丝、标题遮挡、可读性和主体位置。缩小或侧排可以改善标题遮挡。出现误抠时优先用精确蒙版或其他合适原片，保留用户指定的原片时可用 `--flat` 输出平面备选并说明情况。不要把平面降级当成成功出框。
- 需要单独复用人物时加 `--cutout`，交付与人像原图等大的透明 `cutout.png`。它保留蒙版中的所有前景，适合单人原片。
- 提供预览及成品链接。说明实际采用的方案和局限。PSD 标题可编辑，原片层已经按版面裁切，人物层是对齐原片的透明像素副本，字影需随改字更新。
