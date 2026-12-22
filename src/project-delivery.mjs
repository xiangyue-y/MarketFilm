import { primaryFormat, primaryOutput } from '../protocol/presentation.mjs';
import { filmReviewVersion, reviewLabels } from '../protocol/film-review.mjs';
import { soundtrackOptions } from '../protocol/ad-finish.mjs';
import { filmFrameRate, repairCaution } from '../protocol/film-frame.mjs';

export function runState(run) {
  if (!run) return '记录不可用';
  if (run.status === 'failed' || run.compositionWarning) return '制作异常';
  if (run.status !== 'completed') return '制作中';
  if (!run.videoUrl) return '缺少成片';
  if (run.userRevision?.keptOriginalAt) return '已保留首版';
  if (run.userRevision?.adoption === 'candidate') return '待选镜';
  return run.needsReview ? '待复核' : '已有成片';
}

export function projectProgress(row, library) {
  const runs = row.runs.map(id=>library.get(id));
  const first = runs[0];
  const latest = first?.userRevision?.keptOriginalAt
    ? library.get(first.studioParent) || first : first;
  const playable = [latest,...runs].find(run=>['已有成片','待复核'].includes(runState(run)));
  const draft = row.draft;
  const stage = draft.page === 'storyboard' ? '分镜' : draft.page === 'proposals' ? '创意' : '需求';
  const state=row.runs.length ? runState(latest) : '待确认'+stage;
  return {latest, playable, stage, state, resume:Boolean(latest && !['制作异常','缺少成片'].includes(state))};
}

// Every entry points at one rendered file. Never mix subtitles across versions.
export function releaseVersions(job) {
  const versions = new Map();
  function add(output,label,format,voiceId='') {
    if (!output?.videoUrl || versions.has(output.videoUrl)) return;
    const ratio = output.format || format || primaryFormat(job);
    versions.set(output.videoUrl,{...output,format:ratio,voiceId,label:label+' · '+ratio});
  }
  const voices = job.narrationVersions || [];
  const voiceName = id => {
    const i = voices.findIndex(v=>v.id===id);
    return i>=0 ? '配音 '+(i+1) : '原配音';
  };
  const directed = job.finishedOutputs?.[job.directorOutputKey];
  add(directed,'导演剪辑',null,directed?.voiceVersionId);
  add(primaryOutput(job),'原版');
  for (const [format,o] of Object.entries(job.outputs || {})) add(o,'原版',format);
  for (const v of voices) for (const [format,o] of Object.entries(v.outputs || {})) add(o,voiceName(v.id),format,v.id);
  for (const [i,o] of Object.values(job.finishedOutputs || {}).entries()) {
    add(o,'包装 '+(i+1)+' · '+voiceName(o.voiceVersionId)+' · '+(soundtrackOptions[o.soundtrack] || '自选配乐'),null,o.voiceVersionId);
  }
  for (const [key,outputs] of Object.entries(job.softenedOutputs || {})) {
    for (const [format,o] of Object.entries(outputs)) add(o,'柔化补边 · '+voiceName(key),format,key==='original'?'':key);
  }
  for (const [key,o] of Object.entries(job.compactCuts || {})) add(o,'快剪 · '+voiceName(key),null,key==='original'?'':key);
  for (const note of job.frameNotes || []) {
    if (note.repair?.technical?.status !== 'pass') continue;
    const original = versions.get(note.videoUrl);
    add(note.repair.output, note.status === 'adopted' ? '已采用的画面修复' : '画面修复候选', original?.format, original?.voiceId);
  }
  return versions;
}

export function releaseCheck(job,output) {
  const review = job.filmReviews?.[output.videoUrl.split('/').at(-1)];
  const valid = review?.version === filmReviewVersion && Object.hasOwn(reviewLabels,review?.verdict);
  const shotPending = job.userRevision?.adoption === 'candidate';
  const note = job.frameNotes?.find(item => item.repair?.output?.videoUrl === output.videoUrl);
  const frameRepair = note?.repair;
  const repairRisk = repairCaution(frameRepair);
  const repairPending = Boolean(note && note.status !== 'adopted' && repairRisk.requiresConfirmation);
  const pending = shotPending || repairPending;
  const main = primaryOutput(job);
  const director = job.finishedOutputs?.[job.directorOutputKey];
  const voice = job.narrationVersions?.find(v=>v.id===output.voiceId);
  const request = main?.videoUrl===output.videoUrl ? {dry:true}
    : director?.videoUrl===output.videoUrl ? {dry:false}
    : voice?.outputs?.[primaryFormat(job)]?.videoUrl===output.videoUrl ? {voiceVersionId:voice.id} : null;
  return {
    pending, repairPending, request:!valid && !pending && job.storyboard ? request : null,
    issue:repairRisk.requiresConfirmation ? {
      time: (frameRepair.assessment?.frame ?? (repairRisk.jumps[0] === 'exit' ? note.last : note.first)) / filmFrameRate,
      evidence: repairRisk.finding ? frameRepair.assessment.evidence : '修复后的接缝变化比原片明显。',
    } : valid ? review.issues?.find(i=>i.severity==='major') || review.issues?.[0] : null,
    label:repairPending ? '修复候选有待核对的问题' : shotPending ? '请先确认重拍镜头'
      : repairRisk.requiresConfirmation ? '已确认采用，保留画面复查记录' : valid ? reviewLabels[review.verdict]
      : frameRepair?.technical?.status === 'pass' ? '修复版已通过逐帧文件检查' : '此版本未完成整片检查',
    summary:valid ? review.summary : '',
    caution:pending || repairRisk.requiresConfirmation || !valid || review.verdict !== 'clear' || Boolean(job.needsReview),
  };
}

export function releaseCopy(product) {
  return [product.name, product.benefit, product.callToAction].map(s=>s?.trim()).filter(Boolean).join('\n');
}

export async function releaseMedia(url,type,request=fetch) {
  if (!/^\/media\/[\w.-]+$/.test(url)) throw new Error('文件地址异常，请重新选择版本。');
  const res = await request(url);
  const file = await res.blob();
  if (!res.ok || !file.size || !file.type.startsWith(type)) throw new Error((type==='video/mp4'?'视频':'字幕')+'读取失败，请检查文件或切换版本。');
  return file;
}

// Studio VTT files contain one or more unstyled, millisecond-accurate cues.
export function subtitlesForEditor(text) {
  const [head,...blocks]=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim().split(/\n[ \t]*\n+/);
  if (head!=='WEBVTT' || !blocks.length) throw new Error('字幕内容无效，请检查此版本。');
  return blocks.map((block,index)=>{
    const [range,...lines]=block.split('\n');
    const match=range.match(/^(\d{2,}:[0-5]\d:[0-5]\d)\.(\d{3}) --> (\d{2,}:[0-5]\d:[0-5]\d)\.(\d{3})$/);
    if (!match || !lines.join('').trim()) throw new Error('字幕内容无效，请检查此版本。');
    return [index+1,range.replaceAll('.',','),...lines].join('\r\n');
  }).join('\r\n\r\n')+'\r\n';
}

export async function releaseArchive({job,output,copy,cover,video,request=fetch}) {
  output = releaseVersions(job).get(output.videoUrl);
  if (!output || releaseCheck(job,output).pending) throw new Error('请重新确认要交付的成片。');
  if (!cover?.size || !video?.size || !copy.trim()) throw new Error('请确认视频、封面与发布文案。');
  const subtitle = output.subtitleFileUrl || output.captionsUrl;
  const files = {
    '广告.mp4':new Uint8Array(await video.arrayBuffer()),
    '封面.jpg':new Uint8Array(await cover.arrayBuffer()),
    '发布文案.txt':new TextEncoder().encode(copy.trim()),
  };
  if (subtitle) {
    const data = await releaseMedia(subtitle,'text/vtt',request);
    files['字幕.srt'] = new TextEncoder().encode(subtitlesForEditor(await data.text()));
    files['字幕.vtt'] = new Uint8Array(await data.arrayBuffer());
  }
  const {zipSync} = await import('fflate');
  const name = job.product.name.replace(/[^\p{L}\p{N}_-]+/gu,'').slice(0,48) || '广告';
  return {name:name+'-'+output.format.replace(':','x')+'-'+job.id.slice(0,8)+'.zip', data:zipSync(files,{level:0})};
}
