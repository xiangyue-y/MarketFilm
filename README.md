# 叙帧 · 商品广告制作工作台

叙帧面向电商商家和小型营销团队，支持生成与编辑商品宣传图，并制作 7、8、15 秒广告。默认时长为 15 秒，画幅为 16:9。成片支持 16:9（1024×576）、9:16（576×1024）和 1:1（768×768）。

1. 在「准备素材」上传商品图，或通过文生图、图生图与保真换背景制作宣传图。
2. 在「填写需求」确认受众、目标和卖点，再生成创意或直接生成分镜。15 秒制作支持上传 5–20 秒参考广告，提取镜头节奏与构图。
3. 在「确认分镜」编辑画面指令与口播，按需为各镜生成并采用首帧。
4. 生成后在成片页回看原片、定位质检证据并比较候选。可整镜重拍，也可在同一动态镜头中标注最多 3 秒的区间进行片段修改。
5. 在「成片包装」调整字幕、配乐与片尾，口播可独立重配音。单品发布包包含选定视频、封面、发布文案及可用的 SRT、VTT 字幕。

15 秒 H3 广告支持三智能体协作。导演定义拍法和验收条件，制作选择参考并渲染，审片根据实际画面放行或退回指定镜头。三个角色共享分镜和素材引用，分别调用工具。用户可从商品需求直接委托，或确认分镜后启动，设置 0–2 次自动补拍并选择最终成片。已锁定镜头受保护，单镜重拍会复用其他已选原片。

「更多 → 批量制作」支持提交 2–8 件商品，统一选择 7 或 15 秒及画幅，按所选画幅下载已完成的视频与可用字幕。

## 本地运行

需要 Node.js 22.12 或更新版本。

```bash
npm ci
cp .env.example .env
npm run dev
```

PowerShell 可用 `Copy-Item .env.example .env` 复制配置。开发页面默认在 [5173 端口](http://127.0.0.1:5173)，后端默认在 4188 端口，可通过 `API_PORT` 修改。首次打开可上传样图，在「填写需求」点击「使用模板分镜」。未接入 GPT 时，自填广告目标需要清空或恢复系统预设，才能采用模板。

部署时运行 `npm run build` 和 `npm start`，通过 [4188 端口](http://127.0.0.1:4188)访问页面与 API。工作台默认监听本机。Linux 若缺少中文渲染字体，请安装 Noto CJK 字体。

## 接入模型

各项连接与权重路径均通过 [.env.example](.env.example) 中的字段配置。

| 功能 | 配置 |
| --- | --- |
| 视频生成 | 在 ComfyUI 安装 [MiniMax H3 工作流](https://docs.comfy.org/tutorials/video/minimax/minimax-h3)节点和 [h3-workflow.mjs](server/h3-workflow.mjs) 所列权重。用 `WAN_COMFY_URL` 直连。SSH 转发时留空该项，设置 `WAN_SSH_HOST` 与 `WAN_REMOTE_PORT`，并确保 SSH 可免交互连接。需要自动启动远程 Linux/NVIDIA 服务时，填写模板中的三个远端绝对路径。 |
| 策划与视觉质检 | 设置 `PLANNER_BASE_URL`、`PLANNER_API_KEY`、`PLANNER_MODEL_ID`。服务需要支持图片输入、函数调用和结构化输出，并提供 `GET /models` 与 `POST /responses`。`PLANNER_BASE_URL` 填写这两个路径之前的服务基址，模型 ID 需由该服务提供。项目默认配置为 `gpt-6.2-sol`，推理强度为 `high`。 |
| 图片生成与编辑 | 文生图和图生图使用 FLUX.2 Klein，商品保真换背景另需 BiRefNet。默认连接视频所用 ComfyUI，独立部署可设置 `IMAGE_COMFY_URL`。权重与目录见下方。 |
| 镜头信号诊断 | 运行 `node --env-file-if-exists=.env scripts/fetch-diagnostics-model.mjs` 安装 DINOv2，或设置 `DIAGNOSTICS_MODEL`。商品相似度还需要 GPT 在参考图和原片中定位商品，运动曲线可单独计算。 |

图像权重按表中的 ComfyUI 目录放置。文件名不同可通过 `IMAGE_*` 配置。

| 目录 | 权重 |
| --- | --- |
| `models/diffusion_models` | [FLUX.2 Klein 4B FP8](https://huggingface.co/black-forest-labs/FLUX.2-klein-4b-fp8/resolve/main/flux-2-klein-4b-fp8.safetensors) |
| `models/text_encoders` | [Qwen3 4B](https://huggingface.co/Comfy-Org/Flux-2-Klein-4B/resolve/main/split_files/text_encoders/qwen_3_4b.safetensors) |
| `models/vae` | [FLUX.2 VAE](https://huggingface.co/Comfy-Org/Flux-2-Klein-4B/resolve/main/split_files/vae/flux2-vae.safetensors) |
| `models/background_removal` | [BiRefNet](https://huggingface.co/Comfy-Org/BiRefNet/resolve/main/background_removal/birefnet.safetensors) |

仓库内置 H3 的四步生成工作流，分开处理商品外观参考与首尾帧引导。原片尺寸由模型配置决定，最终交付规格在合成阶段生成。可用 `CREATIVE_VIDEO_MODEL=wan-i2v-a14b` 切换到 [Wan A14B](server/wan14-workflow.mjs)。历史镜头重拍沿用原任务的模型与规格。

### 可选本地配音与跟踪

Apple Silicon Mac 可安装 VoxCPM2 或 Ming-3.0，下载权重后本地推理。默认优先使用 VoxCPM2，其次为 Ming-3.0。缺少可用音色时可关闭口播，独立字幕以成片实际包含的字幕为准。按所需音色选择下方的权重下载命令。

```bash
python3.12 -m venv .models/tts-venv
.models/tts-venv/bin/python -m pip install 'mlx-audio[tts]==0.6.7' huggingface_hub
.models/tts-venv/bin/hf download mlx-community/VoxCPM2-8bit --local-dir .models/voxcpm2-evaluation
.models/tts-venv/bin/hf download mlx-community/Ming-3.0-tts-0.5B-bf16 --local-dir .models/ming-tts-evaluation
```

使用自定义位置时设置 `TTS_PYTHON` 和对应模型路径。已有 Qwen3-TTS 可通过 `TTS_MODEL_PATH` 接入，安装脚本为 `scripts/setup-tts.sh`。

商品轨迹可使用 OpenCV。用 `uv venv --python 3.10 .models/shot-tracker-venv` 创建环境，再运行 `uv pip install --python .models/shot-tracker-venv/bin/python numpy opencv-python-headless`，或者设置 `SHOT_TRACKER_PYTHON` 指定已有环境。使用 SAM 2 或 CoTracker3 时，还需在同一环境安装对应包并配置权重路径。

## 代码与验证

- `src/` 包含素材、分镜、生成、质检和交付界面。
- `server/` 提供任务调度、工作流、智能体工具、诊断和媒体合成。
- `protocol/` 定义前后端共用的数据结构与业务约束。
- `scripts/` 包含模型安装、离线测试和对照实验脚本。

```bash
npm run build
node --test $(find scripts -name 'test-*.mjs' ! -name 'test-narration.mjs')
```

上面的测试命令适用于 Bash 或 Zsh。接入 GPT 和视频服务后，在后端运行期间执行 `npm run smoke`，验证 7、8、15 秒分镜和请求校验。安装本地配音模型后，可运行 `npm run test:narration` 验证旁白和字幕封装。实验入口位于「更多 → 实验对照」，可比较同分镜制作流程。动作可见性的同预算实验见[实验复现](docs/action-budget.md)。

素材、任务记录与生成文件保存在本地 `storage/`，可设置 `AD_STUDIO_STORAGE` 指向其他目录。`.env`、模型权重、依赖、构建产物和工作数据均由 Git 忽略。内置配乐出处见[曲目说明](public/soundtracks/SOURCES.md)。
