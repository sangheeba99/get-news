/**
 * 네이버 뉴스 검색 API 프록시.
 *
 * 인증 키는 이 함수의 실행 환경에만 존재한다. 응답 본문에도, 응답 헤더에도,
 * 로그에도 키가 섞여 나가지 않도록 네이버 원문 에러 메시지는 전달하지 않는다.
 *
 * 2026년 검색 API가 개발자센터(openapi.naver.com)에서 NAVER API HUB로 이관됐다.
 * 호스트·경로·인증 헤더가 모두 바뀌었고, 키는 NCP 콘솔의 API HUB 앱에서 발급받는다.
 *   구: GET https://openapi.naver.com/v1/search/news.json  + X-Naver-Client-Id/Secret
 *   신: GET https://naverapihub.apigw.ntruss.com/search/v1/news + X-NCP-APIGW-API-KEY-ID/KEY
 */

const NAVER_ENDPOINT = 'https://naverapihub.apigw.ntruss.com/search/v1/news';

const MAX_QUERY_LENGTH = 100;
const SORT_VALUES = ['sim', 'date'];
const DEFAULT_SORT = 'sim';

const DISPLAY_MIN = 1;
const DISPLAY_MAX = 100;
const DISPLAY_DEFAULT = 20;

const START_MIN = 1;
const START_MAX = 1000;
const START_DEFAULT = 1;

/** 배열로 들어온 쿼리 파라미터(`?q=a&q=b`)는 첫 값만 쓴다. */
function firstValue(raw) {
  if (Array.isArray(raw)) return raw[0] ?? '';
  return raw ?? '';
}

function clampInt(raw, min, max, fallback) {
  const parsed = Number.parseInt(firstValue(raw), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function sendError(res, status, code, message) {
  res.status(status).json({ error: { code, message } });
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendError(res, 405, 'METHOD_NOT_ALLOWED', '지원하지 않는 요청 방식입니다.');
  }

  const query = firstValue(req.query?.q).trim().slice(0, MAX_QUERY_LENGTH);
  if (!query) {
    return sendError(res, 400, 'MISSING_QUERY', '검색어를 입력해 주세요.');
  }

  const rawSort = firstValue(req.query?.sort);
  const sort = SORT_VALUES.includes(rawSort) ? rawSort : DEFAULT_SORT;
  const display = clampInt(req.query?.display, DISPLAY_MIN, DISPLAY_MAX, DISPLAY_DEFAULT);
  const start = clampInt(req.query?.start, START_MIN, START_MAX, START_DEFAULT);

  const clientId = process.env.NAVER_CLIENT_ID;
  const clientSecret = process.env.NAVER_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    console.error('[news] 환경변수 NAVER_CLIENT_ID / NAVER_CLIENT_SECRET 가 설정되지 않았습니다.');
    return sendError(res, 502, 'UNAUTHORIZED', '서비스 설정에 문제가 있습니다.');
  }

  const url = new URL(NAVER_ENDPOINT);
  url.searchParams.set('query', query);
  url.searchParams.set('sort', sort);
  url.searchParams.set('display', String(display));
  url.searchParams.set('start', String(start));
  url.searchParams.set('format', 'json');

  let upstream;
  try {
    upstream = await fetch(url, {
      headers: {
        'X-NCP-APIGW-API-KEY-ID': clientId,
        'X-NCP-APIGW-API-KEY': clientSecret,
      },
    });
  } catch (err) {
    // 네트워크 계층 실패. 헤더 객체는 로그에 남기지 않는다.
    console.error('[news] upstream fetch 실패:', err?.message ?? err);
    return sendError(res, 502, 'UPSTREAM_ERROR', '검색을 불러오지 못했습니다.');
  }

  if (!upstream.ok) {
    // API HUB(NCP API Gateway)는 { error: { errorCode, message, details } } 형태로 답한다.
    // errorCode 200 인증 실패 · 210 미구독 · 300 경로 없음 · 429 호출 한도.
    // 진단에 필요한 코드만 남기고 본문은 로그에도 남기지 않는다.
    let upstreamCode = '';
    try {
      upstreamCode = (await upstream.clone().json())?.error?.errorCode ?? '';
    } catch {
      // 본문이 JSON이 아니면 상태 코드만으로 판단한다.
    }
    console.error(`[news] 업스트림 응답 상태 ${upstream.status}${upstreamCode ? ` (errorCode ${upstreamCode})` : ''}`);

    if (upstream.status === 401 || upstream.status === 403) {
      return sendError(res, 502, 'UNAUTHORIZED', '서비스 설정에 문제가 있습니다.');
    }
    if (upstream.status === 429) {
      return sendError(res, 502, 'QUOTA_EXCEEDED', '오늘 검색 한도를 다 썼습니다.');
    }
    return sendError(res, 502, 'UPSTREAM_ERROR', '검색을 불러오지 못했습니다.');
  }

  let payload;
  try {
    payload = await upstream.json();
  } catch (err) {
    console.error('[news] 네이버 응답 JSON 파싱 실패:', err?.message ?? err);
    return sendError(res, 502, 'UPSTREAM_ERROR', '검색을 불러오지 못했습니다.');
  }

  const items = Array.isArray(payload.items)
    ? payload.items.map((item) => ({
        title: item.title ?? '',
        originallink: item.originallink ?? '',
        link: item.link ?? '',
        description: item.description ?? '',
        pubDate: item.pubDate ?? '',
      }))
    : [];

  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
  res.status(200).json({
    total: Number(payload.total) || 0,
    start: Number(payload.start) || start,
    display: items.length,
    items,
  });
}
