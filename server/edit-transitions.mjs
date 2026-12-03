const fps = 24;
const halfDissolveFrames = 3;

export function dissolveTimeline(filters, labels, segments) {
  const boundaries = segments.slice(1).map((segment, index) => segment.shotId !== segments[index].shotId);
  const lengths = segments.map(({ duration }) => Math.round(duration * fps));
  const names = labels.map((label, index) => {
    const start = boundaries[index - 1] ? halfDissolveFrames : 0;
    const stop = boundaries[index] ? halfDissolveFrames : 0;
    const name = 'transition' + index;
    // Padding restores the frame budget and permits a dissolve centered on the original cut.
    filters.push(`${label}fps=${fps},tpad=stop_mode=clone:stop=${lengths[index]},trim=end_frame=${lengths[index]},` +
      `tpad=start_mode=clone:start=${start}:stop_mode=clone:stop=${stop},format=yuv444p,settb=1/${fps},setpts=N[${name}]`);
    return name;
  });
  let joined = names[0];
  let duration = lengths[0];
  for (let index = 1; index < names.length; index++) {
    const output = 'joined' + index;
    const inputs = `[${joined}][${names[index]}]`;
    if (boundaries[index - 1]) {
      const offset = (duration - halfDissolveFrames) / fps;
      const overlap = 2 * halfDissolveFrames / fps;
      filters.push(`${inputs}xfade=transition=fade:duration=${overlap}:offset=${offset}[${output}]`);
    } else {
      filters.push(`${inputs}concat=n=2:v=1:a=0,settb=1/${fps},setpts=N[${output}]`);
    }
    joined = output;
    duration += lengths[index];
  }
  filters.push(`[${joined}]trim=end_frame=${duration},format=yuv420p,settb=1/${fps},setpts=N[montage]`);
}
