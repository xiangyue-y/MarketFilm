// Describe a physical state independently from the movement that follows it.
const limits = {subject:220,cast:220,world:220,look:220,proof:100,filmingRisk:100,motion:1000, camera:160, before:160, performance:160, after:160, continuity:160, requirement:240};
export function normalizeFrameContext(input) {
  if (input == null) return undefined;
  if (typeof input !== 'object' || Array.isArray(input)) throw new Error('首帧导演要求无效。');
  const context = {};
  for (const [key,limit] of Object.entries(limits)) {
    const value = input[key];
    if (value == null) continue;
    if (typeof value !== 'string' || value.length > limit) throw new Error('首帧导演要求不符合长度限制。');
    if (value.trim()) context[key] = value.trim();
  }
  return context;
}

export function openingRequest(shot, plan, format, sourceId, continuityId, feedback, direction) {
  if (shot.kind !== 'wan' || shot.reference_mode === 'scene' || !shot.visual_prompt?.trim()) return null;
  const d = plan?.visualPrompt === shot.visual_prompt && !plan.edited ? plan : null;
  const context = normalizeFrameContext({...direction,proof:d?.marketing?.proof,filmingRisk:d?.marketing?.filmingRisk,motion:shot.visual_prompt,camera:d?.camera,before:d?.before,
    performance:d?.performance,after:d?.after,continuity:d?.continuity,requirement:d?.note});
  return {mode:'storyboard',count:1,format,sourceId,shotLabel:shot.label,prompt:d?.frame_prompt || shot.visual_prompt,
    context,feedback,continuityId};
}

export const frameCriteria = { identity:'主体外观', composition:'机位与构图', readiness:'动作起点', space:'运动空间' };
export function frameVerdict(result) {
  const checks = Object.fromEntries(Object.keys(frameCriteria).map(k=>[k,
    ['pass','fail','uncertain'].includes(result[k]) ? result[k] : 'uncertain']));
  return {checks,approved:Object.values(checks).every(v=>v==='pass')};
}
