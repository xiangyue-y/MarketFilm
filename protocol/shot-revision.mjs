export function shotReferenceFrames(job, shotId) {
  const shots = job.storyboard?.shots.filter((shot) => shot.kind === 'wan') || [];
  const index = shots.findIndex((shot) => shot.id === shotId);
  if (index < 0) return [];
  return shots.slice(Math.max(0, index - 1), index + 2).flatMap((shot) => {
    const selected = job.selectedShots?.find((item) => item.shotId === shot.id);
    const attempt = job.attempts?.find((item) => item.number === selected?.attemptNumber && item.shotId === shot.id);
    return (attempt?.review?.frames || []).flatMap(({ time, url }, frameIndex) => (
      Number.isFinite(time) && /^\/media\/[\w-]+-frames\/frame-\d+\.jpg$/.test(url)
        ? [{ id: `${shot.id}:${frameIndex}`, shotId: shot.id, order: shot.order, time, url }]
        : []
    ));
  });
}
