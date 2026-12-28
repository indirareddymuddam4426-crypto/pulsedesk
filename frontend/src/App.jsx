import { useState, useEffect } from "react";

const API_BASE =
  import.meta.env.VITE_API_URL ||
  ["https://pulsedesk-backend-k0xj", "onrender", "com"].join(".");

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem("pd_token") || "");
  const [mode, setMode] = useState("login"); // "login" | "signup" | "otp"
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");

  const [messages, setMessages] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [filter, setFilter] = useState("ALL");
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
      setMessages(data.messages || []);
      setTasks(data.tasks || []);
      setAccounts(data.connected_accounts || []);
    } catch {
      notify("error", "Cannot reach server yet (waking up Render—try again in 10s).");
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
      notify("error", "Server waking up on Render—please click again in 15 seconds.");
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
        notify("success", "Email verified! Welcome to PulseDesk.");
      } else {
        notify("error", data.error || "Invalid or expired OTP.");
      }
    } catch {
      notify("error", "Network error verifying OTP.");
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
      const data = await res.json();
      if (res.ok) notify("success", "Fresh 6-digit OTP sent to your inbox!");
      else notify("error", data.error || "Could not resend OTP.");
    } finally {
      setLoading(false);
    }
  };

  const handleSyncGmail = async () => {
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
        notify("error", data.error || "Connect Gmail first before syncing.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRunTriage = async () => {
    setLoading(true);
    notify("success", "Running Hybrid Rules + Gemini AI Triage...");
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
        notify("error", data.error || "Triage run failed.");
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
      notify("error", "Could not toggle task.");
    }
  };

  const logout = () => {
    localStorage.removeItem("pd_token");
    setToken("");
    setMessages([]);
    setTasks([]);
  };

  const priorityColor = (label) => {
    if (label === "HIGH") return "#ef4444";
    if (label === "MEDIUM") return "#f59e0b";
    return "#94a3b8";
  };

  const visibleMessages = messages.filter((m) => {
    const matchesTab = filter === "ALL" || m.priority_label === filter;
    const q = search.toLowerCase();
    const matchesQuery =
      !q ||
      (m.sender || "").toLowerCase().includes(q) ||
      (m.subject || "").toLowerCase().includes(q) ||
      (m.ai_summary || "").toLowerCase().includes(q);
    return matchesTab && matchesQuery;
  });

  if (!token) {
    return (
      <div style={styles.authWrap}>
        <div style={styles.authCard}>
          <div style={styles.logoRow}>
            <span style={styles.logoDot} />
            <h1 style={styles.brandTitle}>PulseDesk</h1>
          </div>
          <p style={styles.subtitle}>AI-Powered Unified Priority Inbox &amp; Task Triage</p>

          {banner.text && (
            <div style={banner.type === "error" ? styles.errBox : styles.okBox}>{banner.text}</div>
          )}

          {mode !== "otp" ? (
            <>
              <div style={styles.tabRow}>
                <button
                  onClick={() => setMode("login")}
                  style={mode === "login" ? styles.activeTab : styles.tabBtn}
                >
                  Log In
                </button>
                <button
                  onClick={() => setMode("signup")}
                  style={mode === "signup" ? styles.activeTab : styles.tabBtn}
                >
                  Sign Up
                </button>
              </div>
              <form onSubmit={handleAuth} style={styles.form}>
                <input
                  type="email"
                  required
                  placeholder="Work or personal email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  style={styles.input}
                />
                <input
                  type="password"
                  required
                  placeholder="Password (min 6 chars)"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  style={styles.input}
                />
                <button type="submit" disabled={loading} style={styles.primaryBtn}>
                  {loading ? "Please wait..." : mode === "signup" ? "Create Account & Send OTP" : "Log In"}
                </button>
              </form>
            </>
          ) : (
            <form onSubmit={handleVerifyOtp} style={styles.form}>
              <p style={{ fontSize: 14, color: "#475569", margin: 0 }}>
                Enter the 6-digit verification code sent to <b>{email}</b>:
              </p>
              <input
                type="text"
                maxLength={6}
                required
                placeholder="6-digit OTP"
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
                style={{ ...styles.input, letterSpacing: 6, textAlign: "center", fontSize: 18 }}
              />
              <button type="submit" disabled={loading} style={styles.primaryBtn}>
                {loading ? "Verifying..." : "Verify Email & Enter Dashboard"}
              </button>
              <button type="button" onClick={handleResendOtp} style={styles.linkBtn}>
                Resend 6-digit OTP
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div style={styles.page}>
      <header style={styles.header}>
        <div style={styles.logoRow}>
          <span style={styles.logoDot} />
          <strong style={{ fontSize: 19, color: "#0f172a" }}>PulseDesk</strong>
          <span style={styles.pillMuted}>
            {accounts.length > 0 ? `Connected: ${accounts.map((a) => a.provider).join(", ")}` : "No inbox linked"}
          </span>
        </div>

        <input
          type="text"
          placeholder="Search sender, subject, or AI summary..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={styles.searchInput}
        />

        <div style={styles.actions}>
          <a
            href={`${API_BASE}/api/oauth/gmail/connect?token=${token}`}
            style={styles.outlineBtn}
          >
            + Connect Gmail
          </a>
          <button onClick={handleSyncGmail} disabled={loading} style={styles.outlineBtn}>
            Sync Gmail
          </button>
          <button onClick={handleRunTriage} disabled={loading} style={styles.primaryBtnSm}>
            {loading ? "Working..." : "Run AI Triage"}
          </button>
          <button onClick={logout} style={styles.ghostBtn}>
            Log Out
          </button>
        </div>
      </header>

      {banner.text && (
        <div style={{ maxWidth: 1240, margin: "12px auto 0", padding: "0 20px" }}>
          <div style={banner.type === "error" ? styles.errBox : styles.okBox}>{banner.text}</div>
        </div>
      )}

      <main style={styles.grid}>
        <section style={styles.panel}>
          <div style={styles.panelTop}>
            <div style={styles.filterGroup}>
              {["ALL", "HIGH", "MEDIUM", "LOW"].map((lvl) => (
                <button
                  key={lvl}
                  onClick={() => setFilter(lvl)}
                  style={filter === lvl ? styles.filterActive : styles.filterBtn}
                >
                  {lvl} (
                  {lvl === "ALL"
                    ? messages.length
                    : messages.filter((m) => m.priority_label === lvl).length}
                  )
                </button>
              ))}
            </div>
          </div>

          {visibleMessages.length === 0 ? (
            <p style={styles.emptyText}>No messages in this view yet. Click Sync Gmail or Run AI Triage.</p>
          ) : (
            visibleMessages.map((m) => (
              <div
                key={m.id}
                onClick={() => setSelectedMsg(selectedMsg?.id === m.id ? null : m)}
                style={{
                  ...styles.msgCard,
                  borderLeft: `4px solid ${priorityColor(m.priority_label)}`,
                }}
              >
                <div style={styles.msgTop}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={styles.sourceTag}>{(m.source || "email").toUpperCase()}</span>
                    <strong style={{ color: "#0f172a", fontSize: 14 }}>{m.sender}</strong>
                    <span style={styles.scoreBadge}>{m.priority_score ?? 0}/100</span>
                  </div>
                  <select
                    value={m.priority_label || "LOW"}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => handlePriorityOverride(m.id, e.target.value)}
                    style={styles.select}
                  >
                    <option value="HIGH">HIGH</option>
                    <option value="MEDIUM">MEDIUM</option>
                    <option value="LOW">LOW</option>
                  </select>
                </div>

                <div style={styles.subject}>{m.subject || "(No subject)"}</div>
                {m.ai_summary && <div style={styles.aiSummary}>AI: {m.ai_summary}</div>}
                {selectedMsg?.id === m.id && m.body_preview && (
                  <div style={styles.previewBox}>{m.body_preview}</div>
                )}
              </div>
            ))
          )}
        </section>

        <aside style={styles.panel}>
          <h3 style={{ margin: "0 0 12px", fontSize: 16, color: "#0f172a" }}>
            Auto-Extracted Action Tasks ({tasks.filter((t) => !t.is_completed).length} open)
          </h3>
          {tasks.length === 0 ? (
            <p style={styles.emptyText}>
              No action tasks extracted yet. Click &ldquo;Run AI Triage&rdquo; to detect deadlines &amp; action items.
            </p>
          ) : (
            tasks.map((t) => (
              <label key={t.id} style={styles.taskRow}>
                <input
                  type="checkbox"
                  checked={!!t.is_completed}
                  onChange={() => handleToggleTask(t.id)}
                  style={{ width: 16, height: 16, accentColor: "#2563eb" }}
                />
                <div style={{ flex: 1 }}>
                  <div
                    style={{
                      fontSize: 14,
                      fontWeight: 500,
                      color: t.is_completed ? "#94a3b8" : "#0f172a",
                      textDecoration: t.is_completed ? "line-through" : "none",
                    }}
                  >
                    {t.title}
                  </div>
                  {t.due_date && (
                    <div style={{ fontSize: 12, color: "#dc2626", marginTop: 2 }}>
                      Due: {new Date(t.due_date).toLocaleString()}
                    </div>
                  )}
                </div>
              </label>
            ))
          )}
        </aside>
      </main>
    </div>
  );
}

const styles = {
  page: { minHeight: "100vh", background: "#f6f8fc", fontFamily: "Inter, system-ui, sans-serif" },
  header: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    padding: "14px 24px",
    background: "#ffffff",
    borderBottom: "1px solid #e2e8f0",
  },
  logoRow: { display: "flex", alignItems: "center", gap: 10 },
  logoDot: { width: 12, height: 12, borderRadius: "50%", background: "#2563eb" },
  pillMuted: {
    fontSize: 12,
    background: "#f1f5f9",
    color: "#475569",
    padding: "4px 10px",
    borderRadius: 999,
  },
  searchInput: {
    flex: "1 1 260px",
    maxWidth: 380,
    padding: "8px 14px",
    borderRadius: 8,
    border: "1px solid #cbd5e1",
    fontSize: 14,
    background: "#f8fafc",
  },
  actions: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" },
  grid: {
    maxWidth: 1240,
    margin: "20px auto",
    padding: "0 20px 40px",
    display: "grid",
    gridTemplateColumns: "minmax(0, 2fr) minmax(280px, 1fr)",
    gap: 20,
    alignItems: "start",
  },
  panel: {
    background: "#ffffff",
    borderRadius: 12,
    border: "1px solid #e2e8f0",
    padding: 18,
    boxShadow: "0 1px 3px rgba(15,23,42,0.04)",
  },
  panelTop: { display: "flex", justifyContent: "space-between", marginBottom: 14 },
  filterGroup: { display: "flex", gap: 6, flexWrap: "wrap" },
  filterBtn: {
    padding: "6px 12px",
    borderRadius: 8,
    border: "1px solid #e2e8f0",
    background: "#fff",
    color: "#475569",
    fontSize: 12,
    fontWeight: 600,
    cursor: "pointer",
  },
  filterActive: {
    padding: "6px 12px",
    borderRadius: 8,
    border: "1px solid #2563eb",
    background: "#eff6ff",
    color: "#1d4ed8",
    fontSize: 12,
    fontWeight: 600,
    cursor: "pointer",
  },
  msgCard: {
    padding: "12px 14px",
    borderRadius: 8,
    border: "1px solid #e2e8f0",
    marginBottom: 10,
    background: "#fff",
    cursor: "pointer",
  },
  msgTop: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 },
  sourceTag: {
    fontSize: 10,
    fontWeight: 700,
    padding: "2px 7px",
    borderRadius: 4,
    background: "#e2e8f0",
    color: "#334155",
  },
  scoreBadge: {
    fontSize: 11,
    fontWeight: 600,
    padding: "2px 8px",
    borderRadius: 999,
    background: "#f1f5f9",
    color: "#0f172a",
  },
  select: {
    padding: "4px 8px",
    borderRadius: 6,
    border: "1px solid #cbd5e1",
    fontSize: 12,
    fontWeight: 600,
    background: "#f8fafc",
  },
  subject: { fontSize: 14, fontWeight: 600, color: "#1e293b", marginTop: 6 },
  aiSummary: { fontSize: 13, color: "#2563eb", marginTop: 4 },
  previewBox: {
    marginTop: 8,
    padding: 10,
    borderRadius: 6,
    background: "#f8fafc",
    fontSize: 13,
    color: "#475569",
    whiteSpace: "pre-wrap",
  },
  taskRow: {
    display: "flex",
    alignItems: "flex-start",
    gap: 10,
    padding: "10px 0",
    borderBottom: "1px solid #f1f5f9",
    cursor: "pointer",
  },
  emptyText: { fontSize: 14, color: "#64748b", margin: "16px 0" },
  authWrap: {
    minHeight: "100vh",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    background: "#f6f8fc",
    padding: 16,
    fontFamily: "Inter, system-ui, sans-serif",
  },
  authCard: {
    width: "100%",
    maxWidth: 400,
    background: "#fff",
    padding: 28,
    borderRadius: 14,
    border: "1px solid #e2e8f0",
    boxShadow: "0 4px 16px rgba(15,23,42,0.06)",
  },
  brandTitle: { margin: 0, fontSize: 22, color: "#0f172a" },
  subtitle: { margin: "6px 0 20px", fontSize: 14, color: "#64748b" },
  tabRow: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 16 },
  tabBtn: {
    padding: 8,
    borderRadius: 8,
    border: "1px solid #e2e8f0",
    background: "#f8fafc",
    cursor: "pointer",
    fontWeight: 600,
    color: "#475569",
  },
  activeTab: {
    padding: 8,
    borderRadius: 8,
    border: "1px solid #2563eb",
    background: "#eff6ff",
    cursor: "pointer",
    fontWeight: 600,
    color: "#1d4ed8",
  },
  form: { display: "flex", flexDirection: "column", gap: 12 },
  input: { padding: "10px 12px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 14 },
  primaryBtn: {
    padding: "11px 16px",
    borderRadius: 8,
    border: "none",
    background: "#2563eb",
    color: "#fff",
    fontWeight: 600,
    fontSize: 14,
    cursor: "pointer",
  },
  primaryBtnSm: {
    padding: "8px 14px",
    borderRadius: 8,
    border: "none",
    background: "#2563eb",
    color: "#fff",
    fontWeight: 600,
    fontSize: 13,
    cursor: "pointer",
  },
  outlineBtn: {
    padding: "7px 12px",
    borderRadius: 8,
    border: "1px solid #cbd5e1",
    background: "#fff",
    color: "#0f172a",
    fontWeight: 600,
    fontSize: 13,
    textDecoration: "none",
    cursor: "pointer",
  },
  ghostBtn: {
    padding: "7px 10px",
    borderRadius: 8,
    border: "none",
    background: "transparent",
    color: "#64748b",
    fontSize: 13,
    cursor: "pointer",
  },
  linkBtn: {
    background: "none",
    border: "none",
    color: "#2563eb",
    fontSize: 13,
    cursor: "pointer",
    textDecoration: "underline",
  },
  errBox: {
    padding: "10px 12px",
    borderRadius: 8,
    background: "#fef2f2",
    color: "#b91c1c",
    fontSize: 13,
    marginBottom: 12,
  },
  okBox: {
    padding: "10px 12px",
    borderRadius: 8,
    background: "#f0fdf4",
    color: "#15803d",
    fontSize: 13,
    marginBottom: 12,
  },
};
