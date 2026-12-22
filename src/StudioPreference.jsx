import { useEffect, useState } from 'react';
export default function StudioPreference({ id }) {
  const [note, setNote] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(true);
  const [ready, setReady] = useState(false);
  const url = '/api/jobs/' + id + '/studio-preference';
  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw Error();
        setNote((await r.json()).preference?.note || '');
        setReady(true);
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus('未能读取偏好，请刷新重试。');
      })
      .finally(() => setBusy(false));
    return () => controller.abort();
  }, [url]);
  async function save(value) {
    setBusy(true);
    try {
      const response = await fetch(url, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ note: value }),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error);
      setNote(data.preference?.note || '');
      setStatus(data.preference ? '已保存，下次使用这张素材时生效。' : '已清除这张素材的拍摄偏好。');
    } catch {
      setStatus('保存失败，请重试。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <details>
      <summary>下次拍摄偏好</summary>
      <p>同一素材与视频模型共用，当前需求优先。清除偏好不会删掉历史作品或选择记录。</p>
      <textarea
        aria-label="拍摄偏好"
        placeholder="例如，优先展示使用场景，少用孤立的产品特写。"
        maxLength={240}
        rows={3}
        value={note}
        disabled={busy || !ready}
        onChange={(e) => {
          setNote(e.target.value);
          setStatus('');
        }}
      />
      <div className="studio-locks">
        <button type="button" disabled={busy || !ready || !note.trim()} onClick={() => save(note)}>
          记住偏好
        </button>
        <button type="button" disabled={busy || !ready} onClick={() => save('')}>
          清除偏好
        </button>
      </div>
      <small role="status">{status}</small>
    </details>
  );
}
