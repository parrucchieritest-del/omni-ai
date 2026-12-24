(() => {
  "use strict";

  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || window.innerWidth <= 780;
  const deviceType = isMobile ? "phone" : "pc";
  const isLocalPcHost = ["localhost", "127.0.0.1"].includes(location.hostname);

  const store = new window.OmniStore.OmniLocalStore();

  const LS = {
    KEY: "omni_gemini_key",
    BRIDGE_URL: "omni_bridge_url",
    BRIDGE_TOKEN: "omni_bridge_token",
    BRIDGE_AUTO: "omni_bridge_auto",
    CLOUD_URL: "omni_cloud_url",
    VOICE_ID: "omni_voice_id",
    VOICE_REPLY: "omni_voice_reply",
    AG_QUEUE: "omni_queued_upgrades",
  };

  const state = {
    mode: "autonomous", // "autonomous" | "bridge"
    bridgeBase: "", // e.g. "" (same-origin on PC) or "https://192.168.1.12:8443"
    bridgeToken: localStorage.getItem(LS.BRIDGE_TOKEN) || "",
    geminiKey: localStorage.getItem(LS.KEY) || "",
    cloudUrl: localStorage.getItem(LS.CLOUD_URL) || "",
    httpsUrl: "",
    lanQrUrl: "",
    setupPayload: null,
    activeConvId: "",
    conversations: [],
    messages: [],
    memories: [],
    tasks: [],
    docs: [],
    agStatus: null,
    agJobs: [],
    pendingFiles: [],
    voiceReply: localStorage.getItem(LS.VOICE_REPLY) === "true",
    voiceId: localStorage.getItem(LS.VOICE_ID) || "it-IT-DiegoNeural",
    ws: null,
    mediaRecorder: null,
    recChunks: [],
    recording: false,
    recognition: null,
    sending: false,
    seenMessageKeys: new Set(),
    audioUnlocked: false,
    deferredInstallPrompt: null,
  };

  const $ = (id) => document.getElementById(id);

  const TOOL_LABELS = {
    web_search: "🔍 Ricerca Web",
    fetch_webpage: "🌐 Lettura Pagina",
    calculate: "🧮 Calcolo",
    save_memory: "🧠 Salva Memoria",
    search_memory: "🧠 Cerca Memoria",
    delete_memory: "🧠 Elimina Memoria",
    add_task: "⏰ Crea Promemoria",
    list_tasks: "✅ Lista Task",
    complete_task: "✅ Completa Task",
    search_knowledge: "📚 Cerca Documenti",
    read_knowledge_doc: "📄 Leggi Documento",
    phone_status: "📱 Stato Telefono",
    phone_open_app: "📱 Apri App",
    phone_search_contacts: "📱 Rubrica",
    phone_call: "📞 Chiamata",
    phone_send_whatsapp: "💬 WhatsApp",
    phone_send_sms: "✉️ SMS",
    phone_set_alarm: "⏰ Sveglia",
    phone_set_timer: "⏱️ Timer",
    phone_maps_navigate: "🗺️ Maps",
    phone_youtube_play: "▶️ YouTube",
    phone_open_url: "🔗 Link Telefono",
    phone_calendar_event: "📅 Calendar",
    phone_media_control: "🎛️ Media Telefono",
    phone_set_brightness: "☀️ Luminosità",
    phone_read_notifications: "🔔 Notifiche",
    phone_see_screen: "👁️ Schermo Telefono",
    phone_get_ui_elements: "🧩 Analisi UI",
    phone_ui_tap: "👆 Tap Telefono",
    phone_ui_swipe: "👉 Swipe Telefono",
    phone_ui_type: "⌨️ Digita Telefono",
    phone_find: "📣 Trova Telefono",
    pc_status: "💻 Stato PC",
    pc_open: "💻 Apri su PC",
    pc_search_files: "💻 Cerca File PC",
    pc_read_file: "💻 Leggi File PC",
    pc_see_screen: "👁️ Schermo PC",
    pc_media_control: "🎛️ Media PC",
    pc_clipboard_get: "📋 Appunti PC",
    pc_clipboard_set: "📋 Copia su PC",
    self_modify_with_antigravity: "⚡ Antigravity Auto-Modifica",
    antigravity_upgrade_status: "⚡ Stato Antigravity",
  };

  function toast(text, timeoutMs = 4500) {
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = text;
    $("toast-container").appendChild(el);
    setTimeout(() => el.remove(), timeoutMs);
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatMarkdown(text) {
    let s = escapeHtml(text || "");
    s = s.replace(/```([\s\S]*?)```/g, (_, code) => `<pre><code>${code.trim()}</code></pre>`);
    s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    s = s.replace(/(^|\s)(https?:\/\/[^\s<]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
    s = s.replace(/\n/g, "<br>");
    return s;
  }

  function resolveBridgeAssetUrl(url) {
    if (!url) return "";
    if (/^(https?:|data:|blob:|tel:|sms:|mailto:)/i.test(url)) return url;
    return state.bridgeBase ? `${state.bridgeBase}${url}` : url;
  }

  async function bridgeFetch(path, opts = {}, timeoutMs = 30000) {
    const base = state.bridgeBase || "";
    const headers = new Headers(opts.headers || {});
    if (state.bridgeToken) headers.set("X-Omni-Token", state.bridgeToken);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${base}${path}`, {
        ...opts,
        headers,
        credentials: base ? "omit" : "same-origin",
        signal: ctrl.signal,
      });
      if (res.status === 401 && !base && path !== "/api/auth") {
        $("auth-overlay").classList.remove("hidden");
        throw new Error("auth_required");
      }
      return res;
    } finally {
      clearTimeout(timer);
    }
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || "");
        resolve(res.includes(",") ? res.split(",", 2)[1] : res);
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  function unlockAudio() {
    if (state.audioUnlocked) return;
    const a = $("tts-audio");
    if (a) {
      try {
        a.src = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
        a.play().then(() => { a.pause(); state.audioUnlocked = true; }).catch(() => {});
      } catch {}
    }
  }

  async function playAudioUrl(url) {
    const full = resolveBridgeAssetUrl(url);
    if (!full) return;
    const a = $("tts-audio");
    a.src = full;
    try { await a.play(); } catch { toast("Tocca 🔊 sul messaggio per ascoltare la voce."); }
  }

  function speakBrowserTTS(text) {
    if (!("speechSynthesis" in window)) return;
    const clean = String(text || "")
      .replace(/```[\s\S]*?```/g, "Ho preparato il codice nella chat.")
      .replace(/https?:\/\/\S+/g, "link")
      .replace(/[*_#`>|~]/g, "")
      .trim()
      .slice(0, 700);
    if (!clean) return;
    try {
      window.speechSynthesis.cancel();
      const utt = new SpeechSynthesisUtterance(clean);
      utt.lang = "it-IT";
      const voices = window.speechSynthesis.getVoices() || [];
      const itVoice = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith("it"));
      if (itVoice) utt.voice = itVoice;
      window.speechSynthesis.speak(utt);
    } catch {}
  }

  async function speakText(text) {
    unlockAudio();
    if (state.mode === "bridge") {
      try {
        const r = await bridgeFetch("/api/voice/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, voice: state.voiceId }),
        });
        if (r.ok) {
          const blob = await r.blob();
          await playAudioUrl(URL.createObjectURL(blob));
          return;
        }
      } catch {}
    }
    speakBrowserTTS(text);
  }

  function updateModeUI() {
    const badge = $("mode-badge");
    const wsDot = $("ws-dot");
    const wsLbl = $("ws-label");
    const phoneBanner = $("phone-mode-banner");

    if (state.mode === "bridge") {
      badge.className = "mode-pill mode-bridge";
      badge.textContent = "🔗 PC Wi-Fi";
      wsDot.className = "dot online";
      wsLbl.textContent = "PC connesso";
      phoneBanner.classList.add("hidden");
      $("bridge-status-text").textContent = `✅ Connesso al PC (${state.bridgeBase || location.origin}). Chat, memorie e task sincronizzati.`;
    } else {
      badge.className = "mode-pill mode-auto";
      badge.textContent = "☁️ Autonomo";
      wsDot.className = state.geminiKey ? "dot online" : "dot offline";
      wsLbl.textContent = state.geminiKey ? "Sul telefono" : "Configura chiave";
      phoneBanner.classList.remove("hidden");
      $("adb-dot-side").className = "dot offline";
      $("adb-side-txt").textContent = "Off";
      $("pc-cpu-side").textContent = "--%";
    }

    $("gemini-key-status").textContent = state.geminiKey
      ? "✅ Chiave Gemini salvata su questo dispositivo (funziona anche a PC spento!)."
      : "⚠️ Chiave Gemini non ancora impostata. Inseriscila qui o scansiona il QR dal PC.";
    $("gemini-key-input").value = state.geminiKey;
    $("cloud-url-input").value = state.cloudUrl;
    $("bridge-url-input").value = localStorage.getItem(LS.BRIDGE_URL) || (state.setupPayload?.bridge_url || "");
    $("bridge-token-input").value = state.bridgeToken;
    $("bridge-auto-toggle").checked = localStorage.getItem(LS.BRIDGE_AUTO) !== "false";
    updateVoiceToggleUI();
    renderAntigravity();
    renderQR();
  }

  function updateVoiceToggleUI() {
    const btn = $("voice-reply-toggle");
    btn.classList.toggle("active", state.voiceReply);
    $("voice-reply-ico").textContent = state.voiceReply ? "🔊" : "🔇";
  }

  function buildSetupQrUrl() {
    const baseCloud = (state.cloudUrl || "").trim().replace(/\/+$/, "");
    const rawKey = state.setupPayload?.gemini_key || state.geminiKey || "";
    const rawUrl = state.setupPayload?.bridge_url || localStorage.getItem(LS.BRIDGE_URL) || state.httpsUrl.replace(/\/+$/, "");
    const rawTok = state.setupPayload?.bridge_token || state.bridgeToken || "";
    const compact = rawKey ? { k: rawKey, u: rawUrl, t: rawTok } : null;

    if (baseCloud && compact && window.OmniStore?.encodeSetupFragment) {
      return `${baseCloud}/#setup=${window.OmniStore.encodeSetupFragment(compact)}`;
    }
    if (state.httpsUrl && compact && window.OmniStore?.encodeSetupFragment) {
      return `${state.httpsUrl.replace(/\/+$/, "")}/#setup=${window.OmniStore.encodeSetupFragment(compact)}`;
    }
    return state.lanQrUrl || baseCloud || location.origin;
  }

  function renderQR() {
    const canvas = $("qr-canvas");
    const url = buildSetupQrUrl();
    $("wifi-url-input").value = url;
    if (!canvas || !url || typeof window.renderQRCode !== "function") return;
    try {
      window.renderQRCode(canvas, url, { size: 230, fg: "#060913", bg: "#ffffff" });
    } catch {
      // Fallback if URL is very long
      const shortUrl = state.cloudUrl || state.lanQrUrl || location.origin;
      $("wifi-url-input").value = shortUrl;
      try { window.renderQRCode(canvas, shortUrl, { size: 230, fg: "#060913", bg: "#ffffff" }); } catch {}
    }
  }

  // ---------------- Parse #setup=... on first load ----------------
  function applySetupHash() {
    const parsed = window.OmniStore.decodeSetupFragment(location.hash);
    if (!parsed) return false;
    const keyVal = parsed.k || parsed.gemini_key;
    const urlVal = parsed.u || parsed.bridge_url;
    const tokVal = parsed.t || parsed.bridge_token;
    if (keyVal) {
      state.geminiKey = String(keyVal).trim();
      localStorage.setItem(LS.KEY, state.geminiKey);
    }
    if (urlVal) {
      const bu = String(urlVal).trim().replace(/\/+$/, "");
      localStorage.setItem(LS.BRIDGE_URL, bu);
    }
    if (tokVal) {
      state.bridgeToken = String(tokVal).trim();
      localStorage.setItem(LS.BRIDGE_TOKEN, state.bridgeToken);
    }
    history.replaceState({}, document.title, location.pathname + location.search);
    toast("✅ OMNI configurato automaticamente! Funziona ora anche a PC spento.", 6000);
    return true;
  }

  // ---------------- Load Local Store immediately ----------------
  async function loadFromLocalStore() {
    await store.init();
    state.conversations = await store.listConversations();
    if (!state.activeConvId || !state.conversations.some((c) => c.id === state.activeConvId)) {
      state.activeConvId = state.conversations[0].id;
    }
    state.messages = await store.getMessages(state.activeConvId, 120);
    state.memories = await store.listMemories();
    state.tasks = await store.listTasks();
    state.docs = await store.listKnowledgeDocs();

    renderVoicesSelect({
      "it-IT-DiegoNeural": "Diego (Maschile, naturale)",
      "it-IT-ElsaNeural": "Elsa (Femminile, chiara)",
      "it-IT-IsabellaNeural": "Isabella (Femminile, calda)",
      "it-IT-GiuseppeMultilingualNeural": "Giuseppe (Maschile, espressivo)",
    });
    $("engine-info").textContent = "Motore ascolto: Riconoscimento vocale browser (con Bridge PC: Whisper Turbo GPU)";
    renderConversations();
    renderMessages();
    renderMemories();
    renderTasks();
    renderKnowledge();
    updateModeUI();
  }

  function renderVoicesSelect(voicesObj) {
    const vs = $("voice-select");
    vs.innerHTML = "";
    Object.entries(voicesObj || {}).forEach(([id, label]) => {
      const opt = document.createElement("option");
      opt.value = id;
      opt.textContent = label;
      opt.selected = id === state.voiceId;
      vs.appendChild(opt);
    });
  }

  // ---------------- Connect / Sync PC Wi-Fi Bridge ----------------
  async function connectBridge({ silent = false, explicitBase = null, explicitToken = null } = {}) {
    const candidateBase = (explicitBase !== null ? explicitBase : (isLocalPcHost ? "" : (localStorage.getItem(LS.BRIDGE_URL) || ""))).replace(/\/+$/, "");
    const candidateToken = explicitToken !== null ? explicitToken : state.bridgeToken;

    if (!isLocalPcHost && !candidateBase) {
      if (!silent) toast("Inserisci l'indirizzo HTTPS del PC Wi-Fi prima di connetterti.");
      return false;
    }

    const oldBase = state.bridgeBase;
    const oldToken = state.bridgeToken;
    state.bridgeBase = candidateBase;
    state.bridgeToken = candidateToken;

    try {
      const hr = await bridgeFetch("/api/health", { method: "GET" }, 2800);
      if (!hr.ok) throw new Error("health_fail");
      const h = await hr.json();
      if (!h.ok) throw new Error("not_omni");
    } catch {
      state.bridgeBase = oldBase;
      state.bridgeToken = oldToken;
      state.mode = "autonomous";
      if (!silent) {
        $("bridge-status-text").textContent = "⚠️ PC non raggiungibile ora (spento, Wi-Fi diverso o certificato da autorizzare). Continuo in modalità Autonoma!";
        toast("PC non raggiungibile: continuo in modalità Autonoma sul telefono.");
      }
      updateModeUI();
      return false;
    }

    // Reachable! Bidirectional sync first
    state.mode = "bridge";
    if (candidateBase) localStorage.setItem(LS.BRIDGE_URL, candidateBase);
    if (candidateToken) localStorage.setItem(LS.BRIDGE_TOKEN, candidateToken);

    try {
      const snap = await store.exportSnapshot();
      const sr = await bridgeFetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(snap),
      }, 10000);
      if (sr.ok) {
        const sd = await sr.json();
        if (sd.ok && sd.merged) {
          await store.importMergedSnapshot(sd.merged);
        }
      }
    } catch {}

    // Fetch live PC bootstrap info
    try {
      const br = await bridgeFetch(`/api/bootstrap?conv_id=${encodeURIComponent(state.activeConvId || "")}`, {}, 8000);
      if (br.ok) {
        const data = await br.json();
        if (data.ok) {
          $("auth-overlay").classList.add("hidden");
          state.activeConvId = data.active_conv_id || state.activeConvId;
          state.conversations = data.conversations || [];
          state.messages = data.messages || [];
          state.memories = data.memories || [];
          state.tasks = data.tasks || [];
          state.docs = data.knowledge_docs || [];
          state.lanQrUrl = data.qr_url || "";
          state.httpsUrl = data.https_url || "";
          if (data.cloud_url) {
            state.cloudUrl = data.cloud_url;
            localStorage.setItem(LS.CLOUD_URL, data.cloud_url);
          }
          if (data.setup_payload) {
            state.setupPayload = data.setup_payload;
            if (!state.geminiKey && data.setup_payload.gemini_key) {
              state.geminiKey = data.setup_payload.gemini_key;
              localStorage.setItem(LS.KEY, state.geminiKey);
            }
            if (data.setup_payload.bridge_token) {
              state.bridgeToken = data.setup_payload.bridge_token;
              localStorage.setItem(LS.BRIDGE_TOKEN, state.bridgeToken);
            }
          }
          $("pin-display").textContent = data.pin || "------";
          $("engine-info").textContent = `Motore ascolto: ${data.whisper_engine || "Whisper Turbo · GPU"}`;
          if (data.voices) renderVoicesSelect(data.voices);
          if (data.settings?.voice) state.voiceId = data.settings.voice;
          renderConversations();
          renderMessages();
          renderMemories();
          renderTasks();
          renderKnowledge();
          renderPhoneStatus(data.phone_status);
          renderPcStatus(data.pc_status);
          if (data.antigravity_status) state.agStatus = data.antigravity_status;
          if (Array.isArray(data.antigravity_jobs)) state.agJobs = data.antigravity_jobs;
          renderAntigravity();
        }
      }
    } catch {}

    connectWS();
    updateModeUI();
    if (!silent) toast("🔗 Connesso e sincronizzato col PC Wi-Fi!");
    if (location.search.includes("token=")) {
      history.replaceState({}, document.title, location.pathname + location.hash);
    }
    return true;
  }

  function disconnectBridge() {
    if (state.ws) {
      try { state.ws.close(); } catch {}
      state.ws = null;
    }
    state.mode = "autonomous";
    $("bridge-status-text").textContent = "☁️ Modalità Solo Telefono attiva. Tutto continua a funzionare localmente anche senza PC.";
    updateModeUI();
    toast("Passato a modalità Solo Telefono (Autonoma).");
  }

  // ---------------- WebSocket (Bridge Mode only) ----------------
  function connectWS() {
    if (state.ws) {
      try { state.ws.close(); } catch {}
    }
    if (state.mode !== "bridge") return;
    let wsUrl;
    if (state.bridgeBase) {
      const u = new URL(state.bridgeBase);
      const proto = u.protocol === "https:" ? "wss:" : "ws:";
      wsUrl = `${proto}//${u.host}/ws?token=${encodeURIComponent(state.bridgeToken)}`;
    } else {
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      wsUrl = `${proto}//${location.host}/ws`;
    }
    const ws = new WebSocket(wsUrl);
    state.ws = ws;
    ws.onopen = () => {
      $("ws-dot").className = "dot online";
      $("ws-label").textContent = "PC sincronizzato";
    };
    ws.onclose = () => {
      if (state.ws === ws && state.mode === "bridge") {
        state.mode = "autonomous";
        updateModeUI();
      }
    };
    ws.onmessage = (ev) => {
      try { handleWsEvent(JSON.parse(ev.data)); } catch {}
    };
  }

  function handleWsEvent(ev) {
    if (ev.type === "tool_start" && ev.conv_id === state.activeConvId) {
      $("live-activity").classList.remove("hidden");
      $("live-activity").textContent = `⚙️ ${TOOL_LABELS[ev.name] || ev.name} in corso...`;
    } else if (ev.type === "tool_done" && ev.conv_id === state.activeConvId) {
      $("live-activity").classList.remove("hidden");
      $("live-activity").textContent = `${ev.ok ? "✅" : "⚠️"} ${TOOL_LABELS[ev.name] || ev.name}: ${ev.summary || ""}`;
    } else if (ev.type === "new_message" && ev.message) {
      store.addMessage(ev.message).catch(() => {});
      if (ev.conv_id === state.activeConvId) {
        appendMessage(ev.message);
        if (ev.message.role === "assistant") {
          $("live-activity").classList.add("hidden");
          if (state.voiceReply && ev.audio_url) playAudioUrl(ev.audio_url);
        }
      }
      refreshConversationsList();
    } else if (ev.type === "conversations_updated") {
      state.conversations = ev.conversations || [];
      renderConversations();
    } else if (ev.type === "memories_updated") {
      state.memories = ev.memories || [];
      renderMemories();
    } else if (ev.type === "tasks_updated") {
      state.tasks = ev.tasks || [];
      renderTasks();
    } else if (ev.type === "knowledge_updated") {
      state.docs = ev.docs || [];
      renderKnowledge();
    } else if (ev.type === "phone_status") {
      renderPhoneStatus(ev.status);
    } else if (ev.type === "reminder_due" && ev.task) {
      toast(`⏰ Promemoria: ${ev.task.title}`, 10000);
      if (state.voiceReply) speakText(`Promemoria: ${ev.task.title}`);
    } else if (ev.type === "antigravity_job_update") {
      if (Array.isArray(ev.jobs)) state.agJobs = ev.jobs;
      renderAntigravity();
    } else if (ev.type === "upgrade_complete") {
      if (Array.isArray(ev.jobs)) state.agJobs = ev.jobs;
      renderAntigravity();
      toast(`⚡ Auto-modifica completata! Aggiorno l'app...`, 6000);
      setTimeout(() => forceReloadApp(), 2500);
    } else if (ev.type === "server_restarting") {
      toast("🔄 Riavvio del server OMNI in corso, riconnessione automatica...", 6000);
      setTimeout(() => connectBridge({ silent: true }), 4000);
    }
  }

  // ---------------- Conversations & Messages ----------------
  async function refreshConversationsList() {
    if (state.mode === "bridge") {
      try {
        const r = await bridgeFetch("/api/conversations");
        const d = await r.json();
        if (d.ok) { state.conversations = d.conversations; renderConversations(); return; }
      } catch {}
    }
    state.conversations = await store.listConversations();
    renderConversations();
  }

  function renderConversations() {
    const sel = $("conv-select");
    sel.innerHTML = "";
    state.conversations.forEach((c) => {
      const opt = document.createElement("option");
      opt.value = c.id;
      opt.textContent = c.title;
      opt.selected = c.id === state.activeConvId;
      sel.appendChild(opt);
    });
  }

  async function switchConversation(convId) {
    state.activeConvId = convId;
    if (state.mode === "bridge") {
      try {
        const r = await bridgeFetch(`/api/conversations/${convId}/messages`);
        const d = await r.json();
        if (d.ok) { state.messages = d.messages || []; renderMessages(); return; }
      } catch {}
    }
    state.messages = await store.getMessages(convId, 120);
    renderMessages();
  }

  function renderMessages() {
    const box = $("chat-messages");
    state.seenMessageKeys.clear();
    if (!state.messages.length) {
      box.innerHTML = `
        <div class="welcome-box">
          <div class="orb"></div>
          <h2>Ciao, sono OMNI</h2>
          <p class="muted">Funziono direttamente sul tuo telefono anche a <strong>PC spento</strong>. Quando accendi il PC sul Wi-Fi puoi collegarlo per controllo totale e sincronizzazione.</p>
          <div class="quick-chips">
            <button class="chip" data-prompt="Quali sono le notizie più importanti di oggi in Italia?">📰 Notizie di oggi</button>
            <button class="chip" data-prompt="Quanto fa (1250 * 1.22) / 12?">🧮 Calcolo rapido</button>
            <button class="chip" data-prompt="Ricordati che domani mattina devo chiamare Marco">🧠 Salva promemoria</button>
            <button class="chip" data-prompt="Avvia Google Maps verso Milano Centrale">🗺️ Naviga Maps</button>
            <button class="chip" data-prompt="Prepara un messaggio WhatsApp per +393331234567 con scritto: Ciao, ci sentiamo tra poco!">💬 WhatsApp rapido</button>
          </div>
        </div>`;
      bindQuickChips();
      return;
    }
    box.innerHTML = "";
    state.messages.forEach(appendMessage);
    box.scrollTop = box.scrollHeight;
  }

  function appendMessage(m) {
    if (!m) return;
    const dedupKey = `${m.role}|${(m.created_at || "").slice(0, 16)}|${(m.content || "").slice(0, 60)}`;
    if (state.seenMessageKeys.has(dedupKey)) return;
    state.seenMessageKeys.add(dedupKey);

    const box = $("chat-messages");
    const welcome = box.querySelector(".welcome-box");
    if (welcome) welcome.remove();

    const div = document.createElement("div");
    div.className = `msg ${m.role === "user" ? "user" : "assistant"}`;

    let html = "";
    if (m.role === "assistant" && Array.isArray(m.tool_events) && m.tool_events.length) {
      html += `<div class="tool-pills">${m.tool_events
        .map((e) => `<span class="tool-pill ${e.ok ? "" : "err"}" title="${escapeHtml(e.summary)}">${escapeHtml(TOOL_LABELS[e.name] || e.name)}</span>`)
        .join("")}</div>`;
    }

    html += `<div class="msg-text">${formatMarkdown(m.content)}</div>`;

    if (Array.isArray(m.attachments) && m.attachments.length) {
      html += `<div class="msg-atts">${m.attachments
        .map((a) => {
          const href = resolveBridgeAssetUrl(a.url || "");
          if ((a.mime_type || "").startsWith("image/") && href) {
            return `<a href="${escapeHtml(href)}" target="_blank"><img src="${escapeHtml(href)}" alt="${escapeHtml(a.name)}" /></a>`;
          }
          return `<span class="att-badge">📄 ${escapeHtml(a.name)}</span>`;
        })
        .join("")}</div>`;
    }

    if (Array.isArray(m.client_actions) && m.client_actions.length) {
      html += `<div class="client-actions">${m.client_actions
        .map((a) => `<a class="action-link" href="${escapeHtml(a.url)}" target="_blank" rel="noopener">${escapeHtml(a.label || "Apri")}</a>`)
        .join("")}</div>`;
    }

    const time = (m.created_at || "").slice(11, 16);
    const devLabel = m.device === "phone" ? "📱" : m.device === "pc" ? "💻" : "✨";
    html += `<div class="msg-meta"><span>${devLabel} ${time}</span>${
      m.role === "assistant" ? `<button class="msg-speak-btn" title="Ascolta">🔊</button>` : ""
    }</div>`;

    div.innerHTML = html;
    const speakBtn = div.querySelector(".msg-speak-btn");
    if (speakBtn) speakBtn.addEventListener("click", () => speakText(m.content));

    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }

  function renderPendingFiles() {
    const wrap = $("pending-attachments");
    if (!state.pendingFiles.length) { wrap.classList.add("hidden"); wrap.innerHTML = ""; return; }
    wrap.classList.remove("hidden");
    wrap.innerHTML = state.pendingFiles
      .map((f, i) => `<span class="pending-chip">📎 ${escapeHtml(f.name)} <button data-rm="${i}" style="background:none;border:none;color:#fff;cursor:pointer;">✕</button></span>`)
      .join("");
    wrap.querySelectorAll("[data-rm]").forEach((b) =>
      b.addEventListener("click", () => { state.pendingFiles.splice(Number(b.dataset.rm), 1); renderPendingFiles(); })
    );
  }

  async function sendChat(overrideText) {
    if (state.sending) return;
    unlockAudio();
    const input = $("chat-input");
    const text = (overrideText !== undefined ? overrideText : input.value).trim();
    if (!text && !state.pendingFiles.length) return;

    const files = [...state.pendingFiles];
    state.pendingFiles = [];
    renderPendingFiles();
    input.value = "";
    input.style.height = "auto";
    state.sending = true;
    $("live-activity").classList.remove("hidden");
    $("live-activity").textContent = "🧠 OMNI sta pensando...";

    try {
      if (state.mode === "bridge") {
        const fd = new FormData();
        fd.append("conv_id", state.activeConvId);
        fd.append("text", text);
        fd.append("device", deviceType);
        fd.append("voice_reply", state.voiceReply ? "true" : "false");
        files.forEach((f) => fd.append("files", f, f.name));
        const r = await bridgeFetch("/api/chat", { method: "POST", body: fd }, 90000);
        const d = await r.json();
        if (!d.ok) {
          toast(d.message || "Errore invio messaggio");
        } else {
          if (d.user_message) { await store.addMessage(d.user_message); appendMessage(d.user_message); }
          if (d.assistant_message) { await store.addMessage(d.assistant_message); appendMessage(d.assistant_message); }
          if (state.voiceReply && d.audio_url && (!state.ws || state.ws.readyState !== 1)) {
            playAudioUrl(d.audio_url);
          }
        }
        return;
      }

      // Autonomous Mode (works with PC completely OFF!)
      if (!state.geminiKey) {
        toast("Inserisci prima la tua chiave Gemini nella scheda Connetti (o scansiona il QR dal PC).");
        document.querySelector('[data-tab="connect"]').click();
        return;
      }

      const preparedAtts = [];
      const uiAtts = [];
      for (const f of files) {
        const mime = f.type || "application/octet-stream";
        if (mime.startsWith("image/") || mime === "application/pdf") {
          const base64 = await fileToBase64(f);
          preparedAtts.push({ name: f.name, mime_type: mime, base64 });
          uiAtts.push({ name: f.name, mime_type: mime, url: mime.startsWith("image/") ? `data:${mime};base64,${base64}` : "" });
        } else {
          const textContent = await f.text();
          preparedAtts.push({ name: f.name, mime_type: mime, textContent });
          uiAtts.push({ name: f.name, mime_type: mime, url: "" });
        }
      }

      const userMsg = await store.addMessage({
        conv_id: state.activeConvId,
        role: "user",
        content: text || `[Allegato: ${files.map((f) => f.name).join(", ")}]`,
        attachments: uiAtts,
        device: deviceType,
      });
      appendMessage(userMsg);

      const curConv = state.conversations.find((c) => c.id === state.activeConvId);
      if (curConv && ["Nuova chat", "Nuova conversazione"].includes(curConv.title) && text) {
        await store.renameConversation(state.activeConvId, text.slice(0, 42));
        refreshConversationsList();
      }

      const result = await window.AutonomousBrain.processMessage({
        apiKey: state.geminiKey,
        store,
        convId: state.activeConvId,
        userText: text,
        attachments: preparedAtts,
        device: deviceType,
        voiceMode: state.voiceReply,
        onEvent: (ev) => {
          $("live-activity").classList.remove("hidden");
          $("live-activity").textContent = ev.type === "tool_start"
            ? `⚙️ ${TOOL_LABELS[ev.name] || ev.name}...`
            : `${ev.ok ? "✅" : "⚠️"} ${TOOL_LABELS[ev.name] || ev.name}: ${ev.summary}`;
        },
      });

      const assistantMsg = await store.addMessage({
        conv_id: state.activeConvId,
        role: "assistant",
        content: result.reply,
        tool_events: result.tool_events,
        client_actions: result.client_actions,
        device: "omni",
      });
      appendMessage(assistantMsg);

      const touched = new Set(result.tool_events.map((e) => e.name));
      if (touched.has("save_memory") || touched.has("delete_memory")) {
        state.memories = await store.listMemories();
        renderMemories();
      }
      if (touched.has("add_task") || touched.has("complete_task")) {
        state.tasks = await store.listTasks();
        renderTasks();
      }
      if (touched.has("self_modify_with_antigravity")) renderQueuedUpgrades();
      if (state.voiceReply) speakBrowserTTS(result.reply);
    } catch (e) {
      toast(`Errore: ${e.message || "connessione fallita"}`);
    } finally {
      state.sending = false;
      $("live-activity").classList.add("hidden");
    }
  }

  // ---------------- Voice Input (Whisper GPU in Bridge / Web Speech in Autonomous) ----------------
  function startBrowserSpeech() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      toast("Riconoscimento vocale non supportato da questo browser.");
      return;
    }
    const btn = $("mic-btn");
    const rec = new SR();
    state.recognition = rec;
    rec.lang = "it-IT";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    state.recording = true;
    btn.classList.add("recording");
    btn.textContent = "⏹";
    $("live-activity").classList.remove("hidden");
    $("live-activity").textContent = "🎙️ In ascolto... parla ora";

    rec.onresult = (e) => {
      const txt = e.results?.[0]?.[0]?.transcript || "";
      if (txt) sendChat(txt);
    };
    rec.onerror = () => { toast("Non ho sentito parole chiare."); };
    rec.onend = () => {
      state.recording = false;
      btn.classList.remove("recording");
      btn.textContent = "🎤";
      $("live-activity").classList.add("hidden");
    };
    rec.start();
  }

  async function toggleMic() {
    unlockAudio();
    const btn = $("mic-btn");
    if (state.recording) {
      state.recording = false;
      btn.classList.remove("recording");
      btn.textContent = "🎤";
      if (state.recognition) { try { state.recognition.stop(); } catch {} state.recognition = null; }
      if (state.mediaRecorder && state.mediaRecorder.state !== "inactive") state.mediaRecorder.stop();
      return;
    }

    if (state.mode !== "bridge" || !navigator.mediaDevices?.getUserMedia) {
      startBrowserSpeech();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      state.mediaRecorder = mr;
      state.recChunks = [];
      mr.ondataavailable = (e) => { if (e.data?.size > 0) state.recChunks.push(e.data); };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(state.recChunks, { type: mr.mimeType || "audio/webm" });
        if (blob.size < 600) return;
        $("live-activity").classList.remove("hidden");
        $("live-activity").textContent = "🎙️ Trascrizione Whisper GPU...";
        try {
          const fd = new FormData();
          fd.append("audio", blob, "voice.webm");
          const r = await bridgeFetch("/api/voice/transcribe", { method: "POST", body: fd }, 35000);
          const d = await r.json();
          if (d.ok && d.text) {
            if (d.engine) $("engine-info").textContent = `Motore ascolto: ${d.engine}`;
            await sendChat(d.text);
          } else {
            toast("Non ho sentito parole chiare, riprova.");
            $("live-activity").classList.add("hidden");
          }
        } catch {
          toast("Errore trascrizione Whisper.");
          $("live-activity").classList.add("hidden");
        }
      };
      mr.start();
      state.recording = true;
      btn.classList.add("recording");
      btn.textContent = "⏹";
    } catch {
      startBrowserSpeech();
    }
  }

  // ---------------- Phone Hub ----------------
  async function refreshPhoneStatus() {
    if (state.mode !== "bridge") return;
    try {
      const r = await bridgeFetch("/api/phone/status");
      const d = await r.json();
      if (d.ok) renderPhoneStatus(d);
    } catch {}
  }

  function renderPhoneStatus(st) {
    if (!st) return;
    const connected = !!st.connected;
    $("adb-status-dot").className = `dot ${connected ? "online" : "offline"}`;
    $("adb-dot-side").className = `dot ${connected ? "online" : "offline"}`;
    $("adb-side-txt").textContent = connected ? "On" : "Off";
    $("adb-status-title").textContent = connected
      ? `${st.model || "Android"} connesso (${st.target})`
      : "Controllo diretto Android (ADB) non collegato";
    const grid = $("phone-metrics");
    if (!connected) {
      grid.innerHTML = `<div class="muted">Associa il telefono qui sotto con Debug Wireless per controllo completo (apri app, chiama, leggi notifiche, sveglie, schermo live).</div>`;
      return;
    }
    grid.innerHTML = `
      <div class="metric-box"><div class="label">Batteria</div><div class="value">${st.battery_percent ?? "--"}% ${st.charging ? "⚡" : ""}</div></div>
      <div class="metric-box"><div class="label">Android</div><div class="value">${escapeHtml(st.android_version || "--")}</div></div>
      <div class="metric-box"><div class="label">IP Wi-Fi</div><div class="value">${escapeHtml(st.wifi_ip || "--")}</div></div>
      <div class="metric-box"><div class="label">Schermo</div><div class="value">${st.screen_on ? "Acceso" : "Spento"}</div></div>
      <div class="metric-box"><div class="label">App attiva</div><div class="value" style="font-size:0.82rem;">${escapeHtml((st.foreground_app || "--").split(".").pop())}</div></div>
    `;
  }

  function renderPcStatus(st) {
    if (!st) return;
    $("pc-cpu-side").textContent = `${Math.round(st.cpu_percent || 0)}%`;
    $("pc-metrics").innerHTML = `
      <div class="metric-box"><div class="label">CPU</div><div class="value">${st.cpu_percent ?? "--"}%</div></div>
      <div class="metric-box"><div class="label">RAM</div><div class="value">${st.ram_percent ?? "--"}% (${st.ram_used_gb ?? 0}/${st.ram_total_gb ?? 0} GB)</div></div>
      <div class="metric-box"><div class="label">Disco C:</div><div class="value">${st.disk_percent ?? "--"}% (${st.disk_free_gb ?? 0} GB lib.)</div></div>
      <div class="metric-box"><div class="label">IP Wi-Fi</div><div class="value">${escapeHtml(st.lan_ip || "--")}</div></div>
    `;
  }

  // ---------------- Memories / Tasks / Knowledge ----------------
  function renderMemories() {
    const el = $("memories-list");
    if (!state.memories.length) {
      el.innerHTML = `<div class="muted">Nessuna memoria salvata ancora. Parla con OMNI o aggiungine una sopra.</div>`;
      return;
    }
    el.innerHTML = state.memories
      .map(
        (m) => `
      <div class="list-item">
        <div class="item-body">
          <div class="item-title">${escapeHtml(m.content)}</div>
          <div class="item-meta">📁 ${escapeHtml(m.category)} · importanza ${m.importance || 6}/10</div>
        </div>
        <div class="item-actions">
          <button class="btn small danger" data-del-mem="${m.id}">✕</button>
        </div>
      </div>`
      )
      .join("");
    el.querySelectorAll("[data-del-mem]").forEach((b) =>
      b.addEventListener("click", async () => {
        const id = Number(b.dataset.delMem);
        if (state.mode === "bridge") {
          const r = await bridgeFetch(`/api/memories/${id}`, { method: "DELETE" });
          const d = await r.json();
          if (d.ok) state.memories = d.memories;
        }
        await store.deleteMemory(id);
        if (state.mode !== "bridge") state.memories = await store.listMemories();
        renderMemories();
      })
    );
  }

  function renderTasks() {
    const el = $("tasks-list");
    if (!state.tasks.length) {
      el.innerHTML = `<div class="muted">Nessun promemoria presente.</div>`;
      return;
    }
    el.innerHTML = state.tasks
      .map(
        (t) => `
      <div class="list-item ${t.status === "done" ? "done" : ""}">
        <div class="item-body">
          <div class="item-title">${escapeHtml(t.title)}</div>
          <div class="item-meta">${t.due_at ? `⏰ ${escapeHtml(t.due_at.replace("T", " "))}` : "Senza scadenza"}</div>
        </div>
        <div class="item-actions">
          <button class="btn small" data-toggle-task="${t.id}" data-next="${t.status === "done" ? "pending" : "done"}">${t.status === "done" ? "↩️" : "✓"}</button>
          <button class="btn small danger" data-del-task="${t.id}">✕</button>
        </div>
      </div>`
      )
      .join("");
    el.querySelectorAll("[data-toggle-task]").forEach((b) =>
      b.addEventListener("click", async () => {
        const id = Number(b.dataset.toggleTask);
        const next = b.dataset.next;
        if (state.mode === "bridge") {
          const r = await bridgeFetch(`/api/tasks/${id}/toggle`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: next }),
          });
          const d = await r.json();
          if (d.ok) state.tasks = d.tasks;
        } else {
          await store.toggleTask(id, next);
          state.tasks = await store.listTasks();
        }
        renderTasks();
      })
    );
    el.querySelectorAll("[data-del-task]").forEach((b) =>
      b.addEventListener("click", async () => {
        const id = Number(b.dataset.delTask);
        if (state.mode === "bridge") {
          const r = await bridgeFetch(`/api/tasks/${id}`, { method: "DELETE" });
          const d = await r.json();
          if (d.ok) state.tasks = d.tasks;
        } else {
          await store.deleteTask(id);
          state.tasks = await store.listTasks();
        }
        renderTasks();
      })
    );
  }

  function renderKnowledge() {
    const el = $("kb-list");
    if (!state.docs.length) {
      el.innerHTML = `<div class="muted">Nessun documento nella Knowledge Base.</div>`;
      return;
    }
    el.innerHTML = state.docs
      .map(
        (d) => `
      <div class="list-item">
        <div class="item-body">
          <div class="item-title">📄 ${escapeHtml(d.filename)}</div>
          <div class="item-meta">${escapeHtml((d.summary || "").slice(0, 180))}</div>
        </div>
        <div class="item-actions">
          <button class="btn small danger" data-del-doc="${d.id}">✕</button>
        </div>
      </div>`
      )
      .join("");
    el.querySelectorAll("[data-del-doc]").forEach((b) =>
      b.addEventListener("click", async () => {
        const id = Number(b.dataset.delDoc);
        if (state.mode === "bridge") {
          const r = await bridgeFetch(`/api/knowledge/${id}`, { method: "DELETE" });
          const d = await r.json();
          if (d.ok) state.docs = d.docs;
        } else {
          await store.deleteKnowledgeDoc(id);
          state.docs = await store.listKnowledgeDocs();
        }
        renderKnowledge();
      })
    );
  }

  // ---------------- Antigravity Self-Evolution ----------------
  function getQueuedUpgrades() {
    try { return JSON.parse(localStorage.getItem(LS.AG_QUEUE) || "[]"); } catch { return []; }
  }

  function renderQueuedUpgrades() {
    const q = getQueuedUpgrades();
    const box = $("ag-queue-box");
    const txt = $("ag-queue-text");
    if (!box || !txt) return;
    if (!q.length) {
      box.classList.add("hidden");
      return;
    }
    box.classList.remove("hidden");
    txt.innerHTML = `<strong>📋 ${q.length} modifiche in coda</strong> (create dal telefono): ` +
      q.map((x) => escapeHtml((x.instruction || "").slice(0, 60))).join(" · ");
  }

  function renderAntigravity() {
    const dot = $("ag-status-dot");
    const stTxt = $("ag-status-text");
    const list = $("ag-jobs-list");
    if (!dot || !stTxt || !list) return;

    if (state.mode !== "bridge") {
      dot.className = "dot offline";
      stTxt.textContent = "In coda offline (collega il PC Wi-Fi per inviare ad Antigravity)";
    } else if (state.agStatus?.connected) {
      dot.className = "dot online";
      stTxt.textContent = state.agStatus.message || "Antigravity connesso e pronto";
    } else {
      dot.className = "dot offline";
      stTxt.textContent = state.agStatus?.message || "Antigravity non raggiungibile ora sul PC";
    }

    renderQueuedUpgrades();

    if (!state.agJobs.length) {
      list.innerHTML = `<div class="muted">Nessuna auto-modifica eseguita finora.</div>`;
      return;
    }
    list.innerHTML = state.agJobs
      .slice(0, 8)
      .map((j) => {
        const icon = j.status === "completed" ? "✅" : "⚙️";
        return `<div class="list-item">
          <div class="item-body">
            <div class="item-title">${icon} ${escapeHtml(j.instruction)}</div>
            <div class="item-meta">Job ${escapeHtml(j.id)} · ${escapeHtml(j.status)} · ${escapeHtml((j.summary || "").slice(0, 120))}</div>
          </div>
        </div>`;
      })
      .join("");
  }

  async function submitAntigravityUpgrade(instruction) {
    const clean = String(instruction || "").trim();
    if (!clean) return toast("Descrivi la modifica che vuoi far fare ad Antigravity.");
    if (state.mode !== "bridge") {
      const q = getQueuedUpgrades();
      q.unshift({ id: "q_" + Date.now().toString(36), instruction: clean, created_at: new Date().toISOString().slice(0, 19) });
      localStorage.setItem(LS.AG_QUEUE, JSON.stringify(q.slice(0, 20)));
      renderQueuedUpgrades();
      toast("📋 Modifica messa in coda! Appena colleghi il PC Wi-Fi puoi inviarla ad Antigravity.");
      return true;
    }
    try {
      const r = await bridgeFetch("/api/antigravity/upgrade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instruction: clean }),
      }, 20000);
      const d = await r.json();
      if (Array.isArray(d.jobs)) state.agJobs = d.jobs;
      renderAntigravity();
      toast(d.message || (d.ok ? "Inviato ad Antigravity!" : "Errore avvio Antigravity."));
      return !!d.ok;
    } catch {
      toast("Errore comunicazione con Antigravity.");
      return false;
    }
  }

  async function forceReloadApp() {
    try {
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ("serviceWorker" in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update()));
      }
    } catch {}
    location.reload();
  }

  function bindQuickChips() {
    document.querySelectorAll(".welcome-box .chip").forEach((c) => {
      c.addEventListener("click", () => sendChat(c.dataset.prompt));
    });
  }

  function initTabs() {
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.tab;
        document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b === btn));
        document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${tab}`));
        if (tab === "phone") refreshPhoneStatus();
        if (tab === "connect") {
          renderQR();
          renderAntigravity();
        }
      });
    });
  }

  // ---------------- Wire UI Events ----------------
  function initEvents() {
    initTabs();
    bindQuickChips();

    $("mode-badge").addEventListener("click", () => {
      document.querySelector('[data-tab="connect"]').click();
    });

    $("pin-submit").addEventListener("click", async () => {
      const pin = $("pin-input").value.trim();
      const r = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      if (r.ok) {
        const d = await r.json();
        if (d.token) {
          state.bridgeToken = d.token;
          localStorage.setItem(LS.BRIDGE_TOKEN, d.token);
        }
        $("pin-error").textContent = "";
        $("auth-overlay").classList.add("hidden");
        connectBridge({ silent: true });
      } else {
        $("pin-error").textContent = "PIN non valido.";
      }
    });
    $("pin-input").addEventListener("keydown", (e) => { if (e.key === "Enter") $("pin-submit").click(); });

    $("send-btn").addEventListener("click", () => sendChat());
    $("chat-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChat(); }
    });
    $("chat-input").addEventListener("input", function () {
      this.style.height = "auto";
      this.style.height = Math.min(this.scrollHeight, 130) + "px";
    });

    $("attach-btn").addEventListener("click", () => $("file-input").click());
    $("file-input").addEventListener("change", (e) => {
      state.pendingFiles.push(...Array.from(e.target.files || []));
      e.target.value = "";
      renderPendingFiles();
    });

    $("mic-btn").addEventListener("click", toggleMic);

    $("voice-reply-toggle").addEventListener("click", async () => {
      unlockAudio();
      state.voiceReply = !state.voiceReply;
      localStorage.setItem(LS.VOICE_REPLY, String(state.voiceReply));
      updateVoiceToggleUI();
      if (state.mode === "bridge") {
        bridgeFetch("/api/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ voice_reply: state.voiceReply }),
        }).catch(() => {});
      }
    });

    $("voice-select").addEventListener("change", async (e) => {
      state.voiceId = e.target.value;
      localStorage.setItem(LS.VOICE_ID, state.voiceId);
      if (state.mode === "bridge") {
        await bridgeFetch("/api/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ voice: state.voiceId }),
        });
      }
      toast("Voce aggiornata.");
    });

    $("conv-select").addEventListener("change", (e) => switchConversation(e.target.value));
    $("new-conv-btn").addEventListener("click", async () => {
      if (state.mode === "bridge") {
        const r = await bridgeFetch("/api/conversations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: "Nuova chat" }),
        });
        const d = await r.json();
        if (d.ok) {
          await store.createConversation("Nuova chat", d.conversation.id);
          await refreshConversationsList();
          await switchConversation(d.conversation.id);
          return;
        }
      }
      const c = await store.createConversation("Nuova chat");
      await refreshConversationsList();
      await switchConversation(c.id);
    });

    // Antigravity Self-Modification controls
    $("ag-submit-btn").addEventListener("click", async () => {
      const inp = $("ag-instruction");
      const ok = await submitAntigravityUpgrade(inp.value);
      if (ok) inp.value = "";
    });
    $("ag-instruction").addEventListener("keydown", (e) => {
      if (e.key === "Enter") $("ag-submit-btn").click();
    });
    $("ag-reload-btn").addEventListener("click", () => forceReloadApp());
    $("ag-flush-queue-btn").addEventListener("click", async () => {
      if (state.mode !== "bridge") return toast("Collega prima il Bridge PC Wi-Fi per inviare la coda.");
      const q = getQueuedUpgrades();
      const remaining = [];
      for (const item of q) {
        const ok = await submitAntigravityUpgrade(item.instruction);
        if (!ok) remaining.push(item);
      }
      localStorage.setItem(LS.AG_QUEUE, JSON.stringify(remaining));
      renderQueuedUpgrades();
    });

    // Settings: Gemini key & Cloud URL
    $("gemini-key-save-btn").addEventListener("click", () => {
      const k = $("gemini-key-input").value.trim();
      state.geminiKey = k;
      localStorage.setItem(LS.KEY, k);
      updateModeUI();
      toast(k ? "Chiave Gemini salvata sul dispositivo!" : "Chiave rimossa.");
    });

    $("cloud-url-save-btn").addEventListener("click", async () => {
      const url = $("cloud-url-input").value.trim().replace(/\/+$/, "");
      state.cloudUrl = url;
      localStorage.setItem(LS.CLOUD_URL, url);
      if (state.mode === "bridge") {
        bridgeFetch("/api/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cloud_url: url }),
        }).catch(() => {});
      }
      renderQR();
      toast("URL App Cloud salvato! Il QR Code ora punta all'app autonoma.");
    });

    // Bridge PC Wi-Fi controls
    $("bridge-auto-toggle").addEventListener("change", (e) => {
      localStorage.setItem(LS.BRIDGE_AUTO, e.target.checked ? "true" : "false");
    });
    $("bridge-connect-btn").addEventListener("click", () => {
      const u = $("bridge-url-input").value.trim().replace(/\/+$/, "");
      const t = $("bridge-token-input").value.trim();
      $("bridge-status-text").textContent = "Connessione e sincronizzazione in corso...";
      connectBridge({ silent: false, explicitBase: u, explicitToken: t });
    });
    $("bridge-disconnect-btn").addEventListener("click", disconnectBridge);
    $("bridge-cert-btn").addEventListener("click", () => {
      const u = ($("bridge-url-input").value.trim() || localStorage.getItem(LS.BRIDGE_URL) || "").replace(/\/+$/, "");
      if (!u) return toast("Inserisci prima l'indirizzo PC (es. https://192.168.1.12:8443).");
      window.open(`${u}/api/health`, "_blank");
      toast("Nel tab aperto tocca Avanzate → Procedi, poi torna qui e premi Connetti.");
    });

    // Export / Import JSON Backup
    $("export-json-btn").addEventListener("click", async () => {
      const snap = await store.exportSnapshot();
      const blob = new Blob([JSON.stringify(snap, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `omni-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      toast("Backup JSON scaricato.");
    });
    $("import-json-btn").addEventListener("click", () => $("import-json-input").click());
    $("import-json-input").addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        await store.importMergedSnapshot(parsed);
        await loadFromLocalStore();
        toast("Backup importato con successo!");
      } catch {
        toast("File backup non valido.");
      }
      e.target.value = "";
    });

    // Phone Hub (Bridge Mode)
    $("phone-refresh-btn").addEventListener("click", refreshPhoneStatus);
    document.querySelectorAll("[data-phone-action]").forEach((el) => {
      el.addEventListener("click", async () => {
        if (state.mode !== "bridge") {
          toast("Collega il Bridge PC Wi-Fi per il telecomando ADB remoto.");
          return;
        }
        const r = await bridgeFetch("/api/phone/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: el.dataset.phoneAction, value: el.dataset.value }),
        });
        const d = await r.json();
        toast(d.message || (d.ok ? "Fatto" : "Errore"));
      });
    });

    $("btn-live-screen").addEventListener("click", () => {
      if (state.mode !== "bridge") return toast("Collega il Bridge PC Wi-Fi per lo schermo live.");
      $("live-screen-wrap").classList.remove("hidden");
      const tokQ = state.bridgeToken ? `&token=${encodeURIComponent(state.bridgeToken)}` : "";
      $("live-screen-img").src = `${state.bridgeBase}/api/phone/screen.png?t=${Date.now()}${tokQ}`;
    });

    $("adb-pair-btn").addEventListener("click", async () => {
      if (state.mode !== "bridge") return toast("Collega prima il Bridge PC Wi-Fi.");
      $("adb-feedback").textContent = "Associazione in corso...";
      const r = await bridgeFetch("/api/phone/pair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ip_port: $("adb-pair-ip").value, code: $("adb-pair-code").value }),
      });
      const d = await r.json();
      $("adb-feedback").textContent = d.message || "";
      refreshPhoneStatus();
    });
    $("adb-conn-btn").addEventListener("click", async () => {
      if (state.mode !== "bridge") return toast("Collega prima il Bridge PC Wi-Fi.");
      $("adb-feedback").textContent = "Connessione Wi-Fi in corso...";
      const r = await bridgeFetch("/api/phone/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ip_port: $("adb-conn-ip").value }),
      });
      const d = await r.json();
      $("adb-feedback").textContent = d.message || "";
      if (d.status) renderPhoneStatus(d.status);
    });
    $("adb-usb-btn").addEventListener("click", async () => {
      if (state.mode !== "bridge") return toast("Collega prima il Bridge PC Wi-Fi.");
      $("adb-feedback").textContent = "Passaggio da USB a Wi-Fi...";
      const r = await bridgeFetch("/api/phone/usb-wifi", { method: "POST" });
      const d = await r.json();
      $("adb-feedback").textContent = d.message || "";
      if (d.status) renderPhoneStatus(d.status);
    });
    $("adb-disc-btn").addEventListener("click", async () => {
      if (state.mode !== "bridge") return;
      const r = await bridgeFetch("/api/phone/disconnect", { method: "POST" });
      const d = await r.json();
      $("adb-feedback").textContent = d.message || "";
      if (d.status) renderPhoneStatus(d.status);
    });

    // Memories
    $("mem-add-btn").addEventListener("click", async () => {
      const content = $("mem-content").value.trim();
      const category = $("mem-category").value.trim() || "generale";
      if (!content) return;
      if (state.mode === "bridge") {
        const r = await bridgeFetch("/api/memories", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content, category }),
        });
        const d = await r.json();
        if (d.ok) { state.memories = d.memories; await store.addMemory(content, category, 6); }
      } else {
        await store.addMemory(content, category, 6);
        state.memories = await store.listMemories();
      }
      $("mem-content").value = "";
      renderMemories();
      toast("Memoria salvata.");
    });

    // Knowledge Base
    $("kb-upload-btn").addEventListener("click", () => $("kb-file-input").click());
    $("kb-file-input").addEventListener("change", async (e) => {
      const files = Array.from(e.target.files || []);
      if (!files.length) return;
      $("kb-upload-status").textContent = "Analisi e indicizzazione in corso...";
      try {
        if (state.mode === "bridge") {
          const fd = new FormData();
          files.forEach((f) => fd.append("files", f, f.name));
          const r = await bridgeFetch("/api/knowledge", { method: "POST", body: fd }, 60000);
          const d = await r.json();
          if (d.ok) {
            state.docs = d.docs;
            for (const doc of d.saved || []) await store.upsertKnowledgeDoc(doc);
            renderKnowledge();
            $("kb-upload-status").textContent = `Caricati ${d.saved.length} documenti.`;
          }
        } else {
          for (const f of files) {
            const mime = f.type || "text/plain";
            let textContent = "";
            let b64 = "";
            if (mime.startsWith("image/") || mime === "application/pdf") {
              b64 = await fileToBase64(f);
            } else {
              textContent = await f.text();
            }
            const summary = await window.AutonomousBrain.summarizeFile(state.geminiKey, f.name, mime, b64, textContent);
            await store.upsertKnowledgeDoc({
              filename: f.name,
              mime_type: mime,
              summary,
              text_content: textContent || summary,
            });
          }
          state.docs = await store.listKnowledgeDocs();
          renderKnowledge();
          $("kb-upload-status").textContent = `Indicizzati ${files.length} documenti sul telefono.`;
        }
        toast("Documenti aggiunti alla Knowledge Base!");
      } catch {
        $("kb-upload-status").textContent = "Errore caricamento.";
      }
      e.target.value = "";
    });

    // Tasks
    $("task-add-btn").addEventListener("click", async () => {
      const title = $("task-title").value.trim();
      const due_at = $("task-due").value || "";
      if (!title) return;
      if (state.mode === "bridge") {
        const r = await bridgeFetch("/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title, due_at }),
        });
        const d = await r.json();
        if (d.ok) state.tasks = d.tasks;
      } else {
        await store.addTask(title, due_at);
        state.tasks = await store.listTasks();
      }
      $("task-title").value = "";
      $("task-due").value = "";
      renderTasks();
      toast("Promemoria creato.");
    });

    // Copy QR URL
    $("copy-url-btn").addEventListener("click", () => {
      const u = $("wifi-url-input").value;
      navigator.clipboard?.writeText(u).then(() => toast("Link copiato!")).catch(() => {
        $("wifi-url-input").select();
        document.execCommand("copy");
        toast("Link copiato!");
      });
    });

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    // Native 1-Tap PWA Install Banner (Android Chrome / Desktop Chrome)
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      const b = $("install-pwa-banner");
      if (b) b.classList.remove("hidden");
    });
    const instBtn = $("install-pwa-btn");
    if (instBtn) {
      instBtn.addEventListener("click", async () => {
        if (!state.deferredInstallPrompt) return;
        state.deferredInstallPrompt.prompt();
        const choice = await state.deferredInstallPrompt.userChoice;
        state.deferredInstallPrompt = null;
        $("install-pwa-banner").classList.add("hidden");
        if (choice && choice.outcome === "accepted") {
          toast("✅ OMNI installato con icona sulla schermata Home!", 6000);
        }
      });
    }
    window.addEventListener("appinstalled", () => {
      const b = $("install-pwa-banner");
      if (b) b.classList.add("hidden");
      state.deferredInstallPrompt = null;
      toast("✅ App OMNI pronta sulla tua Home!", 5000);
    });
  }

  // Autonomous reminder checker (runs even with PC OFF)
  setInterval(async () => {
    if (state.mode !== "autonomous") return;
    try {
      const due = await store.getDueTasks();
      for (const t of due) {
        await store.markTaskNotified(t.id);
        toast(`⏰ Promemoria: ${t.title}`, 10000);
        if (state.voiceReply) speakBrowserTTS(`Promemoria: ${t.title}`);
        if ("Notification" in window && Notification.permission === "granted") {
          new Notification("OMNI — Promemoria", { body: t.title, icon: "./icon.svg" });
        }
      }
    } catch {}
  }, 20000);

  async function boot() {
    initEvents();
    applySetupHash();
    await loadFromLocalStore();

    // Auto-connect to PC Bridge if local host OR user enabled auto-connect
    const autoBridge = localStorage.getItem(LS.BRIDGE_AUTO) !== "false";
    const savedBridgeUrl = localStorage.getItem(LS.BRIDGE_URL) || "";
    if (isLocalPcHost || (autoBridge && savedBridgeUrl)) {
      await connectBridge({ silent: true });
    }
  }

  boot();
})();
