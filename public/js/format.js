/**
 * 순수 변환 함수 모음. 네트워크도, DOM도 건드리지 않는다.
 */

const TIME_ZONE = 'Asia/Seoul';

const ENTITY_MAP = {
  '&quot;': '"',
  '&apos;': "'",
  '&#39;': "'",
  '&#039;': "'",
  '&lt;': '<',
  '&gt;': '>',
  '&nbsp;': ' ',
  '&amp;': '&',
};

/** `<b>`, `</b>` 같은 태그 제거. */
export function stripTags(text) {
  return String(text ?? '').replace(/<[^>]*>/g, '');
}

/** 한 번의 엔티티 디코드. `&amp;`는 마지막에 처리해야 이중 복원이 어긋나지 않는다. */
function decodeOnce(text) {
  return String(text ?? '')
    .replace(/&(quot|apos|#0?39|lt|gt|nbsp);/gi, (match) => ENTITY_MAP[match.toLowerCase()] ?? match)
    .replace(/&#(\d+);/g, (_, code) => {
      const num = Number(code);
      return Number.isFinite(num) ? String.fromCodePoint(num) : _;
    })
    .replace(/&amp;/gi, '&');
}

/** 이중 인코딩(`&amp;quot;`)까지 풀기 위해 2회 수행. */
export function decodeEntities(text) {
  return decodeOnce(decodeOnce(text));
}

/** 네이버가 내려준 title/description을 화면에 쓸 평문으로 정리. */
export function cleanText(text) {
  return decodeEntities(stripTags(text)).replace(/\s+/g, ' ').trim();
}

/** 사용자 입력·API 문자열을 innerHTML에 넣기 전 이스케이프. */
export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 정규식 메타문자를 리터럴로 취급. */
export function escapeRegExp(text) {
  return String(text ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * `text`를 이스케이프하면서 `term`과 일치하는 구간만 <mark>로 감싼다.
 * 반환값은 그대로 innerHTML에 넣어도 안전한 HTML 문자열.
 */
export function highlight(text, term) {
  const source = String(text ?? '');
  const needle = String(term ?? '').trim();
  if (!needle) return escapeHtml(source);

  const pattern = new RegExp(escapeRegExp(needle), 'gi');
  let result = '';
  let cursor = 0;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    if (match[0] === '') {
      pattern.lastIndex += 1;
      continue;
    }
    result += escapeHtml(source.slice(cursor, match.index));
    result += `<mark>${escapeHtml(match[0])}</mark>`;
    cursor = match.index + match[0].length;
  }
  result += escapeHtml(source.slice(cursor));
  return result;
}

/** `originallink`에서 호스트를 뽑아 출처로 쓴다. 실패하면 빈 문자열. */
export function extractDomain(url) {
  try {
    const host = new URL(String(url)).hostname;
    return host.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Asia/Seoul 기준 달력 날짜(연/월/일). */
function seoulCalendarDate(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const pick = (type) => Number(parts.find((p) => p.type === type)?.value);
  return { year: pick('year'), month: pick('month'), day: pick('day') };
}

function calendarDayIndex({ year, month, day }) {
  return Math.floor(Date.UTC(year, month - 1, day) / 86400000);
}

/** RFC 822 문자열을 Date로. 파싱 실패 시 null. */
export function parsePubDate(value) {
  const date = new Date(String(value ?? ''));
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * pubDate → 한국식 상대·절대 시간.
 * 1시간 이내: 방금 전 / N분 전 · 24시간 이내: N시간 전 · 어제 · 올해: 8월 12일 · 그 이전: 2025년 11월 3일
 */
export function formatRelativeDate(value, now = new Date()) {
  const date = parsePubDate(value);
  if (!date) return '';

  const diffMs = now.getTime() - date.getTime();

  // 미래 시각(발행 서버 시계 오차)은 방금 전으로 접는다.
  if (diffMs < 60 * 1000) return '방금 전';
  if (diffMs < 60 * 60 * 1000) return `${Math.floor(diffMs / 60000)}분 전`;
  if (diffMs < 24 * 60 * 60 * 1000) return `${Math.floor(diffMs / 3600000)}시간 전`;

  const target = seoulCalendarDate(date);
  const today = seoulCalendarDate(now);
  const dayDiff = calendarDayIndex(today) - calendarDayIndex(target);

  if (dayDiff === 1) return '어제';
  if (target.year === today.year) return `${target.month}월 ${target.day}일`;
  return `${target.year}년 ${target.month}월 ${target.day}일`;
}

/** 툴팁·`title` 속성에 쓰는 절대 시각. */
export function formatAbsoluteDate(value) {
  const date = parsePubDate(value);
  if (!date) return '';
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: TIME_ZONE,
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(date);
}

/** `<time datetime="...">`에 넣을 ISO 문자열. */
export function toIsoString(value) {
  const date = parsePubDate(value);
  return date ? date.toISOString() : '';
}

/** 1234 → "1,234" */
export function formatCount(n) {
  return Number(n ?? 0).toLocaleString('ko-KR');
}

/** 네이버 원본 아이템 → 화면용 정규화 객체. */
export function normalizeItem(item) {
  const title = cleanText(item?.title);
  const description = cleanText(item?.description);
  return {
    title,
    description,
    link: item?.link || item?.originallink || '',
    originallink: item?.originallink || '',
    source: extractDomain(item?.originallink || item?.link),
    pubDate: item?.pubDate || '',
    // 필터 매칭용 소문자 사본. 매 입력마다 toLowerCase를 다시 돌리지 않기 위함.
    haystack: `${title}\n${description}`.toLowerCase(),
  };
}
