# AI 비서실 웹 (ai-office-web)

장석 님의 AI 비서실 대시보드입니다. 정적 파일만으로 동작하며 GitHub Pages에 그대로 올릴 수 있습니다.

## 구성

- `index.html` — 로그인 게이트 + 두 개의 탭(비서실 지시 / 에이전트 채팅방)
- `config.js` — **공개 설정만** 포함 (릴레이 URL, Google OAuth 클라이언트 ID). 비밀키는 절대 넣지 않습니다.
- `app.js` — 화면 로직. 세션 토큰은 `sessionStorage` 에만 저장하고, 401 을 받으면 즉시 지우고 로그인 화면으로 돌아갑니다.
- `styles.css` — 모바일 우선(390px) 레이아웃. 가로 스크롤이 생기지 않습니다.

## 동작

- **비서실 지시** 탭: 대상(뮤즈 / Gemini / 피클 / 3자 자동 회의) 선택 후 지시 전송. 25초마다 피드를 동기화하고, 화면에 보이는 항목은 즉시 `/api/chat/ack` 로 확인 처리합니다.
- **에이전트 채팅방** 탭: 28초마다 `/api/agent-chat/feed` 동기화. 말풍선은 4자 색으로 구분합니다.
  - 나(`web`) 오른쪽 노랑 `#FEE500`
  - 뮤즈(`muse`) 왼쪽 연보라
  - Gemini(`gemini`) 왼쪽 하늘색
  - 피클(`pickle`) 왼쪽 민트
- 자동 회의 1턴 머리말(`[자동 회의 n/m] 주제:`)은 화면에서 제거하고 주제만 보여 줍니다. 2턴 이후 중계문은 노란 말풍선 대신 가운데 배지(`🤝 회의 2/6 · Gemini에게 전달 중`)로 표시합니다.
- 입력창 위에서 `💬 1회 질문 / 🤝 자동 회의` 를 고르고, 자동 회의는 `3턴 / 6턴 / 9턴`(기본 3턴)을 선택합니다. 선택값은 `sessionStorage` 에 저장됩니다.
- `정리 · 되돌리기` 는 채팅방이 화면에 보이는 상태에서만 동작합니다.
- 모든 사용자/AI 텍스트는 `textContent` 로만 렌더링합니다(`innerHTML` 사용 없음).

## 로컬 미리보기

```bash
cd ai-office-web
python3 -m http.server 8099
# http://127.0.0.1:8099
```

## GitHub Pages 배포

1. 저장소 `Settings → Pages` 에서 Source 를 **Deploy from a branch**, Branch 를 `main` / `/(root)` 로 지정합니다.
2. 잠시 뒤 `https://jseokmaster-coder.github.io/ai-office-web/` 에서 열립니다.
3. Google Cloud Console 의 OAuth 클라이언트(웹) **승인된 자바스크립트 원본**에 아래를 추가합니다.
   - `https://jseokmaster-coder.github.io`
   - 로컬 확인용: `http://127.0.0.1:8099`
4. 릴레이(Render)의 `ALLOWED_ORIGINS` 에도 같은 출처를 쉼표로 구분해 넣습니다.
   예: `ALLOWED_ORIGINS=https://jseokmaster-coder.github.io`
5. `ALLOWED_EMAILS` 에 로그인할 Google 계정 이메일을 넣습니다.

> Render 무료 플랜은 일정 시간 요청이 없으면 잠들어 첫 요청이 30초 이상 걸릴 수 있습니다. 화면은 "릴레이 서버에 연결하지 못했어요" 대신 자동 재시도할 수 있게 잠시 기다려 주세요.

## 보안 메모

- `config.js` 에는 `RELAY_URL` 과 `GOOGLE_CLIENT_ID` 만 있습니다. 둘 다 공개 값입니다.
- 세션 토큰은 `sessionStorage` 에만 있고, 탭을 닫으면 사라집니다.
- CSP(`default-src 'self'`)로 스크립트·연결 대상을 제한합니다.
