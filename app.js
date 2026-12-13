/* AI 비서실 대시보드
 * - 모든 사용자/AI 텍스트는 textContent 로만 렌더링한다(innerHTML 금지).
 * - 세션 토큰은 sessionStorage 에만 둔다.
 */
(function () {
  "use strict";

  var config = window.AI_OFFICE_CONFIG || {};
  var RELAY = String(config.RELAY_URL || "").replace(/\/+$/, "");
  var TOKEN_KEY = "aiOffice.session";
  var MODE_KEY = "aiOffice.mode";
  var TURNS_KEY = "aiOffice.turns";
  var TARGET_KEY = "aiOffice.target";
  var OFFICE_POLL_MS = 25000;
  var CHAT_POLL_MS = 28000;
  var LABELS = { web: "나", muse: "뮤즈", gemini: "Gemini", pickle: "피클" };
  var MEETING_HEADER = /^\[자동 회의 (\d+)\/(\d+)\] 주제: ([\s\S]*)$/;

  function byId(id) {
    return document.getElementById(id);
  }

  var state = {
    token: null,
    email: "",
    tab: "office",
    mode: "single",
    turns: 3,
    target: "muse",
    feed: [],
    sending: false,
    timer: null,
    clearedSeq: 0,
    undoSnapshot: null,
    lastSyncAt: null,
  };

  var UnauthorizedError = function () {
    this.name = "UnauthorizedError";
    this.message = "세션이 만료되었습니다.";
  };
  UnauthorizedError.prototype = Object.create(Error.prototype);

  /* ------------------------------------------------------------ 세션 */
  function saveSession(token, email) {
    state.token = token;
    state.email = email || "";
    try {
      sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token: token, email: email || "" }));
    } catch (error) {
      /* 저장 실패는 무시(세션은 메모리에 유지) */
    }
  }

  function loadSession() {
    try {
      var raw = sessionStorage.getItem(TOKEN_KEY);
      if (!raw) return false;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.token !== "string" || !parsed.token) return false;
      state.token = parsed.token;
      state.email = parsed.email || "";
      return true;
    } catch (error) {
      return false;
    }
  }

  function clearSession() {
    state.token = null;
    state.email = "";
    state.feed = [];
    try {
      sessionStorage.removeItem(TOKEN_KEY);
    } catch (error) {
      /* noop */
    }
  }

  function loadPrefs() {
    try {
      var mode = sessionStorage.getItem(MODE_KEY);
      if (mode === "meeting" || mode === "single") state.mode = mode;
      var turns = parseInt(sessionStorage.getItem(TURNS_KEY) || "", 10);
      if (turns === 3 || turns === 6 || turns === 9) state.turns = turns;
      var target = sessionStorage.getItem(TARGET_KEY);
      if (target === "muse" || target === "gemini" || target === "pickle") state.target = target;
    } catch (error) {
      /* noop */
    }
  }

  function savePrefs() {
    try {
      sessionStorage.setItem(MODE_KEY, state.mode);
      sessionStorage.setItem(TURNS_KEY, String(state.turns));
      sessionStorage.setItem(TARGET_KEY, state.target);
    } catch (error) {
      /* noop */
    }
  }

  /* ------------------------------------------------------------ API */
  function api(path, options) {
    options = options || {};
    var headers = { Accept: "application/json" };
    if (state.token) headers.Authorization = "Bearer " + state.token;
    var init = { method: options.method || "GET", headers: headers, cache: "no-store" };
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    return fetch(RELAY + path, init)
      .catch(function () {
        throw new Error("릴레이 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.");
      })
      .then(function (response) {
        return response.text().then(function (text) {
          var data = null;
          if (text) {
            try {
              data = JSON.parse(text);
            } catch (error) {
              data = null;
            }
          }
          if (response.status === 401) {
            clearSession();
            showLogin("세션이 만료됐어요. 다시 로그인해 주세요.");
            throw new UnauthorizedError();
          }
          if (!response.ok) {
            throw new Error(errorMessage(data, response.status));
          }
          return data;
        });
      });
  }

  function errorMessage(data, status) {
    if (data && typeof data.detail === "string") return data.detail;
    if (data && Array.isArray(data.detail) && data.detail.length && data.detail[0].msg) {
      return String(data.detail[0].msg);
    }
    if (status === 403) return "허용되지 않은 요청이에요.";
    if (status === 409) return "이미 처리된 항목이에요.";
    if (status === 422) return "입력 값을 확인해 주세요.";
    if (status === 429) return "요청이 너무 잦아요. 잠시 뒤 다시 시도해 주세요.";
    return "요청을 처리하지 못했어요. (" + status + ")";
  }

  /* ------------------------------------------------------------ 화면 전환 */
  function setStatus(id, message, isError) {
    var node = byId(id);
    if (!node) return;
    node.textContent = message || "";
    if (isError) node.classList.add("error");
    else node.classList.remove("error");
  }

  function showLogin(message) {
    stopTimers();
    byId("app-screen").classList.add("hidden");
    byId("login-screen").classList.remove("hidden");
    setStatus("login-status", message || "", Boolean(message));
    initGoogle();
  }

  function enterApp() {
    byId("login-screen").classList.add("hidden");
    byId("app-screen").classList.remove("hidden");
    byId("user-email").textContent = state.email || "";
    try {
      byId("user-email").title = state.email || "";
    } catch (error) {
      /* noop */
    }
    loadPrefs();
    syncPrefsUI();
    switchTab(state.tab);
  }

  /* ------------------------------------------------------------ Google 로그인 */
  var gisAttempts = 0;

  function initGoogle() {
    var holder = byId("google-button");
    if (!holder) return;
    holder.textContent = "";
    if (!(window.google && window.google.accounts && window.google.accounts.id)) {
      if (gisAttempts++ < 40) {
        window.setTimeout(initGoogle, 300);
        return;
      }
      setStatus(
        "login-status",
        "Google 로그인을 불러오지 못했어요. 네트워크를 확인한 뒤 새로고침해 주세요.",
        true
      );
      return;
    }
    try {
      window.google.accounts.id.initialize({
        client_id: config.GOOGLE_CLIENT_ID,
        callback: onGoogleCredential,
        auto_select: false,
        cancel_on_tap_outside: true,
        ux_mode: "popup",
      });
      window.google.accounts.id.renderButton(holder, {
        type: "standard",
        theme: "filled_black",
        size: "large",
        shape: "pill",
        text: "signin_with",
        logo_alignment: "center",
        locale: "ko",
        width: 260,
      });
      window.setTimeout(function () {
        var rendered = holder.querySelector("iframe, button, div[role='button']");
        var box = rendered ? rendered.getBoundingClientRect() : null;
        if (!box || box.height < 10) {
          setStatus(
            "login-status",
            "Google 로그인 버튼을 표시하지 못했어요. 이 출처(" +
              window.location.origin +
              ")가 Google OAuth 클라이언트의 승인된 자바스크립트 원본에 있는지 확인해 주세요.",
            true
          );
        }
      }, 4000);
    } catch (error) {
      setStatus("login-status", "Google 로그인을 준비하지 못했어요.", true);
    }
  }

  function onGoogleCredential(response) {
    if (!response || !response.credential) return;
    setStatus("login-status", "로그인 확인 중…");
    api("/api/auth/google", { method: "POST", body: { credential: response.credential } })
      .then(function (data) {
        if (!data || !data.token) throw new Error("세션 토큰을 받지 못했어요.");
        saveSession(data.token, data.email);
        setStatus("login-status", "");
        enterApp();
      })
      .catch(function (error) {
        if (error instanceof UnauthorizedError) return;
        setStatus("login-status", error.message, true);
      });
  }

  function logout() {
    clearSession();
    showLogin("로그아웃했어요.");
  }

  /* ------------------------------------------------------------ 탭·모드 */
  function switchTab(tab) {
    state.tab = tab === "chat" ? "chat" : "office";
    var office = state.tab === "office";
    byId("tab-office").classList.toggle("active", office);
    byId("tab-chat").classList.toggle("active", !office);
    byId("tab-office").setAttribute("aria-selected", String(office));
    byId("tab-chat").setAttribute("aria-selected", String(!office));
    byId("panel-office").classList.toggle("hidden", !office);
    byId("panel-chat").classList.toggle("hidden", office);
    updateChatButtons();
    renderOffice();
    renderChat();
    refreshFeed();
    startTimers();
  }

  function setMode(mode) {
    state.mode = mode === "meeting" ? "meeting" : "single";
    if (state.mode === "meeting") state.target = "meeting";
    else if (state.target === "meeting") state.target = "muse";
    savePrefs();
    syncPrefsUI();
  }

  function setTurns(turns) {
    state.turns = turns === 6 || turns === 9 ? turns : 3;
    savePrefs();
    syncPrefsUI();
  }

  function setTarget(target) {
    if (target === "meeting") {
      state.mode = "meeting";
    } else if (target === "muse" || target === "gemini" || target === "pickle") {
      state.target = target;
      state.mode = "single";
    }
    savePrefs();
    syncPrefsUI();
  }

  function syncPrefsUI() {
    var modeButtons = document.querySelectorAll(".mode-btn");
    Array.prototype.forEach.call(modeButtons, function (button) {
      button.classList.toggle("active", button.getAttribute("data-mode") === state.mode);
    });

    byId("turn-picker").classList.toggle("hidden", state.mode !== "meeting");
    var pills = document.querySelectorAll(".pill");
    Array.prototype.forEach.call(pills, function (pill) {
      var value = parseInt(pill.getAttribute("data-turns"), 10);
      pill.classList.toggle("active", value === state.turns);
      pill.setAttribute("aria-pressed", String(value === state.turns));
    });

    var targets = document.querySelectorAll(".target");
    Array.prototype.forEach.call(targets, function (button) {
      var value = button.getAttribute("data-target");
      var active = state.mode === "meeting" ? value === "meeting" : value === state.target;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });

    var textarea = byId("message");
    if (state.mode === "meeting") {
      textarea.placeholder = state.turns + "턴 자동 회의로 논의할 안건을 적어 주세요";
    } else {
      textarea.placeholder = LABELS[state.target] + "에게 보낼 지시를 적어 주세요";
    }
    byId("helper").textContent = helperCopy();
  }

  function helperCopy() {
    if (state.mode === "meeting") {
      var rounds = state.turns / 3;
      return (
        "뮤즈 → Gemini → 피클 순서로 " + state.turns + "턴(각 " + rounds + "회) 이어져요."
      );
    }
    return LABELS[state.target] + "에게 한 번만 전달하고 답변을 받아요.";
  }

  /* ------------------------------------------------------------ 전송 */
  function submitMessage(event) {
    event.preventDefault();
    var textarea = byId("message");
    var text = (textarea.value || "").trim();
    if (!text || state.sending) return;
    var target = state.mode === "meeting" ? "meeting" : state.target;
    var turns = state.mode === "meeting" ? state.turns : 1;

    state.sending = true;
    byId("send").disabled = true;
    byId("send").textContent = "보내는 중";
    setStatus("office-status", "");

    api("/api/chat/send", {
      method: "POST",
      body: { message: text, target: target, meeting_turns: turns },
    })
      .then(function () {
        textarea.value = "";
        setStatus(
          "office-status",
          state.mode === "meeting"
            ? "자동 회의를 시작했어요. 답변은 에이전트 채팅방에서 이어집니다."
            : "전달했어요. 답변은 에이전트 채팅방에서 확인할 수 있어요."
        );
        return refreshFeed();
      })
      .catch(function (error) {
        if (error instanceof UnauthorizedError) return;
        setStatus("office-status", error.message, true);
      })
      .then(function () {
        state.sending = false;
        byId("send").disabled = false;
        byId("send").textContent = "보내기";
      });
  }

  /* ------------------------------------------------------------ 피드 */
  function refreshFeed() {
    if (!state.token) return Promise.resolve();
    return api("/api/agent-chat/feed")
      .then(function (data) {
        state.feed = (data && data.items) || [];
        state.lastSyncAt = new Date();
        renderOffice();
        renderChat();
        updateWaiting();
        ackDisplayed();
      })
      .catch(function (error) {
        if (error instanceof UnauthorizedError) return;
        setStatus("office-status", error.message, true);
        setSyncLabels("동기화 실패");
      });
  }

  function setSyncLabels(text) {
    var stamp = state.lastSyncAt
      ? state.lastSyncAt.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })
      : "";
    var label = text || (stamp ? "최근 " + stamp : "동기화 대기");
    byId("office-sync").textContent = label;
    byId("chat-sync").textContent = label;
  }

  function ackDisplayed() {
    var visible = state.feed.filter(function (item) {
      return !item.acked && isDisplayed(item);
    });
    if (!visible.length) return;
    var ids = visible.slice(0, 50).map(function (item) {
      return item.id;
    });
    api("/api/chat/ack", { method: "POST", body: { ids: ids } })
      .then(function () {
        ids.forEach(function (id) {
          state.feed.forEach(function (item) {
            if (item.id === id) item.acked = true;
          });
        });
      })
      .catch(function () {
        /* 확인 표시 실패는 다음 폴링에서 다시 시도한다. */
      });
  }

  function isDisplayed(item) {
    if (state.tab === "chat") return Number(item.seq || 0) > state.clearedSeq;
    return true;
  }

  function sortedFeed() {
    return state.feed.slice().sort(function (a, b) {
      if (a.created_at === b.created_at) return Number(a.seq || 0) - Number(b.seq || 0);
      return String(a.created_at).localeCompare(String(b.created_at));
    });
  }

  function timeLabel(value) {
    if (!value) return "";
    var date = new Date(value);
    if (isNaN(date.getTime())) return "";
    return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
  }

  /* ------------------------------------------------------------ 지시 목록 */
  function renderOffice() {
    var container = byId("office-list");
    if (!container) return;
    container.textContent = "";
    var items = sortedFeed().slice(-14);
    if (!items.length) {
      var empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "아직 지시가 없어요. 아래에서 첫 지시를 보내 보세요.";
      container.appendChild(empty);
      setSyncLabels();
      return;
    }
    items.forEach(function (item) {
      container.appendChild(officeRow(item));
    });
    setSyncLabels();
  }

  function officeRow(item) {
    var row = document.createElement("article");
    row.className = "office-item" + (item.status === "pending" ? " pending" : "");

    var head = document.createElement("div");
    head.className = "row";

    var chip = document.createElement("span");
    chip.className = "who-chip " + item.source;
    chip.textContent = LABELS[item.source] || item.source;
    head.appendChild(chip);

    if (item.meeting_id && item.max_turns >= 2) {
      var badge = document.createElement("span");
      badge.className = "meeting-badge";
      badge.textContent = "회의 " + item.turn_index + "/" + item.max_turns;
      head.appendChild(badge);
    } else if (item.source === "web") {
      var once = document.createElement("span");
      once.className = "meeting-badge";
      once.textContent = "1회";
      head.appendChild(once);
    }

    var time = document.createElement("span");
    time.className = "meeting-badge";
    time.textContent = timeLabel(item.created_at);
    head.appendChild(time);

    row.appendChild(head);

    var body = document.createElement("p");
    body.className = "body";
    if (item.source === "web") {
      body.textContent = topicOf(item);
    } else if (item.status === "pending") {
      body.textContent = "답변을 기다리는 중…";
    } else {
      body.textContent = item.reply || "(빈 답변)";
    }
    row.appendChild(body);

    if (item.source !== "web" && item.status === "done" && item.reply) {
      var meta = document.createElement("p");
      meta.className = "meta";
      meta.textContent = item.replied_at ? "답변 " + timeLabel(item.replied_at) : "답변 도착";
      row.appendChild(meta);
    }
    return row;
  }

  function topicOf(item) {
    var text = String(item.text || "");
    var match = text.match(MEETING_HEADER);
    if (match) return match[3].trim();
    return text;
  }

  /* ------------------------------------------------------------ 채팅방 */
  function renderChat() {
    var list = byId("chat-list");
    if (!list) return;
    var nearBottom = isNearBottom(list);
    var previousHeight = list.scrollHeight;
    list.textContent = "";

    var items = sortedFeed().filter(function (item) {
      return Number(item.seq || 0) > state.clearedSeq;
    });

    if (!items.length) {
      var empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "채팅이 비어 있어요. 비서실 지시 탭에서 첫 지시를 보내 보세요.";
      list.appendChild(empty);
      updateChatButtons();
      setSyncLabels();
      return;
    }

    items.forEach(function (item) {
      list.appendChild(item.source === "web" ? myBubble(item) : agentEntry(item));
    });

    if (nearBottom || previousHeight === 0) {
      list.scrollTop = list.scrollHeight;
    } else {
      list.scrollTop = list.scrollTop + (list.scrollHeight - previousHeight);
    }
    updateChatButtons();
    setSyncLabels();
  }

  function myBubble(item) {
    var row = document.createElement("div");
    row.className = "bubble-row right";
    var bubble = document.createElement("div");
    bubble.className = "bubble me";

    var head = document.createElement("div");
    head.className = "bubble-head";
    var name = document.createElement("span");
    name.className = "name";
    name.textContent = "나";
    head.appendChild(name);
    if (item.meeting_id && item.max_turns >= 2) {
      head.appendChild(meetingBadge(item));
    } else {
      head.appendChild(plainBadge("1회 질문"));
    }
    bubble.appendChild(head);

    var body = document.createElement("p");
    body.className = "bubble-body";
    body.textContent = topicOf(item);
    bubble.appendChild(body);

    row.appendChild(bubble);
    return row;
  }

  function agentEntry(item) {
    if (item.status === "pending") {
      var badge = document.createElement("div");
      badge.className = "relay-badge";
      badge.textContent = relayLabel(item);
      return badge;
    }
    var row = document.createElement("div");
    row.className = "bubble-row left";
    var bubble = document.createElement("div");
    bubble.className = "bubble " + item.source;

    var head = document.createElement("div");
    head.className = "bubble-head";
    var name = document.createElement("span");
    name.className = "name";
    name.textContent = LABELS[item.source] || item.source;
    head.appendChild(name);
    if (item.meeting_id && item.max_turns >= 2) {
      head.appendChild(meetingBadge(item));
    } else {
      head.appendChild(plainBadge("1회 질문"));
    }
    bubble.appendChild(head);

    var body = document.createElement("p");
    body.className = "bubble-body";
    body.textContent = item.reply || "(빈 답변)";
    bubble.appendChild(body);

    row.appendChild(bubble);
    return row;
  }

  function meetingBadge(item) {
    var badge = document.createElement("span");
    badge.className = "meeting-badge";
    badge.textContent = "회의 " + item.turn_index + "/" + item.max_turns;
    return badge;
  }

  function plainBadge(text) {
    var badge = document.createElement("span");
    badge.className = "meeting-badge";
    badge.textContent = text;
    return badge;
  }

  function relayLabel(item) {
    var who = LABELS[item.source] || item.source;
    var prefix = (item.meeting_id && item.max_turns >= 2)
      ? ("회의 " + item.turn_index + "/" + item.max_turns + " · ")
      : "";
    if (item.error) {
      return "⚠️ " + prefix + who + " 실패: " + item.error;
    }
    var ageMin = item.created_at ? Math.floor((Date.now() - new Date(item.created_at).getTime()) / 60000) : 0;
    if ((item.source === "pickle" && ageMin >= 6) || (item.source !== "pickle" && ageMin >= 2)) {
      return "⏳ " + prefix + who + " 지연 중 (" + ageMin + "분째 대기)";
    }
    if (item.meeting_id && item.max_turns >= 2) {
      return "🤝 " + prefix + who + "에게 전달 중";
    }
    return "💬 " + who + "에게 전달 중";
  }

  function isNearBottom(node) {
    return node.scrollHeight - node.scrollTop - node.clientHeight < 48;
  }

  function updateWaiting() {
    var hasPending = state.feed.some(function (item) {
      return item.status === "pending";
    });
    byId("chat-wait").classList.toggle("hidden", !hasPending);
    byId("office-wait").classList.toggle("hidden", !hasPending);
    if (hasPending) {
      byId("chat-wait").textContent = "다음 답변을 기다려요…";
      byId("office-wait").textContent = "다음 답변을 기다려요…";
    }
    document.title = hasPending ? "(대기) AI 비서실" : "AI 비서실";
  }

  /* ------------------------------------------------------------ 정리·되돌리기 */
  function chatEditingAllowed() {
    return state.tab === "chat" && document.visibilityState === "visible";
  }

  function updateChatButtons() {
    var allowed = chatEditingAllowed();
    byId("chat-clear").disabled = !allowed || !state.feed.length;
    byId("chat-undo").disabled = !allowed || state.clearedSeq === 0;
  }

  function clearChat() {
    if (!chatEditingAllowed()) return;
    var maxSeq = state.feed.reduce(function (acc, item) {
      return Math.max(acc, Number(item.seq || 0));
    }, 0);
    if (!maxSeq) return;
    state.undoSnapshot = { at: new Date(), hidden: state.feed.length };
    state.clearedSeq = maxSeq;
    renderChat();
  }

  function undoClear() {
    if (!chatEditingAllowed()) return;
    if (state.clearedSeq === 0) return;
    state.clearedSeq = 0;
    state.undoSnapshot = null;
    renderChat();
  }

  /* ------------------------------------------------------------ 폴링 */
  function visible() {
    return document.visibilityState !== "hidden";
  }

  function stopTimers() {
    if (state.timer) {
      window.clearInterval(state.timer);
      state.timer = null;
    }
  }

  function startTimers() {
    stopTimers();
    if (!state.token) return;
    var interval = state.tab === "chat" ? CHAT_POLL_MS : OFFICE_POLL_MS;
    state.timer = window.setInterval(function () {
      if (visible()) refreshFeed();
    }, interval);
  }

  /* ------------------------------------------------------------ 이벤트 */
  function bind() {
    byId("logout").addEventListener("click", logout);
    byId("send-form").addEventListener("submit", submitMessage);

    byId("tab-office").addEventListener("click", function () {
      switchTab("office");
    });
    byId("tab-chat").addEventListener("click", function () {
      switchTab("chat");
    });

    Array.prototype.forEach.call(document.querySelectorAll(".mode-btn"), function (button) {
      button.addEventListener("click", function () {
        setMode(button.getAttribute("data-mode"));
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll(".pill"), function (pill) {
      pill.addEventListener("click", function () {
        setTurns(parseInt(pill.getAttribute("data-turns"), 10));
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll(".target"), function (button) {
      button.addEventListener("click", function () {
        setTarget(button.getAttribute("data-target"));
      });
    });

    byId("chat-clear").addEventListener("click", clearChat);
    byId("chat-undo").addEventListener("click", undoClear);

    document.addEventListener("visibilitychange", function () {
      updateChatButtons();
      if (!visible() || !state.token) return;
      refreshFeed();
      startTimers();
    });
  }

  /* ------------------------------------------------------------ 시작 */
  function boot() {
    bind();
    if (!RELAY || !config.GOOGLE_CLIENT_ID) {
      showLogin("설정(config.js)을 불러오지 못했어요.");
      return;
    }
    if (loadSession()) {
      enterApp();
    } else {
      showLogin("");
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
