import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { safeText } from '../text.mjs';

export function preferenceKey(job) {
  if (!job?.model || !job.assetId) return null;
  return createHash('sha256')
    .update(JSON.stringify([job.model, job.assetId]))
    .digest('hex');
}

export function preferenceStore(storageRoot) {
  const dir = path.join(storageRoot, 'studio-preferences');
  const filename = (job) => path.join(dir, preferenceKey(job) + '.json');
  const read = async (job) => {
    if (!preferenceKey(job)) return null;
    try {
      return JSON.parse(await fs.readFile(filename(job), 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  };
  async function save(job, value) {
    if (!preferenceKey(job) || typeof value !== 'string' || value.length > 240)
      throw Error('请使用已保存的素材，偏好不超过 240 字。');
    const note = safeText(value, 240);
    if (!note) {
      await fs.rm(filename(job), { force: true });
      return null;
    }
    await fs.mkdir(dir, { recursive: true });
    const data = { note, updatedAt: new Date().toISOString() };
    const tmp = path.join(dir, randomUUID() + '.tmp');
    try {
      await fs.writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
      await fs.rename(tmp, filename(job));
    } finally {
      await fs.rm(tmp, { force: true });
    }
    return data;
  }
  return { read, save };
}

export function mountPreferences(app, jobs, store) {
  app.get('/api/jobs/:id/studio-preference', async (req, res) => {
    const job = jobs.get(req.params.id);
    if (!preferenceKey(job)) return res.status(404).json({ error: '无对应素材。' });
    try {
      res.json({ preference: await store.read(job) });
    } catch {
      res.status(500).json({ error: '无法读取拍摄偏好。' });
    }
  });
  app.put('/api/jobs/:id/studio-preference', async (req, res) => {
    const job = jobs.get(req.params.id);
    if (!preferenceKey(job)) return res.status(404).json({ error: '无对应素材。' });
    try {
      res.json({ preference: await store.save(job, req.body?.note) });
    } catch {
      res.status(400).json({ error: '无法保存，请检查内容与存储空间。' });
    }
  });
}
