# IoT- and AI-Enabled Multi-Tier Industrial Gas Leak Detection and Automated Community Emergency Alert System

An end-to-end industrial safety monitoring solution combining **Internet of Things (IoT)** hardware telemetry, **Random Forest Machine Learning (AI)** risk classification, a **Flask REST & MQTT backend**, and an interactive real-time **Web Dashboard** with automated **SMS & Email Emergency Dispatch**.

---

## 🛠️ Technologies Used Across the System

```
┌────────────────────────────────────────────────────────────────────────┐
│                        SYSTEM ARCHITECTURE                             │
│                                                                        │
│   [ESP32 Microcontroller]                                              │
│   ├── MQ-2 (Combustible Gas)                                           │
│   ├── MQ-135 (Air Quality / Toxic Gas)                                 │
│   ├── DHT11 (Temperature & Humidity)                                   │
│   ├── Flame Sensor (Infrared Fire Detection)                           │
│   ├── Piezo Buzzer & Tri-Color Status LEDs                             │
│   └───────────────┬────────────────────────────────────┘               │
│                   │ Wi-Fi (HTTP POST / MQTT Protocol)                  │
│                   ▼                                                    │
│   [Flask Backend & Machine Learning Engine]                            │
│   ├── Python 3.x + Flask + CORS                                        │
│   ├── Paho-MQTT Subscriber & Threaded Telemetry Ring Buffer            │
│   ├── Scikit-Learn Random Forest Classifier (model.pkl)                │
│   ├── Expert Hybrid Safety Rule Engine                                 │
│   └── Alert Service (SMTP Email + Fast2SMS / Carrier SMS Gateway)       │
│                   │                                                    │
│                   ▼ HTTP REST API (Polling & Controls)                 │
│   [Real-Time Industrial Web Dashboard]                                 │
│   ├── HTML5 + CSS3 Custom Design System                                │
│   ├── Vanilla JavaScript (ES6+ Asynchronous Telemetry Engine)          │
│   ├── Chart.js (Real-time Line, Area, and Multi-Sensor Radar Charts)   │
│   └── SVG Arc Gauges & HTML5 Canvas Sparklines                         │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 1. 🔌 Hardware & Embedded IoT Layer

| Component / Technology | Specification & Pinout | Purpose |
| :--- | :--- | :--- |
| **ESP32 Dev Module** | Tensilica Xtensa 32-bit LX6, 2.4 GHz Wi-Fi | Edge microcontroller collecting sensor data, local risk assessment, and network transmission |
| **MQ-2 Gas Sensor** | Analog Output $\rightarrow$ `GPIO34` (ADC) | Detects combustible gas leaks (LPG, Propane, Methane, Smoke, Alcohol, Hydrogen) |
| **MQ-135 Sensor** | Analog Output $\rightarrow$ `GPIO35` (ADC) | Monitors toxic gases and air quality (Ammonia, Benzene, CO2, Smoke, NOx) |
| **DHT11 Sensor** | Single-bus Digital $\rightarrow$ `GPIO4` | Measures ambient temperature ($^\circ\text{C}$) and relative humidity ($\%\,\text{RH}$) |
| **Flame Sensor** | Digital Output $\rightarrow$ `GPIO2` (Active Low) | Infrared optical flame/fire detection |
| **Piezo Buzzer** | Digital $\rightarrow$ `GPIO5` | High-decibel local audible alarm on emergency conditions |
| **Tri-Color LEDs** | Green (`GPIO25`), Yellow (`GPIO26`), Red (`GPIO27`) | Visual hardware state indicators (Normal, Warning, Critical) |
| **Firmware Language** | **C / C++ (Arduino Framework)** | Embedded firmware running continuous sensor acquisition loops |
| **Firmware Libraries** | `<WiFi.h>`, `<HTTPClient.h>`, `<DHT.h>` | Hardware driver abstraction, Wi-Fi connectivity, and HTTP client requests |

---

## 2. 📡 Networking & Communication Protocols

- **Wi-Fi (IEEE 802.11 b/g/n, 2.4 GHz)**: Connects ESP32 to the local hotspot or industrial access point.
- **HTTP / REST API**:
  - `POST /sensor-data`: ESP32 transmits JSON sensor payloads to the Flask backend every 2 seconds.
  - `GET /sensor-data`: Dashboard polls live telemetry and AI risk levels.
  - `GET /sensor-data?history=true`: Dashboard synchronizes rolling telemetry buffers on startup.
- **MQTT (Message Queuing Telemetry Transport)**:
  - Lightweight, pub-sub protocol supported for low-latency industrial communication.
  - Topics: `gasleak/sensor-data` (telemetry payload), `gasleak/status` (LWT heartbeat).
- **JSON (JavaScript Object Notation)**: Universal data serialization format across ESP32, Flask, and Web Dashboard.

---

## 3. 🧠 Artificial Intelligence & Machine Learning Layer

- **Language & Environment**: Python 3.10+ in a dedicated virtual environment (`.venv`).
- **Algorithm**: **Random Forest Classifier** (`sklearn.ensemble.RandomForestClassifier`)
  - Supervised ensemble of decision trees utilizing bootstrap aggregating (bagging) and randomized feature selection to prevent overfitting.
- **Feature Vector**:
  $$\vec{X} = [\text{MQ2},\; \text{MQ135},\; \text{Temperature},\; \text{Humidity},\; \text{Flame}]$$
- **Target Classes**:
  - `0`: **NORMAL** (baseline environmental conditions)
  - `1`: **WARNING** (elevated gas / abnormal temperature or humidity)
  - `2`: **CRITICAL** (confirmed hazardous leak or threshold breach)
- **Key AI/Data Libraries**:
  - **`scikit-learn`**: Model training, parameter optimization, prediction, and probability estimation (`predict_proba`).
  - **`pandas`**: Dataset processing and CSV data manipulation (`data/sensor_data.csv`).
  - **`numpy`**: High-performance vectorized numerical operations.
  - **`pickle`**: Model persistence and binary serialization (`ml/model.pkl`).
- **Deterministic Hybrid Safety Guard**:
  - Backed by an expert rule engine in `backend/model.py` to guarantee deterministic alerting even in edge cases or if model weights encounter unknown sensor noise.

---

## 4. 🖥️ Backend Server Layer

- **Framework**: **Flask** (Python micro-web framework).
- **CORS Support**: `flask-cors` for cross-origin request handling from distributed clients.
- **MQTT Client**: `paho-mqtt` (`v2.0+`) running in a background daemon thread for MQTT message ingestion.
- **In-Memory Ring Buffer**: Python `collections.deque` with thread-safe locks (`threading.Lock`) for rolling telemetry history without database latency.
- **Alert Dispatch Services**:
  - **SMTP Email Alerting**: Python `smtplib` and `email.mime` over TLS for automated emergency notifications with timestamp, severity, and sensor metrics.
  - **SMS Dispatch**:
    - **Email-to-SMS Carrier Gateway**: SMS delivery uses the configured carrier gateway through the SMTP sender.
    - Alert credentials and recipients are read from environment variables; no real contact details are stored in the repository.

---

## 5. 💻 Frontend Web Dashboard (UI/UX)

- **Structure**: Semantic **HTML5** with tabbed navigation:
  1. *Dashboard Overview* (Sensor Cards, AI Classification, Live Stream Chart)
  2. *Sensor Gauges* (Precision SVG Arc Meters & Multi-Sensor Radar)
  3. *AI Risk Analysis* (Feature Importance, Confidence Meter, Recommendations)
  4. *Live Monitoring* (Raw Telemetry Streams & Packet Statistics)
  5. *Dual-Sensor Gas Analytics* (MQ2 & MQ135 Comparative Analysis)
  6. *Emergency Services* (Dispatch Log & Contact Management)
  7. *Alert History* (Time-stamped audit table)
  8. *Settings* (API Endpoint & Interval configuration)
- **Styling**: Vanilla **CSS3**:
  - CSS Custom Properties (Variables for theme colors, alert states, and typography).
  - Responsive Grid & Flexbox layouts.
  - Glassmorphic card styling, pulse indicators, and status badges.
- **Typography & Icons**:
  - **Google Fonts**: `Inter` (UI typography) and `JetBrains Mono` (numerical telemetry readouts).
  - **Font Awesome 6**: Vector icons for sensors, hazard types, and actions.
- **Visualizations**:
  - **Chart.js 4.x (`chart.umd.min.js`)**:
    - Multi-axis real-time line charts for gas sensors, temperature, and humidity.
    - Multi-sensor normalized Radar Chart.
    - Full-width dual-gas comparative area chart.
  - **HTML5 Canvas**: Inline animated sparkline trend graphs on each sensor card.
  - **Custom Dynamic SVG Arc Gauges**: Mathematical dash-offset circular gauges for live ADC and environmental readings.
- **Cloud Database Stub**: `firebase/firebase-config.js` prepared for optional Firebase Realtime Database cloud mirroring.

---

## 📂 Project Directory Structure

```plaintext
project folder/
│
├── backend/
│   ├── app.py                  # Flask server, REST API, MQTT subscriber & alert dispatcher
│   ├── model.py                # ML Model loader and expert hybrid safety rule engine
│   └── requirements.txt        # Python dependency specifications
│
├── data/
│   └── sensor_data.csv         # Calibrated sensor readings dataset for ML training
│
├── esp32/
│   └── gas_leak_detection.ino  # ESP32 C++ firmware (sensors, Wi-Fi, LEDs, buzzer)
│
├── firebase/
│   └── firebase-config.js      # Firebase Realtime Database configuration stub
│
├── frontend/
│   ├── index.html              # Multi-tab responsive Web Dashboard structure
│   ├── script.js               # Frontend telemetry polling, AI evaluation, and Chart.js UI engine
│   └── style.css               # Comprehensive industrial design system and styles
│
├── ml/
│   ├── model.pkl               # Trained scikit-learn Random Forest model binary
│   └── train_model.py          # Synthetic dataset generator & model training pipeline
│
└── README.md                   # Project documentation and technology overview
```

---

## 🚀 Quick Start Guide

### 1. Configure and run the Backend Server:

The backend reads `SENDER_EMAIL`, `SENDER_PASSWORD`, `ALERT_EMAILS`, and `ALERT_PHONES` from its process environment. See [.env.example](./.env.example) for the variable names. Set real values locally; do not commit them. For PowerShell, set the variables in the same terminal before starting the server:

```powershell
$env:SENDER_EMAIL = "your-account@example.com"
$env:SENDER_PASSWORD = "your-new-app-password"
$env:ALERT_EMAILS = "recipient1@example.com,recipient2@example.com"
$env:ALERT_PHONES = "PHONE_1,PHONE_2"
```

If alert recipients or sender credentials are missing, alert dispatch is skipped and the manual test endpoint reports that configuration is required.

```cmd
cd "project folder"
.\.venv\Scripts\python.exe backend/app.py
```

### 2. Access the Dashboard:
- **Local Browser:** [http://localhost:5001](http://localhost:5001)
- **Local Network (ESP32 / Mobile):** `http://<YOUR_LOCAL_IP>:5001`

### 3. Flash the ESP32:
1. Open `esp32/gas_leak_detection.ino` in the **Arduino IDE**.
2. Set your 2.4 GHz Wi-Fi credentials (`ssid` and `password`) locally.
3. Set `api_url` to `http://<YOUR_LAPTOP_IP>:5001/sensor-data` locally.
4. Upload to the ESP32 board.
