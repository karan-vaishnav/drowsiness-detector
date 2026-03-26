"""
Employee Drowsiness Detection System
Uses OpenCV + MediaPipe to detect eye closure and trigger alerts via WebSocket
"""

import cv2
import mediapipe as mp
import numpy as np
import asyncio
import websockets
import json
import time
import threading
import winsound  # Windows; use 'playsound' or 'beep' on Linux/Mac
import platform
import sys
from scipy.spatial import distance as dist

# ──────────────────────────────────────────────
# CONFIG
# ──────────────────────────────────────────────
EAR_THRESHOLD      = 0.22   # Below this = eye closed
CLOSED_FRAMES_LIMIT = 30    # Frames before alert fires (~1 sec at 30fps)
WS_HOST            = "127.0.0.1"
WS_PORT            = 8765

# ──────────────────────────────────────────────
# MEDIAPIPE SETUP
# ──────────────────────────────────────────────
mp_face_mesh = mp.solutions.face_mesh
face_mesh    = mp_face_mesh.FaceMesh(
    max_num_faces=5,
    refine_landmarks=True,
    min_detection_confidence=0.5,
    min_tracking_confidence=0.5
)

# MediaPipe eye landmark indices
LEFT_EYE  = [362, 385, 387, 263, 373, 380]
RIGHT_EYE = [33,  160, 158, 133, 153, 144]

def eye_aspect_ratio(landmarks, eye_indices, w, h):
    pts = np.array([[landmarks[i].x * w, landmarks[i].y * h] for i in eye_indices])
    # Vertical distances
    A = dist.euclidean(pts[1], pts[5])
    B = dist.euclidean(pts[2], pts[4])
    # Horizontal distance
    C = dist.euclidean(pts[0], pts[3])
    ear = (A + B) / (2.0 * C)
    return ear

def sound_alert():
    """Cross-platform buzzer"""
    os_name = platform.system()
    for _ in range(3):
        if os_name == "Windows":
            winsound.Beep(1000, 500)
        else:
            # Linux/Mac: use system beep
            print('\a', end='', flush=True)
            time.sleep(0.5)

# ──────────────────────────────────────────────
# GLOBAL STATE (shared between threads)
# ──────────────────────────────────────────────
state = {
    "status":       "AWAKE",
    "ear":          1.0,
    "closed_frames": 0,
    "alert_count":  0,
    "fps":          0,
    "timestamp":    0,
    "employees":    []   # future: per-employee tracking
}
clients = set()
state_lock = threading.Lock()

# ──────────────────────────────────────────────
# WEBSOCKET SERVER
# ──────────────────────────────────────────────
async def ws_handler(websocket, path=None):
    clients.add(websocket)
    print(f"[WS] Client connected. Total: {len(clients)}")
    try:
        async for _ in websocket:
            pass  # keep connection alive
    finally:
        clients.discard(websocket)
        print(f"[WS] Client disconnected. Total: {len(clients)}")

async def broadcast_loop():
    while True:
        if clients:
            with state_lock:
                payload = json.dumps(state)
            dead = set()
            for ws in clients:
                try:
                    await ws.send(payload)
                except:
                    dead.add(ws)
            clients.difference_update(dead)
        await asyncio.sleep(0.1)  # 10 Hz broadcast

def run_ws_server():
    async def ws_main():
        async with websockets.serve(ws_handler, WS_HOST, WS_PORT):
            print(f"[WS] Server started at ws://{WS_HOST}:{WS_PORT}")
            await broadcast_loop()

    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    loop.run_until_complete(ws_main())

# ──────────────────────────────────────────────
# MAIN DETECTION LOOP
# ──────────────────────────────────────────────
def run_detection():
    cap = cv2.VideoCapture(0)
    if not cap.isOpened():
        print("[ERROR] Could not open webcam!")
        sys.exit(1)

    closed_frames = 0
    alert_count   = 0
    prev_time     = time.time()
    frame_count   = 0

    print("[INFO] Detection running. Press 'q' to quit.")

    while True:
        ret, frame = cap.read()
        if not ret:
            break

        frame_count += 1
        h, w = frame.shape[:2]
        rgb   = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        results = face_mesh.process(rgb)

        status = "NO FACE"
        avg_ear = 1.0
        alert   = False

        if results.multi_face_landmarks:
            ears = []
            for face_lm in results.multi_face_landmarks:
                lm = face_lm.landmark
                left_ear  = eye_aspect_ratio(lm, LEFT_EYE,  w, h)
                right_ear = eye_aspect_ratio(lm, RIGHT_EYE, w, h)
                ear = (left_ear + right_ear) / 2.0
                ears.append(ear)

                # Draw eye contours
                for idx in LEFT_EYE + RIGHT_EYE:
                    x, y = int(lm[idx].x * w), int(lm[idx].y * h)
                    cv2.circle(frame, (x, y), 2, (0, 255, 0), -1)

            avg_ear = float(np.mean(ears))

            if avg_ear < EAR_THRESHOLD:
                closed_frames += 1
            else:
                closed_frames = 0

            if closed_frames >= CLOSED_FRAMES_LIMIT:
                status = "DROWSY"
                alert  = True
                alert_count += 1
                threading.Thread(target=sound_alert, daemon=True).start()
                cv2.putText(frame, "!!! DROWSY ALERT !!!", (30, 60),
                            cv2.FONT_HERSHEY_SIMPLEX, 1.4, (0, 0, 255), 3)
            else:
                status = "AWAKE"

        # FPS
        now = time.time()
        fps = frame_count / (now - prev_time + 1e-9)

        # Update shared state
        with state_lock:
            state.update({
                "status":        status,
                "ear":           round(avg_ear, 4),
                "closed_frames": closed_frames,
                "alert_count":   alert_count,
                "fps":           round(fps, 1),
                "timestamp":     round(now * 1000),
                "alert":         alert
            })

        # HUD overlay
        color = (0, 0, 255) if status == "DROWSY" else \
                (0, 255, 0) if status == "AWAKE"  else (0, 165, 255)
        cv2.putText(frame, f"Status : {status}", (10, 30),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.8, color, 2)
        cv2.putText(frame, f"EAR    : {avg_ear:.3f}", (10, 60),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2)
        cv2.putText(frame, f"Alerts : {alert_count}", (10, 90),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2)
        cv2.putText(frame, f"FPS    : {fps:.1f}", (10, 120),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.6, (180, 180, 180), 1)

        # EAR bar
        bar_val = int(min(avg_ear / 0.4, 1.0) * 200)
        cv2.rectangle(frame, (w-30, 50), (w-10, 250), (50,50,50), -1)
        bar_color = (0,255,0) if avg_ear > EAR_THRESHOLD else (0,0,255)
        cv2.rectangle(frame, (w-30, 250-bar_val), (w-10, 250), bar_color, -1)
        cv2.putText(frame, "EAR", (w-38, 270),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.45, (200,200,200), 1)

        cv2.imshow("Employee Drowsiness Detector", frame)
        if cv2.waitKey(1) & 0xFF == ord('q'):
            break

    cap.release()
    cv2.destroyAllWindows()

# ──────────────────────────────────────────────
# ENTRY POINT
# ──────────────────────────────────────────────
if __name__ == "__main__":
    # Start WebSocket server in background thread
    ws_thread = threading.Thread(target=run_ws_server, daemon=True)
    ws_thread.start()

    # Run detection on main thread (OpenCV needs main thread on many OS)
    time.sleep(0.5)  # let WS server spin up
    run_detection()
