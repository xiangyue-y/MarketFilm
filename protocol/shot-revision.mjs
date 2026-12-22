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

export function continuityChecks(selectedShots, attempts) {
  return selectedShots.slice(1).flatMap((selected, index) => {
    const previous = selectedShots[index];
    const take = attempts.find((attempt) => attempt.number === selected.attemptNumber);
    const anchor = take?.continuity;
    if (!anchor?.sourceVideoUrl || !anchor.usedForGeneration || anchor.shotId !== previous.shotId
        || anchor.sourceVideoUrl === previous.videoUrl) return [];
    return [{ shotId: selected.shotId, previousShotId: previous.shotId }];
  });
}

// A matched cut may inherit the actual end state. Never propagate a rejected frame.
// Explicit guides and changes of setting take precedence over automatic references.
export function previousFrameUse({ explicitStart, independentScene, matchCamera, appearance, review, audited }) {
  if (explicitStart || independentScene) return 'review-only';
  if (!matchCamera) return appearance && (!audited || review?.approved) ? 'appearance' : 'review-only';
  if (!audited) return 'reference';
  return review?.approved && review.endingCheck?.state === 'intact' && review.frames?.length ? 'start' : 'review-only';
}
