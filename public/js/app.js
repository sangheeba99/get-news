/**
 * 상태 소유 + 이벤트 → api → ui 연결. DOM은 직접 만지지 않는다.
 */

import { ApiError, searchNews } from './api.js';
import { formatCount, normalizeItem } from './format.js';
import * as ui from './ui.js';

const POPULAR_KEYWORDS = ['반도체', '금리', '환율', 'AI', '부동산', '유가', '코스피', '실적'];

const DISPLAY = 20;
const START_MAX = 1000;
const MAX_QUERY_LENGTH = 100;
const FILTER_DEBOUNCE_MS = 200;
const RECENT_KEY = 'naver-news-search:recent';
const RECENT_LIMIT = 5;

/* ── 상태 ────────────────────────────────────────────────────── */

const state = {
  query: '',
  sort: 'sim',
  items: [],        // 서버에서 받은 원본(정규화만 거친 상태). 필터가 변형하지 않는다.
  filterText: '',
  status: 'idle',   // idle | loading | success | empty | error
  error: null,
  start: 1,         // 다음 요청에 쓸 start
  total: 0,
  loadingMore: false,
  recent: [],
};

let inFlight = null;
let filterTimer = null;

/* ── 최근 검색어 (localStorage) ──────────────────────────────── */

function loadRecent() {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === 'string').slice(0, RECENT_LIMIT) : [];
  } catch {
    return [];
  }
}

function saveRecent(list) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    // 사파리 프라이빗 모드 등 저장 실패는 기능을 막지 않는다.
  }
}

function pushRecent(keyword) {
  const next = [keyword, ...state.recent.filter((k) => k !== keyword)].slice(0, RECENT_LIMIT);
  state.recent = next;
  saveRecent(next);
}

/* ── 파생값 ──────────────────────────────────────────────────── */

function visibleItems() {
  const needle = state.filterText.trim().toLowerCase();
  if (!needle) return state.items;
  return state.items.filter((item) => item.haystack.includes(needle));
}

function hasMore() {
  return (
    state.status === 'success' &&
    state.items.length > 0 &&
    state.items.length < state.total &&
    state.start <= START_MAX
  );
}

function countText(visible) {
  // 첫 로딩 중에는 이전 검색의 건수를 남겨 두지 않는다.
  if (state.status === 'loading' && !state.loadingMore) return '';
  if (state.items.length === 0) return '';
  if (state.filterText.trim()) {
    return `${formatCount(state.items.length)}건 중 ${formatCount(visible.length)}건`;
  }
  return `전체 ${formatCount(state.total)}건 · ${formatCount(state.items.length)}건 불러옴`;
}

function toView() {
  const visible = visibleItems();
  const hasResults = state.items.length > 0;
  return {
    status: state.status,
    query: state.query,
    sort: state.sort,
    filterText: state.filterText.trim(),
    visible,
    totalLoaded: state.items.length,
    total: state.total,
    error: state.error,
    loadingMore: state.loadingMore,
    hasMore: hasMore(),
    popular: POPULAR_KEYWORDS,
    recent: state.recent,
    // 결과가 화면을 차지하지 않는 동안에만 칩을 보여 준다.
    showChips: state.status === 'idle' || state.status === 'empty',
    showToolbar: hasResults || state.status === 'loading',
    sortDisabled: !hasResults && state.status !== 'loading',
    filterDisabled: !hasResults,
    countText: countText(visible),
  };
}

function render() {
  ui.render(toView());
}

/* ── URL 동기화 ──────────────────────────────────────────────── */

function syncUrl() {
  const url = new URL(window.location.href);
  if (state.query) {
    url.searchParams.set('q', state.query);
    url.searchParams.set('sort', state.sort);
  } else {
    url.searchParams.delete('q');
    url.searchParams.delete('sort');
  }
  const next = `${url.pathname}${url.search}`;
  if (next !== `${window.location.pathname}${window.location.search}`) {
    window.history.replaceState(null, '', next);
  }
}

/* ── 검색 ────────────────────────────────────────────────────── */

function normalizeQuery(raw) {
  return String(raw ?? '').trim().slice(0, MAX_QUERY_LENGTH);
}

async function runSearch({ append = false } = {}) {
  if (!state.query) return;

  inFlight?.abort();
  const controller = new AbortController();
  inFlight = controller;

  state.status = 'loading';
  state.loadingMore = append;
  state.error = null;
  render();

  try {
    const result = await searchNews({
      q: state.query,
      sort: state.sort,
      display: DISPLAY,
      start: append ? state.start : 1,
      signal: controller.signal,
    });

    const fresh = result.items.map(normalizeItem);
    state.items = append ? state.items.concat(fresh) : fresh;
    state.total = result.total;
    state.start = (append ? state.start : 1) + DISPLAY;
    state.status = state.items.length > 0 ? 'success' : 'empty';
    state.error = null;
  } catch (err) {
    if (err?.name === 'AbortError') return; // 후속 요청이 렌더를 이어받는다.
    // 에러 패널을 띄우되 state.items는 건드리지 않는다 — 이전 결과는 남는다 (시나리오 C).
    state.status = 'error';
    state.error = err instanceof ApiError ? err.message : '검색을 불러오지 못했습니다. 다시 시도해 주세요.';
  } finally {
    if (inFlight === controller) inFlight = null;
    state.loadingMore = false;
    render();
  }
}

function startSearch(rawQuery) {
  const query = normalizeQuery(rawQuery);
  ui.setSearchValue(query);

  if (!query) {
    ui.focusSearch();
    return;
  }

  state.query = query;
  state.filterText = '';       // F-01-4
  state.start = 1;
  ui.setFilterValue('');
  // state.items는 여기서 비우지 않는다. 새 결과가 도착해야 교체한다 (실패 시 이전 결과 유지).

  pushRecent(query);
  syncUrl();
  runSearch();
}

/* ── 핸들러 ──────────────────────────────────────────────────── */

const handlers = {
  onSearch: startSearch,

  onSortChange(sort) {
    if (sort === state.sort || !state.query) return;
    state.sort = sort;                    // F-03-2: 정렬은 서버 재요청
    state.start = 1;
    syncUrl();
    runSearch();
  },

  onFilterInput(text) {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(() => {
      state.filterText = text;            // F-04-1: 클라이언트 필터, API 호출 없음
      render();
    }, FILTER_DEBOUNCE_MS);
  },

  onFilterReset() {
    clearTimeout(filterTimer);
    state.filterText = '';
    ui.setFilterValue('');
    render();
  },

  onRetry() {
    runSearch();
  },

  onMore() {
    if (!hasMore() || state.status === 'loading') return;
    runSearch({ append: true });
  },

  onRecentRemove(keyword) {
    state.recent = state.recent.filter((k) => k !== keyword);
    saveRecent(state.recent);
    render();
  },

  onRecentClear() {
    state.recent = [];
    saveRecent(state.recent);
    render();
  },
};

/* ── 부팅 ────────────────────────────────────────────────────── */

function boot() {
  ui.applyDaypart();
  state.recent = loadRecent();
  ui.bind(handlers);

  const params = new URLSearchParams(window.location.search);
  const sort = params.get('sort');
  if (sort === 'sim' || sort === 'date') state.sort = sort;

  const query = normalizeQuery(params.get('q'));
  if (query) {
    startSearch(query);   // F-01-5: 새로고침·공유 시 복원
  } else {
    render();
  }
}

boot();
