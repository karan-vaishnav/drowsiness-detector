# Drowsiness Detector

Real-time drowsiness detection using Python (OpenCV + MediaPipe), a Node.js bridge, and a React dashboard.

## Project Structure

```text
drowsiness-detector/
├── python-detector/
│   ├── detector.py
│   ├── requirements.txt
│   └── venv/                     # created locally
├── backend/
│   └── server.js
├── frontend/
│   ├── package.json
│   ├── vite.config.js
│   ├── index.html
│   └── src/
│       ├── App.jsx
│       ├── main.jsx
│       └── index.css
├── package.json                  # backend dependencies/scripts
└── README.md
```

## Architecture

```text
Webcam
  -> Python detector (EAR + alerts)
  -> WebSocket server (127.0.0.1:8765)
  -> Node bridge (REST + Socket.IO on 5000)
  -> React dashboard (Vite on 5173)
```

## Prerequisites

- Node.js 16+ (tested with Node 22)
- npm
- Python 3.8+ (tested with Python 3.12)
- Webcam access enabled

## One-time Setup

### 1) Python environment

```powershell
cd d:\my-course\drowsiness-detector\python-detector
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

### 2) Backend dependencies

```powershell
cd d:\my-course\drowsiness-detector
npm install
```

### 3) Frontend dependencies

```powershell
cd d:\my-course\drowsiness-detector\frontend
npm install
```

## Run the App (3 terminals)

Start in this order: **Python -> Node -> Frontend**

### Terminal 1 (Python detector)

```powershell
cd d:\my-course\drowsiness-detector\python-detector
.\venv\Scripts\Activate.ps1
python detector.py
```

Expected:
- Webcam window opens
- Log contains: `[WS] Server started at ws://127.0.0.1:8765`

### Terminal 2 (Node bridge)

```powershell
cd d:\my-course\drowsiness-detector
node backend\server.js
```

Expected:
- `[Node] Server running on http://localhost:5000`
- Then: `[Node] Connected to Python detector` once Python is running

### Terminal 3 (React dashboard)

```powershell
cd d:\my-course\drowsiness-detector\frontend
npm run dev
```

Open: `http://localhost:5173`

## API (Backend)

- `GET /api/status` -> latest detector state
- `GET /api/logs` -> alert logs
- `DELETE /api/logs` -> clear logs

Socket.IO events:
- `detection_data`
- `alert_event`

## Config Notes

From `python-detector/detector.py`:
- `EAR_THRESHOLD = 0.22`
- `CLOSED_FRAMES_LIMIT = 30`
- `WS_HOST = "127.0.0.1"`
- `WS_PORT = 8765`

From `backend/server.js`:
- Python source URL: `ws://127.0.0.1:8765`
- Node API port: `5000`

## Troubleshooting

- `connect ECONNREFUSED 127.0.0.1:8765` in Node
  - Python detector is not running or WS thread failed.
  - Start/restart Terminal 1 first.

- `EADDRINUSE :::5000` in Node
  - Port 5000 already in use.
  - Stop previous Node process, then run `node backend\server.js` again.

- `AttributeError: module 'mediapipe' has no attribute 'solutions'`
  - Ensure you installed from this project's `requirements.txt`.
  - This project pins compatible versions for Python 3.12.

- Webcam not opening
  - In `detector.py`, try `cv2.VideoCapture(1)` or `cv2.VideoCapture(2)`.

- PowerShell blocks venv activation
  - Run once as admin/user:
  - `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`
