import { useEffect, useState } from 'react';
import { SynchronizedComparison } from './VideoWorkspace.jsx';

export default function StudioComparison() {
  const [pairs, setPairs] = useState([]);
  const [available, setAvailable] = useState([]);
  const [sources, setSources] = useState([]);
  async function control(source) {
    setPending(source.id);
    setError('');
    try {
      const res = await fetch('/api/studio/control/' + source.id, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw Error(data.error);
      setSources((old) => old.map((item) => (item.id === source.id ? { ...item, pending: data.id } : item)));
    } catch (e) {
      setError(e.message || '未能创建对照');
    } finally {
      setPending('');
    }
  }
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  async function measure(id) {
    setPending(id);
    setError('');
    try {
      const response = await fetch('/api/studio/comparisons/' + id, { method: 'POST' });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      setPairs((rows) => [result.pair, ...rows]);
      setIndex(0);
      setAvailable((items) => items.filter((item) => item.id !== id));
    } catch (e) {
      setError(e.message || '未取得对照结果。');
    } finally {
      setPending('');
    }
  }
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/studio/comparisons', { signal: controller.signal })
      .then((r) => r.json())
      .then((data) => {
        setPairs(data.pairs || []);
        setAvailable(data.available || []);
        setSources(data.sources || []);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('无法读取对照结果。');
      });
    return () => controller.abort();
  }, []);
  const pair = pairs[index];

  return (
    <details className="studio-bar" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>原流程与三 Agent · 同条件首版对照（{pairs.length} 组）</summary>
      {error && <p role="alert">{error}</p>}
      {!pair && !available.length && (
        <p>尚无匹配的两版。将同一份 15 秒分镜、相同种子分别用于固定流程与三 Agent，每镜各生成一条首版原片。</p>
      )}
      {sources.length > 0 && (
        <details>
          <summary>为已有协作成片补做固定流程对照</summary>
          <p>沿用协作前的原始分镜、素材、种子和配音配置。提交后会实际生成原片，完成后重新打开本页评估。</p>
          {sources.map((s) => (
            <p key={s.id}>
              {s.name} · 种子 {s.seed}{' '}
              {s.pending ? (
                <a href={'/?film=' + s.pending}>查看固定流程任务</a>
              ) : (
                <button className="text-button" type="button" disabled={!!pending} onClick={() => control(s)}>
                  生成 {s.shots} 镜对照版
                </button>
              )}
            </p>
          ))}
        </details>
      )}
      {available.map((a) => (
        <p key={a.id}>
          {a.name} · 种子 {a.seed}{' '}
          <button type="button" className="text-button" disabled={!!pending} onClick={() => measure(a.id)}>
            {pending === a.id ? '评估中…' : '用 GPT 与外观指标评估首版'}
          </button>
        </p>
      ))}
      {open && pair && (
        <>
          {pairs.length > 1 && (
            <label>
              选择实验{' '}
              <select value={index} onChange={(e) => setIndex(Number(e.target.value))}>
                {pairs.map(([a, b], i) => (
                  <option key={b.id} value={i}>
                    {a.product} · {b.variant || '初版协作'} · {i + 1}
                  </option>
                ))}
              </select>
            </label>
          )}
          <p>
            {pair[1].variant || '初版协作'} · {pair[0].product} · {pair[0].model} · {pair[0].format} · 种子{' '}
            {pair[0].seed} · 每版生成 {pair[0].shots} 镜，不含后续补拍。
          </p>
          <SynchronizedComparison
            key={pair[1].id}
            before={pair[0]}
            after={pair[1]}
            beforeLabel="原流程"
            afterLabel="三 Agent"
          />
          <div className="decision-pair">
            {pair.map((row, i) => (
              <section key={row.id}>
                <h3>{i ? '三 Agent' : '原流程'}</h3>
                <p>
                  目标呈现 {row.assessment.goal}/5 · 连贯性 {row.assessment.continuity}/5
                </p>
                <p>
                  外观相似度 {row.similarity ?? '无有效样本'} · 可定位 {row.coverage} · 低运动 {row.low}
                </p>
                <p>{row.assessment.evidence}</p>
              </section>
            ))}
          </div>
          <p>
            同商品、相同原始分镜与配音配置。GPT 独立读取每版 12 帧，评分不代表观众偏好。外观采用 DINOv2
            余弦相似度，低运动统计帧差低于 1% 的区间。
          </p>
        </>
      )}
    </details>
  );
}
