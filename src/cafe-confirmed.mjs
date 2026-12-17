// 모풋 카페 '매치 확정' 게시판(menuId 1153)에 확정(CONFIRMED) 매치를 매치당 1글로 게시
// 사용: NODE_USE_ENV_PROXY=1 node src/cafe-confirmed.mjs [--send]   (--send 없으면 드라이런)
// 중복 방지: cafe-state.json 에 match_id 를 '게시 전에' 먼저 기록 (실패해도 재시도 안 함)
// 첫 실행(상태 파일 없음): 오늘 확정된 매치 전부 게시 / 이후: 새로 확정된 매치만
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const send = process.argv.includes('--send');
const E = process.env, API = 'https://api.iamground.kr', MAX_PER_RUN = 10, MAX_POSTS_PER_RUN = 5, GAP_MS = 60000; // 연속 게시 제한 회피: 게시 간격 60초, 한 번에 최대 5건(나머지는 다음 실행)
// 지점(facility_id) → 카페 게시판(menuId). 매핑에 없는 지점(대구 1177 보류 등)은 게시하지 않음
const SEOUL = 1153, GYEONGGI = 1154;
const MENU_BY_FACILITY = {
  987: SEOUL, 1066: SEOUL, 1093: SEOUL, 1100: SEOUL, 1234: SEOUL,                    // 잠실·도곡·강서염창·상암DMC·서초서동원
  658: GYEONGGI, 902: GYEONGGI, 1139: GYEONGGI, 1242: GYEONGGI, 1499: GYEONGGI, 1514: GYEONGGI, // 고양터미널·광명·시흥대야·의왕경기외고·경기대·부천웅진
};
const STATE = join(dirname(fileURLToPath(import.meta.url)), '..', 'cafe-state.json');
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };
const nowK = new Date(Date.now() + 9 * 3600e3);
const day = nowK.getUTCHours() < 6 ? addDays(ymd(nowK), -1) : ymd(nowK);
const nowKStr = `${ymd(nowK)}T${pad(nowK.getUTCHours())}:${pad(nowK.getUTCMinutes())}`;
const md = (s) => `${+s.slice(5, 7)}/${+s.slice(8, 10)}(${DOW[new Date(s + 'T00:00:00Z').getUTCDay()]})`;
const hm = (s) => s.slice(11, 16);

async function fetchDay(date) {
  const out = [];
  for (let p = 0; p < 6; p++) {
    const r = await fetch(`${API}/api/v1/landings/social-matches?search_date=${date}&size=100&page=${p}`);
    if (!r.ok) throw new Error(`API ${r.status}`);
    const j = await r.json();
    if (j.status !== 'OK' || !j.data) throw new Error('API 응답 이상');
    out.push(...(j.data.list || []));
    if (p + 1 >= (j.data.total_pages || 1)) break;
  }
  return out;
}

const BRAND = '로꼬풋살스타디움';
const short = (n) => (n || '').replace(/로꼬\s?풋살스타디움/g, '').replace(/\s+/g, ' ').trim().replace(/점$/, '');
const gender = (g) => (g === 'M' ? '남성' : g === 'F' ? '여성' : '남녀 모두');
const won = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ',') + '원';
const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;');
function timeRange(m) {
  const sd = m.start_at.slice(0, 10), ed = m.end_at.slice(0, 10), eh = hm(m.end_at);
  const st = (sd !== day ? '익일 ' : '') + hm(m.start_at);
  const en = ed > sd ? (eh === '00:00' && ed === addDays(sd, 1) ? '24:00' : '익일 ' + eh) : eh;
  return `${st}~${en}`;
}
function link(m, medium = 'cafe_confirmed') {
  const q = `screen=social_match_detail&id=${encodeURIComponent(m.match_id)}&source=deeplink&utm_source=naver&utm_medium=${medium}`;
  const b64 = encodeURIComponent(Buffer.from(q).toString('base64'));
  return `https://iamground.onelink.me/zhII?af_dp=iamground://&deep_link_value=${b64}&utm_source=naver&utm_medium=${medium}`;
}
// 어그로 제목 3종 (match_id 로 고정 순환). 남은 자리 수(remainig_close_count)가 있으면 반영
function makeTitle(m) {
  const t = `${hm(m.start_at)} ${BRAND} ${short(m.facility_name)} ${m.stadium_name}`;
  const left = Number(m.remainig_close_count) || 0;
  const tail = left > 0 ? (left <= 5 ? `막차 ${left}자리` : `${left}자리 남음`) : '신청 받는 중';
  const v = [
    `🔥 오늘 ${t} 확정! ${tail}`,
    `⚽ 오늘 ${t} 뜁니다 | 확정 매치 ${tail}`,
    `🚨 확정! 오늘 ${t} 소셜매치, ${tail}`,
  ];
  return v[Number(m.match_id) % v.length];
}
// 다음주 같은 구장·같은 시각 매치 (신청 가능한 것만)
function findNextWeek(m, nextWeekList) {
  const t = addDays(m.start_at.slice(0, 10), 7) + ' ' + hm(m.start_at);
  return nextWeekList.find((x) => x.stadium_id === m.stadium_id && x.start_at.slice(0, 16) === t && x.status === 'OPEN' && x.recruit_status !== 'CLOSED') || null;
}
function render(m, next) {
  const title = makeTitle(m);
  const parts = [`${m.team_size} VS ${m.team_size}`, gender(m.player_gender), won(m.match_price)];
  const bar = '━━━━━━━━━━━━━━';
  const nextBlock = next
    ? `<p>📅 <b>다음주 같은 시간도 열려 있어요</b><br>` +
      `${esc(md(next.start_at.slice(0, 10)))} ${esc(timeRange({ ...next }).replace(/^익일 /, ''))} | ${BRAND} ${esc(short(next.facility_name))} ${esc(next.stadium_name)} · ${esc(won(next.match_price))}<br>` +
      `👉 <a href="${link(next, 'cafe_nextweek').replace(/&/g, '&amp;')}" target="_blank">다음주 매치 미리 신청하기</a></p>`
    : '';
  const html =
    `<p>🏟️ <b>${BRAND}</b>에서 열려요!<br>✅ 진행이 확정된 아이엠 소셜매치예요. 아직 자리가 있다면 지금 바로 신청할 수 있어요.</p>` +
    `<p><b>${bar}</b></p>` +
    `<p>⏰ ${esc(timeRange(m))}<br>🏟️ <b>${BRAND}</b> ${esc(short(m.facility_name))} ${esc(m.stadium_name)}<br>` +
    `&nbsp;&nbsp;&nbsp;${esc(parts.join(' · '))}<br>` +
    `&nbsp;&nbsp;&nbsp;진행 확정<br>` +
    `&nbsp;&nbsp;&nbsp;👉 <a href="${link(m).replace(/&/g, '&amp;')}" target="_blank">오늘 매치 신청하기</a></p>` +
    nextBlock +
    `<p><b>${bar}</b><br>💡 모집 현황은 수시로 바뀌어요. 신청 전에 앱에서 현황을 확인해 주세요.<br>` +
    `· 전체 일정: https://iamgroundofficial.imweb.me/social_match<br>` +
    `💬 아이엠소셜매치 오픈채팅방에서 매치스케줄을 확인하세요: https://open.kakao.com/o/gbLF3rWi</p>`;
  return { title, html };
}

// ---- 대상 선별 ----
const firstRun = !existsSync(STATE);
const state = firstRun ? { posted: {} } : JSON.parse(readFileSync(STATE, 'utf8'));
const all = await fetchDay(day);
let nextWeek = [];
try { nextWeek = await fetchDay(addDays(day, 7)); } catch (e) { console.log('WARN nextweek ' + e.message); }
const confirmed = all.filter((m) => m.recruit_status === 'CONFIRMED');
const upcoming = confirmed.filter((m) => m.start_at.slice(0, 16).replace(' ', 'T') > nowKStr); // 이미 시작한 매치 제외
const targets = upcoming.filter((m) => MENU_BY_FACILITY[m.facility_id] && !state.posted[m.match_id]).sort((a, b) => a.start_at.localeCompare(b.start_at));
console.log(JSON.stringify({ day, firstRun, total: all.length, confirmed: confirmed.length, started: confirmed.length - upcoming.length, unmapped: upcoming.filter((m) => !MENU_BY_FACILITY[m.facility_id]).length, targets: targets.length }));
if (!targets.length) { console.log('RESULT none'); process.exit(0); }
if (targets.length > MAX_PER_RUN) { console.log(`RESULT FAIL targets ${targets.length} > ${MAX_PER_RUN} (안전장치)`); process.exit(1); }
if (!send) {
  for (const m of targets) { const n = findNextWeek(m, nextWeek); console.log(`DRY [menu ${MENU_BY_FACILITY[m.facility_id]}] ` + render(m, n).title + '  | next=' + (n ? n.match_id + ' ' + n.start_at : 'none')); }
  console.log('RESULT dry-run');
  process.exit(0);
}
if (!E.NAVER_CLIENT_ID || !E.NAVER_CLIENT_SECRET || !E.NAVER_REFRESH_TOKEN || !E.NAVER_CAFE_ID) { console.log('RESULT FAIL env missing'); process.exit(1); }

const tr = await (await fetch('https://nid.naver.com/oauth2.0/token?' + new URLSearchParams({ grant_type: 'refresh_token', client_id: E.NAVER_CLIENT_ID, client_secret: E.NAVER_CLIENT_SECRET, refresh_token: E.NAVER_REFRESH_TOKEN }))).json();
if (tr.error) { console.log('RESULT FAIL token ' + tr.error); process.exit(1); }
if (tr.refresh_token) console.log('NEW_REFRESH_TOKEN_ISSUED');

// EUC-KR(MS949) 인코더
const enc = new Map();
for (let c = 0; c < 0x80; c++) enc.set(String.fromCharCode(c), [c]);
const d = new TextDecoder('euc-kr');
for (let l = 0x81; l <= 0xfe; l++) for (let t = 0x41; t <= 0xfe; t++) {
  const c = d.decode(new Uint8Array([l, t]));
  if (c.length === 1 && c !== '�' && !enc.has(c)) enc.set(c, [l, t]);
}
const ms949 = (v) => Buffer.from([...v].flatMap((c) => enc.get(c) || [...Buffer.from('&#' + c.codePointAt(0) + ';')]));

let posted = 0, failed = 0;
for (const m of targets.slice(0, MAX_POSTS_PER_RUN)) {
  // 기록 먼저 → 게시 (게시 실패해도 재시도하지 않음 = 중복 절대 방지)
  state.posted[m.match_id] = { at: nowKStr, start: m.start_at };
  writeFileSync(STATE, JSON.stringify(state, null, 2) + '\n');
  const { title, html } = render(m, findNextWeek(m, nextWeek));
  const boundary = '----igm' + Date.now().toString(16), CRLF = '\r\n';
  const part = (name, val) => Buffer.concat([Buffer.from('--' + boundary + CRLF + 'Content-Disposition: form-data; name="' + name + '"' + CRLF + CRLF), ms949(val), Buffer.from(CRLF)]);
  const body = Buffer.concat([part('subject', title), part('content', html), part('openyn', 'true'), Buffer.from('--' + boundary + '--' + CRLF)]);
  try {
    const r = await fetch(`https://openapi.naver.com/v1/cafe/${E.NAVER_CAFE_ID}/menu/${MENU_BY_FACILITY[m.facility_id]}/articles`, { method: 'POST', headers: { Authorization: 'Bearer ' + tr.access_token, 'content-type': 'multipart/form-data; boundary=' + boundary }, body });
    const txt = await r.text();
    if (!r.ok) {
      // HTTP 오류 응답 = 글이 생성되지 않음 → 기록에서 빼서 다음 실행에서 재시도, 이번 실행은 중단(연속 실패 방지)
      failed++; console.log(`FAIL ${m.match_id} ${r.status} ${txt.replace(/\s+/g, ' ').slice(0, 200)}`);
      delete state.posted[m.match_id]; writeFileSync(STATE, JSON.stringify(state, null, 2) + '\n');
      break;
    }
    posted++;
    console.log(`POSTED ${m.match_id} ${JSON.parse(txt).message.result.articleUrl}`);
  } catch (e) { failed++; console.log(`FAIL ${m.match_id} ${e.message}`); }
  await new Promise((r) => setTimeout(r, GAP_MS));
}
console.log(`RESULT ${failed ? 'PARTIAL' : 'POSTED'} posted=${posted} failed=${failed}`);
process.exit(failed ? 1 : 0);
