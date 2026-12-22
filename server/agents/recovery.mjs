// Restore only local artifacts. A process restart must never enqueue a new render.
export function recoverStudio(job, hasFilm) {
  if ((!job.studio && !job.studioParent) || ['completed', 'failed'].includes(job.status)) return;
  const message = hasFilm
    ? '协作已中断，保留已合成的视频，请人工确认。'
    : job.storyboard
      ? '制作已中断，可以从已有分镜继续。'
      : '策划已中断，可以从商品需求继续。';
  if (job.studio) {
    job.studio.reviewInterrupted = Boolean(
      hasFilm &&
        job.studio.plan &&
        !job.studio.candidateId &&
        !job.studio.stopRequested &&
        !job.studio.firstReview,
    );
    for (const e of job.studio.events) {
      if (e.state === 'running')
        Object.assign(e, { state: 'error', summary: '服务中断，本次操作未确认完成。' });
    }
    Object.assign(job.studio, { phase: hasFilm ? 'done' : 'stopped', outcome: 'manual', summary: message });
  }
  Object.assign(
    job,
    hasFilm
      ? {
          status: 'completed',
          stage: 'ready',
          progress: 100,
          needsReview: true,
          message,
          completedAt: job.completedAt || job.updatedAt,
        }
      : { status: 'failed', stage: 'error', message, error: message },
  );
}
