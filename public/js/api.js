/**
 * 프록시(/api/news) 호출 래퍼. DOM은 건드리지 않는다.
 * 서버가 무엇을 돌려주든 화면이 쓸 수 있는 에러 코드로 정규화하는 것이 이 모듈의 일이다.
 */

const ENDPOINT = '/api/news';

const MESSAGES = {
  NETWORK: '연결이 끊겼습니다. 네트워크를 확인하고 다시 시도해 주세요.',
  UNAUTHORIZED: '서비스 설정에 문제가 있습니다. 잠시 후 다시 시도해 주세요.',
  QUOTA_EXCEEDED: '오늘 검색 한도를 다 썼습니다. 내일 다시 시도해 주세요.',
  UPSTREAM_ERROR: '검색을 불러오지 못했습니다. 다시 시도해 주세요.',
  MISSING_QUERY: '검색어를 입력해 주세요.',
};

export class ApiError extends Error {
  constructor(code, message) {
    super(message ?? MESSAGES.UPSTREAM_ERROR);
    this.name = 'ApiError';
    this.code = code;
  }
}

function toApiError(code) {
  const key = MESSAGES[code] ? code : 'UPSTREAM_ERROR';
  return new ApiError(key, MESSAGES[key]);
}

/**
 * @param {{q: string, sort?: 'sim'|'date', display?: number, start?: number, signal?: AbortSignal}} params
 * @returns {Promise<{total: number, start: number, display: number, items: Array}>}
 */
export async function searchNews({ q, sort = 'sim', display = 20, start = 1, signal } = {}) {
  const url = new URL(ENDPOINT, window.location.origin);
  url.searchParams.set('q', q);
  url.searchParams.set('sort', sort);
  url.searchParams.set('display', String(display));
  url.searchParams.set('start', String(start));

  let response;
  try {
    response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError('NETWORK', MESSAGES.NETWORK);
  }

  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    throw toApiError(body?.error?.code);
  }

  return {
    total: Number(body?.total) || 0,
    start: Number(body?.start) || start,
    display: Number(body?.display) || 0,
    items: Array.isArray(body?.items) ? body.items : [],
  };
}
