# 뉴스 찾기 — naver-news-search

네이버 뉴스 검색 API로 키워드 뉴스를 찾고, **받아온 결과를 유지한 채 그 안에서 다시 좁혀 보는** 단일 페이지 서비스.

빌드 도구 없음. 정적 파일 + Vercel 서버리스 함수 하나가 전부다.

- 기획: [PRD.md](PRD.md)
- 디자인 토큰·규격: [DESIGN.md](DESIGN.md)

---

## 동작 방식

```
[브라우저]
    │  GET /api/news?q=반도체&sort=date&display=20&start=1
    ▼
[Vercel Serverless Function]  api/news.js
    │  헤더에 X-Naver-Client-Id / X-Naver-Client-Secret 주입
    ▼
[openapi.naver.com/v1/search/news.json]
```

네이버 오픈 API는 CORS를 허용하지 않고 인증 키를 클라이언트에 노출할 수도 없다. 그래서 서버리스 함수를 프록시로 두고 키는 `process.env`로만 읽는다. 키는 클라이언트 번들에도, 네트워크 응답에도 들어가지 않는다.

**정렬은 서버 재요청, 결과 내 재검색은 클라이언트 필터.** 필터링에는 API 호출이 없으므로 검색 1회당 실사용 호출 수는 평균 2회 내외다.

---

## 시작하기

### 1. 키 발급

**developers.naver.com** → 애플리케이션 → 애플리케이션 등록 → **사용 API에 "검색" 체크** → Client ID / Client Secret 발급.

> ⚠️ 네이버 클라우드 플랫폼(NCP)의 키와 다르다. NCP 키(ID 10자 / Secret 40자)로는 `openapi.naver.com`이 401을 반환한다. 검색 오픈API 키는 ID 약 20자 / Secret 약 10자다.

### 2. 로컬 환경변수

`.env.example`을 복사해 `.env.local`을 만들고 값을 채운다.

```bash
cp .env.example .env.local
```

```
NAVER_CLIENT_ID=발급받은_ID
NAVER_CLIENT_SECRET=발급받은_SECRET
```

`.env*`는 `.gitignore`에 등록돼 있다. `.env.example`에는 **값을 쓰지 않는다** — 이 파일은 커밋된다.

### 3. 실행

```bash
npx vercel dev
```

`http://localhost:3000` 에서 확인. `/api/news?q=테스트`가 200을 반환하면 정상.

---

## 배포

### Vercel 대시보드

1. 프로젝트 → Settings → Environment Variables
2. Key `NAVER_CLIENT_ID`, Value 입력 → 적용 환경 Production / Preview / Development 모두 체크 → Save
3. `NAVER_CLIENT_SECRET` 동일 절차
4. Deployments 탭에서 최신 배포 **Redeploy** — 환경변수는 배포 시점에 주입되므로 재배포해야 반영된다

### CLI

```bash
npx vercel env add NAVER_CLIENT_ID production
npx vercel env add NAVER_CLIENT_SECRET production
npx vercel --prod
```

배포 후 네이버 개발자센터 애플리케이션 설정의 **서비스 URL**에 배포 도메인을 등록한다.

`public/`이 루트로 서빙되고 `api/` 하위 파일이 각각 함수가 되므로 `vercel.json`은 필요 없다.

---

## 프록시 API

### `GET /api/news`

| 파라미터 | 타입 | 기본값 | 검증 |
|---|---|---|---|
| `q` | string | — | 필수, 1~100자. 공백만이면 400 |
| `sort` | `sim` \| `date` | `sim` | 화이트리스트 외 값은 `sim`으로 대체 |
| `display` | number | 20 | 1~100 클램프 |
| `start` | number | 1 | 1~1000 클램프 |

**성공 (200)** — `Cache-Control: public, s-maxage=60, stale-while-revalidate=300`

```json
{ "total": 348291, "start": 1, "display": 20, "items": [ { "title": "...", "originallink": "...", "link": "...", "description": "...", "pubDate": "Mon, 18 Aug 2026 14:30:00 +0900" } ] }
```

**에러**

```json
{ "error": { "code": "QUOTA_EXCEEDED", "message": "..." } }
```

| code | HTTP | 발생 조건 |
|---|---|---|
| `MISSING_QUERY` | 400 | `q` 누락 또는 공백 |
| `METHOD_NOT_ALLOWED` | 405 | GET 이외 |
| `UNAUTHORIZED` | 502 | 네이버 401/403, 또는 환경변수 미설정 |
| `QUOTA_EXCEEDED` | 502 | 네이버 429 |
| `UPSTREAM_ERROR` | 502 | 그 외 네이버 오류·네트워크 실패 |

네이버 원문 에러 메시지는 그대로 전달하지 않는다. 응답에 키 관련 정보가 섞여 나갈 여지를 차단하기 위함.

---

## 구조

```
├── api/news.js              # 서버리스 함수: 네이버 API 프록시
├── public/
│   ├── index.html
│   ├── css/style.css        # 토큰 + 글래스 표면 + 반응형
│   └── js/
│       ├── api.js           # fetch 래퍼, 에러 코드 정규화 (DOM 접근 없음)
│       ├── format.js        # 태그·엔티티 정리, 날짜 변환 (순수 함수)
│       ├── ui.js            # DOM 렌더, 상태 화면 전환 (상태 소유 안 함)
│       └── app.js           # 상태 소유, 이벤트 → api → ui 연결 (직접 DOM 조작 안 함)
├── .env.example             # 키 이름만 (커밋됨)
├── .env.local               # 실제 키 (커밋 금지)
├── DESIGN.md
├── PRD.md
└── README.md
```

### 클라이언트 상태

```js
{
  query: '', sort: 'sim',
  items: [],        // 서버 원본. 필터가 변형하지 않는다
  filterText: '',
  status: 'idle',   // idle | loading | success | empty | error
  error: null, start: 1, total: 0,
  loadingMore: false, recent: []
}
```

렌더 시 `items`를 `filterText`로 걸러 표시한다. 검색이 실패해도 `items`는 지우지 않는다 — 이전 결과가 화면에 남는다.

---

## 쿼터

네이버 검색 API 무료 쿼터는 **일 25,000건**. 결과 내 재검색이 호출을 쓰지 않으므로 실사용 부담은 낮다. 초과 시 프록시가 `QUOTA_EXCEEDED`를 반환하고 화면은 "오늘 검색 한도를 다 썼습니다"를 띄운다.

## 보안

| 항목 | 조치 |
|---|---|
| 키 노출 | `process.env`로만 접근. 클라이언트 전달 금지 |
| 저장소 유출 | `.gitignore`에 `.env*` 등록 (첫 커밋 이전에 생성됨) |
| 오픈 프록시 악용 | `q` 길이 제한, `sort` 화이트리스트, `display`/`start` 클램프, GET 외 405 |
| 로그 유출 | 에러 로깅 시 헤더 객체를 통째로 출력하지 않음 |
| XSS | 렌더 경로 전체에서 이스케이프. 하이라이트도 이스케이프 후 `<mark>` 삽입 |

> `.env.local`을 한 번이라도 커밋했다면 `.gitignore` 추가만으로는 히스토리에서 사라지지 않는다. 그 경우 네이버 개발자센터에서 키를 재발급하는 것이 확실한 조치다.
