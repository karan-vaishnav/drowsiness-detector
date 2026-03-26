import { useState, useEffect, useRef, useCallback } from "react";
import { io } from "socket.io-client";

// ── Socket connection ──────────────────────────────────────────────────────
const socket = io("http://localhost:5000");

// ── Helpers ────────────────────────────────────────────────────────────────
const EAR_THRESHOLD = 0.22;
const MAX_HISTORY   = 60; // points in EAR graph

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

function EARSparkline({ history }) {
  const W = 280, H = 80, PAD = 8;
  const pts = history.map((v, i) => {
    const x = PAD + (i / (MAX_HISTORY - 1)) * (W - PAD * 2);
    const y = H - PAD - clamp(v / 0.45, 0, 1) * (H - PAD * 2);
    return `${x},${y}`;
  }).join(" ");

  const threshY = H - PAD - (EAR_THRESHOLD / 0.45) * (H - PAD * 2);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: "block" }}>
      <rect width={W} height={H} rx={6} fill="#0d0d14" />
      {/* threshold line */}
      <line x1={PAD} y1={threshY} x2={W - PAD} y2={threshY}
        stroke="#ff4d4d" strokeWidth={1} strokeDasharray="4 3" opacity={0.6} />
      {/* EAR line */}
      {history.length > 1 && (
        <polyline points={pts} fill="none" stroke="#00e5ff" strokeWidth={1.8}
          strokeLinejoin="round" strokeLinecap="round" />
      )}
      {/* labels */}
      <text x={W - PAD + 2} y={threshY + 4} fill="#ff4d4d"
        fontSize={8} fontFamily="monospace">thr</text>
    </svg>
  );
}

function Gauge({ ear }) {
  const pct    = clamp(ear / 0.45, 0, 1);
  const r      = 54, cx = 70, cy = 70;
  const arc    = Math.PI * 1.4;
  const startA = Math.PI + (Math.PI - arc) / 2;
  const endA   = startA + arc * pct;
  const toXY   = (a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const [sx, sy] = toXY(startA);
  const [ex, ey] = toXY(endA);
  const large  = arc * pct > Math.PI ? 1 : 0;
  const color  = ear < EAR_THRESHOLD ? "#ff3333" : ear < 0.28 ? "#ffaa00" : "#00e5ff";

  return (
    <svg viewBox="0 0 140 100" width={140} height={100}>
      {/* bg track */}
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="#1e1e2e" strokeWidth={12} />
      {/* arc */}
      <path
        d={`M ${sx} ${sy} A ${r} ${r} 0 ${large} 1 ${ex} ${ey}`}
        fill="none" stroke={color} strokeWidth={10} strokeLinecap="round"
        style={{ transition: "stroke 0.3s" }}
      />
      <text x={cx} y={cy - 4} textAnchor="middle" fill={color}
        fontSize={18} fontFamily="'Courier New', monospace" fontWeight="bold">
        {ear.toFixed(3)}
      </text>
      <text x={cx} y={cy + 14} textAnchor="middle" fill="#888"
        fontSize={9} fontFamily="monospace">EAR</text>
    </svg>
  );
}

function StatusBadge({ status }) {
  const cfg = {
    AWAKE:   { bg: "#0a2e1a", border: "#00ff88", text: "#00ff88", dot: "#00ff88", label: "● AWAKE" },
    DROWSY:  { bg: "#2e0a0a", border: "#ff3333", text: "#ff3333", dot: "#ff3333", label: "⚠ DROWSY" },
    "NO FACE": { bg: "#1a1a2e", border: "#888",   text: "#aaa",   dot: "#888",   label: "○ NO FACE" },
  };
  const c = cfg[status] || cfg["NO FACE"];
  return (
    <div style={{
      background: c.bg, border: `1.5px solid ${c.border}`,
      borderRadius: 8, padding: "10px 22px", textAlign: "center",
      color: c.text, fontFamily: "'Courier New', monospace",
      fontSize: 22, fontWeight: "bold", letterSpacing: 2,
      boxShadow: `0 0 18px ${c.border}44`,
      transition: "all 0.3s"
    }}>
      {c.label}
    </div>
  );
}

// ── Main App ────────────────────────────────────────────────────────────────
export default function App() {
  const [data,    setData]    = useState({ status: "NO FACE", ear: 0, fps: 0, alert_count: 0, closed_frames: 0 });
  const [logs,    setLogs]    = useState([]);
  const [earHist, setEarHist] = useState(Array(MAX_HISTORY).fill(0.35));
  const [alerts,  setAlerts]  = useState([]);   // toast alerts
  const [connected, setConn]  = useState(false);
  const audioCtx  = useRef(null);

  const beep = useCallback(() => {
    try {
      if (!audioCtx.current) audioCtx.current = new AudioContext();
      const ctx = audioCtx.current;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.type = "square"; osc.frequency.setValueAtTime(880, ctx.currentTime);
      gain.gain.setValueAtTime(0.3, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
      osc.start(); osc.stop(ctx.currentTime + 0.5);
    } catch (_) {}
  }, []);

  useEffect(() => {
    socket.on("connect",    () => setConn(true));
    socket.on("disconnect", () => setConn(false));

    socket.on("detection_data", (d) => {
      setData(d);
      setEarHist(h => {
        const next = [...h.slice(1), d.ear ?? 0];
        return next;
      });
    });

    socket.on("alert_event", (ev) => {
      beep();
      const id = Date.now();
      setAlerts(a => [{ id, time: new Date().toLocaleTimeString(), ...ev }, ...a.slice(0, 4)]);
      setLogs(l => [{
        id, timestamp: ev.timestamp,
        status: "DROWSY", ear: ev.ear
      }, ...l.slice(0, 199)]);
      setTimeout(() => setAlerts(a => a.filter(x => x.id !== id)), 4000);
    });

    // Fetch existing logs
    fetch("http://localhost:5000/api/logs")
      .then(r => r.json())
      .then(d => setLogs(d.logs || []))
      .catch(() => {});

    return () => { socket.off("detection_data"); socket.off("alert_event"); };
  }, [beep]);

  const clearLogs = () => {
    fetch("http://localhost:5000/api/logs", { method: "DELETE" })
      .then(() => setLogs([]));
  };

  // ── Styles ─────────────────────────────────────────────────────────────
  const s = {
    root: {
      minHeight: "100vh", background: "#07070f",
      color: "#e0e0f0", fontFamily: "'Courier New', monospace",
      padding: "0 0 40px",
    },
    header: {
      background: "#0d0d1a", borderBottom: "1px solid #1e1e3a",
      padding: "14px 32px", display: "flex",
      alignItems: "center", justifyContent: "space-between",
    },
    title: { fontSize: 18, fontWeight: "bold", color: "#00e5ff", letterSpacing: 3 },
    pill:  {
      fontSize: 11, padding: "3px 10px", borderRadius: 12,
      background: connected ? "#0a2e1a" : "#1e0a0a",
      color: connected ? "#00ff88" : "#ff3333",
      border: `1px solid ${connected ? "#00ff88" : "#ff3333"}`,
    },
    grid: {
      display: "grid", gridTemplateColumns: "1fr 1fr 1fr",
      gap: 20, padding: "24px 32px 0",
      maxWidth: 1100, margin: "0 auto",
    },
    card: {
      background: "#0d0d1a", border: "1px solid #1e1e3a",
      borderRadius: 12, padding: "18px 20px",
    },
    cardTitle: { fontSize: 10, letterSpacing: 3, color: "#555", marginBottom: 12, textTransform: "uppercase" },
    stat: { fontSize: 32, fontWeight: "bold", color: "#00e5ff" },
    sub:  { fontSize: 11, color: "#555", marginTop: 4 },
    logRow: {
      display: "flex", justifyContent: "space-between",
      padding: "7px 0", borderBottom: "1px solid #13131f",
      fontSize: 11,
    },
    toast: {
      position: "fixed", top: 20, right: 20, zIndex: 9999,
      display: "flex", flexDirection: "column", gap: 8,
    },
    toastItem: {
      background: "#2e0505", border: "1.5px solid #ff3333",
      borderRadius: 8, padding: "10px 18px",
      color: "#ff6666", fontSize: 13, fontFamily: "monospace",
      boxShadow: "0 0 24px #ff333355",
      animation: "fadeIn 0.3s ease",
    },
  };

  return (
    <div style={s.root}>
      {/* Toast alerts */}
      <div style={s.toast}>
        {alerts.map(a => (
          <div key={a.id} style={s.toastItem}>
            ⚠ DROWSY DETECTED — {a.time}
          </div>
        ))}
      </div>

      {/* Header */}
      <div style={s.header}>
        <span style={s.title}>👁 EMPLOYEE DROWSINESS MONITOR</span>
        <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
          <span style={{ fontSize: 11, color: "#555" }}>FPS: <b style={{ color: "#aaa" }}>{data.fps || 0}</b></span>
          <span style={s.pill}>{connected ? "● LIVE" : "○ OFFLINE"}</span>
        </div>
      </div>

      {/* Main grid */}
      <div style={s.grid}>

        {/* Status */}
        <div style={{ ...s.card, gridColumn: "1 / 2" }}>
          <div style={s.cardTitle}>Current Status</div>
          <StatusBadge status={data.status || "NO FACE"} />
          <div style={{ marginTop: 16, display: "flex", justifyContent: "center" }}>
            <Gauge ear={data.ear || 0} />
          </div>
          <div style={{ marginTop: 8, textAlign: "center" }}>
            <span style={{ fontSize: 11, color: "#555" }}>
              Closed frames: <b style={{ color: "#aaa" }}>{data.closed_frames || 0}</b> / 30
            </span>
          </div>
          <div style={{ marginTop: 6 }}>
            <div style={{ height: 4, borderRadius: 2, background: "#1e1e2e" }}>
              <div style={{
                height: "100%", borderRadius: 2,
                width: `${clamp((data.closed_frames || 0) / 30 * 100, 0, 100)}%`,
                background: (data.closed_frames || 0) >= 30 ? "#ff3333" : "#00e5ff",
                transition: "width 0.15s, background 0.3s"
              }} />
            </div>
          </div>
        </div>

        {/* EAR graph */}
        <div style={{ ...s.card, gridColumn: "2 / 3" }}>
          <div style={s.cardTitle}>Eye Aspect Ratio — Live (60s)</div>
          <EARSparkline history={earHist} />
          <div style={{ marginTop: 10, display: "flex", gap: 16 }}>
            <div>
              <div style={s.stat}>{(data.ear || 0).toFixed(3)}</div>
              <div style={s.sub}>Current EAR</div>
            </div>
            <div>
              <div style={{ ...s.stat, color: "#ff3333" }}>{data.alert_count || 0}</div>
              <div style={s.sub}>Total Alerts</div>
            </div>
          </div>
          <div style={{ marginTop: 12, fontSize: 10, color: "#555" }}>
            — Red dashed line: threshold ({EAR_THRESHOLD})
          </div>
        </div>

        {/* Alert log */}
        <div style={{ ...s.card, gridColumn: "3 / 4", maxHeight: 320, overflow: "hidden" }}>
          <div style={{ ...s.cardTitle, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span>Alert Log ({logs.length})</span>
            <button onClick={clearLogs} style={{
              background: "none", border: "1px solid #333", color: "#666",
              borderRadius: 4, padding: "2px 8px", cursor: "pointer", fontSize: 9
            }}>CLEAR</button>
          </div>
          <div style={{ overflowY: "auto", maxHeight: 240 }}>
            {logs.length === 0 ? (
              <div style={{ color: "#444", fontSize: 11, textAlign: "center", marginTop: 40 }}>
                No alerts yet — all clear!
              </div>
            ) : logs.map(l => (
              <div key={l.id} style={s.logRow}>
                <span style={{ color: "#ff4d4d" }}>⚠ {l.status}</span>
                <span style={{ color: "#888" }}>EAR: {(l.ear || 0).toFixed(3)}</span>
                <span style={{ color: "#555" }}>
                  {new Date(l.timestamp).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Stats row */}
        <div style={{ ...s.card, gridColumn: "1 / 4", display: "flex", gap: 40 }}>
          {[
            { label: "Detection Status",  val: data.status || "—",   color: data.status === "DROWSY" ? "#ff3333" : "#00ff88" },
            { label: "Eye Aspect Ratio",  val: (data.ear || 0).toFixed(4), color: "#00e5ff" },
            { label: "Drowsy Alerts",     val: data.alert_count || 0, color: "#ff6600" },
            { label: "Closed Frames",     val: `${data.closed_frames || 0} / 30`, color: "#aaa" },
            { label: "Camera FPS",        val: data.fps || 0,         color: "#888" },
          ].map(({ label, val, color }) => (
            <div key={label}>
              <div style={{ fontSize: 9, color: "#555", letterSpacing: 2, textTransform: "uppercase", marginBottom: 4 }}>
                {label}
              </div>
              <div style={{ fontSize: 20, fontWeight: "bold", color }}>{val}</div>
            </div>
          ))}
        </div>

      </div>

      <style>{`
        @keyframes fadeIn { from { opacity: 0; transform: translateX(20px); } to { opacity: 1; } }
        ::-webkit-scrollbar { width: 4px; }
        ::-webkit-scrollbar-track { background: #0d0d1a; }
        ::-webkit-scrollbar-thumb { background: #1e1e3a; border-radius: 2px; }
        * { box-sizing: border-box; margin: 0; padding: 0; }
      `}</style>
    </div>
  );
}
