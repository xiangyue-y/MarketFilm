import {paceShots,mapPictureTime} from './compact-pacing.mjs';
import {motionTrace} from './cut-signals.mjs';
import {tracks} from '../protocol/director-cut.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { primaryFormat, primaryOutput } from '../protocol/presentation.mjs';
import { isBrandFilm } from '../protocol/storyboard.mjs';
import { mixSoundtrack, writeCaptionTrack } from './narration.mjs';

// Keep the end card at reading speed. Speed up the footage, but retain the
// original duration of each spoken phrase, including a small breath on each side.
export function compactTimeline(shots, cues, options) {
  if (shots[0]?.id!=='hook' || shots[0].start_seconds!==0 || shots.some((s,i)=>i&&s.start_seconds!==shots[i-1].end_seconds) ||
      shots.at(-2)?.end_seconds !== 13 || shots.at(-1)?.end_seconds !== 15 || shots.at(-1).id!=='cta') return null;
  if(shots.some(s=>!Number.isInteger(s.start_seconds)||!Number.isInteger(s.end_seconds)||s.start_seconds>=s.end_seconds) ||
     cues.some(c=>!shots.some(s=>s.id===c.shotId)))return null;
  const pacing=paceShots(shots,cues,options);
  if(!pacing)return null;
  const audio = [], video = [], captions = [];
  let offset = 0;
  for (const [index, shot] of shots.entries()) {
    const start = shot.start_seconds, end = shot.end_seconds;
    const duration = pacing[index]?.duration ?? 2;
    const entries = cues.filter(cue => cue.shotId === shot.id);
    if (entries.length > 1) return null;
    const cue = entries[0];
    if (cue && !(cue.start >= start && cue.end <= end && cue.end > cue.start)) return null;
    video.push({ start, end, duration,parts:pacing[index]?.parts });
    if (!cue?.spoken || duration === end - start) {
      audio.push({ start, end, duration });
      if (cue) {
        const parts=pacing[index]?.parts || [{start,end,duration}];
        captions.push({...cue,start:offset+mapPictureTime(parts,cue.start),end:offset+mapPictureTime(parts,cue.end)});
      }
    } else {
      const left = Math.max(start, cue.start - .09), right = Math.min(end, cue.end + .12);
      const keep = right - left;
      const ratio = (duration - keep) / (end - start - keep);
      if (!Number.isFinite(ratio) || ratio < .15-1e-8 || keep >= duration) return null;
      const lead = (left - start) * ratio;
      if (lead > .001) audio.push({ start, end: left, duration: lead });
      audio.push({ start: left, end: right, duration: keep });
      if (end - right > .001) audio.push({ start: right, end, duration: (end - right) * ratio });
      const shift = offset + lead - left;
      captions.push({ ...cue, start: cue.start + shift, end: cue.end + shift });
    }
    offset += duration;
  }
  return { audio, video, captions, duration: Math.round(offset*24)/24 };
}

function tempoFilters(speed) {
  const chain = [];
  while (speed > 2) { chain.push('atempo=2'); speed /= 2; }
  if (Math.abs(1 - speed) > .0001) chain.push('atempo=' + speed.toFixed(6));
  return chain;
}

export async function renderCompactCut({ source, target, timeline, temp, music, runFfmpeg, audio }) {
  const { captions, duration } = timeline;
  const video=timeline.video.flatMap(v=>v.parts||[v]);
  const filters = video.map(({ start, end, duration }, i) =>
    `[0:v]trim=start=${start}:end=${end},setpts=(PTS-STARTPTS)*${duration}/${end-start},fps=24,tpad=stop_mode=clone:stop_duration=0.1,trim=end_frame=${Math.round(duration*24)},setpts=PTS-STARTPTS[v${i}]`);
  filters.push(video.map((_, i) => '[v' + i + ']').join('') + 'concat=n=' + video.length + ':v=1:a=0[v]');
  const picture = path.join(temp, 'cut.mp4');
  const maps = ['-map','[v]'];
  if (audio) {
    timeline.audio.forEach(({ start, end, duration }, i) => {
      const chain = [`[0:a]atrim=start=${start}:end=${end}`, 'asetpts=PTS-STARTPTS',
        ...tempoFilters((end - start) / duration), 'apad', 'atrim=duration=' + duration.toFixed(6),
        'afade=d=0.006', 'afade=t=out:st=' + Math.max(0,duration-.006).toFixed(6) + ':d=0.006'];
      filters.push(chain.join(',') + '[a' + i + ']');
    });
    filters.push(timeline.audio.map((_, i) => '[a' + i + ']').join('') + 'concat=n=' + timeline.audio.length + ':v=0:a=1[a]');
    maps.push('-map','[a]','-c:a','aac','-b:a','160k');
  }
  await runFfmpeg(['-y','-i',source,'-filter_complex',filters.join(';'),...maps,'-c:v','libx264','-crf','18','-pix_fmt','yuv420p',picture]);
  const mix = await mixSoundtrack(picture, music, captions, duration, temp, [],timeline.musicEdit);
  const args = ['-y','-i',picture,'-i',mix];
  if (captions.length) {
    const vtt = path.join(temp,'cut.vtt');
    await writeCaptionTrack(vtt, captions);
    args.push('-i',vtt,'-map','2:s','-c:s','mov_text','-metadata:s:s:0','language=zho');
    await fs.copyFile(vtt,target.replace(/\.mp4$/,'.vtt'));
  }
  await runFfmpeg([...args,'-map','0:v','-map','1:a','-c:v','copy','-c:a','aac','-b:a','160k','-t',String(duration),'-movflags','+faststart',target]);
}

export function mountCompactCut(app, { jobs, mediaRoot, storageRoot, appRoot, runFfmpeg, updateJob, runningExports }) {
  app.post('/api/jobs/:id/compact', async (request, response) => {
    const job = jobs.get(request.params.id);
    if (!job || job.status !== 'completed' || !job.storyboard || !isBrandFilm(job.storyboard))
      return response.status(409).json({ error: '快剪适用于已合成的 15 秒动态广告。' });
    const version = request.body?.voiceVersionId && job.narrationVersions?.find(v => v.id === request.body.voiceVersionId);
    const source = request.body?.voiceVersionId ? version?.outputs?.[primaryFormat(job)] : primaryOutput(job);
    if (!source?.videoUrl) return response.status(404).json({ error: '找不到对应配音的成片。' });
    const narration = version || job.narration;
    const key = version?.id || 'original';
    const name = job.id + '-compact-v2-' + key;
    const target = path.join(mediaRoot, name + '.mp4');
    if (runningExports.has(job.id)) return response.status(409).json({error:'正在导出，请稍后再试。'});
    runningExports.add(job.id);
    let temp;
    try {
      if (job.compactCuts?.[key]?.videoUrl==='/media/'+name+'.mp4' && await fs.access(target).then(() => true, () => false))
        return response.json({output:job.compactCuts[key]});
      const input=path.join(mediaRoot,path.basename(source.videoUrl));
      const trace=await motionTrace(input).catch(()=>null);
      const edit=job.directorCut;
      const moment=edit?.moment?.time;
      const timeline=compactTimeline(job.storyboard.shots,narration?.cues||[],{
        trace:trace?.length===360?trace:null,proofId:job.storyboard.campaign.direction?.proofId || job.planProvenance?.marketing?.shotId,moment});
      if(!timeline)return response.status(422).json({error:'口播与动作无法同时放入 10 秒，请缩短台词再试。'});
      if(edit){
        const time=mapPictureTime(timeline.video.flatMap(v=>v.parts||[v]),moment??timeline.video[0].end);
        timeline.musicEdit={...edit,moment:{time}};
      }
      temp = await fs.mkdtemp(path.join(storageRoot,'compact-'));
      const music = path.join(appRoot,'public','soundtracks', tracks.includes(edit?.music)?edit.music+'.mp3': job.product.tone === '科技未来' ? 'tech.mp3' : job.product.tone === '清新日常' ? 'upbeat.mp3' : 'warm.mp3');
      await renderCompactCut({source:path.join(mediaRoot,path.basename(source.videoUrl)), target, timeline, temp, music, runFfmpeg,
        audio:Boolean(job.ambienceUrl || narration?.hasAudio || narration?.cues?.some(c => c.spoken))});
      const output = {format:source.format, width:source.width, height:source.height, videoUrl:'/media/'+name+'.mp4',
        captionsUrl:timeline.captions.length ? '/media/'+name+'.vtt' : undefined, duration:timeline.duration, shotFrames:timeline.video.map(v=>Math.round(v.duration*24)), cues:timeline.captions};
      await updateJob(job, {compactCuts:{...job.compactCuts,[key]:output}});
      return response.json({output});
    } catch (error) {
      console.error('快剪失败',error.message);
      return response.status(500).json({error:'快剪合成失败，已保留原成片。'});
    } finally {
      runningExports.delete(job.id);
      if (temp) await fs.rm(temp,{recursive:true,force:true});
    }
  });
}
