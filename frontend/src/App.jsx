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
  const [sidebarOpen, setSidebarOpen] = useState(true);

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
      notify("error", "Waking up Render server—please click Refresh in 10 seconds.");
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
        notify("success", "6-digit verification code sent to your email!");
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
      notify("error", "Server waking up—please click again in 15 seconds.");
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
        notify("success", `Synced ${data.synced_count || 0} messages from Gmail.`);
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
    notify("success", "Analyzing full message content with Gemini AI...");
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
        notify("success", `Marked as ${newPriority} — saved to AI feedback memory.`);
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

  const priorityStyle = (label) => {
    if (label === "HIGH") return { bg: "#fce8e6", color: "#c5221f", dot: "#d93025" };
    if (label === "MEDIUM") return { bg: "#fef7e0", color: "#b06000", dot: "#f9ab00" };
    return { bg: "#f1f3f4", color: "#5f6368", dot: "#9aa0a6" };
  };

  const avatarPalette = ["#1a73e8", "#d93025", "#188038", "#e37400", "#8430ce", "#007b83"];
  const getAvatarColor = (str) => {
    const code = (str || "A").charCodeAt(0);
    return avatarPalette[code % avatarPalette.length];
  };

  const cleanSenderName = (sender) => {
    if (!sender) return "Unknown";
    const match = sender.match(/^"?([^"<]+)"?\s*</);
    return match ? match[1].trim() : sender;
  };

  const avatarLetter = (sender) => (cleanSenderName(sender)[0] || "?").toUpperCase();

  const formatShortDate = (iso) => {
    if (!iso) return "";
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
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
      <div style={g.authPage}>
        <div style={g.authBox}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none">
              <rect width="24" height="24" rx="6" fill="#1a73e8" />
              <path d="M5 8l7 5 7-5v8a1 1 0 01-1 1H6a1 1 0 01-1-1V8z" fill="#fff" />
              <path d="M5 7a1 1 0 011-1h12a1 1 0 011 1l-7 5-7-5z" fill="#d2e3fc" />
            </svg>
            <span style={{ fontSize: 22, fontWeight: 500, color: "#202124", letterSpacing: -0.3 }}>
              PulseDesk
            </span>
          </div>
          <p style={{ margin: "0 0 20px", fontSize: 14, color: "#5f6368" }}>
            Sign in to your AI-triaged priority workspace
          </p>

          {banner.text && (
            <div style={banner.type === "error" ? g.errBanner : g.okBanner}>{banner.text}</div>
          )}

          {mode !== "otp" ? (
            <>
              <div style={g.authTabs}>
                <button onClick={() => setMode("login")} style={mode === "login" ? g.authTabActive : g.authTab}>
                  Sign in
                </button>
                <button onClick={() => setMode("signup")} style={mode === "signup" ? g.authTabActive : g.authTab}>
                  Create account
                </button>
              </div>
              <form onSubmit={handleAuth} style={g.authForm}>
                <input
                  type="email"
                  required
                  placeholder="Email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  style={g.authInput}
                />
                <input
                  type="password"
                  required
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  style={g.authInput}
                />
                <button type="submit" disabled={loading} style={g.authSubmit}>
                  {loading ? "Please wait..." : mode === "signup" ? "Next — Send Verification Code" : "Next"}
                </button>
              </form>
            </>
          ) : (
            <form onSubmit={handleVerifyOtp} style={g.authForm}>
              <p style={{ fontSize: 13.5, color: "#3c4043", margin: 0 }}>
                Enter the 6-digit verification code sent to <b>{email}</b>:
              </p>
              <input
                type="text"
                maxLength={6}
                required
                placeholder="6-digit code"
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
                style={{ ...g.authInput, letterSpacing: 6, textAlign: "center", fontSize: 18 }}
              />
              <button type="submit" disabled={loading} style={g.authSubmit}>
                {loading ? "Verifying..." : "Verify & Continue"}
              </button>
              <button type="button" onClick={handleResendOtp} style={g.textLink}>
                Resend verification code
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div style={g.appShell}>
      {/* Gmail-Style Top Header */}
      <header style={g.topHeader}>
        <div style={g.headerLeft}>
          <button
            onClick={() => setSidebarOpen(!sidebarOpen)}
            title="Main menu"
            style={g.iconCircleBtn}
          >
            ☰
          </button>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
              <rect width="24" height="24" rx="6" fill="#1a73e8" />
              <path d="M5 8l7 5 7-5v8a1 1 0 01-1 1H6a1 1 0 01-1-1V8z" fill="#fff" />
              <path d="M5 7a1 1 0 011-1h12a1 1 0 011 1l-7 5-7-5z" fill="#d2e3fc" />
            </svg>
            <span style={{ fontSize: 20, fontWeight: 500, color: "#3c4043", letterSpacing: -0.3 }}>
              PulseDesk
            </span>
          </div>
        </div>

        {/* Authentic Gmail Pill Search Box */}
        <div style={g.searchPill}>
          <span style={{ color: "#5f6368", fontSize: 15 }}>🔍</span>
          <input
            type="text"
            placeholder="Search mail, GitHub issues, or AI summaries"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={g.searchInput}
          />
          {search && (
            <button onClick={() => setSearch("")} style={g.clearSearchBtn}>
              ✕
            </button>
          )}
        </div>

        {/* Right Toolbar */}
        <div style={g.headerRight}>
          <button onClick={handleSyncAll} disabled={loading} style={g.toolbarBtn} title="Sync Gmail">
            {loading ? "Syncing..." : "↻ Sync"}
          </button>
          <button onClick={handleRunTriage} disabled={loading} style={g.aiActionBtn}>
            ✦ Run AI Triage
          </button>
          <button onClick={logout} style={g.logoutChip} title="Sign out">
            Sign out
          </button>
        </div>
      </header>

      {/* Gmail Toast Notification */}
      {banner.text && (
        <div style={g.toastWrap}>
          <div style={banner.type === "error" ? g.toastErr : g.toastDark}>{banner.text}</div>
        </div>
      )}

      {/* Main Gmail Workspace */}
      <div style={g.bodyWrap}>
        {/* Left Navigation Rail */}
        {sidebarOpen && (
          <aside style={g.leftRail}>
            {/* Gmail Compose-Style "+ Connect Gmail" FAB */}
            <a href={`${API_BASE}/api/oauth/gmail/connect?token=${token}`} style={g.composeFab}>
              <svg width="20" height="20" viewBox="0 0 24 24">
                <path fill="#EA4335" d="M11 11V5h2v6h6v2h-6v6h-2v-6H5v-2h6z" />
              </svg>
              <span>Connect Gmail</span>
            </a>

            <div style={g.navGroup}>
              {[
                { id: "ALL", icon: "📥", label: "Inbox", count: messages.length },
                { id: "HIGH", icon: "🔥", label: "High Priority", count: messages.filter((m) => m.priority_label === "HIGH").length },
                { id: "MEDIUM", icon: "⚡", label: "Medium", count: messages.filter((m) => m.priority_label === "MEDIUM").length },
                { id: "LOW", icon: "📁", label: "Low / Bulk", count: messages.filter((m) => m.priority_label === "LOW").length },
              ].map((nav) => {
                const active = priorityFilter === nav.id;
                return (
                  <button
                    key={nav.id}
                    onClick={() => setPriorityFilter(nav.id)}
                    style={active ? g.railPillActive : g.railPill}
                  >
                    <span style={{ display: "flex", alignItems: "center", gap: 12 }}>
                      <span>{nav.icon}</span>
                      <span>{nav.label}</span>
                    </span>
                    <span style={{ fontSize: 12, fontWeight: active ? 700 : 500 }}>{nav.count}</span>
                  </button>
                );
              })}
            </div>

            <div style={g.railDivider} />
            <div style={g.railLabel}>Sources</div>
            <div style={g.navGroup}>
              {[
                { id: "ALL", icon: "🌐", label: "All Sources" },
                { id: "gmail", icon: "✉️", label: "Gmail" },
                { id: "github", icon: "🐙", label: "GitHub" },
              ].map((src) => {
                const active = sourceFilter === src.id;
                return (
                  <button
                    key={src.id}
                    onClick={() => setSourceFilter(src.id)}
                    style={active ? g.railPillActive : g.railPill}
                  >
                    <span style={{ display: "flex", alignItems: "center", gap: 12 }}>
                      <span>{src.icon}</span>
                      <span>{src.label}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            {accounts.length > 0 && (
              <>
                <div style={g.railDivider} />
                <div style={g.railLabel}>Linked Accounts</div>
                {accounts.map((acc) => (
                  <div key={acc.id} style={g.linkedBadge}>
                    <span style={{ color: "#188038", fontWeight: 700 }}>●</span> {acc.account_email}
                  </div>
                ))}
              </>
            )}

            {/* Right/Bottom Action Tasks Card */}
            <div style={g.railDivider} />
            <div style={g.railLabel}>
              Action Tasks ({tasks.filter((t) => !t.is_completed).length} open)
            </div>
            <div style={{ padding: "0 6px" }}>
              {tasks.length === 0 ? (
                <div style={{ fontSize: 12, color: "#80868b", padding: "6px 8px" }}>
                  No pending tasks
                </div>
              ) : (
                tasks.map((t) => (
                  <label key={t.id} style={g.taskRow}>
                    <input
                      type="checkbox"
                      checked={!!t.is_completed}
                      onChange={() => handleToggleTask(t.id)}
                      style={{ marginTop: 3, accentColor: "#1a73e8", cursor: "pointer" }}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 12.5,
                          color: t.is_completed ? "#80868b" : "#202124",
                          textDecoration: t.is_completed ? "line-through" : "none",
                          lineHeight: 1.35,
                        }}
                      >
                        {t.title}
                      </div>
                      {t.due_date && (
                        <div style={{ fontSize: 11, color: "#d93025", marginTop: 2 }}>
                          Due {formatShortDate(t.due_date)}
                        </div>
                      )}
                    </div>
                  </label>
                ))
              )}
            </div>
          </aside>
        )}

        {/* Rounded White Gmail Card Container */}
        <div style={g.whiteCard}>
          {/* Center Message List */}
          <section style={g.listCol}>
            <div style={g.listSubheader}>
              <span style={{ fontSize: 12.5, fontWeight: 600, color: "#5f6368" }}>
                {priorityFilter === "ALL" ? "Primary Priority Feed" : `${priorityFilter} Priority`} (
                {visibleMessages.length})
              </span>
              <button onClick={() => loadDashboard()} style={g.miniIconBtn} title="Refresh list">
                ↻
              </button>
            </div>

            <div style={g.listScroll}>
              {visibleMessages.length === 0 ? (
                <div style={{ padding: 36, textAlign: "center", color: "#5f6368", fontSize: 13.5 }}>
                  No messages here yet. Click <b>↻ Sync</b> or <b>✦ Run AI Triage</b>.
                </div>
              ) : (
                visibleMessages.map((m) => {
                  const pStyle = priorityStyle(m.priority_label);
                  const active = selectedMsg?.id === m.id;
                  return (
                    <div
                      key={m.id}
                      onClick={() => setSelectedMsg(m)}
                      style={{
                        ...g.gmailRow,
                        background: active ? "#e8f0fe" : "#ffffff",
                        borderLeft: `3px solid ${pStyle.dot}`,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                          <div style={{ ...g.circleAvatar, background: getAvatarColor(m.sender) }}>
                            {avatarLetter(m.sender)}
                          </div>
                          <span style={g.rowSender}>{cleanSenderName(m.sender)}</span>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                          <span style={{ ...g.chipTag, background: pStyle.bg, color: pStyle.color }}>
                            {m.priority_label} · {m.priority_score ?? 0}
                          </span>
                          <span style={{ fontSize: 11.5, color: "#5f6368" }}>
                            {formatShortDate(m.received_at)}
                          </span>
                        </div>
                      </div>

                      <div style={g.rowSubj}>{m.subject || "(no subject)"}</div>
                      <div style={g.rowPrev}>{m.ai_summary || m.body_preview || ""}</div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Right Gmail Full Reading Pane */}
          <main style={g.readCol}>
            {!selectedMsg ? (
              <div style={{ margin: "auto", color: "#80868b", fontSize: 14 }}>
                Select a conversation to read
              </div>
            ) : (
              <>
                <div style={g.readToolbar}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={g.sourceBadge}>
                      {(selectedMsg.source || "gmail").toUpperCase()}
                    </span>
                    <span style={{ fontSize: 12, color: "#5f6368" }}>
                      AI Score: <b>{selectedMsg.priority_score ?? 0}/100</b>
                    </span>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 12, color: "#5f6368" }}>Priority:</span>
                    <select
                      value={selectedMsg.priority_label || "LOW"}
                      onChange={(e) => handlePriorityOverride(selectedMsg.id, e.target.value)}
                      style={g.prioDropdown}
                    >
                      <option value="HIGH">HIGH</option>
                      <option value="MEDIUM">MEDIUM</option>
                      <option value="LOW">LOW</option>
                    </select>
                  </div>
                </div>

                <div style={g.readScroll}>
                  <h2 style={g.emailSubject}>{selectedMsg.subject || "(no subject)"}</h2>

                  <div style={g.senderHeader}>
                    <div style={{ ...g.circleAvatarLg, background: getAvatarColor(selectedMsg.sender) }}>
                      {avatarLetter(selectedMsg.sender)}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
                        <span style={{ fontSize: 14, fontWeight: 600, color: "#202124" }}>
                          {selectedMsg.sender}
                        </span>
                        <span style={{ fontSize: 12, color: "#5f6368", flexShrink: 0 }}>
                          {selectedMsg.received_at ? new Date(selectedMsg.received_at).toLocaleString() : ""}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: "#5f6368", marginTop: 1 }}>to me</div>
                    </div>
                  </div>

                  {selectedMsg.ai_summary && (
                    <div style={g.geminiCard}>
                      <span style={{ fontWeight: 700, color: "#1a73e8", fontSize: 12 }}>
                        ✦ GEMINI SUMMARY:{" "}
                      </span>
                      <span style={{ color: "#202124", fontSize: 13.5, lineHeight: 1.45 }}>
                        {selectedMsg.ai_summary}
                      </span>
                    </div>
                  )}

                  <div style={g.emailBodyWrap}>
                    {selectedMsg.html_body ? (
                      <iframe
                        title="Email Content"
                        sandbox="allow-popups allow-popups-to-escape-sandbox"
                        srcDoc={
                          `<base target="_blank" />` +
                          selectedMsg.html_body.replace(/<noscript[\s\S]*?<\/noscript>/gi, "")
                        }
                        style={{ width: "100%", height: "100%", minHeight: 560, border: "none" }}
                      />
                    ) : (
                      <div style={{ padding: "8px 4px", fontSize: 14.5, lineHeight: 1.7, color: "#202124", whiteSpace: "pre-wrap" }}>
                        {selectedMsg.full_body || selectedMsg.body_preview || "(No message content)"}
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}

const g = {
  appShell: {
    display: "flex",
    flexDirection: "column",
    height: "100vh",
    background: "#f6f8fc",
    fontFamily: "'Google Sans', Roboto, Inter, system-ui, sans-serif",
    color: "#202124",
  },
  topHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    padding: "8px 18px",
    height: 60,
    boxSizing: "border-box",
  },
  headerLeft: { display: "flex", alignItems: "center", gap: 10, minWidth: 210 },
  iconCircleBtn: {
    width: 38,
    height: 38,
    borderRadius: "50%",
    border: "none",
    background: "transparent",
    fontSize: 18,
    color: "#5f6368",
    cursor: "pointer",
  },
  searchPill: {
    flex: 1,
    maxWidth: 680,
    display: "flex",
    alignItems: "center",
    gap: 10,
    background: "#eaf1fb",
    borderRadius: 999,
    padding: "0 16px",
    height: 44,
  },
  searchInput: {
    flex: 1,
    border: "none",
    background: "transparent",
    fontSize: 14.5,
    color: "#202124",
    outline: "none",
  },
  clearSearchBtn: { border: "none", background: "transparent", color: "#5f6368", cursor: "pointer" },
  headerRight: { display: "flex", alignItems: "center", gap: 8 },
  toolbarBtn: {
    padding: "8px 14px",
    borderRadius: 999,
    border: "1px solid #dadce0",
    background: "#ffffff",
    color: "#3c4043",
    fontSize: 13,
    fontWeight: 500,
    cursor: "pointer",
  },
  aiActionBtn: {
    padding: "8px 16px",
    borderRadius: 999,
    border: "none",
    background: "#1a73e8",
    color: "#ffffff",
    fontSize: 13,
    fontWeight: 500,
    cursor: "pointer",
    boxShadow: "0 1px 2px rgba(26,115,232,0.3)",
  },
  logoutChip: {
    padding: "8px 12px",
    borderRadius: 999,
    border: "none",
    background: "transparent",
    color: "#5f6368",
    fontSize: 13,
    cursor: "pointer",
  },
  toastWrap: { position: "fixed", bottom: 20, left: 24, zIndex: 50 },
  toastDark: {
    background: "#202124",
    color: "#ffffff",
    padding: "10px 18px",
    borderRadius: 8,
    fontSize: 13.5,
    boxShadow: "0 4px 12px rgba(0,0,0,0.2)",
  },
  toastErr: {
    background: "#c5221f",
    color: "#ffffff",
    padding: "10px 18px",
    borderRadius: 8,
    fontSize: 13.5,
  },
  bodyWrap: { flex: 1, display: "flex", overflow: "hidden", padding: "0 16px 14px 8px" },
  leftRail: { width: 240, paddingRight: 12, overflowY: "auto", flexShrink: 0 },
  composeFab: {
    display: "inline-flex",
    alignItems: "center",
    gap: 10,
    background: "#c2e7ff",
    color: "#001d35",
    padding: "14px 20px",
    borderRadius: 16,
    fontSize: 14,
    fontWeight: 500,
    textDecoration: "none",
    margin: "4px 0 14px 6px",
    boxShadow: "0 1px 3px rgba(0,0,0,0.12)",
  },
  navGroup: { display: "flex", flexDirection: "column", gap: 2 },
  railPill: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "8px 16px",
    borderRadius: 999,
    border: "none",
    background: "transparent",
    color: "#202124",
    fontSize: 13.5,
    cursor: "pointer",
    textAlign: "left",
  },
  railPillActive: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "8px 16px",
    borderRadius: 999,
    border: "none",
    background: "#d3e3fd",
    color: "#041e49",
    fontSize: 13.5,
    fontWeight: 600,
    cursor: "pointer",
    textAlign: "left",
  },
  railDivider: { height: 1, background: "#e1e3e1", margin: "12px 12px" },
  railLabel: { fontSize: 12, fontWeight: 600, color: "#5f6368", padding: "2px 16px 6px" },
  linkedBadge: {
    fontSize: 12,
    color: "#3c4043",
    padding: "4px 16px",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  taskRow: { display: "flex", gap: 8, padding: "6px 10px", borderRadius: 8, cursor: "pointer" },
  whiteCard: {
    flex: 1,
    display: "grid",
    gridTemplateColumns: "390px minmax(0, 1fr)",
    background: "#ffffff",
    borderRadius: 16,
    overflow: "hidden",
    boxShadow: "0 1px 2px rgba(60,64,67,0.1)",
  },
  listCol: {
    display: "flex",
    flexDirection: "column",
    borderRight: "1px solid #f1f3f4",
    overflow: "hidden",
  },
  listSubheader: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "10px 16px",
    borderBottom: "1px solid #f1f3f4",
  },
  miniIconBtn: { border: "none", background: "transparent", color: "#5f6368", cursor: "pointer", fontSize: 15 },
  listScroll: { flex: 1, overflowY: "auto" },
  gmailRow: {
    padding: "12px 16px",
    borderBottom: "1px solid #f1f3f4",
    cursor: "pointer",
  },
  circleAvatar: {
    width: 26,
    height: 26,
    borderRadius: "50%",
    color: "#fff",
    fontSize: 12,
    fontWeight: 600,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  circleAvatarLg: {
    width: 40,
    height: 40,
    borderRadius: "50%",
    color: "#fff",
    fontSize: 16,
    fontWeight: 600,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  rowSender: { fontSize: 13.5, fontWeight: 600, color: "#202124", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  chipTag: { fontSize: 10.5, fontWeight: 700, padding: "2px 7px", borderRadius: 4 },
  rowSubj: { fontSize: 13, fontWeight: 500, color: "#202124", marginTop: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  rowPrev: { fontSize: 12.5, color: "#5f6368", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  readCol: { display: "flex", flexDirection: "column", overflow: "hidden", background: "#ffffff" },
  readToolbar: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "10px 24px",
    borderBottom: "1px solid #f1f3f4",
  },
  sourceBadge: { fontSize: 11, fontWeight: 700, padding: "3px 8px", borderRadius: 4, background: "#e8f0fe", color: "#1967d2" },
  prioDropdown: { padding: "4px 10px", borderRadius: 6, border: "1px solid #dadce0", fontSize: 12.5, fontWeight: 500, color: "#202124" },
  readScroll: { flex: 1, overflowY: "auto", padding: "20px 28px" },
  emailSubject: { margin: "0 0 18px", fontSize: 21, fontWeight: 400, color: "#202124", lineHeight: 1.3 },
  senderHeader: { display: "flex", alignItems: "center", gap: 12, marginBottom: 16 },
  geminiCard: {
    padding: "10px 14px",
    borderRadius: 10,
    background: "#f8f9fa",
    border: "1px solid #e8eaed",
    marginBottom: 18,
  },
  emailBodyWrap: { flex: 1, minHeight: 520 },
  authPage: { minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#f0f4f9", padding: 16, fontFamily: "'Google Sans', Roboto, Inter, sans-serif" },
  authBox: { width: "100%", maxWidth: 400, background: "#fff", padding: 36, borderRadius: 24, boxShadow: "0 1px 3px rgba(60,64,67,0.15)" },
  authTabs: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 18 },
  authTab: { padding: 9, borderRadius: 999, border: "1px solid #dadce0", background: "#fff", color: "#5f6368", fontWeight: 500, cursor: "pointer" },
  authTabActive: { padding: 9, borderRadius: 999, border: "none", background: "#d3e3fd", color: "#041e49", fontWeight: 600, cursor: "pointer" },
  authForm: { display: "flex", flexDirection: "column", gap: 14 },
  authInput: { padding: "12px 14px", borderRadius: 8, border: "1px solid #dadce0", fontSize: 15, outline: "none" },
  authSubmit: { padding: "11px 20px", borderRadius: 999, border: "none", background: "#1a73e8", color: "#fff", fontWeight: 500, fontSize: 14.5, cursor: "pointer" },
  textLink: { background: "none", border: "none", color: "#1a73e8", fontSize: 13.5, cursor: "pointer" },
  errBanner: { padding: "10px 12px", borderRadius: 8, background: "#fce8e6", color: "#c5221f", fontSize: 13, marginBottom: 14 },
  okBanner: { padding: "10px 12px", borderRadius: 8, background: "#e6f4ea", color: "#137333", fontSize: 13, marginBottom: 14 },
};

