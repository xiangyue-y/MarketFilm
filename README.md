# 叙帧 · 品牌短片制作工作台

输入商品资料和参考图，输出可编辑分镜、带旁白和字幕的 7/8/15 秒短片。工作台展示逐镜生成、抽样质检、问题证据与返工轮次。对照实验在同一分镜下比较画面质检与返工对成片质量和耗时的影响。

```mermaid
flowchart LR
  A[商品资料与复用素材] --> P[GPT 创意策划]
  P --> S[Storyboard: 画面文案 / 镜头指令 / 口播]
  S --> W[MiniMax H3 Ref2VA 逐镜生成]
  S --> T[Mac 本地 Qwen3-TTS 与字幕]
  W -->|单向基线| F[FFmpeg 按所选画幅合成]
  W -->|质检闭环| Q[GPT 抽帧检查及结尾核对]
  Q -->|未通过，最多一次| R[按证据改写对应镜头指令]
  R --> W
  Q --> C[比较可定位证据，选用镜头]
  C -->|保留需要人工复核的标记| F
  T --> F
  F --> E[9:16 / 1:1 / 16:9 导出]
  F --> B[在线或离线匿名 A/B 盲评]
  B --> D[导入评分并对照耗时与成本]
```

- 日常制作依次填写需求、选择创意、确认分镜和查看成片，也可以直接生成分镜。在第一步可以用中文写整条片的广告目标，例如“固定机位拍一只手提起随行杯，杯子始终完整入镜”。GPT 将目标转成分镜指令，完整画面指令生成失败时会提示重试。运行记录独立打开，批量与实验在「更多」菜单。
- 成片页可进入「修改某个镜头」，用中文写修改意见。GPT 改写对应镜头的指令，视频模型重新生成这一镜，再用原有其他镜头、配音和字幕合成新版本。完成后可在「对比修改前后」检查两个原片，或打开原版成片。人工修改版不计入课程 A/B 实验。
- 新广告和批量制作默认使用 MiniMax H3 Ref2VA。15 秒版使用三个动态镜头呈现开场、转折和结果。最后两秒在结果镜叠加行动引导。分镜包含机位、画幅构图和现场声指令。
- 在「填写需求」选 8 秒版，分别确认使用场景和结果或细节两个动态镜头。成片前四秒呈现使用场景，第二镜承接动作结果或展示新的商品细节，最后两秒在第二镜上叠加行动引导。合成保留原片的开始和结束状态。
- 使用 H3 时，分镜包含情绪转折、现场声和第二镜的机位选择。延续机位时，H3 同时参考商品和上一镜画面。切换机位时，上一镜画面供 GPT 质检对照，H3 按新构图拍摄。合成会将 H3 现场声与中文旁白分别处理后混音。
- 7、8、15 秒均可生成三个创意。选择一案后，可在画面上编辑标题，在侧栏编辑画面指令和口播。标题按镜头用途排版，合成时随镜头淡入。
- 创意盲评随机安排 A/B 顺序。评阅人看每条的前两秒先回答是否愿意继续，随后看全片并自由复述卖点。两条均完成后才显示确认卖点。实验页支持判读复述并导出续看人数、准确复述人数和返工耗时。
- 策划和质检使用 GPT-6.2 Sol，默认高推理。分镜通过协议校验后可编辑。画面指令无效时先尝试重写，再按镜头回退到模板。质检先看五张抽帧，再单独把结尾抽帧与商品图对照，检查主体是否出画、被遮挡或变形。没有对应证据的低分标为「待核」，不能单独触发返工；结尾状态变差、已证实的指标退步或两轮证据不可比时保留首轮。生成过程可查看两轮原片、指令、取舍原因，点击证据可查看抽帧，也可以在当前页面播放原片。
- 遇到横图等非同画幅素材，先等比缩放并补边防止裁掉商品；在「成片 → 查看生成详情 → 素材与工作流 → 查看 Wan 实际参考帧」并排检查原图和模型输入。
- 旁白和画面文字独立可编辑，支持逐镜试听。普通话配音由本机 Qwen3-TTS 1.7B（MLX、8 bit）生成，FFmpeg 合成 AAC、MP4 可选字幕轨和 VTT。超长口播保留字幕并提示。在「成片 → 编辑配音」可改口播、选音色并生成新配音版，直接复制原视频轨，保留原版及实验样本。
- 新成片会检查 Wan 动态镜头中的纯色补边。仅当输入有记录的补边、并且抽低分辨率后逐帧确认边缘始终近似纯色时，才去掉大部分补边并用柔化背景补回画幅；不能确认就保留原画面。已有的带补边成片可在「其他画幅与版本」切换「原版／柔化补边」，不覆写原版和盲评样本。
- 新广告默认 15 秒、16:9（横屏），也可在填写需求时选择 9:16（竖屏）或 1:1（方形）。在成片页的「其他画幅与版本」可将已有镜头、音轨和字幕重新排版，导出另一种画幅。
- 在「批量制作」一次提交 2–8 件商品，每件单独分镜、单独进度，GPU 串行处理。图片存入本地素材库，重复图片按内容去重，可在创作或下一批次再次选择。批次记录可按画幅将已完成的 MP4 和现有 VTT 字幕一键下载成 ZIP；已重配音的商品使用最新版本，待复核成片会明确标记。
- 确认分镜后，从「更多 → 实验对照 → 创建对照实验」比较直接生成和自动质检。两项任务共享分镜与随机种子，运行顺序随机。选择了 8 秒创意、H3 就绪且两镜共用一张参考图时，也能比较直接分镜与先选创意。实验页可创建盲评链接或离线包。作者界面可比较质量评分、调用次数、耗时和按输入单价估计的 GPU 成本。闭环实际采用了返工镜头时，可用留存的首轮镜头和相同音轨重合成同源对照。

[结课报告与演示顺序](COURSE_REPORT.md) · [详细实验记录](EXPERIMENTS.md)

已有课程实验使用当时的 Qwen3-VL。新任务的质检记录显示实际使用的 GPT 型号。

## 代码结构

- `src/App.jsx` 管理制作步骤和任务状态；`JourneyPages.jsx` 放成片和编辑页面，`ProcessWorkspace.jsx` 放生成详情与质检证据，`JobHistory.jsx` 放运行记录。
- `server/index.mjs` 管理 API、任务队列和媒体合成；`server/storyboard.mjs` 管理分镜策划与校验；`server/experiments.mjs` 管理实验对照与盲评。
- `protocol/` 是前后端共用的协议与示例数据；`scripts/` 是安装和验收脚本。`storage/` 保存本机素材、任务和评测产物，`.models/` 保存本机模型与环境。

## 从源码运行

安装 Node.js 22.12+，在本目录执行：

```bash
npm ci
cp .env.example .env
npm run dev
```

Windows PowerShell 用 `Copy-Item .env.example .env`。打开 `http://127.0.0.1:5173`。没装模型也能开工作台，用默认表单查看和编辑模板分镜；自定义创意、生成和质检需要相应模型。也可用 `npm run build` 后执行 `npm start`，通过 `http://127.0.0.1:4188` 同时访问页面和 API。端口可用 `.env` 的 `API_PORT` 改，Vite 代理自动使用相同值。

### 接入模型

| 功能 | 部署位置 | `.env` 配置 |
| --- | --- | --- |
| MiniMax H3 Ref2VA | 任意可达的 ComfyUI，默认本机 `8188` | `WAN_COMFY_URL=http://127.0.0.1:8188`。默认 `CREATIVE_VIDEO_MODEL=h3-ref2va`，使用商品外观参考。 |
| ComfyUI 经 SSH | 仅在远程服务器内网或回环口监听的 ComfyUI | 留空 `WAN_COMFY_URL`，设置 `WAN_SSH_HOST`（自己的 SSH 主机别名）和 `WAN_REMOTE_PORT`。先确认终端可以免交互连接；端口默认 `8188`。 |
| GPT 策划、质检和镜头修改 | 支持 Responses 的 GPT 接口 | 在本机 `.env` 设置 `PLANNER_API_KEY`。自定义服务通过 `PLANNER_BASE_URL` 指定，`PLANNER_MODEL_ID` 和 `PLANNER_REASONING_EFFORT` 默认为 `gpt-6.2-sol` 和 `high`。 |
| 中文旁白 | Apple Silicon Mac，可选 | 可离线运行 Ming-3.0、VoxCPM2 或 Qwen3-TTS。安装后重启工作台，在「重配音」里选择音色并逐句试听。未安装配音模型时仍可输出视频与字幕。 |

- **默认工作流**：按 [ComfyUI H3 工作流](https://docs.comfy.org/tutorials/video/minimax/minimax-h3) 准备 Ref2VA 节点和 `server/h3-workflow.mjs` 所列权重。本项目使用 Pruned FP8、4 步 LoRA 和 FP16 视频 VAE。
- **可选工作流**：显式设置 `CREATIVE_VIDEO_MODEL=wan-i2v-a14b` 可用 Wan 14B 从参考首帧起拍，权重见 `server/wan14-workflow.mjs`。修改历史 5B 成片的单个镜头时，使用原版模型和生成参数。
- **远程部署**：可先在 GPU 机上自行启动 ComfyUI，再用直接地址或 SSH 接入。若希望工作台也负责启动，按模板同时配置三个 `WAN_REMOTE_*` 目录项；这一模式使用 Linux/NVIDIA。若用反向代理，请转发 ComfyUI 的 HTTP 与 WebSocket。工作台默认只监听本机。
- GPT 服务须在同一基址下提供 `GET models` 与 `POST responses`，并支持图片输入、严格 JSON Schema 和推理等级。接口会接收生成或质检所需的商品资料、镜头指令、参考图和抽帧。未配置接口时仍可编辑模板分镜并运行单向基线。[Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create)
- **中文画面**：Linux 若缺字，请在运行工作台的机器安装 Noto CJK 字体（例如 Debian/Ubuntu 的 `fonts-noto-cjk`）。

### 原片诊断时间轴

在「成片 → 查看画面质检」选择镜头，点「分析这轮原片」。时间轴以镜头原片为准，约每 0.5 秒显示商品外观相似度、画面运动幅度和可定位的 GPT 问题。点采样区或问题编号可在当前页定位原片。担心动作不清楚或商品外观变化时，可回看同类线索重合点，再为成片采用的镜头带入意见重拍。

商品相似度由 GPT 定位与 DINOv2 特征余弦共同计算。可从下方地址安装固定版本的 ONNX 权重，或用 `DIAGNOSTICS_MODEL` 指定其路径。缺少权重或 GPT 定位不可用时，运动曲线及已有质检问题仍可查看。Linux x64 安装依赖时可用 `ONNXRUNTIME_NODE_INSTALL=skip npm ci` 跳过可选的 CUDA 推理组件。

```bash
mkdir -p .models/dinov2-small
curl -fL 'https://huggingface.co/onnx-community/dinov2-small-ONNX/resolve/08c606e3123472a388efa59181b677d428f69bbd/onnx/model_quantized.onnx' \
  -o .models/dinov2-small/model.onnx
printf '%s\n' '7cfc69bd1874d20b9dbecdab057f21aeac7b90c2f560bd0fb66af86c78024f62  .models/dinov2-small/model.onnx' | shasum -a 256 -c
node --env-file-if-exists=.env scripts/test-visual-diagnostics.mjs
```

运动幅度用 8 fps 的相邻帧像素差计算，计入运镜和背景变化。两条曲线的提示线用于人工复核，阈值为相似度 0.45 和运动 1%，未做跨品类校准。[DINOv2 模型卡](https://github.com/facebookresearch/dinov2/blob/main/MODEL_CARD.md)

### 文生图与图生图

在「广告制作 → 准备素材」选择文生图、图生图或上传。支持生成一至两张候选。改图可保留原画幅、指定新画幅或框选局部，既可只改框内，也可保留框内商品、修改周围。候选和修改指令保存在素材库，可以回看原图或基于候选继续编辑。点「用这张图做广告」后，这一版进入需求和分镜。真实商品可以从实拍图进入「换背景，保留商品」，由 BiRefNet 提取轮廓，在原位置合成商品与生成的背景。

在使用的 ComfyUI 中按下表放置权重。工作台默认沿用视频的连接，如需独立图像服务可设置 `IMAGE_COMFY_URL`。权重文件名可在 `.env` 中设置，见 [配置示例](.env.example)。

| ComfyUI 目录 | 下载 |
| --- | --- |
| `models/diffusion_models` | [FLUX.2 Klein 4B FP8](https://huggingface.co/black-forest-labs/FLUX.2-klein-4b-fp8/resolve/main/flux-2-klein-4b-fp8.safetensors) |
| `models/text_encoders` | [qwen_3_4b.safetensors](https://huggingface.co/Comfy-Org/Flux-2-Klein-4B/resolve/main/split_files/text_encoders/qwen_3_4b.safetensors) |
| `models/vae` | [flux2-vae.safetensors](https://huggingface.co/Comfy-Org/Flux-2-Klein-4B/resolve/main/split_files/vae/flux2-vae.safetensors) |
| `models/background_removal` | [BiRefNet](https://huggingface.co/Comfy-Org/BiRefNet/resolve/main/background_removal/birefnet.safetensors)，用于自动保护商品 |

### 本地中文配音

在 Apple Silicon Mac 上使用 Python 3.12。可单独安装需要的模型，下载完成后离线推理。

```bash
python3.12 -m venv .models/tts-venv
.models/tts-venv/bin/python -m pip install 'mlx-audio[tts]==0.6.7'
.models/tts-venv/bin/hf download mlx-community/Ming-3.0-tts-0.5B-bf16 --local-dir .models/ming-tts-evaluation
.models/tts-venv/bin/hf download mlx-community/VoxCPM2-8bit --local-dir .models/voxcpm2-evaluation
```

默认优先使用已安装的 Ming-3.0，其次选 VoxCPM2。安装旧版 Qwen3-TTS 可运行 `sh scripts/setup-tts.sh`（下载约 3.1 GB，`TTS_BOOTSTRAP_PYTHON` 可指定 Python）。如已有配音环境，可在 `.env` 用 `TTS_PYTHON` 指定解释器，用 `TTS_MING_MODEL_PATH`、`TTS_VOX_MODEL_PATH` 或 `TTS_MODEL_PATH` 指定对应模型目录。也可用 `TTS_VOICE` 设置默认音色。

提交到 GitHub 时，本目录是仓库根目录。`.gitignore` 排除 `.env`、模型、依赖、构建目录和整份 `storage/`。`storage/` 中的成片、素材、运行记录和盲评文件保留在生成它们的电脑；克隆后会创建空历史。结课报告保留原实验数据与本地产物索引，Git 仓库不分发样片。需要查看完整功能可自行生成，或由项目作者另行分享指定成片或离线盲评包。

同学在自己的电脑上评分时，先选择对照组，点「下载离线盲评包」，为每位评阅人单独下载一份。评阅人用浏览器打开 HTML，完成后下载 JSON；你在同一工作台点「导入评分文件」即可一次录入多份。离线包已包含视频和参考图，不依赖本机在线。有多组时可展开「合并多组离线盲评」选择同类的 2–4 组，评阅人逐组评价、只回传一个 JSON；工作台仍按实际对照组分别计票。点击「导出 Markdown 报告」可下载最新快照；独立运行的耗时与成本、同源画质的实收票数分开列出。在线链接默认只在运行工作台的电脑可访问。

```bash
npm run build
npm run smoke
npm run test:narration
node scripts/verify-delivery.mjs http://127.0.0.1:4188 <已完成的15秒且带声字轨的任务ID>
node scripts/verify-shot-revision.mjs http://127.0.0.1:4188 <已完成且带声字轨的单镜修改版任务ID>
node scripts/verify-matte-delivery.mjs http://127.0.0.1:4188 <带补边和音字轨的历史任务ID>
node scripts/verify-batch-delivery.mjs http://127.0.0.1:4188 <已完成且有旁白的15秒闭环批次ID> <存有三个画幅ZIP的目录>
node scripts/verify-experiment.mjs http://127.0.0.1:4188 <15秒对照的基线ID> <闭环ID>
```

`smoke` 验证在线状态、7/8/15 秒分镜、请求边界和事件流，不生成视频。`verify-delivery` 检查单条成片多画幅与音轨、字幕复用；`verify-batch-delivery` 核验整批三个 ZIP 与逐镜记录；`verify-experiment` 检查冻结输入、两轮取舍、实际片长、画面帧与音轨是否一致。[实测与评测说明](EXPERIMENTS.md)记录样片、耗时及尚未取得的证据。
