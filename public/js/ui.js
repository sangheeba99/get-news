/**
 * DOM 렌더링과 상태 화면 전환만 담당한다. 네트워크도, 상태 소유도 하지 않는다.
 * app.js가 만든 뷰모델을 받아 화면으로 옮기는 것이 전부.
 */

import {
  escapeHtml,
  formatAbsoluteDate,
  formatCount,
  formatRelativeDate,
  highlight,
  toIsoString,
} from './format.js';

const el = {
  searchForm: document.getElementById('search-form'),
  searchInput: document.getElementById('search-input'),
  chips: document.getElementById('chips'),
  popularList: document.getElementById('chips-popular-list'),
  recentGroup: document.getElementById('chips-recent'),
  recentList: document.getElementById('chips-recent-list'),
  recentClear: document.getElementById('chips-clear'),
  toolbar: document.getElementById('toolbar'),
  sortButtons: Array.from(document.querySelectorAll('.sort-btn')),
  filterInput: document.getElementById('filter-input'),
  count: document.getElementById('result-count'),
  results: document.getElementById('results'),
  state: document.getElementById('state'),
  cards: document.getElementById('cards'),
  moreBtn: document.getElementById('more-btn'),
};

/* ── 이벤트 바인딩 ───────────────────────────────────────────── */

/**
 * @param {{
 *   onSearch: (q: string) => void,
 *   onSortChange: (sort: 'sim'|'date') => void,
 *   onFilterInput: (text: string) => void,
 *   onFilterReset: () => void,
 *   onRetry: () => void,
 *   onMore: () => void,
 *   onRecentRemove: (keyword: string) => void,
 *   onRecentClear: () => void,
 * }} handlers
 */
export function bind(handlers) {
  el.searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    handlers.onSearch(el.searchInput.value);
  });

  el.sortButtons.forEach((button) => {
    button.addEventListener('click', () => {
      if (button.disabled) return;
      handlers.onSortChange(button.dataset.sort);
    });
  });

  el.filterInput.addEventListener('input', () => {
    handlers.onFilterInput(el.filterInput.value);
  });

  // 필터 입력창에서의 엔터는 폼 밖이라 기본 동작이 없지만, 모바일 키보드를 닫아 준다.
  el.filterInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      el.filterInput.blur();
    }
    if (event.key === 'Escape') {
      handlers.onFilterReset();
    }
  });

  el.chips.addEventListener('click', (event) => {
    const removeBtn = event.target.closest('[data-recent-remove]');
    if (removeBtn) {
      handlers.onRecentRemove(removeBtn.dataset.recentRemove);
      return;
    }
    const chip = event.target.closest('[data-keyword]');
    if (chip) handlers.onSearch(chip.dataset.keyword);
  });

  el.recentClear.addEventListener('click', () => handlers.onRecentClear());

  el.moreBtn.addEventListener('click', () => handlers.onMore());

  // 상태 화면 안의 버튼들은 다시 그려지므로 위임으로 받는다.
  el.state.addEventListener('click', (event) => {
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (action === 'retry') handlers.onRetry();
    if (action === 'reset-filter') handlers.onFilterReset();
    if (action === 'focus-search') focusSearch();
  });
}

/**
 * 접속 시각(Asia/Seoul)에 따라 배경 그라디언트의 색 구간을 고른다.
 * 새벽 00–06 남보라 · 낮 06–17 청록 · 저녁 17–21 마젠타 · 밤 21–24 심야 인디고
 */
export function applyDaypart(date = new Date()) {
  const hour = Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Seoul',
      hour: 'numeric',
      hourCycle: 'h23',
    }).format(date),
  );
  const part = hour < 6 ? 'dawn' : hour < 17 ? 'day' : hour < 21 ? 'evening' : 'night';
  document.documentElement.dataset.daypart = part;
  return part;
}

export function focusSearch() {
  el.searchInput.focus();
  el.searchInput.select();
}

export function setSearchValue(value) {
  el.searchInput.value = value;
}

export function setFilterValue(value) {
  if (el.filterInput.value !== value) el.filterInput.value = value;
}

/* ── 렌더 ────────────────────────────────────────────────────── */

function renderChips(view) {
  el.popularList.innerHTML = view.popular
    .map(
      (keyword) => `
      <li>
        <button class="chip" type="button" data-keyword="${escapeHtml(keyword)}">${escapeHtml(keyword)}</button>
      </li>`,
    )
    .join('');

  const hasRecent = view.recent.length > 0;
  el.recentGroup.hidden = !hasRecent;
  el.recentList.innerHTML = hasRecent
    ? view.recent
        .map(
          (keyword) => `
      <li>
        <span class="chip chip--recent">
          <button class="chip__label" type="button" data-keyword="${escapeHtml(keyword)}">${escapeHtml(keyword)}</button>
          <button class="chip__remove" type="button" data-recent-remove="${escapeHtml(keyword)}" aria-label="최근 검색어 ${escapeHtml(keyword)} 삭제">×</button>
        </span>
      </li>`,
        )
        .join('')
    : '';

  // 결과가 화면을 차지하는 동안에는 칩을 접어 둔다.
  el.chips.hidden = !view.showChips;
}

function renderToolbar(view) {
  el.toolbar.hidden = !view.showToolbar;

  el.sortButtons.forEach((button) => {
    const active = button.dataset.sort === view.sort;
    button.setAttribute('aria-pressed', String(active));
    button.classList.toggle('is-active', active);
    button.disabled = view.sortDisabled;
  });

  el.filterInput.disabled = view.filterDisabled;
  el.count.textContent = view.countText;
}

/** 마지막으로 그린 카드 마크업. 같은 내용이면 DOM을 건드리지 않는다. */
let lastCardsMarkup = null;

function skeletonCards(n = 3) {
  return Array.from({ length: n })
    .map(
      () => `
      <li class="card glass card--skeleton" aria-hidden="true">
        <span class="skel skel--title"></span>
        <span class="skel skel--title skel--short"></span>
        <span class="skel skel--line"></span>
        <span class="skel skel--line skel--short"></span>
        <span class="skel skel--meta"></span>
      </li>`,
    )
    .join('');
}

function cardMarkup(item, filterText) {
  const relative = formatRelativeDate(item.pubDate);
  const absolute = formatAbsoluteDate(item.pubDate);
  const iso = toIsoString(item.pubDate);

  const source = item.source
    ? `<span class="card__source">${escapeHtml(item.source)}</span>`
    : '';
  const time = relative
    ? `<time class="card__time" datetime="${escapeHtml(iso)}" title="${escapeHtml(absolute)}">${escapeHtml(relative)}</time>`
    : '';
  const description = item.description
    ? `<p class="card__desc">${highlight(item.description, filterText)}</p>`
    : '';

  return `
    <li class="card glass">
      <h3 class="card__title">
        <a class="card__link" href="${escapeHtml(item.link)}" target="_blank" rel="noopener noreferrer">${highlight(item.title, filterText)}</a>
      </h3>
      ${description}
      <p class="card__meta mono">${source}${source && time ? '<span class="card__dot">·</span>' : ''}${time}</p>
    </li>`;
}

const STATE_PANELS = {
  idle: () => `
    <div class="panel">
      <p class="panel__title">무엇을 찾아볼까요</p>
      <p class="panel__body">검색어를 입력하거나 위의 키워드를 눌러 보세요. 결과를 받은 뒤에는 그 안에서 다시 좁혀 볼 수 있습니다.</p>
    </div>`,

  empty: (view) => `
    <div class="panel">
      <p class="panel__title"><span class="panel__query">${escapeHtml(view.query)}</span>에 대한 결과가 없습니다</p>
      <p class="panel__body">철자를 확인하거나 더 일반적인 단어로 바꿔 보세요.</p>
      <button class="panel__btn" type="button" data-action="focus-search">검색어 수정</button>
    </div>`,

  filterEmpty: (view) => `
    <div class="panel">
      <p class="panel__title">결과 내 재검색과 일치하는 기사가 없습니다</p>
      <p class="panel__body"><span class="panel__query">${escapeHtml(view.filterText)}</span>(으)로 좁힌 결과가 0건입니다. 원본 ${formatCount(view.totalLoaded)}건은 그대로 남아 있습니다.</p>
      <button class="panel__btn" type="button" data-action="reset-filter">필터 초기화</button>
    </div>`,

  error: (view) => `
    <div class="panel panel--error" role="alert">
      <p class="panel__title">${escapeHtml(view.error ?? '검색을 불러오지 못했습니다.')}</p>
      <button class="panel__btn" type="button" data-action="retry">다시 시도</button>
    </div>`,
};

/**
 * @param {{
 *   status: 'idle'|'loading'|'success'|'empty'|'error',
 *   query: string, sort: 'sim'|'date', filterText: string,
 *   visible: Array, totalLoaded: number, total: number,
 *   error: string|null, loadingMore: boolean, hasMore: boolean,
 *   popular: string[], recent: string[],
 *   showChips: boolean, showToolbar: boolean,
 *   sortDisabled: boolean, filterDisabled: boolean, countText: string,
 * }} view
 */
export function render(view) {
  renderChips(view);
  renderToolbar(view);

  const firstLoad = view.status === 'loading' && !view.loadingMore;
  el.results.setAttribute('aria-busy', String(view.status === 'loading'));

  if (firstLoad) {
    el.state.innerHTML = '';
    el.cards.innerHTML = skeletonCards();
    lastCardsMarkup = null;
    el.moreBtn.hidden = true;
    return;
  }

  const isFilterEmpty =
    view.status === 'success' && view.totalLoaded > 0 && view.visible.length === 0;

  let panel = '';
  if (view.status === 'idle') panel = STATE_PANELS.idle(view);
  else if (view.status === 'empty') panel = STATE_PANELS.empty(view);
  else if (view.status === 'error') panel = STATE_PANELS.error(view);
  else if (isFilterEmpty) panel = STATE_PANELS.filterEmpty(view);

  el.state.innerHTML = panel;

  // 에러가 나도 이전 결과는 지우지 않는다 (시나리오 C).
  // 내용이 같으면 다시 그리지 않는다 — 카드 페이드가 불필요하게 재생되는 것을 막는다.
  const markup = view.visible.map((item) => cardMarkup(item, view.filterText)).join('');
  if (markup !== lastCardsMarkup) {
    el.cards.innerHTML = markup;
    lastCardsMarkup = markup;
  }

  el.moreBtn.hidden = !view.hasMore;
  el.moreBtn.disabled = view.loadingMore;
  el.moreBtn.textContent = view.loadingMore ? '불러오는 중…' : '더 보기';
}
