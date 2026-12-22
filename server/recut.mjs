import crypto from 'node:crypto';
import {impactKey,impactVersion} from '../protocol/impact.mjs';
import path from 'node:path';
import { pacedShots, validCuts } from '../protocol/pacing.mjs';
import { isBrandFilm } from '../protocol/storyboard.mjs';
import { primaryFormat, primaryOutput, outputFormats } from '../protocol/presentation.mjs';
import {retimeSequence} from '../protocol/direction.mjs';
import { checkCut, editCuts, musicMoment } from '../protocol/director-cut.mjs';
import { finishVersionKey } from '../protocol/ad-finish.mjs';
import { renderPackage } from './finish-routes.mjs';
import { narrationEngine, voiceInstalled } from './tts.mjs';

export function mountRecut(app, { jobs, mediaRoot, runningExports, composeAd, updateJob, publicJob, startFilmCheck }) {
  app.post('/api/jobs/:id/recut', async (request, response) => {
    const source = jobs.get(request.params.id);
    const {voiceVersionId} = request.body || {};
    let edit;
    try {
      if (request.body?.edit != null) edit = checkCut(request.body.edit,source?.profile);
    } catch (e) { return response.status(400).json({error:e.message}); }
    if (edit && !voiceInstalled(edit.voice)) return response.status(400).json({error:'所选配音未安装。'});
    const {first,second} = edit ? editCuts(edit) : request.body || {};
    if (!source?.storyboard || source.status !== 'completed' || !isBrandFilm(source.storyboard) || !primaryOutput(source)
      || source.selectedShots?.length !== source.storyboard.shots.length-1 || runningExports.has(source.id)) {
      return response.status(409).json({error:'请选择可用的 15 秒成片，等待其他导出结束。'});
    }
    const roles=source.storyboard.shots.slice(0,-1).map(s=>s.id);
    const flexible=Boolean(source.storyboard.campaign.direction);
    if (edit && (Boolean(edit.lengths)!==flexible || (edit.lengths && edit.lengths.length!==roles.length) || roles.some(id=>!edit[id])))
      return response.status(400).json({error:'剪辑方案与原片镜数不符。'});
    if (edit?.moment) {
      edit.moment.time = musicMoment(edit, source.profile);
      if (edit.moment.time == null) return response.status(400).json({error:'转折画面已被剪掉或进入片尾，请重新选择音乐落点。'});
    }
    const voice = voiceVersionId && source.narrationVersions?.find(v=>v.id === voiceVersionId);
    if ((!flexible && !validCuts(first,second)) || (voiceVersionId && !voice)) return response.status(400).json({error:'切点或配音版本无效。'});
    const storyboard = structuredClone(source.storyboard);
    try {
      storyboard.shots = flexible ? retimeSequence(storyboard,edit?.lengths || request.body.lengths).shots : pacedShots(storyboard.shots,first,second);
    } catch(e) { return response.status(400).json({error:e.message}); }
    if (voice) for (const shot of storyboard.shots) shot.voiceover = voice.cues.find(c => c.shotId === shot.id)?.text || '';
    if (edit) for (const shot of storyboard.shots) shot.voiceover = edit[shot.id]?.line || '';
    const attempts = source.selectedShots.map(s => source.attempts.find(a => a.shotId === s.shotId && a.number === s.attemptNumber));
    if (attempts.some(a=>!a?.videoUrl)) return response.status(409).json({error:'无法读取全部原片。'});
    const format = primaryFormat(source);
    const sourceOutput=voice?.outputs[format] || source.finishedOutputs?.[source.directorOutputKey] || primaryOutput(source);
    const previous=source.impact?.[impactKey(sourceOutput)];
    const sourceImpact=previous?.version===impactVersion && previous.output===sourceOutput.videoUrl ? previous : undefined;
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const job = {
      id, storyboard, createdAt:now, status:'composing', stage:'composition', progress:95,
      product:source.product, referencePath:source.referencePath, assetId:source.assetId, model:source.model,
      profile:source.profile, seed:source.seed, mode:source.mode, directorPlan:source.directorPlan, planProvenance:source.planProvenance,
      renderPolicy:source.renderPolicy, motionPolicy:source.motionPolicy, titlePolicy:source.titlePolicy,
      selectedShots:source.selectedShots, selectedAttempt:source.selectedAttempt, attempts:source.attempts.map(a=>({...a,reused:true})),
      duration:15, outputFormat:format, narrationEnabled:Boolean(voice || source.narrationEnabled),
      narrationVoice:voice?.voice || source.narrationVoice, narrationEngine:voice ? narrationEngine(voice.voice).id : source.narrationEngine,
      voiceBed:voice?.bed ?? source.voiceBed,
      voiceOffsets:Object.fromEntries(storyboard.shots.flatMap(s=>{
        const offset = (voice ? voice.offsets : source.voiceOffsets)?.[s.id];
        return Number.isFinite(offset) && offset <= s.end_seconds-s.start_seconds-0.5 ? [[s.id,offset]] : [];
      })),
      ...(edit && {
        directorCut: edit, narrationEnabled: roles.some(id=>edit[id].line),
        narrationVoice:edit.voice, narrationEngine:narrationEngine(edit.voice).id,
        voiceOffsets:Object.fromEntries(roles.map(id=>[id,edit[id].offset])),
      }),
      recut:{sourceJobId:source.id,sourceOutput,sourceImpact,first,second},
      needsReview:source.mode==='audit' && attempts.some(a=>!a.review?.approved),
      logs:[{stage:'ffmpeg',message:'沿用原片，重新安排镜头、现场声和口播',time:now}],
    };
    runningExports.add(source.id);
    jobs.set(id,job);
    try {
      const tracks = await composeAd(job,attempts,source.referencePath,path.join(mediaRoot,id+'.mp4'),outputFormats[format]);
      const output = {format,width:outputFormats[format].width,height:outputFormats[format].height,
        videoUrl:'/media/'+id+'.mp4',fileName:source.product.name+'-节奏调整版.mp4',captionsUrl:tracks.captionsUrl,framing:tracks.framing};
      if (edit) {
        const cues = tracks.narration?.cues || [];
        const missed = roles.filter(id=>edit[id].line && !cues.some(c=>c.shotId===id && c.spoken));
        if (missed.length) {
          const error = '未生成完整口播，请提前入声或缩短第 ' + missed.map(id=>roles.indexOf(id)+1).join('、') + ' 镜台词，再试一次。';
          await updateJob(job,{status:'failed',stage:'error',error});
          return response.status(422).json({error});
        }
        const captionMotion = cues.length > 0;
        const placement=edit.placement || 'left';
        const key = finishVersionKey(null,edit.music,placement,{captionMotion});
        const packaged = await renderPackage({job,shots:attempts,format:outputFormats[format],formatName:format,
          source:output,soundtrack:edit.music,placement,transition:'cut',audioCuts:[],captionMotion,
          captionEdits:[],cues,baseKey:key,configurationKey:key,key,mediaRoot,composeAd});
        job.finishedOutputs = {[key]:packaged};
        job.directorOutputKey = key;
      }
      await updateJob(job,{...tracks,...output,outputs:{[format]:output},status:'completed',stage:'ready',progress:100,
        completedAt:new Date().toISOString(),elapsedMs:Date.now()-Date.parse(now),message:'已另存节奏调整版'});
      startFilmCheck(job);
      response.status(201).json({job:publicJob(job)});
    } catch (error) {
      console.error('重新剪辑失败',error.message);
      await updateJob(job,{status:'failed',stage:'error',error:'无法重新剪辑，原版已保留。'});
      response.status(500).json({error:job.error});
    } finally { runningExports.delete(source.id); }
  });
}
