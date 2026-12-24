/*
 * OMNI Autonomous Brain — Direct-to-Gemini REST API with live Google Search grounding,
 * memory/task/knowledge tools, and 1-tap Android intent actions.
 * Runs 100% on the phone even when the PC is completely OFF!
 * Zero API keys are ever hardcoded here.
 */
(function (root) {
  "use strict";

  const MODELS = ["gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash"];
  const BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";

  function safeCalculate(expression) {
    const raw = String(expression || "").trim();
    if (!raw || raw.length > 200) return { ok: false, message: "Espressione non valida." };
    // Strict whitelist: digits, operators, whitespace, parens, comma/dot, and safe Math identifiers
    const cleaned = raw.replace(/\^/g, "**");
    const tokens = cleaned.match(/[A-Za-z_]+/g) || [];
    const allowedIds = new Set([
      "pi", "e", "sqrt", "sin", "cos", "tan", "asin", "acos", "atan",
      "log", "abs", "round", "floor", "ceil", "pow", "min", "max",
    ]);
    for (const tok of tokens) {
      if (!allowedIds.has(tok.toLowerCase())) {
        return { ok: false, message: `Identificatore non consentito: ${tok}` };
      }
    }
    if (/[^0-9A-Za-z_+\-*/().,%\s]/.test(cleaned)) {
      return { ok: false, message: "Caratteri non consentiti nell'espressione." };
    }
    try {
      const jsExpr = cleaned
        .replace(/\bpi\b/gi, "Math.PI")
        .replace(/\be\b/g, "Math.E")
        .replace(/\b(sqrt|sin|cos|tan|asin|acos|atan|log|abs|round|floor|ceil|pow|min|max)\b/gi, (m) => "Math." + m.toLowerCase());
      const fn = new Function(`"use strict"; return (${jsExpr});`);
      const res = fn();
      if (typeof res !== "number" || !Number.isFinite(res)) {
        return { ok: false, message: "Risultato non numerico." };
      }
      return { ok: true, expression: raw, result: res };
    } catch (e) {
      return { ok: false, message: "Errore calcolo: " + e.message };
    }
  }

  function getToolDeclarations() {
    return [
      {
        name: "web_search",
        description: "Cerca informazioni aggiornate in tempo reale su Internet (notizie, meteo, prezzi, orari, sport, fatti recenti).",
        parameters: {
          type: "OBJECT",
          properties: { query: { type: "STRING", description: "Query di ricerca in italiano o inglese" } },
          required: ["query"],
        },
      },
      {
        name: "calculate",
        description: "Esegue calcoli matematici precisi (es. '(1250 * 1.22) / 2', 'sqrt(144)').",
        parameters: {
          type: "OBJECT",
          properties: { expression: { type: "STRING" } },
          required: ["expression"],
        },
      },
      {
        name: "save_memory",
        description: "Salva un fatto o preferenza importante nella memoria permanente dell'utente.",
        parameters: {
          type: "OBJECT",
          properties: {
            content: { type: "STRING" },
            category: { type: "STRING" },
            importance: { type: "INTEGER" },
          },
          required: ["content"],
        },
      },
      {
        name: "search_memory",
        description: "Cerca nella memoria permanente dell'utente.",
        parameters: {
          type: "OBJECT",
          properties: { query: { type: "STRING" } },
          required: ["query"],
        },
      },
      {
        name: "delete_memory",
        description: "Elimina una memoria dato il suo ID numerico.",
        parameters: {
          type: "OBJECT",
          properties: { memory_id: { type: "INTEGER" } },
          required: ["memory_id"],
        },
      },
      {
        name: "add_task",
        description: "Crea un promemoria/task locale. due_at opzionale in formato 'YYYY-MM-DD HH:MM'.",
        parameters: {
          type: "OBJECT",
          properties: { title: { type: "STRING" }, due_at: { type: "STRING" } },
          required: ["title"],
        },
      },
      {
        name: "list_tasks",
        description: "Elenca i promemoria ('pending', 'done' o 'all').",
        parameters: {
          type: "OBJECT",
          properties: { status: { type: "STRING" } },
        },
      },
      {
        name: "complete_task",
        description: "Segna come completato un promemoria dato il suo ID.",
        parameters: {
          type: "OBJECT",
          properties: { task_id: { type: "INTEGER" } },
          required: ["task_id"],
        },
      },
      {
        name: "search_knowledge",
        description: "Cerca nei documenti salvati nella Knowledge Base del telefono.",
        parameters: {
          type: "OBJECT",
          properties: { query: { type: "STRING" } },
          required: ["query"],
        },
      },
      {
        name: "read_knowledge_doc",
        description: "Legge un documento della Knowledge Base per nome o ID.",
        parameters: {
          type: "OBJECT",
          properties: { doc_name_or_id: { type: "STRING" } },
          required: ["doc_name_or_id"],
        },
      },
      {
        name: "phone_call",
        description: "Prepara il pulsante 1-tap per telefonare a un numero o contatto salvato in memoria.",
        parameters: {
          type: "OBJECT",
          properties: { number_or_name: { type: "STRING" } },
          required: ["number_or_name"],
        },
      },
      {
        name: "phone_send_whatsapp",
        description: "Prepara il pulsante 1-tap per inviare un messaggio WhatsApp.",
        parameters: {
          type: "OBJECT",
          properties: { number_or_name: { type: "STRING" }, message: { type: "STRING" } },
          required: ["number_or_name", "message"],
        },
      },
      {
        name: "phone_send_sms",
        description: "Prepara il pulsante 1-tap per inviare un SMS.",
        parameters: {
          type: "OBJECT",
          properties: { number_or_name: { type: "STRING" }, message: { type: "STRING" } },
          required: ["number_or_name", "message"],
        },
      },
      {
        name: "phone_maps_navigate",
        description: "Prepara il pulsante 1-tap per avviare la navigazione Google Maps verso una destinazione.",
        parameters: {
          type: "OBJECT",
          properties: { destination: { type: "STRING" } },
          required: ["destination"],
        },
      },
      {
        name: "phone_youtube_play",
        description: "Prepara il pulsante 1-tap per cercare o ascoltare su YouTube.",
        parameters: {
          type: "OBJECT",
          properties: { query: { type: "STRING" } },
          required: ["query"],
        },
      },
      {
        name: "phone_open_url",
        description: "Prepara il pulsante 1-tap per aprire un link web.",
        parameters: {
          type: "OBJECT",
          properties: { url: { type: "STRING" } },
          required: ["url"],
        },
      },
      {
        name: "phone_calendar_event",
        description: "Prepara il pulsante 1-tap per aggiungere un evento a Google Calendar. start_iso in formato 'YYYY-MM-DD HH:MM'.",
        parameters: {
          type: "OBJECT",
          properties: {
            title: { type: "STRING" },
            start_iso: { type: "STRING" },
            details: { type: "STRING" },
          },
          required: ["title", "start_iso"],
        },
      },
      {
        name: "self_modify_with_antigravity",
        description: "Mette in coda una richiesta di auto-modifica per Antigravity (modifica codice, test, pubblicazione e riavvio appena il PC si connette al Wi-Fi).",
        parameters: {
          type: "OBJECT",
          properties: { instruction: { type: "STRING", description: "Descrizione completa della modifica o nuova funzione richiesta" } },
          required: ["instruction"],
        },
      },
    ];
  }

  async function callGemini(apiKey, body, models = MODELS) {
    if (!apiKey) throw new Error("Chiave API Gemini mancante. Inseriscila nella scheda Connetti.");
    let lastErr = null;
    for (let i = 0; i < models.length; i++) {
      const m = models[i];
      try {
        const res = await fetch(`${BASE_URL}/${m}:generateContent?key=${encodeURIComponent(apiKey)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (res.ok) return await res.json();
        const errTxt = await res.text();
        lastErr = new Error(`Gemini ${m} (${res.status}): ${errTxt.slice(0, 220)}`);
        if (![429, 500, 503, 404].includes(res.status) && i === models.length - 1) throw lastErr;
      } catch (e) {
        lastErr = e;
      }
      await new Promise((r) => setTimeout(r, i === 0 ? 450 : 900));
    }
    throw lastErr || new Error("Impossibile contattare Gemini.");
  }

  async function webSearch(apiKey, query) {
    const data = await callGemini(apiKey, {
      systemInstruction: {
        parts: [{ text: "Rispondi in italiano in modo preciso, completo e aggiornato usando Google Search live. Cita date e numeri chiave." }],
      },
      contents: [{ role: "user", parts: [{ text: query }] }],
      tools: [{ google_search: {} }],
      generationConfig: { temperature: 0.2 },
    });
    const cand = data.candidates && data.candidates[0];
    const answer = (cand?.content?.parts || []).map((p) => p.text || "").join("\n").trim();
    const sources = [];
    const chunks = cand?.groundingMetadata?.groundingChunks || [];
    for (const ch of chunks.slice(0, 6)) {
      if (ch.web && ch.web.uri) {
        sources.push({ title: ch.web.title || ch.web.uri, url: ch.web.uri });
      }
    }
    return { ok: true, answer, sources, message: `Ricerca completata (${sources.length} fonti).` };
  }

  async function summarizeFile(apiKey, filename, mimeType, base64Data, textContent) {
    if (!apiKey) return String(textContent || "").slice(0, 300);
    try {
      let parts;
      if (mimeType && (mimeType.startsWith("image/") || mimeType === "application/pdf") && base64Data) {
        parts = [
          { inlineData: { mimeType, data: base64Data } },
          { text: `Riassumi in italiano (massimo 7 frasi) il contenuto del documento '${filename}'.` },
        ];
      } else {
        parts = [{ text: `Riassumi in italiano (massimo 6 frasi) il file '${filename}':\n\n${String(textContent || "").slice(0, 12000)}` }];
      }
      const data = await callGemini(apiKey, {
        contents: [{ role: "user", parts }],
        generationConfig: { temperature: 0.2 },
      });
      const txt = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
      return txt || String(textContent || "").slice(0, 300);
    } catch {
      return String(textContent || "").slice(0, 300);
    }
  }

  async function resolveNumberFromMemories(store, numberOrName) {
    const raw = String(numberOrName || "").trim();
    const digitsOnly = raw.replace(/\D/g, "");
    if (digitsOnly.length >= 6) return { number: raw.replace(/[^\d+]/g, ""), label: raw };
    const mems = await store.searchMemories(raw, 5);
    for (const m of mems) {
      const match = (m.content || "").match(/(\+?\d[\d\s-]{6,}\d)/);
      if (match) return { number: match[1].replace(/[^\d+]/g, ""), label: raw };
    }
    return { number: "", label: raw };
  }

  function toGCalDate(isoStr) {
    const m = String(isoStr || "").match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    if (!m) return null;
    const [, y, mo, d, h, mi] = m;
    const start = `${y}${mo}${d}T${h}${mi}00`;
    const dt = new Date(Number(y), Number(mo) - 1, Number(d), Number(h) + 1, Number(mi));
    const pad = (n) => String(n).padStart(2, "0");
    const end = `${dt.getFullYear()}${pad(dt.getMonth() + 1)}${pad(dt.getDate())}T${pad(dt.getHours())}${pad(dt.getMinutes())}00`;
    return `${start}/${end}`;
  }

  async function executeTool(name, args, { apiKey, store }) {
    args = args || {};
    if (name === "web_search") return webSearch(apiKey, args.query || "");
    if (name === "calculate") return safeCalculate(args.expression || "");
    if (name === "save_memory") {
      const m = await store.addMemory(args.content, args.category || "generale", args.importance || 7);
      return { ok: true, memory: m, message: `Salvato in memoria: ${m.content}` };
    }
    if (name === "search_memory") {
      const items = await store.searchMemories(args.query || "");
      return { ok: true, memories: items, message: `Trovate ${items.length} memorie.` };
    }
    if (name === "delete_memory") {
      await store.deleteMemory(args.memory_id);
      return { ok: true, message: "Memoria eliminata." };
    }
    if (name === "add_task") {
      const t = await store.addTask(args.title, args.due_at || "");
      return { ok: true, task: t, message: `Promemoria salvato: ${t.title}` };
    }
    if (name === "list_tasks") {
      const st = args.status === "all" ? null : (args.status || "pending");
      const items = await store.listTasks(st);
      return { ok: true, tasks: items, message: `${items.length} promemoria.` };
    }
    if (name === "complete_task") {
      const t = await store.toggleTask(args.task_id, "done");
      return { ok: !!t, task: t, message: t ? "Attività completata." : "Attività non trovata." };
    }
    if (name === "search_knowledge") {
      const hits = await store.searchKnowledgeDocs(args.query || "");
      return { ok: true, results: hits, message: `${hits.length} documenti trovati.` };
    }
    if (name === "read_knowledge_doc") {
      const doc = await store.getKnowledgeDoc(args.doc_name_or_id);
      if (!doc) return { ok: false, message: "Documento non trovato." };
      return { ok: true, filename: doc.filename, summary: doc.summary, content: (doc.text_content || "").slice(0, 18000) };
    }
    if (name === "phone_call") {
      const { number, label } = await resolveNumberFromMemories(store, args.number_or_name);
      if (!number) return { ok: false, message: `Non conosco il numero di '${label}'. Indicamelo così lo salvo in memoria.` };
      return {
        ok: true,
        message: `Pulsante chiamata pronto per ${label}.`,
        client_action: { type: "url", url: `tel:${number}`, label: `📞 Chiama ${label}` },
      };
    }
    if (name === "phone_send_whatsapp") {
      const { number, label } = await resolveNumberFromMemories(store, args.number_or_name);
      const msg = encodeURIComponent(args.message || "");
      let url = `https://api.whatsapp.com/send?text=${msg}`;
      if (number) {
        let digits = number.replace(/\D/g, "");
        if (digits.length === 10 && digits.startsWith("3")) digits = "39" + digits;
        url = `https://api.whatsapp.com/send?phone=${digits}&text=${msg}`;
      }
      return {
        ok: true,
        message: `Messaggio WhatsApp pronto per ${label || "contatto"}.`,
        client_action: { type: "url", url, label: `💬 WhatsApp: ${label || "Invia"}` },
      };
    }
    if (name === "phone_send_sms") {
      const { number, label } = await resolveNumberFromMemories(store, args.number_or_name);
      const msg = encodeURIComponent(args.message || "");
      const url = `sms:${number || ""}?body=${msg}`;
      return {
        ok: true,
        message: `SMS pronto per ${label || "contatto"}.`,
        client_action: { type: "url", url, label: `✉️ SMS: ${label || "Invia"}` },
      };
    }
    if (name === "phone_maps_navigate") {
      const dest = String(args.destination || "").trim();
      const url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`;
      return {
        ok: true,
        message: `Navigazione Maps pronta verso ${dest}.`,
        client_action: { type: "url", url, label: `🗺️ Naviga: ${dest}` },
      };
    }
    if (name === "phone_youtube_play") {
      const q = String(args.query || "").trim();
      const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
      return {
        ok: true,
        message: `Ricerca YouTube pronta: ${q}.`,
        client_action: { type: "url", url, label: `▶️ YouTube: ${q}` },
      };
    }
    if (name === "phone_open_url") {
      let u = String(args.url || "").trim();
      if (!/^https?:\/\//i.test(u)) u = "https://" + u;
      return {
        ok: true,
        message: `Link pronto: ${u}`,
        client_action: { type: "url", url: u, label: "🔗 Apri link" },
      };
    }
    if (name === "phone_calendar_event") {
      const dates = toGCalDate(args.start_iso);
      const params = new URLSearchParams({
        action: "TEMPLATE",
        text: args.title || "Evento OMNI",
        details: args.details || "",
      });
      if (dates) params.set("dates", dates);
      const url = `https://calendar.google.com/calendar/render?${params.toString()}`;
      return {
        ok: true,
        message: `Evento Google Calendar pronto: ${args.title}.`,
        client_action: { type: "url", url, label: `📅 Aggiungi: ${args.title}` },
      };
    }
    if (name === "self_modify_with_antigravity") {
      const inst = String(args.instruction || "").trim();
      if (!inst) return { ok: false, message: "Specifica la modifica richiesta." };
      try {
        const key = "omni_queued_upgrades";
        const q = typeof localStorage !== "undefined" ? JSON.parse(localStorage.getItem(key) || "[]") : [];
        const item = { id: "q_" + Date.now().toString(36), instruction: inst, created_at: new Date().toISOString().slice(0, 19) };
        q.unshift(item);
        if (typeof localStorage !== "undefined") localStorage.setItem(key, JSON.stringify(q.slice(0, 20)));
        return {
          ok: true,
          queued: true,
          item,
          message: "Richiesta di auto-modifica salvata in coda! Appena colleghi il PC Wi-Fi (scheda Connetti), inviala ad Antigravity con 1 tocco per modificarla, testarla e riavviarla.",
        };
      } catch (e) {
        return { ok: false, message: "Impossibile salvare la richiesta in coda: " + e.message };
      }
    }
    return { ok: false, message: `Strumento non disponibile in modalità autonoma: ${name}` };
  }

  async function processMessage({ apiKey, store, convId, userText, attachments = [], device = "phone", voiceMode = false, onEvent = null }) {
    const now = new Date();
    const nowStr = now.toLocaleString("it-IT", { dateStyle: "full", timeStyle: "short" });
    const memories = (await store.listMemories()).slice(0, 25);
    const tasks = (await store.listTasks("pending")).slice(0, 15);
    const docs = (await store.listKnowledgeDocs()).slice(0, 20);

    const memBlock = memories.map((m) => `- [ID ${m.id} | ${m.category}] ${m.content}`).join("\n") || "(Nessuna memoria)";
    const taskBlock = tasks.map((t) => `- [ID ${t.id}] ${t.title}${t.due_at ? " (" + t.due_at + ")" : ""}`).join("\n") || "(Nessun promemoria)";
    const docBlock = docs.map((d) => d.filename).join(", ") || "(Nessun documento)";

    const systemText =
      `Sei OMNI, super assistente personale onnisciente, brillante e affidabile.\n` +
      `MODALITÀ ATTUALE: AUTONOMA SUL TELEFONO (PC spento/disconnesso). Stessa mente e memoria che si sincronizza col PC quando è acceso sul Wi-Fi.\n` +
      `DATA E ORA: ${nowStr}\n` +
      `DISPOSITIVO: ${device === "phone" ? "Telefono" : "PC"}\n\n` +
      `MEMORIA A LUNGO TERMINE:\n${memBlock}\n\n` +
      `PROMEMORIA ATTIVI:\n${taskBlock}\n\n` +
      `KNOWLEDGE BASE: ${docBlock}\n\n` +
      `REGOLE:\n` +
      `1. Rispondi sempre in italiano naturale e chiaro.\n` +
      `2. Usa SEMPRE web_search per notizie recenti, meteo, prezzi, orari o fatti verificabili.\n` +
      `3. Usa calculate per calcoli matematici precisi.\n` +
      `4. Salva automaticamente preferenze, nomi, numeri di telefono o fatti importanti con save_memory.\n` +
      `5. Quando l'utente chiede chiamate, WhatsApp, SMS, Maps, YouTube o eventi calendario prepara il pulsante rapido con gli strumenti dedicati.\n` +
      `6. Se l'utente chiede di automodificarti, aggiungere funzioni o cambiare grafica, usa SUBITO self_modify_with_antigravity per salvare la richiesta in coda per Antigravity.\n` +
      `7. Se l'utente chiede di vedere/controllare il PC o leggere notifiche Android di sistema, spiega brevemente che basta accendere il PC sul Wi-Fi e toccare "Connetti & Sincronizza PC" in Connetti.\n` +
      (voiceMode ? "8. Rispondi in modo conciso e scorrevole per la lettura vocale." : "8. Usa markdown leggero quando utile.");

    const history = (await store.getMessages(convId, 20)).slice(-20);
    // Drop the just-saved current user message if it's already at the tail
    if (history.length && history[history.length - 1].role === "user") {
      history.pop();
    }

    const contents = history
      .filter((m) => (m.content || "").trim())
      .map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      }));

    const userParts = [{ text: (userText || "").trim() || "Analizza questi allegati." }];
    for (const att of attachments) {
      if (att.base64 && att.mime_type && (att.mime_type.startsWith("image/") || att.mime_type === "application/pdf")) {
        userParts.push({ inlineData: { mimeType: att.mime_type, data: att.base64 } });
      } else if (att.textContent) {
        userParts.push({ text: `\n[Allegato: ${att.name}]\n${att.textContent.slice(0, 15000)}\n` });
      }
    }
    contents.push({ role: "user", parts: userParts });

    const tools = [{ functionDeclarations: getToolDeclarations() }];
    const toolEvents = [];
    const clientActions = [];
    let finalText = "";

    for (let turn = 0; turn < 6; turn++) {
      const data = await callGemini(apiKey, {
        systemInstruction: { parts: [{ text: systemText }] },
        contents,
        tools,
        generationConfig: { temperature: 0.5 },
      });

      const candContent = data.candidates?.[0]?.content;
      const parts = candContent?.parts || [];
      const fcalls = parts.filter((p) => p.functionCall);
      if (!fcalls.length) {
        finalText = parts.map((p) => p.text || "").join("").trim();
        break;
      }

      contents.push(candContent);
      const responseParts = [];
      for (const p of fcalls) {
        const fc = p.functionCall;
        const fnName = fc.name;
        const fnArgs = fc.args || {};
        if (onEvent) onEvent({ type: "tool_start", conv_id: convId, name: fnName, args: fnArgs });
        let result;
        try {
          result = await executeTool(fnName, fnArgs, { apiKey, store });
        } catch (e) {
          result = { ok: false, message: String(e.message || e) };
        }
        if (result.client_action) clientActions.push(result.client_action);
        const ev = {
          name: fnName,
          args: fnArgs,
          ok: result.ok !== false,
          summary: String(result.message || "Fatto").slice(0, 160),
        };
        toolEvents.push(ev);
        if (onEvent) onEvent({ type: "tool_done", conv_id: convId, ...ev });
        responseParts.push({
          functionResponse: { name: fnName, response: result },
        });
      }
      contents.push({ role: "user", parts: responseParts });
    }

    return {
      reply: finalText || "Operazione completata.",
      tool_events: toolEvents,
      client_actions: clientActions,
      generated_attachments: [],
    };
  }

  const exported = {
    MODELS,
    safeCalculate,
    getToolDeclarations,
    webSearch,
    summarizeFile,
    processMessage,
  };
  root.AutonomousBrain = exported;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  }
})(typeof window !== "undefined" ? window : globalThis);
