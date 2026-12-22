import {test} from 'node:test';
import assert from 'node:assert/strict';
import {unzipSync} from 'fflate';
import {projectProgress, releaseVersions, releaseArchive, releaseCheck, releaseMedia} from '../src/project-delivery.mjs';
import {filmReviewVersion} from '../protocol/film-review.mjs';

const main={videoUrl:'/media/main.mp4',captionsUrl:'/media/main.vtt',format:'16:9'};
const director={videoUrl:'/media/director.mp4',subtitleFileUrl:'/media/edit.vtt',format:'16:9'};
const other={videoUrl:'/media/other.mp4',format:'1:1'};
const job={id:'sample-id',storyboard:{},status:'completed',outputFormat:'16:9',...main,product:{name:'测试/音箱'},
  outputs:{'16:9':main},directorOutputKey:'cut',finishedOutputs:{cut:director,square:other},
  filmReviews:{'main.mp4':{version:filmReviewVersion,verdict:'blocked',issues:[{time:0,severity:'major'}]}}};
const archive={job,output:director,copy:'  新的文案 ',cover:new Blob(['photo']),video:new Blob(['movie'])};
const vtt=(text='WEBVTT\n\n00:00:01.400 --> 00:00:02.700\n第一句\n第二行\n')=>new Response(text,{headers:{'Content-Type':'text/vtt'}});
test('项目的失败任务、重拍候选或缺失记录不能取代可播放的上版成片',()=>{
  for(const entry of [undefined,{status:'failed'},{...job,userRevision:{adoption:'candidate'}},{...job,compositionWarning:true},{status:'generating'}]){
    const state=projectProgress({runs:['new','old'],draft:{page:'storyboard'}},new Map([['new',entry],['old',job]]));
    assert.equal(state.playable.id,job.id);
    assert.equal(state.latest,entry);
    assert.equal(state.stage,'分镜');
  }
});
test('质检按视频文件匹配，不能沿用其他画幅或旧版结果',()=>{
  const list=releaseVersions(job);
  assert.equal(list.size,3);
  assert.equal(releaseCheck(job,main).issue.time,0);
  assert.deepEqual(releaseCheck(job,director).request,{dry:false});
  assert.equal(releaseCheck(job,other).request,null);
  assert.equal(releaseCheck(job,other).caution,true);
  const voice={videoUrl:'/media/voice.mp4'};
  const revised={...job,narrationVersions:[{id:'new',outputs:{'16:9':voice}}]};
  assert.deepEqual(releaseCheck(revised,releaseVersions(revised).get(voice.videoUrl)).request,{voiceVersionId:'new'});
});
test('交付包只使用当前版字幕，缺少独立字幕时不挪用原版',async()=>{
  const output={...director,subtitleFileUrl:main.captionsUrl};
  const zipped=await releaseArchive({...archive,output,request:async url=>{assert.equal(url,director.subtitleFileUrl);return vtt()}});
  assert(!zipped.name.includes('/'));
  const files=unzipSync(zipped.data);
  assert.equal(new TextDecoder().decode(files['发布文案.txt']),'新的文案');
  assert.equal(new TextDecoder().decode(files['字幕.vtt']),await vtt().text());
  assert.equal(new TextDecoder().decode(files['字幕.srt']),'1\r\n00:00:01,400 --> 00:00:02,700\r\n第一句\r\n第二行\r\n');
  const silent=await releaseArchive({...archive,output:other});
  assert.deepEqual(Object.keys(unzipSync(silent.data)).sort(),['封面.jpg','广告.mp4','发布文案.txt'].sort());
  const fixed = {...director, videoUrl: '/media/frame-fixed.mp4'};
  const repaired = {...job, frameNotes: [{videoUrl:director.videoUrl, status:'adopted', repair:{output:fixed, technical:{status:'pass'}}}]};
  assert.match(releaseCheck(repaired,fixed).label,/通过逐帧文件检查/);
  const fixedBundle = await releaseArchive({...archive,job:repaired,output:fixed,request:async url=>{assert.equal(url,director.subtitleFileUrl);return vtt()}});
  assert.ok(unzipSync(fixedBundle.data)['广告.mp4']);
});
test('重拍待确认、文件失效、字幕错误或空文案时停止生成发布包',async()=>{
  await assert.rejects(releaseArchive({...archive,job:{...job,userRevision:{adoption:'candidate'}}}),/重新确认/);
  await assert.rejects(releaseArchive({...archive,output:{videoUrl:'/media/missing.mp4'}}),/重新确认/);
  await assert.rejects(releaseArchive({...archive,copy:'  '}),/文案/);
  await assert.rejects(releaseArchive({...archive,request:async()=>vtt('bad')}),/字幕内容/);
  await assert.rejects(releaseArchive({...archive,request:async()=>new Response('',{status:404})}),/字幕读取/);
  await assert.rejects(releaseMedia('/api/jobs','video/mp4'),/地址/);
});

test('带有接缝告警的修复候选须采用后才可打包，并保留问题时间',async()=>{
  const fixed={...director,videoUrl:'/media/frame-fixed.mp4'};
  const note={videoUrl:director.videoUrl,status:'open',first:24,last:47,
    repair:{output:fixed,technical:{status:'pass'},seamCheck:{status:'review',jumps:['exit']}}};
  const repaired={...job,frameNotes:[note]};
  const check=releaseCheck(repaired,fixed);
  assert.equal(check.repairPending,true);
  assert.equal(check.issue.time,47/24);
  await assert.rejects(releaseArchive({...archive,job:repaired,output:fixed}),/确认/);
  note.status='adopted';
  assert.equal(releaseCheck(repaired,fixed).pending,false);
  assert.equal(releaseCheck(repaired,fixed).caution,true);
  assert.ok((await releaseArchive({...archive,job:repaired,output:fixed,request:async()=>vtt()})).data.length);
});
