// 사용: node src/prune.mjs <posts 폴더>   최근 KEEP_DAYS일(오늘 KST 포함)보다 오래된 날짜 폴더를 삭제
// 인스타 피드가 아직 남아 있는 날짜는 게시물 ID(posted.json)만 남긴다 (ig-delete.mjs 가 삭제할 때 필요)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const KEEP_DAYS = 3;
// 남길 날짜 중 가장 이른 날 (YYYY-MM-DD)
export const oldestKept = (now = Date.now()) => new Date(now + 9 * 3600e3 - (KEEP_DAYS - 1) * 86400e3).toISOString().slice(0, 10);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2];
  if (!root) { console.error('usage: node src/prune.mjs <posts 폴더>'); process.exit(1); }
  const cutoff = oldestKept();
  const old = fs.existsSync(root) ? fs.readdirSync(root).filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n) && n < cutoff) : [];
  for (const n of old) {
    const dir = path.join(root, n), rec = path.join(dir, 'posted.json');
    let live = false;
    if (fs.existsSync(rec)) { try { live = !JSON.parse(fs.readFileSync(rec, 'utf8')).deleted; } catch { live = true; } }
    if (!live) { fs.rmSync(dir, { recursive: true, force: true }); continue; }
    for (const f of fs.readdirSync(dir)) if (f !== 'posted.json') fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  }
  console.log(`PRUNE ${root}: ${cutoff} 이전 폴더 ${old.length}개 정리`);
}
