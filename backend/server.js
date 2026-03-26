/**
 * Node.js Bridge Server
 * - Connects to Python WS detector
 * - Exposes REST API for React frontend
 * - Forwards real-time data via Socket.IO
 */

const express    = require("express");
const http       = require("http");
const { Server } = require("socket.io");
const WebSocket  = require("ws");
const cors       = require("cors");

const app    = express();
const server = http.createServer(app);
const io     = new Server(server, { cors: { origin: "*" } });

app.use(cors());
app.use(express.json());

// ── In-memory log store ──────────────────────
const alertLog = [];   // max 200 entries
let latestState = {};

// ── Connect to Python WebSocket ──────────────
const PYTHON_WS = "ws://127.0.0.1:8765";

function connectToPython() {
  const pyWs = new WebSocket(PYTHON_WS);

  pyWs.on("open", () => {
    console.log("[Node] Connected to Python detector ✓");
  });

  pyWs.on("message", (raw) => {
    try {
      const data = JSON.parse(raw);
      latestState = data;

      // Log alerts
      if (data.alert) {
        const entry = {
          id:        Date.now(),
          timestamp: new Date().toISOString(),
          status:    data.status,
          ear:       data.ear,
        };
        alertLog.unshift(entry);
        if (alertLog.length > 200) alertLog.pop();
      }

      // Broadcast to all React clients
      io.emit("detection_data", data);
      if (data.alert) io.emit("alert_event", { timestamp: new Date().toISOString(), ear: data.ear });

    } catch (e) {
      console.error("[Node] Parse error:", e.message);
    }
  });

  pyWs.on("close", () => {
    console.log("[Node] Python WS closed. Reconnecting in 3s…");
    setTimeout(connectToPython, 3000);
  });

  pyWs.on("error", (err) => {
    console.error("[Node] WS error:", err.message);
  });
}

connectToPython();

// ── REST API ─────────────────────────────────
app.get("/api/status", (_req, res) => {
  res.json(latestState);
});

app.get("/api/logs", (_req, res) => {
  res.json({ logs: alertLog, total: alertLog.length });
});

app.delete("/api/logs", (_req, res) => {
  alertLog.length = 0;
  res.json({ message: "Logs cleared" });
});

// ── Socket.IO ────────────────────────────────
io.on("connection", (socket) => {
  console.log("[Socket.IO] Client connected:", socket.id);
  socket.emit("detection_data", latestState); // send current state immediately
  socket.on("disconnect", () => {
    console.log("[Socket.IO] Client disconnected:", socket.id);
  });
});

// ── Start ─────────────────────────────────────
const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`[Node] Server running on http://localhost:${PORT}`);
});
