/*
 * OMNI Local Store (IndexedDB) + Setup Fragment helpers.
 * Runs 100% locally on the phone/browser even when the PC is completely OFF.
 */
(function (root) {
  "use strict";

  const DB_NAME = "omni_local_db";
  const DB_VERSION = 1;

  function nowIso() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return (
      d.getFullYear() +
      "-" +
      pad(d.getMonth() + 1) +
      "-" +
      pad(d.getDate()) +
      "T" +
      pad(d.getHours()) +
      ":" +
      pad(d.getMinutes()) +
      ":" +
      pad(d.getSeconds())
    );
  }

  function makeId(len = 12) {
    const chars = "abcdef0123456789";
    let out = "";
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      const arr = new Uint8Array(len);
      crypto.getRandomValues(arr);
      for (const b of arr) out += chars[b % chars.length];
      return out;
    }
    for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  function encodeSetupFragment(obj) {
    const json = JSON.stringify(obj || {});
    let b64;
    if (typeof Buffer !== "undefined" && typeof btoa === "undefined") {
      b64 = Buffer.from(json, "utf8").toString("base64");
    } else {
      const bytes = new TextEncoder().encode(json);
      let bin = "";
      for (const b of bytes) bin += String.fromCharCode(b);
      b64 = btoa(bin);
    }
    return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function decodeSetupFragment(hashStr) {
    if (!hashStr) return null;
    const raw = String(hashStr).replace(/^#/, "");
    const m = raw.match(/(?:^|&)setup=([^&]+)/);
    if (!m) return null;
    let b64 = decodeURIComponent(m[1]).replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4 !== 0) b64 += "=";
    try {
      let json;
      if (typeof Buffer !== "undefined" && typeof atob === "undefined") {
        json = Buffer.from(b64, "base64").toString("utf8");
      } else {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        json = new TextDecoder().decode(bytes);
      }
      const parsed = JSON.parse(json);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  }

  function reqPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function txDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  class OmniLocalStore {
    constructor() {
      this.db = null;
    }

    async init() {
      if (this.db) return this.db;
      this.db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains("conversations")) {
            db.createObjectStore("conversations", { keyPath: "id" });
          }
          if (!db.objectStoreNames.contains("messages")) {
            const ms = db.createObjectStore("messages", { keyPath: "local_id", autoIncrement: true });
            ms.createIndex("by_conv", "conv_id", { unique: false });
          }
          if (!db.objectStoreNames.contains("memories")) {
            db.createObjectStore("memories", { keyPath: "id", autoIncrement: true });
          }
          if (!db.objectStoreNames.contains("tasks")) {
            db.createObjectStore("tasks", { keyPath: "id", autoIncrement: true });
          }
          if (!db.objectStoreNames.contains("knowledge_docs")) {
            const ks = db.createObjectStore("knowledge_docs", { keyPath: "id", autoIncrement: true });
            ks.createIndex("by_filename", "filename", { unique: true });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await this.ensureDefaultConversation();
      return this.db;
    }

    async _all(storeName) {
      await this.init();
      const tx = this.db.transaction(storeName, "readonly");
      return reqPromise(tx.objectStore(storeName).getAll());
    }

    // ---------------- Conversations ----------------
    async ensureDefaultConversation() {
      const convs = await this.listConversations();
      if (convs.length) return convs[0];
      return this.createConversation("Chat Principale");
    }

    async listConversations() {
      await this.init();
      const tx = this.db.transaction("conversations", "readonly");
      const convs = await reqPromise(tx.objectStore("conversations").getAll());
      convs.sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
      return convs;
    }

    async createConversation(title = "Nuova chat", forcedId = "") {
      await this.init();
      const now = nowIso();
      const conv = {
        id: forcedId || makeId(12),
        title: String(title || "Nuova chat").trim().slice(0, 80),
        created_at: now,
        updated_at: now,
      };
      const tx = this.db.transaction("conversations", "readwrite");
      tx.objectStore("conversations").put(conv);
      await txDone(tx);
      return conv;
    }

    async renameConversation(id, title) {
      await this.init();
      const tx = this.db.transaction("conversations", "readwrite");
      const st = tx.objectStore("conversations");
      const existing = await reqPromise(st.get(id));
      if (existing) {
        existing.title = String(title || "Chat").trim().slice(0, 80);
        existing.updated_at = nowIso();
        st.put(existing);
      }
      await txDone(tx);
    }

    async deleteConversation(id) {
      await this.init();
      const tx = this.db.transaction(["conversations", "messages"], "readwrite");
      tx.objectStore("conversations").delete(id);
      const ms = tx.objectStore("messages");
      const idx = ms.index("by_conv");
      const keys = await reqPromise(idx.getAllKeys(IDBKeyRange.only(id)));
      for (const k of keys) ms.delete(k);
      await txDone(tx);
      await this.ensureDefaultConversation();
      return this.listConversations();
    }

    // ---------------- Messages ----------------
    async getMessages(convId, limit = 120) {
      await this.init();
      const tx = this.db.transaction("messages", "readonly");
      const idx = tx.objectStore("messages").index("by_conv");
      const rows = await reqPromise(idx.getAll(IDBKeyRange.only(convId)));
      rows.sort((a, b) => (a.created_at || "").localeCompare(b.created_at || "") || (a.local_id || 0) - (b.local_id || 0));
      return rows.slice(-limit);
    }

    async addMessage(msg) {
      await this.init();
      const created_at = msg.created_at || nowIso();
      const record = {
        conv_id: msg.conv_id,
        role: msg.role || "user",
        content: String(msg.content || ""),
        attachments: Array.isArray(msg.attachments) ? msg.attachments : [],
        tool_events: Array.isArray(msg.tool_events) ? msg.tool_events : [],
        client_actions: Array.isArray(msg.client_actions) ? msg.client_actions : [],
        device: msg.device || "phone",
        created_at,
        server_id: msg.id || msg.server_id || null,
      };
      const tx = this.db.transaction(["messages", "conversations"], "readwrite");
      const ms = tx.objectStore("messages");
      // Avoid exact duplicate insert when mirroring server messages
      const idx = ms.index("by_conv");
      const existing = await reqPromise(idx.getAll(IDBKeyRange.only(record.conv_id)));
      const minKey = created_at.slice(0, 16);
      const dup = existing.find(
        (m) => m.role === record.role && m.content === record.content && (m.created_at || "").slice(0, 16) === minKey
      );
      if (dup) {
        await txDone(tx);
        return dup;
      }
      const key = await reqPromise(ms.add(record));
      record.local_id = key;
      record.id = record.server_id || `loc_${key}`;

      const cs = tx.objectStore("conversations");
      const conv = await reqPromise(cs.get(record.conv_id));
      if (conv) {
        if ((conv.updated_at || "") < created_at) conv.updated_at = created_at;
        cs.put(conv);
      } else {
        cs.put({ id: record.conv_id, title: "Chat", created_at, updated_at: created_at });
      }
      await txDone(tx);
      return record;
    }

    // ---------------- Memories ----------------
    async listMemories() {
      const rows = await this._all("memories");
      rows.sort((a, b) => (b.importance || 5) - (a.importance || 5) || (b.id || 0) - (a.id || 0));
      return rows;
    }

    async addMemory(content, category = "generale", importance = 6) {
      await this.init();
      const txt = String(content || "").trim();
      if (!txt) throw new Error("Memoria vuota");
      const cat = String(category || "generale").trim().slice(0, 40);
      const item = {
        category: cat,
        content: txt,
        importance: Math.max(1, Math.min(10, Number(importance) || 6)),
        created_at: nowIso(),
      };
      const tx = this.db.transaction("memories", "readwrite");
      const id = await reqPromise(tx.objectStore("memories").add(item));
      await txDone(tx);
      item.id = id;
      return item;
    }

    async searchMemories(query, limit = 15) {
      const all = await this.listMemories();
      const q = String(query || "").trim().toLowerCase();
      if (!q) return all.slice(0, limit);
      const terms = q.split(/\s+/).filter((t) => t.length > 1);
      if (!terms.length) return all.slice(0, limit);
      return all
        .map((m) => {
          const hay = `${m.category} ${m.content}`.toLowerCase();
          const score = terms.reduce((acc, t) => acc + (hay.includes(t) ? 1 : 0), 0);
          return { m, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || (b.m.importance || 5) - (a.m.importance || 5))
        .slice(0, limit)
        .map((x) => x.m);
    }

    async deleteMemory(id) {
      await this.init();
      const tx = this.db.transaction("memories", "readwrite");
      tx.objectStore("memories").delete(Number(id));
      await txDone(tx);
      return true;
    }

    // ---------------- Tasks ----------------
    async listTasks(status = null) {
      const rows = await this._all("tasks");
      const filtered = status ? rows.filter((t) => t.status === status) : rows;
      filtered.sort((a, b) => {
        if (a.status !== b.status) return a.status === "pending" ? -1 : 1;
        if (!!a.due_at !== !!b.due_at) return a.due_at ? -1 : 1;
        return (a.due_at || "").localeCompare(b.due_at || "") || (b.id || 0) - (a.id || 0);
      });
      return filtered;
    }

    async addTask(title, due_at = "") {
      await this.init();
      const t = String(title || "").trim();
      if (!t) throw new Error("Titolo task vuoto");
      const item = {
        title: t,
        due_at: String(due_at || "").trim(),
        status: "pending",
        notified: 0,
        created_at: nowIso(),
      };
      const tx = this.db.transaction("tasks", "readwrite");
      const id = await reqPromise(tx.objectStore("tasks").add(item));
      await txDone(tx);
      item.id = id;
      return item;
    }

    async toggleTask(id, status = "done") {
      await this.init();
      const tx = this.db.transaction("tasks", "readwrite");
      const st = tx.objectStore("tasks");
      const item = await reqPromise(st.get(Number(id)));
      if (!item) return null;
      item.status = status === "done" ? "done" : "pending";
      st.put(item);
      await txDone(tx);
      return item;
    }

    async deleteTask(id) {
      await this.init();
      const tx = this.db.transaction("tasks", "readwrite");
      tx.objectStore("tasks").delete(Number(id));
      await txDone(tx);
      return true;
    }

    async getDueTasks() {
      const pending = await this.listTasks("pending");
      const now = Date.now();
      return pending.filter((t) => {
        if (t.notified || !t.due_at) return false;
        const normalized = t.due_at.replace(" ", "T");
        const ts = Date.parse(normalized);
        return !Number.isNaN(ts) && ts <= now;
      });
    }

    async markTaskNotified(id) {
      await this.init();
      const tx = this.db.transaction("tasks", "readwrite");
      const st = tx.objectStore("tasks");
      const item = await reqPromise(st.get(Number(id)));
      if (item) {
        item.notified = 1;
        st.put(item);
      }
      await txDone(tx);
    }

    // ---------------- Knowledge Docs ----------------
    async listKnowledgeDocs() {
      const rows = await this._all("knowledge_docs");
      rows.sort((a, b) => (b.id || 0) - (a.id || 0));
      return rows;
    }

    async upsertKnowledgeDoc(doc) {
      await this.init();
      const filename = String(doc.filename || "").trim();
      if (!filename) throw new Error("Nome file mancante");
      const tx = this.db.transaction("knowledge_docs", "readwrite");
      const st = tx.objectStore("knowledge_docs");
      const idx = st.index("by_filename");
      const existing = await reqPromise(idx.get(filename));
      const record = {
        filename,
        mime_type: doc.mime_type || "text/plain",
        summary: String(doc.summary || ""),
        text_content: String(doc.text_content || doc.summary || "").slice(0, 120000),
        created_at: doc.created_at || nowIso(),
      };
      if (existing) {
        record.id = existing.id;
        st.put(record);
      } else {
        const id = await reqPromise(st.add(record));
        record.id = id;
      }
      await txDone(tx);
      return record;
    }

    async searchKnowledgeDocs(query, limit = 8) {
      const docs = await this.listKnowledgeDocs();
      const terms = String(query || "").toLowerCase().split(/\s+/).filter((t) => t.length > 1);
      if (!terms.length) {
        return docs.slice(0, limit).map((d) => ({ id: d.id, filename: d.filename, summary: d.summary }));
      }
      return docs
        .map((d) => {
          const hay = `${d.filename} ${d.summary} ${d.text_content}`.toLowerCase();
          const score = terms.reduce((acc, t) => acc + (hay.includes(t) ? 1 : 0), 0);
          return { d, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map((x) => ({
          id: x.d.id,
          filename: x.d.filename,
          summary: x.d.summary,
          snippet: (x.d.text_content || x.d.summary || "").slice(0, 500),
        }));
    }

    async getKnowledgeDoc(nameOrId) {
      const docs = await this.listKnowledgeDocs();
      const key = String(nameOrId || "").trim().toLowerCase();
      return (
        docs.find((d) => String(d.id) === key) ||
        docs.find((d) => (d.filename || "").toLowerCase().includes(key)) ||
        null
      );
    }

    async deleteKnowledgeDoc(id) {
      await this.init();
      const tx = this.db.transaction("knowledge_docs", "readwrite");
      tx.objectStore("knowledge_docs").delete(Number(id));
      await txDone(tx);
      return true;
    }

    // ---------------- Sync & Backup ----------------
    async exportSnapshot() {
      await this.init();
      const [conversations, messages, memories, tasks, knowledge_docs] = await Promise.all([
        this.listConversations(),
        this._all("messages"),
        this.listMemories(),
        this.listTasks(),
        this.listKnowledgeDocs(),
      ]);
      return {
        conversations,
        messages: messages.map((m) => ({
          conv_id: m.conv_id,
          role: m.role,
          content: m.content,
          attachments: m.attachments || [],
          tool_events: m.tool_events || [],
          client_actions: m.client_actions || [],
          device: m.device || "phone",
          created_at: m.created_at,
        })),
        memories,
        tasks,
        knowledge_docs,
      };
    }

    async importMergedSnapshot(merged) {
      if (!merged || typeof merged !== "object") return;
      await this.init();
      const tx = this.db.transaction(
        ["conversations", "messages", "memories", "tasks", "knowledge_docs"],
        "readwrite"
      );

      // Clear & replace cleanly with authoritative merged server snapshot
      tx.objectStore("conversations").clear();
      tx.objectStore("messages").clear();
      tx.objectStore("memories").clear();
      tx.objectStore("tasks").clear();
      tx.objectStore("knowledge_docs").clear();

      for (const c of merged.conversations || []) {
        tx.objectStore("conversations").put({
          id: c.id,
          title: c.title,
          created_at: c.created_at || nowIso(),
          updated_at: c.updated_at || nowIso(),
        });
      }

      const mbc = merged.messages_by_conv || {};
      if (Object.keys(mbc).length) {
        for (const [cid, list] of Object.entries(mbc)) {
          for (const m of list || []) {
            tx.objectStore("messages").add({
              conv_id: m.conv_id || cid,
              role: m.role,
              content: m.content,
              attachments: m.attachments || [],
              tool_events: m.tool_events || [],
              client_actions: m.client_actions || [],
              device: m.device || "pc",
              created_at: m.created_at || nowIso(),
              server_id: m.id || null,
            });
          }
        }
      } else if (Array.isArray(merged.messages)) {
        for (const m of merged.messages) {
          tx.objectStore("messages").add({
            conv_id: m.conv_id,
            role: m.role,
            content: m.content,
            attachments: m.attachments || [],
            tool_events: m.tool_events || [],
            client_actions: m.client_actions || [],
            device: m.device || "phone",
            created_at: m.created_at || nowIso(),
          });
        }
      }

      for (const mem of merged.memories || []) {
        tx.objectStore("memories").put({
          id: mem.id,
          category: mem.category || "generale",
          content: mem.content,
          importance: mem.importance || 5,
          created_at: mem.created_at || nowIso(),
        });
      }
      for (const t of merged.tasks || []) {
        tx.objectStore("tasks").put({
          id: t.id,
          title: t.title,
          due_at: t.due_at || "",
          status: t.status || "pending",
          notified: t.notified ? 1 : 0,
          created_at: t.created_at || nowIso(),
        });
      }
      for (const d of merged.knowledge_docs || []) {
        tx.objectStore("knowledge_docs").put({
          id: d.id,
          filename: d.filename,
          mime_type: d.mime_type || "text/plain",
          summary: d.summary || "",
          text_content: d.text_content || d.summary || "",
          created_at: d.created_at || nowIso(),
        });
      }
      await txDone(tx);
    }
  }

  const exported = { OmniLocalStore, encodeSetupFragment, decodeSetupFragment };
  root.OmniStore = exported;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  }
})(typeof window !== "undefined" ? window : globalThis);
