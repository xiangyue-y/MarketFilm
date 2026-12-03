import { useEffect, useRef, useState } from 'react';
import { Activity, CircleAlert, LoaderCircle } from 'lucide-react';
import { appearanceCue, matchingSignal, motionCue } from '../protocol/visual-diagnostics.mjs';

const unavailableLabels = {
  model_missing: '尚未安装商品相似度模型',
  reference_missing: '商品参考图已不可用',
  unavailable: '商品定位或相似度计算暂不可用',
  unclear: '当前取样无法确认商品位置',
};
const secondsLabel = (seconds) => Number(seconds.toFixed(3)).toString();

function chartTicks(duration) {
  const step = duration <= 6 ? 1 : 2;
  const ticks = Array.from({ length: Math.floor(duration / step) + 1 }, (_, index) => index * step);
  return [...ticks.filter((time) => time <= duration - 0.6), duration];
}

function describeAppearance(point) {
  if (Number.isFinite(point?.similarity)) return point.similarity.toFixed(3);
  if (point?.presence === 'missing') return '定位显示商品未入画';
  return '商品位置待确认';
}

function SignalTrace({ points, field, duration, min, max, threshold }) {
  const canvas = useRef(null);
  useEffect(() => {
    const element = canvas.current;
    const context = element.getContext('2d');
    if (!context) return undefined;
    function draw() {
      const ratio = window.devicePixelRatio || 1;
      const width = element.clientWidth;
      const height = element.clientHeight;
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      context.scale(ratio, ratio);
      const x = (time) => time / duration * (width - 2) + 1;
      const y = (value) => height - 5 - (value - min) / (max - min) * (height - 10);
      context.lineWidth = 1;
      context.strokeStyle = '#e5e7f0';
      for (const time of chartTicks(duration)) {
        context.beginPath();
        context.moveTo(x(time), 0);
        context.lineTo(x(time), height);
        context.stroke();
      }
      context.strokeStyle = '#b7bed3';
      context.setLineDash([3, 4]);
      context.beginPath();
      context.moveTo(0, y(threshold));
      context.lineTo(width, y(threshold));
      context.stroke();
      context.setLineDash([]);
      const color = field === 'similarity' ? '#534db5' : '#187962';
      context.strokeStyle = color;
      context.fillStyle = color;
      context.lineWidth = 2;
      context.beginPath();
      let connected = false;
      for (const point of points) {
        const value = point[field];
        if (!Number.isFinite(value)) { connected = false; continue; }
        if (connected) context.lineTo(x(point.time), y(value));
        else context.moveTo(x(point.time), y(value));
        connected = true;
      }
      context.stroke();
      for (const point of points) {
        const value = point[field];
        if (!Number.isFinite(value)) continue;
        context.beginPath();
        context.arc(x(point.time), y(value), 2.1, 0, Math.PI * 2);
        context.fill();
      }
    }
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    draw();
    return () => observer.disconnect();
  }, [points, field, duration, min, max, threshold]);
  return <canvas className="diagnostic-trace" ref={canvas} aria-hidden="true" />;
}

export default function QualityTimeline({ jobId, attemptNumber, issues, categories, onSeek, onRevise, onAnalysis, currentTime }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selection, setSelection] = useState(null);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);

  async function analyze() {
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`/api/jobs/${jobId}/attempts/${attemptNumber}/diagnostics`, { method: 'POST', signal: controller.signal });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || '原片分析失败，请重试。');
      setData(json);
      onAnalysis?.({ appearance: json.appearance, elapsedMs: json.elapsedMs });
      setSelection(null);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  const duration = data?.duration || 0;
  const points = data?.points || [];
  const locatedIssues = issues.flatMap((issue, index) => {
    if (!Number.isFinite(issue.time_seconds) || issue.time_seconds < 0 || issue.time_seconds > duration) return [];
    return [{ issue, index, match: matchingSignal(issue, points) }];
  }).sort((a, b) => a.issue.time_seconds - b.issue.time_seconds);
  const rowEnds = [];
  const markers = locatedIssues.map((item) => {
    const position = item.issue.time_seconds / duration;
    let row = rowEnds.findIndex((end) => position - end >= 0.11);
    if (row === -1) row = rowEnds.length;
    rowEnds[row] = position;
    return { ...item, row, position };
  });
  const selectedPoint = Number.isInteger(selection?.point) ? points[selection.point] : null;
  const selectedIssue = locatedIssues.find(({ index }) => index === selection?.issue);
  const overlap = locatedIssues.filter(({ match }) => match);
  const similarityMin = points.some(({ similarity }) => similarity < 0) ? -1 : 0;
  const motionMax = Math.max(2, Math.ceil(Math.max(0, ...points.map((point) => point.motion ?? 0))));
  const playhead = duration > 0 && Number.isFinite(currentTime) ? Math.min(1, currentTime / duration) : null;

  function inspectIssue(index, issue) {
    setSelection({ issue: index });
    onSeek(issue.time_seconds);
  }

  return <section className="diagnostic-timeline" aria-label="原片诊断时间轴">
    <div className="diagnostic-title">
      <h4><Activity size={16} aria-hidden="true" />诊断时间轴</h4>
      {(!data || data.appearance === 'unavailable') && <button type="button" className="button button-secondary" disabled={loading} onClick={analyze}>
        {loading ? <><LoaderCircle size={15} aria-hidden="true" className="spin" />正在分析</> : data ? '重试商品分析' : '分析这轮原片'}
      </button>}
    </div>
    {!data && <p>对照商品外观、画面运动和 GPT 质检。点击时间点，在当前页面回看原片。</p>}
    {loading && <p role="status">正在抽帧并定位商品，首次分析耗时取决于 GPT 响应，已分析的原片可复用结果。</p>}
    {error && <p role="alert">{error}</p>}
    {data && <>
      <div className="diagnostic-chart">
        <div className="diagnostic-lane"><strong>商品外观相似度</strong><small>{similarityMin} – 1</small></div>
        <div className="diagnostic-lane"><strong>画面运动幅度</strong><small>0 – {motionMax}%</small></div>
        <div className="diagnostic-plot">
          <SignalTrace points={points} field="similarity" duration={duration} min={similarityMin} max={1} threshold={appearanceCue} />
          <SignalTrace points={points} field="motion" duration={duration} min={0} max={motionMax} threshold={motionCue} />
          {playhead != null && <span aria-hidden="true" className="diagnostic-playhead" style={{ left: `${playhead * 100}%` }} />}
          <div className="diagnostic-samples" role="group" aria-label="信号采样点">
            {points.map((point, index) => {
              const start = index ? (point.time + points[index - 1].time) / 2 : 0;
              const end = points[index + 1] ? (point.time + points[index + 1].time) / 2 : duration;
              return <button type="button" key={point.time} style={{ left: `${start / duration * 100}%`, width: `${(end - start) / duration * 100}%` }}
                aria-label={`回看 ${secondsLabel(point.time)} 秒，商品外观 ${describeAppearance(point)}，画面运动 ${point.motion == null ? '无前序帧' : `${point.motion}%`}`}
                aria-pressed={selection?.point === index} onClick={() => { setSelection({ point: index }); onSeek(point.time); }}>
                {point.presence === 'missing' && <span className="diagnostic-missing" aria-hidden="true" title="定位显示商品未入画"
                  style={{ left: `${(point.time - start) / (end - start) * 100}%` }}>×</span>}
              </button>;
            })}
          </div>
        </div>
        <div className="diagnostic-lane diagnostic-gpt"><strong>GPT 问题</strong>{!markers.length && <small>无定位记录</small>}</div>
        <div className="diagnostic-markers" role="group" aria-label="GPT 问题位置" style={{ height: Math.max(1, rowEnds.length) * 32 }}>
          {markers.map(({ issue, index, match, row, position }) => <button key={index} type="button" className={match ? 'overlap' : undefined}
            style={{ left: `${position * 100}%`, top: row * 32 }} aria-pressed={selection?.issue === index}
            title={`${categories[issue.category] || '画面问题'} · ${secondsLabel(issue.time_seconds)} 秒`}
            aria-label={`GPT 问题 ${index + 1}，${secondsLabel(issue.time_seconds)} 秒`}
            onClick={() => inspectIssue(index, issue)}>{index + 1}</button>)}
        </div>
        <div className="diagnostic-axis" aria-hidden="true">{chartTicks(duration).map((time) => <span key={time} style={{ left: `${time / duration * 100}%` }}>{secondsLabel(time)}s</span>)}</div>
      </div>
      {unavailableLabels[data.appearance] && <p role="status">{unavailableLabels[data.appearance]}。仍可查看运动曲线和 GPT 问题。</p>}
      {selectedPoint && <p className="diagnostic-readout" role="status"><strong>原片 {secondsLabel(selectedPoint.time)} 秒</strong>
        <span>相似度 {describeAppearance(selectedPoint)}</span><span>运动 {selectedPoint.motion == null ? '无前序帧' : `${selectedPoint.motion.toFixed(2)}%`}</span></p>}
      {selectedIssue && <p className="diagnostic-readout" role="status"><strong>原片 {secondsLabel(selectedIssue.issue.time_seconds)} 秒 · {categories[selectedIssue.issue.category] || '画面问题'}</strong><span>{selectedIssue.issue.evidence}</span></p>}
      {overlap.length > 0 && <div className="diagnostic-overlaps">
        <h5><CircleAlert size={15} aria-hidden="true" />同类线索重合</h5>
        {overlap.map(({ issue, index, match }) => <article key={index}>
          <strong>{secondsLabel(issue.time_seconds)} 秒 · {categories[issue.category]}</strong>
          <p>{issue.evidence}</p>
          <p>{secondsLabel(match.time)} 秒 · {issue.category === 'motion_clarity' ? `画面运动 ${match.motion.toFixed(2)}%` : `商品外观相似度 ${match.similarity.toFixed(3)}`}</p>
          <div className="journey-actions">
            <button type="button" className="text-button" onClick={() => inspectIssue(index, issue)}>复核原片</button>
            {onRevise && <button type="button" className="button button-secondary" onClick={() => onRevise(issue)}>带入意见重拍</button>}
          </div>
        </article>)}
      </div>}
      <details className="quality-rules">
        <summary>曲线怎么看？</summary>
        <p>约每 0.5 秒计算一个点。商品外观是 GPT 定位区域与参考商品的 DINOv2 特征相似度，光线、视角和遮挡都会影响结果。定位不确定的点留空，× 表示定位显示商品未入画。</p>
        <p>运动幅度是该时段的平均画面像素变化，运镜和背景变化也会计入。虚线是复核提示线，相似度 0.45、运动幅度 1%。同类 GPT 问题在前后 0.5 秒内遇到低值时标为重合，由你复核后决定是否重拍。</p>
      </details>
    </>}
  </section>;
}
