import { actionCutTimeScale } from './presentation.mjs';
import {shotIds,lengthsFor} from './direction.mjs';
import { rhythms } from './pacing.mjs';

export const roles = ['hook', 'hero', 'detail'];
export const trims = {
  full: { label: '保留全段', from: 0, to: 1 },
  enter: { label: '跳过开头 15%', from: .15, to: 1 },
  leave: { label: '提前 15% 切出', from: 0, to: .85 },
  handoff: { label:'保留前 70% · 动作中切出', from:0, to:.7 },
  pickup: { label:'保留后 70% · 跳过重复动作', from:.3, to:1 },
  core: { label: '取中间 70%', from: .15, to: .85 },
};
export const arcs = { reveal: '转折后起乐', pause: '转折处停顿', build: '逐镜渐强' };
export const tracks = ['piano','warm','upbeat','tech'];

export function cutPoints(rhythm) {
  const [first, middle] = rhythms[rhythm].lengths;
  return { first, second: first + middle };
}

export const editLengths = edit => edit.lengths || rhythms[edit.rhythm].lengths;
export function editCuts(edit) {
  const lengths=editLengths(edit);
  return {first:lengths[0],second:lengths.length===2?13:15-lengths.at(-1)};
}
export function rawWindow(profile, trim, range) {
  const { from, to } = trims[trim];
  const fps = profile.fps || 24;
  const start = range?.start ?? Math.round(profile.frames * from);
  const end = range?.end ?? Math.round(profile.frames * to);
  if (![start,end].every(Number.isSafeInteger)||start<0||end>profile.frames||end-start<2)throw Error('原片选段越界。');
  return {start, end, seconds: start / fps, length: (end - start) / fps};
}

// Keep the source frame as the edit anchor. Never reuse a timestamp from a previous render.
export function musicMoment(edit, profile) {
  const cue = edit?.moment;
  if (!cue) return null;
  const index = shotIds(editLengths(edit).length).indexOf(cue.shotId);
  if (index < 0 || !Number.isInteger(cue.frame) || !profile?.frames) return null;
  const win = rawWindow(profile, edit[cue.shotId].trim, edit[cue.shotId].range);
  if (cue.frame < win.start || cue.frame >= win.end) return null;
  const lengths = editLengths(edit);
  const start = lengths.slice(0,index).reduce((sum,t)=>sum+t,0);
  const scale = actionCutTimeScale(lengths[index], {...profile,frames:win.end-win.start});
  const time = start + (cue.frame - win.start) * scale / (profile.fps || 24);
  return time >= 13 ? null : Math.round(time*24)/24;
}

export function checkCut(plan,profile) {
  const valid = (set,key) => typeof key === 'string' && Object.hasOwn(set,key);
  const short = (s,n) => typeof s === 'string' && s.length <= n;
  if (!valid(rhythms,plan?.rhythm) || !valid(arcs,plan.arc) || !tracks.includes(plan.music)
      || !['campaign','cinema','ming','vox'].includes(plan.voice) || !short(plan.idea,240)) throw new Error('导演方案参数无效。');
  const lengths=editLengths(plan);
  if(!Array.isArray(lengths)||lengths.length<2||lengths.length>5||lengthsFor(lengths.length,lengths).some((n,i)=>n!==lengths[i]))throw Error('导演方案镜头时长无效。');
  const roles=shotIds(lengths.length);
  const beats = {};
  for (const [i,id] of roles.entries()) {
    const beat = plan[id];
    const available = lengths[i] - (i === roles.length-1 ? 2 : 0);
    if (!valid(trims,beat?.trim) || !short(beat.line,60) || !short(beat.reason,200)
        || (beat.line.trim() && !/[\p{L}\p{N}]/u.test(beat.line))
        || !Number.isFinite(beat.offset) || beat.offset < 0 || beat.offset > available - .5)
      throw new Error('请检查第 ' + (i+1) + ' 镜的台词与入声时间。');
    const {zoom=1,panX=50,panY=50}=beat;
    if (![zoom,panX,panY].every(Number.isFinite)||zoom<1||zoom>2||panX<0||panX>100||panY<0||panY>100)
      throw Error('构图超出画面范围。');
    let range;
    if(beat.range!=null){
      if(!profile || !Number.isInteger(beat.range.start) || !Number.isInteger(beat.range.end))throw Error('原片帧号无效。');
      const window=rawWindow(profile,beat.trim,beat.range);
      if(window.length<Math.min(1,lengths[i]*.4))throw Error('原片选段过短，请保留至少一秒。');
      range={start:window.start,end:window.end};
    }
    beats[id] = {...(range && {range}),...(zoom>1 && {zoom,panX,panY}),trim:beat.trim, reason:beat.reason, line:beat.line.trim(), offset:beat.offset};
  }
  const moment = plan.moment;
  if (moment != null && (!roles.includes(moment.shotId) || !Number.isSafeInteger(moment.frame)
    || moment.frame < 0 || !short(moment.reason,160))) throw new Error('请选择有效的音乐转折画面。');
  if (plan.placement!=null && !['left','right','center'].includes(plan.placement))throw Error('片尾位置无效。');
  return {...(plan.placement && {placement:plan.placement}),...(plan.lengths && {lengths}),...(moment && {moment:{shotId:moment.shotId,frame:moment.frame,reason:moment.reason}}),idea:plan.idea,rhythm:plan.rhythm,voice:plan.voice,music:plan.music,arc:plan.arc,...beats};
}

// Anchor coordinates are percentages of the available pan range.
export function shotCrop(profile, beat) {
  if(!beat?.zoom || beat.zoom===1)return null;
  const even=n=>Math.floor(n/2)*2;
  const width=even(profile.width/beat.zoom),height=even(profile.height/beat.zoom);
  const left=even((profile.width-width)*(beat.panX??50)/100);
  const top=even((profile.height-height)*(beat.panY??50)/100);
  return {width,height,left,top,right:profile.width-left-width,bottom:profile.height-top-height};
}
