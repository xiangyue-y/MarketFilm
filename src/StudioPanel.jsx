import StudioPreference from './StudioPreference.jsx';
import { useState } from 'react';
import { Clapperboard, Film, ScanEye, LockKeyhole, ChevronRight } from 'lucide-react';
import './studio.css';

const roles = {
  director: ['创意导演', Clapperboard],
  producer: ['制作执行', Film],
  reviewer: ['独立审片', ScanEye],
};
export function RepairBudget({ value, onChange }) {
  return (
    <label className="studio-budget">
      自动补拍上限
      <select value={value} onChange={(e) => onChange(Number(e.target.value))}>
        <option value={0}>仅审片</option>
        <option value={1}>一次</option>
        <option value={2}>两次</option>
      </select>
      <small>
        {value === 2
          ? '同一镜头逐轮复核，没有新拍法就停止。'
          : value
            ? '仅重拍未锁定的问题镜头。'
            : '保留首版，问题交给你处理。'}
      </small>
    </label>
  );
}
export function StudioSettings({ shots, plan, locks, setLocks, repairLimit, setRepairLimit }) {
  return (
    <section className="studio-bar studio-options" aria-label="协作设置">
      <div>
        <strong>哪些镜头保持原方案？</strong>
        <p>仅调整未锁定的拍法，每轮保留完整版本。</p>
        <RepairBudget value={repairLimit} onChange={setRepairLimit} />
      </div>
      <div className="studio-locks">
        {shots
          .filter((s) => s.kind === 'wan')
          .map((shot) => {
            const fixed =
              !!shot.start_frame_asset_id ||
              !!(plan?.[shot.id] && shot.visual_prompt !== plan[shot.id].visualPrompt);
            const locked = fixed || locks.includes(shot.id);
            return (
              <button
                type="button"
                key={shot.id}
                disabled={fixed}
                aria-pressed={locked}
                title={fixed ? '已指定首帧或编辑拍法，自动锁定' : locked ? '解除锁定' : '锁定拍法'}
                onClick={() =>
                  setLocks((old) => (locked ? old.filter((id) => id !== shot.id) : [...old, shot.id]))
                }
              >
                {locked ? <LockKeyhole size={13} /> : <span>{shot.order}</span>}
                {shot.label}
                {locked ? ' · 已锁定' : ''}
              </button>
            );
          })}
      </div>
    </section>
  );
}

export function StudioPanel({ job, onOpen, onUpdate }) {
  const studio = job.studio;
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!studio) return null;
  const running = !['completed', 'failed'].includes(job.status);
  const events = studio.events || [];
  const focus = selected || '';
  const retakeIndex = events.findIndex((e) => e.name === 'retake' && e.state === 'done');
  const visible = events
    .map((event, index) => {
      const second = retakeIndex >= 0 && index > retakeIndex;
      const id = second ? studio.candidateId : job.id;
      if (!id || event.state !== 'done' || !['overview', 'cuts'].includes(event.name)) return event;
      return {
        ...event,
        title:
          (second
            ? '补拍第 ' +
              events.slice(0, index).filter((e) => e.name === 'retake' && e.state === 'done').length +
              ' 轮'
            : '首版') +
          ' · ' +
          event.title,
        preview: event.preview || '/media/' + id + '-blind-' + event.name + '.jpg',
      };
    })
    .filter((e) => !focus || e.role === focus);
  const repair = studio.firstReview?.kind === 'repair' ? studio.firstReview : null;
  const target = job.storyboard?.shots.find((s) => s.id === repair?.shotId);
  const hasCandidate = studio.candidateId && (studio.candidateReady ?? retakeIndex >= 0);
  const last = events.at(-1);
  const report = job.filmReviews?.[job.videoUrl?.split('/').at(-1)];
  const blocked = !running && !hasCandidate && report?.verdict === 'blocked' && report.summary;
  const status = running
    ? studio.stopRequested
      ? '正在停止后续操作'
      : roles[studio.phase]?.[0] || '等待制作'
    : studio.selection === 'original'
      ? '已保留首版'
      : studio.selection === 'retake'
        ? '已采用补拍版 · 当前为首版'
        : job.status === 'failed'
          ? '未完成'
          : studio.outcome === 'pass'
            ? '审片通过'
            : studio.outcome === 'candidate'
              ? '补拍版待确认'
              : blocked
                ? '整片检查未通过'
                : '需要你确认';
  async function resume() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/jobs/' + job.id + '/resume-review', { method: 'POST' });
      const body = await res.json();
      if (!res.ok) throw Error(body.error || '无法恢复审片');
      onUpdate(body.job);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function act(id = studio.candidateId) {
    setBusy(true);
    setError('');
    try {
      const res = running
        ? await fetch('/api/jobs/' + job.id + '/stop-studio', { method: 'POST' })
        : await fetch('/api/jobs/' + id);
      const body = await res.json();
      if (!res.ok) throw Error(body.error || '暂时无法操作');
      if (!running) {
        if (!body.job?.videoUrl) throw Error('补拍版尚未合成，首版仍可查看。');
        onOpen(body.job);
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="studio-bar" aria-label="协作记录">
      <div className="studio-line">
        <strong aria-live="polite">{status}</strong>
        {running ? (
          <button
            className="text-button"
            type="button"
            onClick={() => act()}
            disabled={busy || studio.stopRequested}
          >
            当前工具结束后停止
          </button>
        ) : hasCandidate && onOpen && !(studio.options?.length > 1) ? (
          <button type="button" className="text-button" disabled={busy} onClick={() => act()}>
            查看补拍版 <ChevronRight size={13} />
          </button>
        ) : null}
      </div>
      {studio.reviewInterrupted && onUpdate && !running && (
        <button type="button" className="text-button" onClick={resume} disabled={busy}>
          仅恢复审片 · 不重拍
        </button>
      )}
      {!running && onOpen && studio.options?.length > 1 && (
        <div className="studio-locks">
          {studio.options.map((o) => (
            <button type="button" key={o.id} disabled={busy} onClick={() => act(o.id)}>
              第 {o.number} 轮 · {o.chosen ? '已采用' : o.verdict === 'pass' ? '通过' : '需确认'}
            </button>
          ))}
        </div>
      )}
      {studio.usedPreference && <small>本次已向导演和制作提供历史拍摄偏好。</small>}
      {studio.preflight?.length > 0 && (
        <details>
          <summary>拍摄风险与选择 · {studio.preflight.length} 镜</summary>
          {studio.preflight.map((a) => (
            <p key={a.shotId}>
              <b>
                {a.label} · {a.risk.label}
                {a.locked ? ' · 已锁定' : ''}
              </b>
              <br />
              {a.risk.total > 0 && (
                <>
                  同类动作 {a.risk.flagged}/{a.risk.total} 条未通过单镜检查，可能含其他原因。
                  <br />
                </>
              )}
              同素材同类动作，曾保留首版 {a.original} 次，采用补拍 {a.retake} 次。
              <br />
              备选拍法 · {a.alternative}
            </p>
          ))}
          {studio.strategy && (
            <p>
              {studio.strategy.kind === 'keep' ? '保留原方案' : '调整拍法'} · {studio.strategy.reason}
            </p>
          )}
        </details>
      )}
      {target && (
        <p>
          <b>首版退修 · {target.label}</b>　{repair.reason}
        </p>
      )}
      <p>
        {!running && hasCandidate && '补拍版 · '}
        {running
          ? (last?.state === 'running' ? last.reason : last?.summary) || job.message
          : blocked || studio.summary}
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="studio-roles">
        {Object.entries(roles).map(([key, [label, Icon]]) => {
          const log = events.filter((e) => e.role === key);
          const current = running && studio.phase === key;
          return (
            <button
              type="button"
              key={key}
              disabled={!log.length}
              data-live={current}
              aria-pressed={key === focus}
              onClick={() => setSelected(focus === key ? '' : key)}
            >
              <Icon size={15} />
              <span>{label}</span>
              <small>{current ? '进行中' : log.length ? log.length + ' 项记录' : '等待'}</small>
            </button>
          );
        })}
      </div>
      <details key={focus} open={!!focus}>
        <summary>
          {focus ? roles[focus][0] + '的操作' : '查看协作记录'} · {visible.length}
        </summary>
        <ol>
          {visible.map((e, i) => (
            <li key={i} data-state={e.state}>
              <div className="studio-line">
                <b>{e.title}</b>
                <small>
                  {roles[e.role][0]} ·{' '}
                  {e.state === 'running'
                    ? '执行中'
                    : e.state === 'error'
                      ? '未完成'
                      : e.elapsedMs >= 1000
                        ? (e.elapsedMs / 1000).toFixed(1) + ' 秒'
                        : '完成'}
                </small>
              </div>
              <p>{e.reason}</p>
              {e.summary && e.summary !== e.title && <p>{e.summary}</p>}
              {e.preview && (
                <details>
                  <summary>查看当时的抽帧</summary>
                  <img className="studio-proof" src={e.preview} alt={e.title} loading="lazy" />
                </details>
              )}
              {e.args?.observation && <p>盲看记录 · {e.args.observation}</p>}
              {e.args?.method && <p>执行建议 · {e.args.method}</p>}
            </li>
          ))}
        </ol>
      </details>
      {!running && job.assetId && onOpen && <StudioPreference key={job.id} id={job.id} />}
    </section>
  );
}
