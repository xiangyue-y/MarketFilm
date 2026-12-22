import {soundtrackOffset} from './cut-signals.mjs';
import { editCuts } from '../protocol/director-cut.mjs';
import { soundBridgeSeconds } from '../protocol/ad-finish.mjs';
import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { narrationDelivery } from '../protocol/storyboard.mjs';
import { defaultNarrationVoice, narrationEngine, synthesizeSpeech } from './tts.mjs';

import { beds, maxTempo, speechWindow, placeSpeech, margin as pause } from '../protocol/speech.mjs';

const execFile = promisify(execFileCallback);
const ffmpeg = (args) => execFile(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { timeout: 30_000 });
const vttTime = (seconds) => {
  const ms = Math.round(seconds * 1000);
  return `${String(Math.floor(ms / 3_600_000)).padStart(2, '0')}:${String(Math.floor(ms / 60_000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
};
const vttText = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export const normalizeSpeech = (text) => typeof text === 'string' ? text.replace(/\s+/gu, ' ').trim() : '';
export const validSpeech = (text) => typeof text === 'string' && text.length <= 120 && (!text || /[\p{L}\p{N}]/u.test(text));

async function renderSpeech(text, duration, window, directory, name, voice, delivery) {
  const raw = path.join(directory, `${name}-raw.wav`);
  const audioPath = path.join(directory, `${name}.wav`);
  async function measure(compact) {
    await synthesizeSpeech(text, raw, voice, { compact, delivery });
    const { stderr } = await execFile(ffmpegPath, ['-hide_banner', '-nostats', '-i', raw,
      '-af', 'ebur128=framelog=verbose', '-f', 'null', '-']);
    const seconds = Number(stderr.match(/Duration: 00:00:([0-9.]+)/)?.[1]);
    if (!seconds) throw new Error('配音模型返回了空音频。');
    const loudness = Number(stderr.match(/I:\s+(-?[0-9.]+) LUFS/)?.[1]);
    const gain = Number.isFinite(loudness) && loudness > -60 ? Math.max(-8, Math.min(5, -17 - loudness)) : 0;
    return { seconds, gain };
  }
  let take = await measure(false);
  if (take.seconds > maxTempo * window.slot) take = await measure(true);
  const timing = placeSpeech(duration, window, take.seconds);
  const chain = ['aresample=48000', 'highpass=f=65', `volume=${take.gain}dB`];
  if (timing?.tempo > 1) chain.push(`atempo=${timing.tempo}`);
  chain.push('alimiter=limit=0.9:level=0:latency=1');
  if (timing) chain.push(`atrim=duration=${window.slot}`);
  await ffmpeg(['-i', raw, '-af', chain.join(','), '-ac', '1', audioPath]);
  return { audioPath, naturalSeconds: take.seconds, timing };
}

export async function previewNarration(text, duration, directory, voice = defaultNarrationVoice(), delivery) {
  return renderSpeech(text, duration, speechWindow(duration), directory, 'preview', voice, delivery);
}

export async function prepareNarration(shots, directory, { voice = defaultNarrationVoice(), strict = false, directorPlan, actionOffsets, offsets = {} } = {}) {
  const duration = shots.at(-1).end_seconds;
  const cues = [];
  const spoken = shots.filter(s => normalizeSpeech(s.voiceover ?? s.copy));
  const slots = [];
  const inputs = [];
  const filters = [];
  const warnings = [];
  for (const [index, shot] of shots.entries()) {
    const text = normalizeSpeech(shot.voiceover ?? shot.copy);
    const status = { shotId: shot.id, status: shot.voiceover === '' ? 'intentional-silence' : 'missing' };
    slots.push(status);
    if (!text) continue;
    const direction = directorPlan?.[shot.id];
    const offset = offsets[shot.id] ?? (direction?.edited ? undefined : actionOffsets?.[shot.id] ?? direction?.cueOffset);
    const length = shot.end_seconds - shot.start_seconds;
    const window = speechWindow(length, offset, Object.hasOwn(offsets, shot.id));
    const cue = { shotId: shot.id, text, start: shot.start_seconds + window.preferred, end: shot.end_seconds - pause, spoken: false };
    status.status = 'caption-only';
    cues.push(cue);
    if (!validSpeech(text)) {
      warnings.push(`「${shot.label}」口播格式无效，已保留字幕。`);
      continue;
    }
    let rendered;
    try {
      const delivery = narrationDelivery(spoken.indexOf(shot), spoken.length);
      rendered = await renderSpeech(text, length, window, directory, `voice-${index}`, voice, delivery);
    } catch (error) {
      if (strict) throw error;
      warnings.push(`「${shot.label}」配音失败，已保留字幕。${error.message}`);
      continue;
    }
    if (!rendered.timing) {
      warnings.push(`「${shot.label}」缩短停顿后仍需约 ${rendered.naturalSeconds.toFixed(1)} 秒，已保留字幕。可缩短口播后重配音。`);
      continue;
    }
    const tag = `voice${inputs.length}`;
    const inputIndex = inputs.length;
    inputs.push(['-i', rendered.audioPath]);
    cue.start = shot.start_seconds + rendered.timing.start;
    cue.end = shot.start_seconds + rendered.timing.end;
    cue.tempo = rendered.timing.tempo;
    filters.push(`[${inputIndex}:a]adelay=${Math.round(cue.start * 1000)}[${tag}]`);
    cue.spoken = true;
    status.status = 'spoken';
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
  return { audioPath, captionPath, cues, slots, warnings, voice, provider: narrationEngine(voice).label };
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
  if (narration.audioPath) outputOptions.push('-map', '1:a:0', '-c:a', 'aac', '-b:a', '192k', '-metadata:s:a:0', 'language=zho');
  if (narration.captionPath) outputOptions.push('-map', `${index}:s:0`, '-c:s', 'mov_text', '-metadata:s:s:0', 'language=zho', '-disposition:s:0', '0');
  await ffmpeg([...inputs, ...outputOptions, '-movflags', '+faststart', target]);
}

export async function prepareSceneAudio(segments, directory) {
  const tracks = [];
  let hasSound = false;
  for (const [index, { rawPath, duration, speed, rawWindow }] of segments.entries()) {
    const file = path.join(directory, `scene-${index}.wav`);
    const fadeOut = Math.max(0, duration - 0.09);
    if (!rawPath) {
      await ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', String(duration), file]);
      tracks.push(file);
      continue;
    }
    try {
      const trim = rawWindow ? `atrim=start=${rawWindow.seconds}:duration=${rawWindow.length},asetpts=PTS-STARTPTS,` : '';
      await ffmpeg(['-i', rawPath, '-map', '0:a:0', '-af', `${trim}atempo=${speed},aresample=48000,apad,atrim=duration=${duration},afade=d=0.07,afade=t=out:st=${fadeOut}:d=0.09`, '-ac', '2', file]);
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

export async function mixSceneAudio(ambiencePath, speechPath, directory, bed = 'subtle') {
  const output = path.join(directory, 'mixed-audio.wav');
  if (!speechPath) {
    await ffmpeg(['-i', ambiencePath, '-af', 'volume=0.85,alimiter=limit=0.85:level=0', output]);
    return output;
  }
  await ffmpeg(['-i', ambiencePath, '-i', speechPath, '-filter_complex',
    `[1:a]aformat=sample_rates=48000:channel_layouts=stereo,asplit[voice][trigger];[0:a]volume=${beds[bed]}[bed];[bed][trigger]sidechaincompress=threshold=0.035:ratio=6:attack=15:release=220[quiet];[quiet][voice]amix=inputs=2:normalize=0,alimiter=limit=0.9:level=0:latency=1[mix]`,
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

export function musicEnvelope(edit) {
  if (!edit) return '1';
  const cuts = editCuts(edit);
  const first = edit.moment?.time ?? cuts.first;
  const second = cuts.second;
  if (edit.arc === 'reveal') return `clip((t-${first})/0.8,0,1)`;
  if (edit.arc === 'pause') return `clip((abs(t-${first})-0.22)/0.38,0,1)`;
  if (edit.moment) return `0.32+0.68*clip((t-${first}+0.65)/1.3,0,1)`;
  return `0.32+0.33*clip((t-${first}+0.4)/0.8,0,1)+0.35*clip((t-${second}+0.4)/0.8,0,1)`;
}

export async function mixSoundtrack(source, music, cues, duration, directory, cuts = [], edit) {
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
  const musicChain = `aformat=sample_rates=48000:channel_layouts=stereo,volume='0.55*(${musicEnvelope(edit)})*${gain}':eval=frame,afade=t=in:d=0.3,afade=t=out:st=${duration - 0.9}:d=0.9`;
  const output = path.join(directory, 'soundtrack-mix.wav');
  const offset=await soundtrackOffset(music,edit,duration).catch(()=>0);
  const args = [...(offset ? ['-ss',String(offset)] : []),'-i', music, ...(hasAudio ? ['-i', original] : [])];
  const filter = hasAudio
    ? `[0:a]${musicChain}[music];[1:a]aformat=sample_rates=48000:channel_layouts=stereo[voice];[music][voice]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.94:level=0:latency=1[mix]`
    : `[0:a]${musicChain}[mix]`;
  await ffmpeg([...args, '-filter_complex', filter, '-map', '[mix]', '-t', String(duration), output]);
  return output;
}

export async function copyNarrationTracks(video, dubbed, target) {
  await ffmpeg(['-i', video, '-i', dubbed, '-map', '0:v:0', '-map', '1:a:0', '-map', '1:s:0', '-c', 'copy', '-movflags', '+faststart', target]);
}
