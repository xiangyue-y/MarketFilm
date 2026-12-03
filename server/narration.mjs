import { soundBridgeSeconds } from '../protocol/ad-finish.mjs';
import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { narrationDelivery } from '../protocol/storyboard.mjs';
import { defaultNarrationVoice, narrationEngine, synthesizeSpeech } from './tts.mjs';

const execFile = promisify(execFileCallback);
const sampleRate = 24000;
const pause = 0.08;
const maxTempo = 1.32;
const ffmpeg = (args) => execFile(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { timeout: 30_000 });
const vttTime = (seconds) => {
  const ms = Math.round(seconds * 1000);
  return `${String(Math.floor(ms / 3_600_000)).padStart(2, '0')}:${String(Math.floor(ms / 60_000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
};
const vttText = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export const normalizeSpeech = (text) => typeof text === 'string' ? text.replace(/\s+/gu, ' ').trim() : '';
export const validSpeech = (text) => typeof text === 'string' && text.length <= 120 && (!text || /[\p{L}\p{N}]/u.test(text));

async function renderSpeech(text, slot, directory, name, voice, delivery, playable = false) {
  const raw = path.join(directory, `${name}-raw.wav`);
  const pcm = path.join(directory, `${name}.pcm`);
  async function measure(compact) {
    await synthesizeSpeech(text, raw, voice, { compact, delivery });
    await ffmpeg(['-i', raw, '-ac', '1', '-ar', String(sampleRate), '-f', 's16le', pcm]);
    const seconds = (await fs.stat(pcm)).size / (2 * sampleRate);
    if (!seconds) throw new Error('配音模型返回了空音频。');
    return seconds;
  }
  let naturalSeconds = await measure(false);
  if (naturalSeconds > maxTempo * slot) naturalSeconds = await measure(true);
  const tempo = Math.max(1, naturalSeconds / slot);
  if (tempo > maxTempo) return { naturalSeconds, ...(playable ? { audioPath: raw } : {}) };
  const result = { naturalSeconds, pcm, tempo, seconds: naturalSeconds / tempo };
  if (playable) {
    const output = path.join(directory, `${name}.wav`);
    await ffmpeg(['-i', raw, '-af', `atempo=${tempo.toFixed(6)},atrim=duration=${slot}`, output]);
    result.audioPath = output;
  }
  return result;
}

export async function previewNarration(text, duration, directory, voice = defaultNarrationVoice(), delivery) {
  return renderSpeech(text, duration - 2 * pause, directory, 'preview', voice, delivery, true);
}

export async function prepareNarration(shots, directory, { voice = defaultNarrationVoice(), strict = false } = {}) {
  const duration = shots.at(-1).end_seconds;
  const cues = [];
  const inputs = [];
  const filters = [];
  const warnings = [];
  for (const [index, shot] of shots.entries()) {
    const text = normalizeSpeech(shot.voiceover ?? shot.copy);
    if (!text) continue;
    const start = shot.start_seconds + pause;
    const limit = shot.end_seconds - pause;
    const cue = { shotId: shot.id, text, start, end: limit, spoken: false };
    cues.push(cue);
    if (!validSpeech(text)) {
      warnings.push(`「${shot.label}」口播格式无效，已保留字幕。`);
      continue;
    }
    let rendered;
    try {
      rendered = await renderSpeech(text, limit - start, directory, `voice-${index}`, voice, narrationDelivery(index, shots.length));
    } catch (error) {
      if (strict) throw error;
      warnings.push(`「${shot.label}」配音失败，已保留字幕。${error.message}`);
      continue;
    }
    if (!rendered.pcm) {
      warnings.push(`「${shot.label}」缩短停顿后仍需约 ${rendered.naturalSeconds.toFixed(1)} 秒，已保留字幕。可缩短口播后重配音。`);
      continue;
    }
    const tag = `voice${inputs.length}`;
    const inputIndex = inputs.length;
    inputs.push(['-f', 's16le', '-ar', String(sampleRate), '-ac', '1', '-i', rendered.pcm]);
    filters.push(`[${inputIndex}:a]atempo=${rendered.tempo.toFixed(6)},atrim=duration=${limit - start},asetpts=PTS-STARTPTS,adelay=${Math.round(start * 1000)}[${tag}]`);
    cue.end = Math.min(limit, start + rendered.seconds);
    cue.spoken = true;
  }

  let audioPath;
  if (inputs.length) {
    audioPath = path.join(directory, 'narration.wav');
    const labels = inputs.map((_, index) => `[voice${index}]`).join('');
    filters.push(`${labels}amix=inputs=${inputs.length}:duration=longest:normalize=0,apad=whole_dur=${duration}[voice]`);
    await ffmpeg([...inputs.flat(), '-filter_complex', filters.join(';'), '-map', '[voice]', '-t', String(duration), audioPath]);
  }
  let captionPath;
  if (cues.length) {
    captionPath = path.join(directory, 'captions.vtt');
    await writeCaptionTrack(captionPath, cues);
  }
  return { audioPath, captionPath, cues, warnings, voice, provider: narrationEngine(voice).label };
}

export async function writeCaptionTrack(filename, cues) {
  const segments = cues.map(({ start, end, text }) => `${vttTime(start)} --> ${vttTime(end)}\n${vttText(text)}`);
  await fs.writeFile(filename, `WEBVTT\n\n${segments.join('\n\n')}\n`);
}

export async function muxNarration(source, target, narration) {
  const inputs = ['-i', source];
  let index = 1;
  if (narration.audioPath) { inputs.push('-i', narration.audioPath); index++; }
  if (narration.captionPath) inputs.push('-i', narration.captionPath);
  const outputOptions = ['-map', '0:v:0', '-c:v', 'copy'];
  if (narration.audioPath) outputOptions.push('-map', '1:a:0', '-c:a', 'aac', '-b:a', '96k', '-metadata:s:a:0', 'language=zho');
  if (narration.captionPath) outputOptions.push('-map', `${index}:s:0`, '-c:s', 'mov_text', '-metadata:s:s:0', 'language=zho', '-disposition:s:0', '0');
  await ffmpeg([...inputs, ...outputOptions, '-movflags', '+faststart', target]);
}

export async function prepareSceneAudio(segments, directory) {
  const tracks = [];
  let hasSound = false;
  for (const [index, { rawPath, duration, speed }] of segments.entries()) {
    const file = path.join(directory, `scene-${index}.wav`);
    const fadeOut = Math.max(0, duration - 0.09);
    if (!rawPath) {
      await ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', String(duration), file]);
      tracks.push(file);
      continue;
    }
    try {
      await ffmpeg(['-i', rawPath, '-map', '0:a:0', '-af', `atempo=${speed},aresample=48000,apad,atrim=duration=${duration},afade=d=0.07,afade=t=out:st=${fadeOut}:d=0.09`, '-ac', '2', file]);
      hasSound = true;
    } catch (error) {
      if (!String(error.stderr).includes('matches no streams')) throw error;
      await ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', String(duration), file]);
    }
    tracks.push(file);
  }
  if (!hasSound) return null;
  const output = path.join(directory, 'ambience.wav');
  const inputs = tracks.flatMap((track) => ['-i', track]);
  const labels = tracks.map((_, index) => `[${index}:a]`).join('');
  await ffmpeg([...inputs, '-filter_complex', `${labels}concat=n=${tracks.length}:v=0:a=1[ambience]`, '-map', '[ambience]', output]);
  return output;
}

export async function mixSceneAudio(ambiencePath, speechPath, directory) {
  const output = path.join(directory, 'mixed-audio.wav');
  if (!speechPath) {
    await ffmpeg(['-i', ambiencePath, '-af', 'volume=0.85,alimiter=limit=0.85:level=0', output]);
    return output;
  }
  await ffmpeg(['-i', ambiencePath, '-i', speechPath, '-filter_complex',
    '[1:a]aformat=sample_rates=48000:channel_layouts=stereo,asplit[voice][trigger];[0:a]volume=0.75[bed];[bed][trigger]sidechaincompress=threshold=0.035:ratio=6:attack=15:release=220[quiet];[quiet][voice]amix=inputs=2:normalize=0,alimiter=limit=0.85:level=0[mix]',
    '-map', '[mix]', output]);
  return output;
}

async function bridgeSceneSound(source, cuts, duration, target) {
  const branches = [];
  const filters = [];
  const tracks = [];
  const half = soundBridgeSeconds;
  const overlap = 2 * half;
  const slice = (name, start, end, effect = '') => {
    branches.push(name);
    filters.push(`[${name}]atrim=start=${start.toFixed(3)}:end=${end.toFixed(3)},asetpts=PTS-STARTPTS${effect}[${name}Trim]`);
    return `[${name}Trim]`;
  };
  const stretch = `,atempo=0.5,apad,atrim=duration=${overlap}`;
  let previous = 0;
  for (const [index, cut] of cuts.entries()) {
    tracks.push(slice(`keep${index}`, previous, cut - half));
    const before = slice(`before${index}`, cut - half, cut, stretch);
    const after = slice(`after${index}`, cut, cut + half, stretch);
    filters.push(`${before}${after}acrossfade=d=${overlap}:c1=hsin:c2=hsin[bridge${index}]`);
    tracks.push(`[bridge${index}]`);
    previous = cut + half;
  }
  tracks.push(slice('tail', previous, duration));
  filters.unshift(`[0:a]aformat=sample_rates=48000:channel_layouts=stereo,asplit=${branches.length}${branches.map((name) => `[${name}]`).join('')}`);
  filters.push(`${tracks.join('')}concat=n=${tracks.length}:v=0:a=1[out]`);
  await ffmpeg(['-i', source, '-filter_complex', filters.join(';'), '-map', '[out]', target]);
}

export async function mixSoundtrack(source, music, cues, duration, directory, cuts = []) {
  const original = path.join(directory, 'original-track.wav');
  let hasAudio = true;
  if (cuts.length) {
    await bridgeSceneSound(source, cuts, duration, original);
    if (!music) return original;
  } else {
    hasAudio = await ffmpeg(['-i', source, '-map', '0:a:0', '-vn', original]).then(() => true, (error) => {
      if (error.stderr?.includes('matches no streams')) return false;
      throw error;
    });
  }
  const reduction = cues.filter(({ spoken, start, end }) => spoken && Number.isFinite(start) && Number.isFinite(end) && end > start)
    .map(({ start, end }) => {
      const attack = Math.max(0, start - 0.2);
      return `if(between(t,${attack},${end + 0.35}),1-0.72*min(1,min((t-${attack})/0.2,(${end + 0.35}-t)/0.35)),1)`;
    });
  const gain = reduction.reduce((previous, expression) => `min(${previous},${expression})`, '1');
  const musicChain = `aformat=sample_rates=48000:channel_layouts=stereo,volume='0.55*${gain}':eval=frame,afade=t=in:d=0.3,afade=t=out:st=${duration - 0.9}:d=0.9`;
  const output = path.join(directory, 'soundtrack-mix.wav');
  const args = ['-i', music, ...(hasAudio ? ['-i', original] : [])];
  const filter = hasAudio
    ? `[0:a]${musicChain}[music];[1:a]aformat=sample_rates=48000:channel_layouts=stereo[voice];[music][voice]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.94:level=0:latency=1[mix]`
    : `[0:a]${musicChain}[mix]`;
  await ffmpeg([...args, '-filter_complex', filter, '-map', '[mix]', '-t', String(duration), output]);
  return output;
}

export async function copyNarrationTracks(video, dubbed, target) {
  await ffmpeg(['-i', video, '-i', dubbed, '-map', '0:v:0', '-map', '1:a:0', '-map', '1:s:0', '-c', 'copy', '-movflags', '+faststart', target]);
}
