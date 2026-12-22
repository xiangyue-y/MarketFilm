import { useEffect, useRef, useState } from 'react';

export function usePlanningRequest() {
  const current = useRef(null);
  const [pending, setPending] = useState(null);
  useEffect(() => () => current.current?.abort(), []);

  function stopWaiting() {
    if (!current.current) return;
    current.current.abort();
    current.current = null;
    setPending(null);
  }

  async function requestPlan(endpoint, payload) {
    current.current?.abort();
    const task = new AbortController();
    current.current = task;
    setPending(endpoint);
    try {
      const response = await fetch('/api/' + endpoint, {
        method: 'POST', signal: task.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      task.signal.throwIfAborted();
      if (!response.ok) throw new Error(result.error || '策划失败，请重试');
      return result;
    } finally {
      if (current.current === task) {
        current.current = null;
        setPending(null);
      }
    }
  }
  return { pending, requestPlan, stopWaiting };
}

export function PlanningWait({ onStop }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const timer = setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return <div className="planning-wait">
    <span role="timer">已等待 {seconds} 秒</span>
    <button type="button" className="text-button" onClick={onStop} title="不再接收本次结果，后台请求可能仍在运行">停止等待</button>
  </div>;
}
