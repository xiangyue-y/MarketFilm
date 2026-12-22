import fs from 'node:fs/promises';
import path from 'node:path';
import { filmFrameRate, validFilmRegion } from '../protocol/film-frame.mjs';
export { compareRepairSeams } from '../protocol/film-frame.mjs';

function pixelRegion(region, width, height) {
  const even = value => 2 * Math.floor(value / 2);
  const x = even(region.x * width);
  const y = even(region.y * height);
  const w = even((region.x + region.width) * width) - x;
  const h = even((region.y + region.height) * height) - y;
  if (w < 2 || h < 2) throw Error('标注区域太小，无法修复。');
  return { x, y, w, h };
}

export function regionOverlay(region, width, height, patch, original = 'original', featherEdges = false) {
  if (!validFilmRegion(region)) return [`[${original}]nullsink`, `[${patch}]null[fixed]`];
  const { x, y, w, h } = pixelRegion(region, width, height);
  const crop = `[${patch}]crop=${w}:${h}:${x}:${y}`;
  const feather = Math.min(24, Math.round(Math.min(w, h) * .08));
  const overlay = `[${original}][patch]overlay=${x}:${y}:shortest=1[fixed]`;
  if (!featherEdges || feather < 2) return [crop + '[patch]', overlay];
  const distance = 'min(min(X,W-1-X),min(Y,H-1-Y))';
  return [
    crop + ',split=2[color][masksource]',
    `[masksource]format=gray,geq=lum='255*clip(${distance}/${feather},0,1)'[alpha]`,
    '[color][alpha]alphamerge[patch]',
    overlay,
  ];
}

export const normalizeFrameClock = 'settb=1/24000,setpts=N*1000';

export function spliceOutputArgs(args, filters, output) {
  return [
    '-y', '-filter_complex_threads', '2', ...args, '-filter_complex', filters.join(';'),
    '-map', '[video]', '-map', '0:a?', '-map', '0:s?', '-fps_mode', 'passthrough', '-c:v', 'libx264',
    '-threads', '4', '-preset', 'fast', '-crf', '16', '-pix_fmt', 'yuv420p', '-video_track_timescale', '24000',
    '-c:a', 'copy', '-c:s', 'copy', '-movflags', '+faststart', output,
  ];
}

export function spliceGeneratedArgs({ input, output, generated, generatedFrames, first, last, region, width, height }) {
  const count = last - first + 1;
  if (generatedFrames < 3 || count < 1) throw Error('生成片段缺少可替换的中间帧。');
  const filters = [
    '[0:v:0]split=3[pre][bad][post]',
    `[pre]trim=end_frame=${first},setpts=PTS-STARTPTS[head]`,
    `[bad]trim=start_frame=${first}:end_frame=${last + 1},${normalizeFrameClock}[original]`,
    // Resample the generated interval to the two surrounding source frames. Keep those source anchors in the film.
    `[1:v:0]scale=${width}:${height},setsar=1,format=yuv420p,settb=1/24000,setpts=N*${count + 1}*1000/${generatedFrames - 1},fps=${filmFrameRate}:round=near,tpad=stop_mode=clone:stop=2,trim=start_frame=1:end_frame=${count + 1},${normalizeFrameClock}[generated]`,
    ...regionOverlay(region, width, height, 'generated', 'original', true),
    `[post]trim=start_frame=${last + 1},setpts=PTS-STARTPTS[tail]`,
    `[head][fixed][tail]concat=n=3:v=1:a=0,${normalizeFrameClock}[video]`,
  ];
  return spliceOutputArgs(['-i', input, '-i', generated], filters, output);
}

export function replaceRenderedShotArgs({ input, output, retake, first, end, frameCount }) {
  if (![first, end, frameCount].every(Number.isInteger) || first < 0 || end <= first || end > frameCount) {
    throw Error('重拍镜头的帧区间与成片不匹配。');
  }
  const filters = [];
  const labels = [];
  const head = first > 0;
  const tail = end < frameCount;
  if (head && tail) filters.push('[0:v:0]split=2[before][after]');
  if (head) {
    filters.push(`[${tail ? 'before' : '0:v:0'}]trim=end_frame=${first},${normalizeFrameClock}[head]`);
    labels.push('[head]');
  }
  filters.push(`[1:v:0]trim=start_frame=${first}:end_frame=${end},${normalizeFrameClock}[shot]`);
  labels.push('[shot]');
  if (tail) {
    filters.push(`[${head ? 'after' : '0:v:0'}]trim=start_frame=${end},${normalizeFrameClock}[tail]`);
    labels.push('[tail]');
  }
  filters.push(`${labels.join('')}concat=n=${labels.length}:v=1:a=0,${normalizeFrameClock}[video]`);
  return spliceOutputArgs(['-i', input, '-i', retake], filters, output);
}

export async function extractSegmentAnchors(input, first, last, directory, runFfmpeg) {
  const anchors = [path.join(directory, 'before.png'), path.join(directory, 'after.png')];
  for (const [i, number] of [first - 1, last + 1].entries()) {
    await runFfmpeg(['-y', '-i', input, '-vf', `select=eq(n\\,${number})`, '-frames:v', '1', anchors[i]]);
    await fs.access(anchors[i]);
  }
  return anchors;
}

export async function measureSeamJumps(input, first, last, directory, runFfmpeg, tag, target) {
  const indexes = [...new Set([first - 1, first, last, last + 1])];
  const select = indexes.map(index => `eq(n\\,${index})`).join('+');
  const file = path.join(directory, tag + '.gray');
  const size = 96;
  const region = target?.region && pixelRegion(target.region, target.width, target.height);
  const crop = region ? `crop=${region.w}:${region.h}:${region.x}:${region.y},` : '';
  await runFfmpeg(['-y', '-i', input, '-map', '0:v:0', '-vf', `select=${select},${crop}scale=${size}:${size}:flags=area,format=gray`,
    '-fps_mode', 'passthrough', '-an', '-f', 'rawvideo', file]);
  const pixels = await fs.readFile(file);
  const length = size * size;
  if (pixels.length !== indexes.length * length) throw Error('无法读取接缝两侧画面。');
  function meanDifference(start) {
    const offset = start * length;
    let total = 0;
    for (let i = 0; i < length; i++) total += Math.abs(pixels[offset + i] - pixels[offset + length + i]);
    return Math.round(1000 * total / (255 * length)) / 10;
  }
  return { entry: meanDifference(0), exit: meanDifference(indexes.length - 2) };
}

// Sample the neighboring source anchors and distributed edits on the exact 24 fps timeline.
export function repairEvidenceFrames(first, last) {
  const intervals = Math.min(6, last - first);
  const inside = intervals ? Array.from({ length: intervals + 1 }, (_, i) =>
    Math.round(first + (last - first) * i / intervals)) : [first];
  if (last - first > 28) inside.push(first + 4, last - 4);
  return [first - 1, ...new Set(inside.sort((a, b) => a - b)), last + 1];
}
