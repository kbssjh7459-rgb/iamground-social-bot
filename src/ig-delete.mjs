// 봇이 올린 인스타 피드 삭제 (posted.json 의 게시물 ID 기준, 스토리는 24시간 뒤 자동 만료되므로 제외)
// 사용: node src/ig-delete.mjs                     보관 기간이 지난 피드 자동 삭제 (IG_DELETE_FROM 이후 날짜만)
//       node src/ig-delete.mjs --day YYYY-MM-DD    하루치만 확인, --confirm 을 붙이면 실제 삭제
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { oldestKept } from './prune.mjs';

const API = 'https://graph.facebook.com/v24.0';
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PER_RUN = 5;
const CAPTION_HEAD = '⚽ 오늘의 소셜매치'; // 봇 게시물인지 확인하는 기준
const POSTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'posts');
const { IG_ACCESS_TOKEN: T, IG_USER_ID: ID } = process.env;
const FROM = process.env.IG_DELETE_FROM || '2026-12-30';
const EXCLUDE = new Set((process.env.IG_DELETE_EXCLUDE || '').split(',').map((s) => s.trim()).filter(Boolean));
const args = process.argv.slice(2);
const single = args.includes('--day');
const day = single ? args[args.indexOf('--day') + 1] : null;
const confirm = !single || args.includes('--confirm');

if (!T || !ID) { console.error('IG_ACCESS_TOKEN / IG_USER_ID 필요'); process.exit(1); }
if (single && !DAY_RE.test(day || '')) { console.error('날짜 형식은 YYYY-MM-DD'); process.exit(1); }
if (!DAY_RE.test(FROM) || [...EXCLUDE].some((d) => !DAY_RE.test(d))) { console.error('IG_DELETE_FROM / IG_DELETE_EXCLUDE 날짜 형식은 YYYY-MM-DD'); process.exit(1); }

async function call(method, id, params = {}) {
  const r = await fetch(`${API}/${id}?${new URLSearchParams(params)}`, { method, headers: { Authorization: `Bearer ${T}` } });
  const j = await r.json();
  if (j.error) throw Object.assign(new Error(j.error.message), { code: j.error.code, sub: j.error.error_subcode });
  return j;
}
const file = (d) => path.join(POSTS, d, 'posted.json');
const read = (d) => { try { return JSON.parse(fs.readFileSync(file(d), 'utf8')); } catch { return null; } };

const days = single ? [day] : fs.readdirSync(POSTS).filter((d) => DAY_RE.test(d) && d < oldestKept() && d >= FROM && !EXCLUDE.has(d)).sort();
const targets = days.map((d) => ({ d, rec: read(d) })).filter((x) => x.rec?.feed && !x.rec.deleted).slice(0, MAX_PER_RUN);
if (!targets.length && single) {
  const avail = fs.readdirSync(POSTS).filter((d) => DAY_RE.test(d)).filter((d) => { const r = read(d); return r?.feed && !r.deleted; }).sort();
  console.log(`::error::${day} 은 ${read(day)?.deleted ? '이미 삭제된 날짜' : '봇이 올린 게시물이 없는 날짜'}입니다. 삭제 가능한 최근 날짜: ${avail.slice(-10).join(', ') || '없음'}`);
  process.exit(1);
}
if (!targets.length) { console.log('IG 삭제 대상 없음'); process.exit(0); }

await call('GET', ID, { fields: 'id' }); // 계정이 정상 조회될 때만 진행 (토큰 문제를 '이미 삭제됨'으로 오인하지 않도록)

let failed = 0;
for (const { d, rec } of targets) {
  const done = (how) => { fs.writeFileSync(file(d), JSON.stringify({ ...rec, deleted: new Date().toISOString() })); console.log(`IG ${how} ${d}`); };
  try {
    let m;
    try { m = await call('GET', rec.feed, { fields: 'id,caption,permalink' }); }
    catch (e) { if (e.code === 100 && e.sub === 33) { done('이미 삭제됨'); continue; } throw e; }
    if (!(m.caption || '').startsWith(CAPTION_HEAD)) throw new Error('봇 게시물 캡션이 아니라서 삭제하지 않음');
    if (!confirm) { console.log(`IG 확인만 함 ${d}: ${m.permalink} (삭제하지 않음)`); continue; }
    const r = await call('DELETE', rec.feed);
    if (r.success === false) throw new Error('삭제 응답이 실패');
    done('삭제 완료');
  } catch (e) { failed++; console.log(`::warning::IG 삭제 실패 ${d}: ${e.message}`); }
}
process.exit(failed ? 1 : 0);
