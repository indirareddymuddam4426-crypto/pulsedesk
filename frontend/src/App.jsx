 import { useState, useEffect } from "react";

const API_BASE =
  import.meta.env.VITE_API_URL ||
  ["https://pulsedesk-backend-k0xj", "onrender", "com"].join(".");

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem("pd_token") || "");
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");

  const [messages, setMessages] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [priorityFilter, setPriorityFilter] = useState("ALL");
  const [sourceFilter, setSourceFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [selectedMsg, setSelectedMsg] = useState(null);

  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState({ type: "", text: "" });

  const notify = (type, text) => {
    setBanner({ type, text });
    if (type === "success") setTimeout(() => setBanner({ type: "", text: "" }), 4000);
  };

  const loadDashboard = async (activeToken = token) => {
    if (!activeToken) return;
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/dashboard`, {
        headers: { Authorization: `Bearer ${activeToken}` },
      });
      if (res.status === 401 || res.status === 403) {
        logout();
        return;
      }
      const data = await res.json();
      const loadedMsgs = data.messages || [];
      setMessages(loadedMsgs);
      setTasks(data.tasks || []);
      setAccounts(data.connected_accounts || []);
      if (loadedMsgs.length > 0) {
        setSelectedMsg((prev) =>
          prev ? loadedMsgs.find((m) => m.id === prev.id) || loadedMsgs[0] : loadedMsgs[0]
        );
      }
    } catch {
      notify("error", "Waking up Render server—please try again in 10 seconds.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (token) loadDashboard(token);
  }, [token]);

  const handleAuth = async (e) => {
    e.preventDefault();
    setLoading(true);
    setBanner({ type: "", text: "" });
    try {
      const endpoint = mode === "signup" ? "/api/auth/signup" : "/api/auth/login";
      const res = await fetch(`${API_BASE}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const data = await res.json();

      if (mode === "signup" && res.ok) {
        setMode("otp");
        notify("success", "6-digit OTP sent to your email! Enter it below.");
      } else if (res.status === 403) {
        setMode("otp");
        notify("error", "Please verify your 6-digit email OTP first.");
      } else if (res.ok && data.token) {
        localStorage.setItem("pd_token", data.token);
        setToken(data.token);
      } else {
        notify("error", data.error || "Authentication failed.");
      }
    } catch {
      notify("error", "Server waking up on Render—click again in 15 seconds.");
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/auth/verify-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), otp: otp.trim() }),
      });
      const data = await res.json();
      if (res.ok && data.token) {
        localStorage.setItem("pd_token", data.token);
        setToken(data.token);
      } else {
        notify("error", data.error || "Invalid or expired OTP.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/auth/resend-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      if (res.ok) notify("success", "Fresh 6-digit OTP sent to your inbox!");
    } finally {
      setLoading(false);
    }
  };

  const handleSyncAll = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/sync/gmail`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) {
        notify("success", `Synced ${data.synced_count || 0} new messages from Gmail.`);
        await loadDashboard();
      } else {
        notify("error", data.error || "Sync failed.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRunTriage = async () => {
    setLoading(true);
    notify("success", "Running Hybrid Rules + Gemini AI Triage on full message content...");
    try {
      const res = await fetch(`${API_BASE}/api/triage/run`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) {
        notify("success", `AI Triage complete! Processed ${data.processed_count || 0} messages.`);
        await loadDashboard();
      } else {
        notify("error", data.error || "Triage failed.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handlePriorityOverride = async (msgId, newPriority) => {
    try {
      const res = await fetch(`${API_BASE}/api/messages/${msgId}/priority`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ new_priority: newPriority }),
      });
      if (res.ok) {
        notify("success", `Priority updated to ${newPriority} & saved to AI feedback memory.`);
        await loadDashboard();
      }
    } catch {
      notify("error", "Could not update priority.");
    }
  };

  const handleToggleTask = async (taskId) => {
    try {
      const res = await fetch(`${API_BASE}/api/tasks/${taskId}/toggle`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) await loadDashboard();
    } catch {
      notify("error", "Could not update task.");
    }
  };

  const logout = () => {
    localStorage.removeItem("pd_token");
    setToken("");
    setMessages([]);
    setTasks([]);
    setSelectedMsg(null);
  };

  const priorityBadge = (label) => {
    if (label === "HIGH") return { bg: "#fee2e2", color: "#b91c1c", dot: "#ef4444" };
    if (label === "MEDIUM") return { bg: "#fef3c7", color: "#b45309", dot: "#f59e0b" };
    return { bg: "#f1f5f9", color: "#475569", dot: "#94a3b8" };
  };

  const avatarLetter = (sender) => {
    const clean = (sender || "?").replace(/["'<]/g, "").trim();
    return (clean[0] || "?").toUpperCase();
  };

  const visibleMessages = messages.filter((m) => {
    const matchPrio = priorityFilter === "ALL" || m.priority_label === priorityFilter;
    const matchSrc = sourceFilter === "ALL" || (m.source || "").toLowerCase() === sourceFilter;
    const q = search.toLowerCase();
    const matchQ =
      !q ||
      (m.sender || "").toLowerCase().includes(q) ||
      (m.subject || "").toLowerCase().includes(q) ||
      (m.ai_summary || "").toLowerCase().includes(q);
    return matchPrio && matchSrc && matchQ;
  });

  if (!token) {
    return (
      <div style={s.authWrap}>
        <div style={s.authCard}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div style={s.brandIcon}>P</div>
            <div>
              <h1 style={{ margin: 0, fontSize: 20, color: "#0f172a" }}>PulseDesk</h1>
              <div style={{ fontSize: 12, color: "#64748b" }}>Unified AI Priority Workspace</div>
            </div>
          </div>

          {banner.text && (
            <div style={banner.type === "error" ? s.errBox : s.okBox}>{banner.text}</div>
          )}

          {mode !== "otp" ? (
            <>
              <div style={s.tabRow}>
                <button onClick={() => setMode("login")} style={mode === "login" ? s.activeTab : s.tabBtn}>
                  Log In
                </button>
                <button onClick={() => setMode("signup")} style={mode === "signup" ? s.activeTab : s.tabBtn}>
                  Sign Up
                </button>
              </div>
              <form onSubmit={handleAuth} style={s.form}>
                <input
                  type="email"
                  required
                  placeholder="Email address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  style={s.input}
                />
                <input
                  type="password"
                  required
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  style={s.input}
                />
                <button type="submit" disabled={loading} style={s.primaryBtn}>
                  {loading ? "Please wait..." : mode === "signup" ? "Create Account & Send OTP" : "Log In"}
                </button>
              </form>
            </>
          ) : (
            <form onSubmit={handleVerifyOtp} style={s.form}>
              <p style={{ fontSize: 13, color: "#475569", margin: 0 }}>
                Enter the 6-digit code sent to <b>{email}</b>:
              </p>
              <input
                type="text"
                maxLength={6}
                required
                placeholder="000000"
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
                style={{ ...s.input, letterSpacing: 6, textAlign: "center", fontSize: 18 }}
              />
              <button type="submit" disabled={loading} style={s.primaryBtn}>
                {loading ? "Verifying..." : "Verify & Open Workspace"}
              </button>
              <button type="button" onClick={handleResendOtp} style={s.linkBtn}>
                Resend OTP
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div style={s.shell}>
      {/* Top Bar */}
      <header style={s.topbar}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={s.brandIcon}>P</div>
          <strong style={{ fontSize: 17, color: "#0f172a" }}>PulseDesk</strong>
        </div>

        <input
          type="text"
          placeholder="Search mail, GitHub alerts, or AI summaries..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={s.searchBar}
        />

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button onClick={handleSyncAll} disabled={loading} style={s.outlineBtn}>
            {loading ? "Syncing..." : "↻ Sync Inbox"}
          </button>
          <button onClick={handleRunTriage} disabled={loading} style={s.primaryBtnSm}>
            ✦ Run AI Triage
          </button>
          <button onClick={logout} style={s.ghostBtn}>
            Log Out
          </button>
        </div>
      </header>

      {banner.text && (
        <div style={{ padding: "8px 20px 0" }}>
          <div style={banner.type === "error" ? s.errBox : s.okBox}>{banner.text}</div>
        </div>
      )}

      {/* 3-Pane Workspace */}
      <div style={s.workspace}>
        {/* Pane 1: Left Navigation Sidebar */}
        <aside style={s.sidebar}>
          <div style={s.sideSectionTitle}>PRIORITY VIEWS</div>
          {[
            { id: "ALL", label: "All Messages", count: messages.length },
            { id: "HIGH", label: "High Priority", count: messages.filter((m) => m.priority_label === "HIGH").length },
            { id: "MEDIUM", label: "Medium", count: messages.filter((m) => m.priority_label === "MEDIUM").length },
            { id: "LOW", label: "Low / Bulk", count: messages.filter((m) => m.priority_label === "LOW").length },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => setPriorityFilter(item.id)}
              style={priorityFilter === item.id ? s.navActive : s.navItem}
            >
              <span>{item.label}</span>
              <span style={s.navCount}>{item.count}</span>
            </button>
          ))}

          <div style={{ ...s.sideSectionTitle, marginTop: 20 }}>CHANNELS</div>
          {[
            { id: "ALL", label: "All Channels" },
            { id: "gmail", label: "Gmail" },
            { id: "github", label: "GitHub" },
            { id: "outlook", label: "Outlook" },
          ].map((ch) => (
            <button
              key={ch.id}
              onClick={() => setSourceFilter(ch.id)}
              style={sourceFilter === ch.id ? s.navActive : s.navItem}
            >
              <span>{ch.label}</span>
            </button>
          ))}

          <div style={{ ...s.sideSectionTitle, marginTop: 20 }}>CONNECTED INBOXES</div>
          {accounts.map((acc) => (
            <div key={acc.id} style={s.connectedPill}>
              ● {acc.provider.toUpperCase()}: {acc.account_email}
            </div>
          ))}
          <a href={`${API_BASE}/api/oauth/gmail/connect?token=${token}`} style={s.connectBtn}>
            + Connect Gmail
          </a>
          <a href={`${API_BASE}/api/oauth/outlook/connect?token=${token}`} style={s.connectBtn}>
            + Connect Outlook
          </a>

          {/* Action Tasks inside Left/Bottom Panel */}
          <div style={{ ...s.sideSectionTitle, marginTop: 24 }}>
            ACTION TASKS ({tasks.filter((t) => !t.is_completed).length})
          </div>
          {tasks.length === 0 ? (
            <div style={{ fontSize: 12, color: "#94a3b8", padding: "4px 8px" }}>No open tasks</div>
          ) : (
            tasks.map((t) => (
              <label key={t.id} style={s.taskItem}>
                <input
                  type="checkbox"
                  checked={!!t.is_completed}
                  onChange={() => handleToggleTask(t.id)}
                  style={{ marginTop: 2, accentColor: "#2563eb" }}
                />
                <div>
                  <div
                    style={{
                      fontSize: 12.5,
                      color: t.is_completed ? "#94a3b8" : "#1e293b",
                      textDecoration: t.is_completed ? "line-through" : "none",
                      fontWeight: 500,
                    }}
                  >
                    {t.title}
                  </div>
                  {t.due_date && (
                    <div style={{ fontSize: 11, color: "#dc2626" }}>
                      Due {new Date(t.due_date).toLocaleDateString()}
                    </div>
                  )}
                </div>
              </label>
            ))
          )}
        </aside>

        {/* Pane 2: Center Inbox Feed */}
        <section style={s.feedPane}>
          {visibleMessages.length === 0 ? (
            <div style={{ padding: 32, textAlign: "center", color: "#64748b", fontSize: 14 }}>
              No messages match this filter. Click <b>↻ Sync Inbox</b> or <b>✦ Run AI Triage</b>.
            </div>
          ) : (
            visibleMessages.map((m) => {
              const badge = priorityBadge(m.priority_label);
              const isSelected = selectedMsg?.id === m.id;
              return (
                <div
                  key={m.id}
                  onClick={() => setSelectedMsg(m)}
                  style={{
                    ...s.mailRow,
                    background: isSelected ? "#eff6ff" : "#ffffff",
                    borderLeft: `3px solid ${badge.dot}`,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                      <div style={s.avatarSm}>{avatarLetter(m.sender)}</div>
                      <span style={s.senderName}>{m.sender}</span>
                    </div>
                    <span style={{ ...s.prioPill, background: badge.bg, color: badge.color }}>
                      {m.priority_label} · {m.priority_score ?? 0}
                    </span>
                  </div>
                  <div style={s.rowSubject}>{m.subject || "(No subject)"}</div>
                  <div style={s.rowSnippet}>{m.ai_summary || m.body_preview}</div>
                </div>
              );
            })
          )}
        </section>

        {/* Pane 3: Right Gmail-Style Full Reading Pane */}
        <main style={s.readerPane}>
          {!selectedMsg ? (
            <div style={{ padding: 48, textAlign: "center", color: "#94a3b8" }}>
              Select a message on the left to read its full content
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
              {/* Email Header (Gmail Style) */}
              <div style={s.readerHeader}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
                  <h2 style={{ margin: 0, fontSize: 19, color: "#0f172a", lineHeight: 1.35 }}>
                    {selectedMsg.subject || "(No subject)"}
                  </h2>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                    <span style={s.sourceChip}>{(selectedMsg.source || "email").toUpperCase()}</span>
                    <select
                      value={selectedMsg.priority_label || "LOW"}
                      onChange={(e) => handlePriorityOverride(selectedMsg.id, e.target.value)}
                      style={s.select}
                    >
                      <option value="HIGH">HIGH Priority</option>
                      <option value="MEDIUM">MEDIUM Priority</option>
                      <option value="LOW">LOW Priority</option>
                    </select>
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 14 }}>
                  <div style={s.avatarLg}>{avatarLetter(selectedMsg.sender)}</div>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 600, color: "#0f172a" }}>{selectedMsg.sender}</div>
                    <div style={{ fontSize: 12, color: "#64748b" }}>
                      to me · {selectedMsg.received_at ? new Date(selectedMsg.received_at).toLocaleString() : "Recent"}
                    </div>
                  </div>
                </div>

                {/* Deep AI Triage Insight Banner */}
                {selectedMsg.ai_summary && (
                  <div style={s.aiBox}>
                    <strong style={{ color: "#1d4ed8", fontSize: 12 }}>✦ AI TRIAGE SUMMARY: </strong>
                    <span style={{ color: "#1e293b", fontSize: 13 }}>{selectedMsg.ai_summary}</span>
                  </div>
                )}
              </div>

              {/* Full Rich Email Body (Exact Gmail HTML Render or Clean Full Plain Text) */}
              <div style={s.readerBody}>
                {selectedMsg.html_body ? (
                  <iframe
                    title="Email Content"
                    sandbox="allow-popups allow-popups-to-escape-sandbox"
                     srcDoc={`<base target="_blank" />` + selectedMsg.html_body.replace(/<noscript[\s\S]*?<\/noscript>/gi, "")}


                    style={{ width: "100%", height: "100%", minHeight: 520, border: "none", background: "#fff" }}
                  />
                ) : (
                  <div style={{ padding: 24, fontSize: 14.5, lineHeight: 1.65, color: "#1e293b", whiteSpace: "pre-wrap" }}>
                    {selectedMsg.full_body || selectedMsg.body_preview || "(No message body)"}
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

const s = {
  shell: { display: "flex", flexDirection: "column", height: "100vh", background: "#f6f8fc", fontFamily: "Inter, system-ui, sans-serif" },
  topbar: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 14,
    padding: "10px 20px",
    background: "#ffffff",
    borderBottom: "1px solid #e2e8f0",
  },
  brandIcon: {
    width: 30,
    height: 30,
    borderRadius: 8,
    background: "#2563eb",
    color: "#fff",
    fontWeight: 700,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  searchBar: {
    flex: 1,
    maxWidth: 480,
    padding: "8px 14px",
    borderRadius: 999,
    border: "1px solid #e2e8f0",
    background: "#f1f5f9",
    fontSize: 13.5,
    outline: "none",
  },
  workspace: {
    flex: 1,
    display: "grid",
    gridTemplateColumns: "235px 360px minmax(0, 1fr)",
    overflow: "hidden",
  },
  sidebar: {
    background: "#f8fafc",
    borderRight: "1px solid #e2e8f0",
    padding: "16px 12px",
    overflowY: "auto",
  },
  sideSectionTitle: { fontSize: 11, fontWeight: 700, color: "#94a3b8", letterSpacing: 0.6, padding: "0 8px 6px" },
  navItem: {
    width: "100%",
    display: "flex",
    justifyContent: "space-between",
    padding: "7px 10px",
    borderRadius: 8,
    border: "none",
    background: "transparent",
    color: "#334155",
    fontSize: 13,
    fontWeight: 500,
    cursor: "pointer",
    textAlign: "left",
  },
  navActive: {
    width: "100%",
    display: "flex",
    justifyContent: "space-between",
    padding: "7px 10px",
    borderRadius: 8,
    border: "none",
    background: "#dbeafe",
    color: "#1d4ed8",
    fontSize: 13,
    fontWeight: 600,
    cursor: "pointer",
    textAlign: "left",
  },
  navCount: { fontSize: 11.5, color: "#64748b" },
  connectedPill: {
    fontSize: 11,
    color: "#15803d",
    background: "#dcfce7",
    padding: "5px 8px",
    borderRadius: 6,
    marginBottom: 6,
    wordBreak: "break-all",
  },
  connectBtn: {
    display: "block",
    textAlign: "center",
    padding: "7px 10px",
    marginTop: 6,
    borderRadius: 8,
    border: "1px dashed #94a3b8",
    color: "#1e293b",
    fontSize: 12.5,
    fontWeight: 600,
    textDecoration: "none",
    background: "#fff",
  },
  taskItem: { display: "flex", gap: 8, padding: "6px 8px", cursor: "pointer" },
  feedPane: {
    background: "#ffffff",
    borderRight: "1px solid #e2e8f0",
    overflowY: "auto",
  },
  mailRow: {
    padding: "12px 14px",
    borderBottom: "1px solid #f1f5f9",
    cursor: "pointer",
  },
  avatarSm: {
    width: 24,
    height: 24,
    borderRadius: "50%",
    background: "#e2e8f0",
    color: "#334155",
    fontSize: 11,
    fontWeight: 700,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  avatarLg: {
    width: 38,
    height: 38,
    borderRadius: "50%",
    background: "#2563eb",
    color: "#fff",
    fontSize: 15,
    fontWeight: 700,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  senderName: { fontSize: 13, fontWeight: 600, color: "#0f172a", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  prioPill: { fontSize: 10.5, fontWeight: 700, padding: "2px 7px", borderRadius: 999, flexShrink: 0 },
  rowSubject: { fontSize: 13, fontWeight: 600, color: "#1e293b", marginTop: 5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  rowSnippet: { fontSize: 12, color: "#64748b", marginTop: 3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  readerPane: { background: "#ffffff", overflowY: "auto", display: "flex", flexDirection: "column" },
  readerHeader: { padding: "20px 24px 16px", borderBottom: "1px solid #e2e8f0" },
  sourceChip: { fontSize: 11, fontWeight: 700, padding: "4px 8px", borderRadius: 6, background: "#f1f5f9", color: "#334155" },
  select: { padding: "5px 8px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 12, fontWeight: 600 },
  aiBox: { marginTop: 14, padding: "10px 14px", borderRadius: 8, background: "#eff6ff", border: "1px solid #bfdbfe" },
  readerBody: { flex: 1, background: "#ffffff" },
  outlineBtn: { padding: "7px 12px", borderRadius: 8, border: "1px solid #cbd5e1", background: "#fff", fontSize: 12.5, fontWeight: 600, cursor: "pointer" },
  primaryBtnSm: { padding: "7px 14px", borderRadius: 8, border: "none", background: "#2563eb", color: "#fff", fontSize: 12.5, fontWeight: 600, cursor: "pointer" },
  ghostBtn: { padding: "7px 10px", border: "none", background: "transparent", color: "#64748b", fontSize: 12.5, cursor: "pointer" },
  authWrap: { minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#f6f8fc", padding: 16, fontFamily: "Inter, system-ui, sans-serif" },
  authCard: { width: "100%", maxWidth: 380, background: "#fff", padding: 28, borderRadius: 14, border: "1px solid #e2e8f0", boxShadow: "0 4px 16px rgba(15,23,42,0.06)" },
  tabRow: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, margin: "18px 0 14px" },
  tabBtn: { padding: 8, borderRadius: 8, border: "1px solid #e2e8f0", background: "#f8fafc", cursor: "pointer", fontWeight: 600, color: "#475569" },
  activeTab: { padding: 8, borderRadius: 8, border: "1px solid #2563eb", background: "#eff6ff", cursor: "pointer", fontWeight: 600, color: "#1d4ed8" },
  form: { display: "flex", flexDirection: "column", gap: 12 },
  input: { padding: "10px 12px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 14 },
  primaryBtn: { padding: "11px 16px", borderRadius: 8, border: "none", background: "#2563eb", color: "#fff", fontWeight: 600, fontSize: 14, cursor: "pointer" },
  linkBtn: { background: "none", border: "none", color: "#2563eb", fontSize: 13, cursor: "pointer", textDecoration: "underline" },
  errBox: { padding: "8px 12px", borderRadius: 8, background: "#fef2f2", color: "#b91c1c", fontSize: 13, marginTop: 10 },
  okBox: { padding: "8px 12px", borderRadius: 8, background: "#f0fdf4", color: "#15803d", fontSize: 13, marginTop: 10 },
};

