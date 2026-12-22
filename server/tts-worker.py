"""Resident, offline MLX worker. stdin/stdout are a private JSON-lines pipe."""
import contextlib
import hashlib
import json
import sys

protocol = sys.stdout


def send(value):
    print(json.dumps(value, ensure_ascii=False), file=protocol, flush=True)


def prepared_audio(samples, lead=9, tail=13):
    if not samples:
        raise RuntimeError("No speech generated")
    audio = np.concatenate([np.asarray(part.audio, dtype=np.float32).reshape(-1) for part in samples])
    if not np.isfinite(audio).all() or len(audio) < 1500 or np.max(np.abs(audio)) < 0.005:
        raise RuntimeError("Empty or invalid speech")
    rate = samples[0].sample_rate
    hop = rate // 100
    windows = audio[:len(audio) // hop * hop].reshape(-1, hop)
    voiced = np.flatnonzero(np.sqrt(np.mean(windows ** 2, axis=1)) > 0.006)
    if voiced.size:
        audio = audio[max(0, (voiced[0] - lead) * hop):min(len(audio), (voiced[-1] + tail) * hop)]
    audio *= min(4.0, 0.8 / float(np.max(np.abs(audio))))
    return audio, rate


ROLE = "大陆标准普通话。女声，像同龄朋友在身边轻声说话，有自然起伏，声音温暖、克制。"
REFERENCE_TEXT = "赶车那天，我站在路边喝了口水。风刚好吹过来，整个人一下子松了口气。"
DIRECTIONS = {
    "opening": "开头几字稍快，遇到停顿时轻轻顿一下，再放软语气说完后半句。",
    "middle": "像松了一口气，语调放松，轻缓下落，句子读得连贯。",
    "closing": "带一点自然的笑意，清楚念出品牌名，后半句轻快连读，收尾干净。",
}


# Each commercial voice gets a single synthetic casting take, reused across shots.
CAST = {
    "campaign": ("标准普通话，年轻女广告配音员，音色明亮通透，声音饱满有弹性，微笑着说，有感染力，录音棚干声。", 923,
                 "想出发，就现在。带上好心情，去迎接每一个崭新的早晨。"),
    "cinema": ("标准普通话，成熟男性商业广告旁白，中低音，磁性醇厚，吐字清晰有力度，从容自信，录音棚干声。", 2753,
               "每一次出发，都有自己的方向。向前一步，去发现更大的世界。"),
}
AD_DELIVERY = {
    "opening": "第一拍有吸引力，重读关键词，语气微扬。",
    "middle": "前半句轻快，转折后放慢，强调最后一个意群。",
    "closing": "品牌名逐字清楚，短暂停顿，最后一句坚定落下，干净收音。",
}
cast_audio = {}


def commercial_take(speaker, text, delivery, compact, seed):
    role, cast_seed, sample = CAST[speaker]
    if speaker not in cast_audio:
        mx.random.seed(cast_seed)
        parts = list(model.generate(sample, instruct=role, max_tokens=150))
        cast_audio[speaker], _ = prepared_audio(parts)
    direction = AD_DELIVERY.get(delivery, AD_DELIVERY["middle"])
    if compact:
        direction += "缩短停顿，语速利落。"
    mx.random.seed(seed)
    return list(model.generate(text, instruct=role + direction, ref_audio=cast_audio[speaker],
                               max_tokens=max(120, 4 * len(text) + 10)))


def directed_speech(text, direction, reference=None):
    options = {}
    if engine == "ming":
        options = {"use_zero_spk_emb": True, "lang_code": "zh"}
        if reference is not None:
            options["ref_text"] = REFERENCE_TEXT
    return list(model.generate(text, instruct=ROLE + direction, ref_audio=reference,
                               max_tokens=max(120, 4 * len(text) + 10), **options))


with contextlib.redirect_stdout(sys.stderr):
    import mlx.core as mx
    import numpy as np
    import soundfile as sf
    from mlx_audio.tts.utils import load_model

    engine = sys.argv[2] if len(sys.argv) > 2 else "qwen"
    model = load_model(sys.argv[1])
    mx.eval(model.parameters())
    reference = None
    if engine == "ming":
        mx.random.seed(7913)
        audio, rate = prepared_audio(directed_speech(
            REFERENCE_TEXT, "像在和朋友讲一件刚发生的事，带真实停顿。"
        ), lead=7, tail=10)
        reference = mx.array(audio)

send({"ready": True})
for line in sys.stdin:
    request = {}
    try:
        request = json.loads(line)
        text, speaker, style = (request[key] for key in ("text", "voice", "style"))
        seed = int.from_bytes(hashlib.sha256(f"{speaker}\0{style}\0{text}".encode()).digest()[:4])
        with contextlib.redirect_stdout(sys.stderr):
            mx.random.seed(seed)
            if engine == "vox" and speaker in CAST:
                samples = commercial_take(speaker, text, request.get("delivery"), request.get("compact"), seed)
                audio, rate = prepared_audio(samples, lead=7, tail=12)
            elif engine == "qwen":
                samples = list(model.generate_custom_voice(
                    text=text, speaker=speaker, language="Chinese", instruct=style,
                    max_tokens=min(420, 75 + 4 * len(text)), temperature=0.75, verbose=False,
                ))
                audio, rate = prepared_audio(samples)
            else:
                if engine == "vox" and reference is None:
                    mx.random.seed(7913)
                    reference, _ = prepared_audio(directed_speech(
                        REFERENCE_TEXT, "像在和朋友讲一件刚发生的事，带真实停顿。"
                    ), lead=7, tail=10)
                    mx.random.seed(seed)
                direction = DIRECTIONS.get(request.get("delivery"), DIRECTIONS["middle"])
                if request.get("compact"):
                    direction += "稍快读完，缩短停顿。"
                if text[-1] not in "。！？.!?…":
                    text += "。"
                audio, rate = prepared_audio(directed_speech(text, direction, reference), lead=7, tail=10)
            sf.write(request["output"], audio, rate, subtype="PCM_16")
        send({"id": request["id"], "ok": True})
    except Exception as error:
        send({"id": request.get("id"), "error": str(error)})
