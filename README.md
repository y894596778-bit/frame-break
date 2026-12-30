# FrameBreak · 人物出框

[下载最新版](https://github.com/y894596778-bit/frame-break/releases/latest) · [安装方法](#在-codex-中使用) · [命令行示例](#在仓库里直接运行) · [MIT](LICENSE)

A local Codex skill for portrait cutouts, layered triptychs and editable PSD covers. Runs on CPU.

用一张人像或三张照片，把人物放到标题前面。头发可以越过分格线，背景照片保持连续。适合旅行封面、户外笔记和横版视频封面。

| 原始三拼 | 自动出框与排版 |
|:---:|:---:|
| ![山景、人像和湖面的等高三拼](examples/alpine.png) | ![山野来信，人物压住上景，标题在人物身后](examples/cover.jpg) |

示例底图为 AI 生成的虚构人物与景色。右图由本项目从左图渲染，使用 `bold` 和思源宋体。代码直接对照片取样、裁切、分层，不生成新五官。点击上图可以看发丝和字形交界。

## 在 Codex 中使用

需要 [Node.js](https://nodejs.org/) 20 或更高版本及 npm。下载 [FrameBreak v0.1.0 压缩包](https://github.com/y894596778-bit/frame-break/releases/download/v0.1.0/FrameBreak-v0.1.0.zip)，解压后在包含 `install.cjs` 的文件夹打开终端。

```sh
node install.cjs
```

看到 `Installed` 和安装路径后，重启 Codex。在新对话中输入 `$frame-break` 即可调用。

安装器从锁文件安装依赖，下载并校验模型和字体，再写入 `$CODEX_HOME/skills/frame-break`，未设置时使用用户目录下的 `.codex/skills/frame-break`。遇到同名目录时会退出并保留已有安装。`node install.cjs --dir "./out/skills"` 仅用于独立试装，供 Codex 直接调用时请使用默认路径。

上游资源连接不畅时可以运行 `node install.cjs --mirror`。该选项只将模型和字体切换到 HF Mirror 和 jsDelivr，校验标准保持一致。已具备两个资源文件时，可用 `node install.cjs --from "./verified-files"` 导入，npm 仍需能获取对应平台的依赖。

附上照片，输入类似这样的请求。

> 用 $frame-break 把这三张照片做成 3:4 封面。雪山在上、人物居中、湖面在下。让头发压住上面一格，把白色思源宋体“山野来信”放在人物背后。先看三种构图，选好后给我可编辑 PSD。

如果素材来自视频，请先提供视频文件或已导出的原帧。可以请 Codex 用本地视频工具先选帧，再调用本技能处理图片。

> 请从这段视频截取大景、人物近景和氛围空镜各一张，保留原片色调。用 $frame-break 做 3:4 竖版三拼，人物头顶稍微压住上格，标题放在人物背后。先给我三版预览，保留原剪辑。

## 在仓库里直接运行

在项目根目录运行以下命令即可试做示例，无需安装到 Codex。Windows PowerShell 如限制运行 npm 脚本，请将 npm 换成 npm.cmd。

```sh
cd skills/frame-break
npm ci --ignore-scripts --no-audit --no-fund
node scripts/setup.cjs
node scripts/cover.cjs --sheet ../../examples/alpine.png --title "山野来信" --style bold --width 1080 --out ../../out/demo
```

输出目录须为新目录。每次运行都会生成 `preview.jpg` 和 `layout.json`，记录版式、轮廓位置、出框高度、字形遮挡比例和需复核的情况。

### 三张原片

```sh
node scripts/cover.cjs --top sky.jpg --portrait hiker.jpg --bottom lake.jpg --title "湖畔漫步" --ratio 3:4 --width 1800 --style all --formats jpg --out ../../out/choices
```

三版依次为留白、大字、侧排。选定后改用 `--style air`、`--style bold` 或 `--style side`，去掉 `--formats jpg` 并给出新目录，默认导出 JPG、PNG 和分层 PSD。

### 单张原片

```sh
node scripts/cover.cjs --portrait hiker.jpg --title "山间有风" --ratio 16:9 --width 1920 --frame line --cutout --out ../../out/landscape
```

| 参数 | 作用 |
|---|---|
| `--portrait` | 本地 JPG、PNG、WebP 人像，建议用有完整头顶、光线清楚的单人原片 |
| `--top` 和 `--bottom` | 同时提供时启用三拼。上下景按画面中心裁切 |
| `--sheet` | 已有的等高、无边框、无字三拼底图，人物在中间格。非等分图片请用三张原片 |
| `--ratio` 和 `--width` | 支持 3:4、4:5、9:16、16:9，宽度 540–2560，总像素上限 850 万 |
| `--lift` | 三拼的目标出框高度占中间格高度的比例，0 至 0.35，默认 0.14。单图会根据头部大小调整画框 |
| `--frame` | 单图用 `line` 细线框、`paper` 纸白上沿或 `none` 仅让文字与人物穿插 |
| `--top-y` 和 `--bottom-y` | 上下景裁切的纵向偏好，0 对齐顶部，1 对齐底部 |
| `--title` 和 `--color` | 省略标题可出无字版。默认自动选字色，指定颜色请用引号包裹，如 `"#ffffff"` |
| `--font` 和 `--font-ps` | 自备 OTF/TTF 文件与该字体的 PostScript 名称，两者同时指定 |
| `--mask` | 人像原片等大的灰度蒙版，白色保留，黑色透明。传入带透明度的 PNG 时使用 alpha 通道，跳过模型 |
| `--cutout` | 额外导出原始人像尺寸的透明人物 PNG，可用于后续封面 |
| `--flat` | 不运行模型，禁用跨框，保留平面排版 |
| `--formats` | 例如 `jpg`、`png,psd`。大尺寸多方案建议先导出 JPG |

## 如何判断结果

模型估算人物透明度，再从连通轮廓推测头顶和宽度。版面根据照片宽高、上部轮廓和实际字形覆盖量调整。它不会识别人名，也没有人脸关键点检测器。举高手臂、多人重叠、远处背影、强逆光或头发与背景颜色相近时，自动分离可能出错。遇到头顶已截断、蒙版不明确或多个较大轮廓时，会停用出框并写入提示。请查看预览，必要时传入修正蒙版。

PSD 保留裁切后的各张照片、人物透明像素层、可编辑的标题文字和独立像素投影。改字时需同时更新或隐藏旧投影。在 Photoshop 中重新编辑默认标题需安装对应的思源宋体 CN SemiBold。字体只在渲染进程中注册，安装脚本不更改系统字体。

## 本地处理与验证

渲染脚本只读取本地文件。模型推理使用单线程 WebAssembly 和 CPU，无需显卡或付费 API。模型与字体约 37.7 MB，另需 npm 依赖。可设置 `FRAME_BREAK_CACHE` 更改直接运行脚本时的资源目录。安装器默认将资源放在已安装技能的 `.resources` 里。离线资源文件应命名为 `modnet.onnx`、`SourceHanSerifCN-SemiBold.otf`。

在 `skills/frame-break` 目录执行下面两条命令。

```sh
node scripts/setup.cjs --check
npm test
```

测试覆盖输入限制、灰度和透明蒙版、异常轮廓、四种比例、单图边框、中文路径、透明抠图、PSD 回读以及示例图实际推理。最后一项需要仓库内的示例文件。[跨平台工作流](.github/workflows/cover-test.yml) 在 Windows、macOS 和 Ubuntu 上分别运行 Node.js 20 和 24，包含从空目录安装和示例渲染。[查看各平台的测试记录](https://github.com/y894596778-bit/frame-break/actions/workflows/cover-test.yml)。

## 许可和依赖

FrameBreak 源码和文档采用 [MIT 许可证](LICENSE)。使用、修改和商用时请遵循许可条款，在分发代码副本或实质部分时保留版权及许可声明。该许可仅覆盖本项目授出的权利。第三方资源按各自的许可使用，使用者的输入照片不随代码授权。

- 模型采用 [MODNet](https://github.com/ZHKKKe/MODNet) 的 [Xenova ONNX 版本](https://huggingface.co/Xenova/modnet/blob/main/onnx/model.onnx)，上游标注 Apache-2.0。预处理参考[模型配置](https://huggingface.co/Xenova/modnet/blob/main/preprocessor_config.json)。
- 默认字体来自 [Adobe 思源宋体](https://github.com/adobe-fonts/source-han-serif)，详见[字体许可](https://github.com/adobe-fonts/source-han-serif/blob/release/LICENSE.txt)。
- 渲染使用 @napi-rs/canvas、ag-psd、onnxruntime-web 和 pngjs。依赖版本与来源在 [package-lock.json](skills/frame-break/package-lock.json)。
- 源码包不包含模型、字体、npm 依赖或私人照片。示例图由 AI 生成，仅作功能演示。
