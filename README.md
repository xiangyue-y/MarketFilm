# 叙帧 · 商品广告制作工作台

叙帧面向电商商家和小型营销团队，支持生成与编辑商品宣传图，制作 7、8、15 秒广告，并输出 16:9、9:16 和 1:1 的投放版本。

1. 在「准备素材」上传商品图，或通过文生图、图生图与保真换背景制作宣传图。
2. 确认受众、目标和卖点，选创意、编辑分镜，按需生成并确认各镜首帧。
3. 生成视频后，在时间轴查看原片和质检证据，对比候选，按镜头或帧区间修改。
4. 编辑口播、配乐、字幕和片尾，导出所选画幅的视频、封面、文案与可用字幕。

15 秒 H3 广告支持三智能体协作。导演定义拍法和验收条件，制作选择参考并渲染，审片根据实际画面放行或退回指定镜头。三个角色共享分镜和素材引用，分别调用工具。用户可锁定镜头、设置 0–2 次自动补拍并选择最终成片。单镜重拍会复用其他已选原片。

## 本地运行

需要 Node.js 22.12 或更新版本。

```bash
npm ci
cp .env.example .env
npm run dev
```

PowerShell 可用 `Copy-Item .env.example .env` 复制配置。开发页面默认在 [5173 端口](http://127.0.0.1:5173)，后端默认在 4188 端口。未接入模型时也可打开工作台并编辑模板分镜。部署时先运行 `npm run build`，再运行 `npm start`，通过 [4188 端口](http://127.0.0.1:4188)访问页面与 API。Linux 若缺少中文渲染字体，请安装 Noto CJK 字体。

## 接入模型

各项连接与权重路径均通过 [.env.example](.env.example) 中的字段配置。

| 功能 | 配置 |
| --- | --- |
| 视频生成 | 在 ComfyUI 安装 [MiniMax H3 工作流](https://docs.comfy.org/tutorials/video/minimax/minimax-h3)节点和 [h3-workflow.mjs](server/h3-workflow.mjs) 所列权重。设置 `WAN_COMFY_URL` 直连 ComfyUI，或通过 `WAN_SSH_HOST` 与 `WAN_REMOTE_PORT` 转发。需由工作台远程启动时，填写三个 `WAN_REMOTE_*` 目录项。 |
| 策划与视觉质检 | 设置 `PLANNER_BASE_URL`、`PLANNER_API_KEY`、`PLANNER_MODEL_ID`。服务需要支持图片输入、函数调用和结构化输出，并提供 `GET /models` 与 `POST /responses`。默认使用 `gpt-6.2-sol`，推理强度为 `high`。 |
| 图片生成与编辑 | 默认连接视频所用 ComfyUI，独立部署可设置 `IMAGE_COMFY_URL`。安装下方 FLUX.2 Klein 权重。可选 BiRefNet 支持商品保真换背景。 |
| 镜头信号诊断 | 运行 `node --env-file-if-exists=.env scripts/fetch-diagnostics-model.mjs` 安装 DINOv2，或设置 `DIAGNOSTICS_MODEL`。运动曲线可单独使用。 |

FLUX.2 Klein 权重按 ComfyUI 目录放置。文件名不同可通过 `IMAGE_*` 配置。

| 目录 | 权重 |
| --- | --- |
| `models/diffusion_models` | [FLUX.2 Klein 4B FP8](https://huggingface.co/black-forest-labs/FLUX.2-klein-4b-fp8/resolve/main/flux-2-klein-4b-fp8.safetensors) |
| `models/text_encoders` | [Qwen3 4B](https://huggingface.co/Comfy-Org/Flux-2-Klein-4B/resolve/main/split_files/text_encoders/qwen_3_4b.safetensors) |
| `models/vae` | [FLUX.2 VAE](https://huggingface.co/Comfy-Org/Flux-2-Klein-4B/resolve/main/split_files/vae/flux2-vae.safetensors) |
| `models/background_removal` | [BiRefNet](https://huggingface.co/Comfy-Org/BiRefNet/resolve/main/background_removal/birefnet.safetensors) |

历史镜头修改使用原任务记录的模型与规格。也可设置 `CREATIVE_VIDEO_MODEL=wan-i2v-a14b`，使用 [Wan A14B 工作流](server/wan14-workflow.mjs) 创建新广告。

### 可选本地配音与跟踪

Apple Silicon Mac 可安装 VoxCPM2 或 Ming-3.0，下载权重后本地推理。未配置配音模型时，仍可输出画面与字幕。

```bash
python3.12 -m venv .models/tts-venv
.models/tts-venv/bin/python -m pip install 'mlx-audio[tts]==0.6.7'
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

接入 GPT 和视频服务后，可运行 `npm run smoke` 验证计划生成与接口。安装本地配音模型后，可运行 `npm run test:narration` 验证旁白和字幕封装。实验入口位于「更多 → 实验对照」，可比较同分镜制作流程。动作可见性的同预算实验见[实验复现](docs/action-budget.md)。

素材、任务记录与生成文件保存在本地 `storage/`，可设置 `AD_STUDIO_STORAGE` 指向其他目录。`.env`、模型权重、依赖、构建产物和工作数据均由 Git 忽略。内置配乐出处见[曲目说明](public/soundtracks/SOURCES.md)。
