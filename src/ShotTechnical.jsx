import { useState } from 'react';

const labels = {
  decode_error: '视频解码失败', frame_metadata_missing: '无法读取逐帧时间戳',
  size_mismatch: '画面尺寸与生成配置不一致', frame_count: '实际帧数与生成配置不一致',
  frame_rate: '帧率与生成配置不一致', frame_timing: '时间戳缺失或跳变', inspection_unavailable: '无法完成逐帧检测',
  black_frames: '检测到近纯黑画面', repeated_frames: '画面重复或接近定格',
  jitter: '检测到周期性往复位移', flicker: '检测到往复亮度变化', low_local_motion: '可跟踪区域的局部运动很少',
};
const seconds = value => value.toFixed(2) + ' 秒';

export default function ShotTechnical({ jobId, attempt, onSeek }) {
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const report = result || attempt.technical;
  const visual = report?.visual;
  async function run() {
    setError('');
    setBusy(true);
    try {
      const response = await fetch(`/api/jobs/${jobId}/attempts/${attempt.number}/technical`, { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || '逐帧检测失败。');
      setResult(data.report);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  return <details className="quality-rules shot-technical" open={report?.status === 'fail' || undefined}>
    <summary>逐帧检测 · {report ? { pass: '文件规格通过', fail: '文件验收失败', unknown: '无法确认' }[report.status] : '可检测'}</summary>
    {(!report || report.status === 'unknown') &&
      <button type="button" className="button button-secondary" disabled={busy} onClick={run}>{busy ? '正在逐帧检查…' : '检测这轮原片'}</button>}
    {error && <p role="alert">{error}</p>}
    {report?.frameCount > 0 && <p>{report.width} × {report.height} · {report.fps} fps · {report.frameCount}{report.expected.frames ? ` / ${report.expected.frames}` : ''} 帧</p>}
    {report?.defects.map(defect => <p className="warning-copy" key={defect.code}>{labels[defect.code]}
      {Number.isFinite(defect.time) && <button type="button" className="text-button" onClick={() => onSeek(defect.time)}>{seconds(defect.time)}</button>}
    </p>)}
    {visual?.status === 'measured' && <>
      <p>全局运动有效追踪 {visual.motionCoverage}% · 局部运动有效追踪 {visual.localCoverage}%</p>
      {!visual.anomalies.length && <p>已检查的画面中未发现明显的黑帧、持续重复、往复抖动或闪烁。</p>}
      {visual.anomalies.map(({ code, start, end }) => <button type="button" className="text-button" key={code + start} onClick={() => onSeek(start)}>
        {labels[code]} · {start === end ? seconds(start) : `${start.toFixed(2)}–${seconds(end)}`}
      </button>)}
      {visual.motionCoverage < 75 && <p>低纹理或快速变化的片段无法可靠判断抖动。</p>}
    </>}
  </details>;
}
