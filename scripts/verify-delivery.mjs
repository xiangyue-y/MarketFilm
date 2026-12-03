import assert from 'node:assert/strict';
import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';
import { outputFormats, primaryFormat } from '../protocol/presentation.mjs';
import { isBrandFilm } from '../protocol/storyboard.mjs';

const [api, jobId] = process.argv.slice(2);
if (!api || !jobId) throw new Error('Usage: node scripts/verify-delivery.mjs <api-base> <completed-15s-job-id>');
const execFile = promisify(execFileCallback);
const render = async (format) => {
  const response = await fetch(`${api}/api/jobs/${jobId}/recompose`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ format }), signal: AbortSignal.timeout(90_000) });
  const body = await response.json();
  assert.ok(response.ok, body.error);
  return body;
};
const status = await fetch(`${api}/api/jobs/${jobId}`);
assert.ok(status.ok, 'job must be readable');
const { job: original } = await status.json();
const originalFormat = primaryFormat(original);
const { output: primary } = await render(originalFormat);
const base = `${api}${primary.videoUrl}`;
const decodeTrack = (file, args) => execFile(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-i', file, ...args, '-'], { encoding: 'buffer' }).then(({ stdout }) => stdout);
const audioArgs = ['-map', '0:a:0', '-c:a', 'copy', '-f', 'adts'];
const subtitleArgs = ['-map', '0:s:0', '-f', 'webvtt'];
const [audio, captions] = await Promise.all([decodeTrack(base, audioArgs), decodeTrack(base, subtitleArgs)]);
assert.ok(audio.length > 0);
assert.match(captions.toString(), / --> /);

const brandFilm = isBrandFilm(original.storyboard);
if (brandFilm && originalFormat === '16:9') {
  assert.deepEqual(original.selectedShots.map(({ shotId }) => shotId), ['hook', 'hero', 'detail']);
  for (const start of [0, 5, 10]) {
    const stripe = (x, y, width, height) => decodeTrack(base, ['-ss', String(start), '-t', '5', '-an', '-sn', '-vf', `fps=2,crop=${width}:${height}:${x}:${y}:exact=1,format=gray`, '-pix_fmt', 'gray', '-f', 'rawvideo']);
    const edges = await Promise.all([stripe(0, 0, 1024, 2), stripe(0, 574, 1024, 2), stripe(0, 0, 2, 576), stripe(1022, 0, 2, 576)]);
    for (const [index, pixels] of edges.entries()) {
      assert.ok(pixels.length, 'frame edge must be decoded');
      const low = pixels.reduce((min, value) => Math.min(min, value), 255);
      const high = pixels.reduce((max, value) => Math.max(max, value), 0);
      assert.ok(high - low > 24, `frame edge ${index + 1} in shot at ${start}s is a persistent flat stripe`);
    }
  }
  console.log('16:9 master: three generated shots, no persistent flat stripe at the four frame edges.');
}
for (const [format, { width, height }] of Object.entries(outputFormats)) {
  const { job, output } = await render(format);
  assert.equal(job.videoUrl, primary.videoUrl, 'export must preserve the primary film');
  assert.equal(job.selectedShots.length, brandFilm ? 3 : 2);
  const file = `${api}${output.videoUrl}`;
  const { stderr } = await execFile(ffmpegPath, ['-hide_banner', '-i', file, '-f', 'null', '-']);
  assert.match(stderr, /Duration: 00:00:15\.00/);
  assert.ok(stderr.includes(`${width}x${height}`));
  assert.deepEqual(await decodeTrack(file, audioArgs), audio);
  assert.deepEqual(await decodeTrack(file, subtitleArgs), captions);
  assert.equal((await render(format)).reused, true);
  console.log(`${format}: ${width}×${height}, 15 s, identical AAC and subtitle cues; cached version reusable.`);
}
