export const devices = { mystery:'悬念揭晓', contrast:'前后反差', metaphor:'视觉隐喻', journey:'情绪递进', montage:'节奏蒙太奇', demonstration:'使用演示' };
export const joins = { open:'开场', match:'同机位接拍', appearance:'换机位延续外观', cut:'独立切镜' };
export function shotIds(n) {
  if (!Number.isInteger(n) || n<2 || n>5) throw new Error('请选择 2–5 个镜头。');
  return ['hook', ...['hero','bridge','accent'].slice(0,n-2), 'detail'];
}
export function lengthsFor(n, requested) {
  const min = Array.from({length:n},(_,i)=> i===n-1 ? 3 : 2);
  const max = n===2 ? 8 : 6;
  const lengths = min.map((x,i)=>Math.min(max,Math.max(x,Math.round(requested[i])||x)));
  let delta = 15-lengths.reduce((a,b)=>a+b,0);
  while (delta) {
    const room = lengths.map((x,i)=>delta>0 ? max-x : x-min[i]);
    const i = room.indexOf(Math.max(...room));
    lengths[i] += Math.sign(delta);
    delta -= Math.sign(delta);
  }
  return lengths;
}
export function checkSequence(board) {
  const shots = board.shots.slice(0,-1), ids = shotIds(shots.length);
  const cta = board.shots.at(-1);
  const lengths = shots.map((s,i)=>s.end_seconds-s.start_seconds+(i===shots.length-1?2:0));
  const expected = lengthsFor(shots.length,lengths);
  if (!board.campaign.story_turn || !ids.includes(board.campaign.direction.proofId) ||
      cta.id!=='cta' || cta.kind!=='text' || cta.start_seconds!==13 || cta.end_seconds!==15 ||
      cta.reference_mode || cta.camera_transition || cta.start_frame_asset_id || cta.reference_asset_id ||
      board.shots.some((s,i)=>s.order!==i+1 || s.start_seconds!==(board.shots[i-1]?.end_seconds??0)) ||
      shots.some((s,i)=>s.id!==ids[i] || s.kind!=='wan' || lengths[i]!==expected[i] || !s.visual_prompt.trim() ||
        s.reference_asset_id || (s.reference_mode && (i!==0 || s.start_frame_asset_id || s.id===board.campaign.direction.proofId)) ||
        (i===0 ? s.camera_transition : !s.camera_transition))) throw new Error('分镜顺序、时长、素材或卖点镜头不符合导演方案。');
  return board;
}
export function moveCut(board,index,second) {
  if(!Number.isInteger(index)||index<0||index>=board.shots.length-2)throw new Error('切点无效。');
  const next=structuredClone(board);
  next.shots[index].end_seconds=second;
  next.shots[index+1].start_seconds=second;
  return checkSequence(next);
}

export function cutLengths(board) {
  return board.shots.slice(0,-1).map(s=>s.end_seconds-s.start_seconds+(s.id==='detail'?2:0));
}
export function retimeSequence(board,lengths) {
  if(!Array.isArray(lengths)||lengths.length!==board.shots.length-1 ||
     lengths.some(n=>!Number.isInteger(n)) || lengths.reduce((a,b)=>a+b,0)!==15)throw Error('镜头总长应为 15 秒。');
  let t=0;
  const shots=board.shots.map((shot,i)=>{
    if(shot.id==='cta')return shot;
    const start_seconds=t;
    t+=lengths[i];
    return {...shot,start_seconds,end_seconds:shot.id==='detail'?13:t};
  });
  return checkSequence({...board,shots});
}
