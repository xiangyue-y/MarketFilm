import { useState } from 'react';
import { ArrowUpRight, Clapperboard } from 'lucide-react';
import './studio.css';

export function RetakeDecision({ job, onEdit, onInspect }) {
  const review = job.studioReview;
  const [advice, setAdvice] = useState(job.directorAdvice);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');
  if (!review || review.pending) return null;
  const revision = job.userRevision;
  async function consult() {
    setError('');
    setWaiting(true);
    try {
      const response = await fetch('/api/jobs/' + job.id + '/rethink', { method: 'POST' });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || '暂时无法取得建议');
      setAdvice(result.advice);
    } catch (e) {
      setError(e.message);
    } finally {
      setWaiting(false);
    }
  }
  return (
    <section className="retake-decision" aria-label="审片证据">
      <div className="decision-pair">
        {[review.before, review.after].map(
          (e, i) =>
            e && (
              <figure key={i}>
                {e.url && (
                  <button
                    type="button"
                    disabled={!Number.isFinite(e.time)}
                    onClick={() => onInspect(e)}
                    aria-label={i ? '定位补拍版证据' : '定位首版证据'}
                  >
                    <img src={e.url} loading="lazy" alt="" />
                    <span>定位画面</span>
                  </button>
                )}
                <figcaption>
                  <strong>
                    {i ? '补拍版' : '首版'}
                    {Number.isFinite(e.time) ? ' · ' + e.scope + ' ' + e.time.toFixed(2) + ' 秒' : ''}
                  </strong>
                  {e.description || '未取得本镜证据'}
                </figcaption>
              </figure>
            ),
        )}
      </div>
      {review.canRethink && (
        <>
          {advice ? (
            <div className="decision-advice">
              <b>{advice.kind === 'draft' ? '导演建议' : '需要人工判断'}</b>
              <p>{advice.reason}</p>
              {advice.feedback && <p>{advice.feedback}</p>}
              {advice.events?.length > 0 && (
                <details>
                  <summary>导演查看了什么</summary>
                  {advice.events.map((event, i) => (
                    <p key={i}>
                      {event.title} · {event.summary}
                    </p>
                  ))}
                </details>
              )}
            </div>
          ) : (
            <button type="button" className="text-button" onClick={consult} disabled={waiting}>
              <Clapperboard size={15} />
              {waiting ? '导演正在对照两版画面…' : '让导演换一种拍法'}
            </button>
          )}
          {error && <p role="alert">{error}</p>}
          <button
            type="button"
            className="text-button"
            onClick={() => onEdit(revision.shotId, advice?.feedback || review.after?.repair || '',
              review.after?.time, review.after?.scope === '成片' ? 'final' : 'raw')}
          >
            {advice?.feedback ? '带入建议并编辑' : '自己修改这一镜'}
            <ArrowUpRight size={15} />
          </button>
          <small>只提供建议。编辑后由你决定是否提交重拍。</small>
        </>
      )}
    </section>
  );
}
