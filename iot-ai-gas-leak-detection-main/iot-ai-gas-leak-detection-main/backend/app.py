"""
==========================================================================
IOT- AND AI-ENABLED MULTI-TIER INDUSTRIAL GAS LEAK DETECTION AND AUTOMATED COMMUNITY EMERGENCY ALERT SYSTEM
Flask Backend Server — v2.4 (MQTT + HTTP Dual Protocol)
==========================================================================
MQTT is now the PRIMARY ingest path (ESP32 firmware v2.4+).
HTTP POST /sensor-data is retained as a LEGACY fallback.

MQTT Ingest (primary):
  Broker     : localhost:1883  (run Mosquitto on the same machine)
  Subscribe  : gasleak/sensor-data
  LWT        : gasleak/status  →  "online" / "offline"

HTTP REST (secondary / dashboard):
  POST /sensor-data : Legacy HTTP telemetry (ESP32 v2.3 and older)
  GET  /sensor-data : Latest sensor snapshot for Web Dashboard
  GET  /api/history : Rolling history for live charts
  GET  /api/status  : System + MQTT + ESP32 health check
  POST /send-alert  : Manual Email & SMS alert trigger
  GET  /            : Serves the Web Dashboard (index.html)
==========================================================================
"""

import os
import sys

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
        sys.stderr.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

import json
import time
import smtplib
import threading
from collections import deque
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS
import paho.mqtt.client as mqtt_lib
from model import RiskClassifier

# ================================================================
# FILESYSTEM PATHS
# ================================================================
BASE_DIR     = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FRONTEND_DIR = os.path.join(BASE_DIR, 'frontend')
FIREBASE_DIR = os.path.join(BASE_DIR, 'firebase')

# ================================================================
# FLASK APP
# ================================================================
app = Flask(__name__, static_folder=FRONTEND_DIR, static_url_path='')
CORS(app)

# ================================================================
# EMAIL & SMS ALERT CONFIGURATION
# ================================================================
SENDER_EMAIL     = os.getenv("SENDER_EMAIL", "").strip()
SENDER_PASSWORD  = os.getenv("SENDER_PASSWORD", "").strip()
ALERT_EMAILS     = [value.strip() for value in os.getenv("ALERT_EMAILS", "").split(",") if value.strip()]
ALERT_PHONES     = [value.strip() for value in os.getenv("ALERT_PHONES", "").split(",") if value.strip()]

# ================================================================
# MQTT BROKER SETTINGS
# ================================================================
MQTT_BROKER_HOST = "localhost"   # same machine that runs Flask
MQTT_BROKER_PORT = 1883
MQTT_TOPIC_DATA  = "gasleak/sensor-data"
MQTT_TOPIC_STATUS= "gasleak/status"
MQTT_CLIENT_ID   = "flask-backend-subscriber"

# ================================================================
# MACHINE LEARNING MODEL
# ================================================================
classifier = RiskClassifier()

# ================================================================
# IN-MEMORY TELEMETRY DATA STORE (Thread-Safe)
# ================================================================
data_lock = threading.Lock()

latest_sensor_data = {
    "mq2": 210.0,
    "mq135": 175.0,
    "temperature": 26.5,
    "humidity": 52.0,
    "flame": 0,
    "risk": "NORMAL",
    "confidence": 0.98,
    "reason": "System initialized. Waiting for hardware telemetry via MQTT.",
    "status": "NORMAL",
    "timestamp": time.strftime("%H:%M:%S"),
    "date": time.strftime("%Y-%m-%d"),
    "last_updated_epoch": 0.0,
    "is_live": False,
    "source": "waiting",
    "protocol": "none"     # "mqtt" | "http" | "waiting"
}

# Rolling history buffer (retains last 100 samples)
sensor_history = deque(maxlen=100)

# System telemetry metrics
system_stats = {
    "packets_received": 0,
    "mqtt_packets": 0,
    "http_packets": 0,
    "last_sender_ip": None,
    "server_start_time": time.time(),
    "last_auto_alert_time": 0.0,
    "mqtt_connected": False,
    "mqtt_broker_ip": MQTT_BROKER_HOST
}

# ================================================================
# SHARED TELEMETRY PROCESSOR  (MQTT path + HTTP path both call this)
# ================================================================

def process_telemetry(mq2, mq135, temperature, humidity, flame, source_id, protocol):
    """
    Runs ML classification, updates the shared data store, appends history,
    and triggers auto-alert if CRITICAL.  Thread-safe.
    Returns the prediction dict.
    """
    prediction = classifier.predict(mq2, mq135, temperature, humidity, flame)
    risk_level = prediction["risk"]
    confidence = prediction["confidence"]
    reason     = prediction["reason"]

    now_epoch = time.time()
    now_time  = time.strftime("%H:%M:%S")
    now_date  = time.strftime("%Y-%m-%d")

    with data_lock:
        system_stats["packets_received"] += 1
        if protocol == "mqtt":
            system_stats["mqtt_packets"] += 1
        else:
            system_stats["http_packets"] += 1
        system_stats["last_sender_ip"] = source_id

        latest_sensor_data.update({
            "mq2": mq2, "mq135": mq135,
            "temperature": temperature, "humidity": humidity,
            "flame": flame,
            "risk": risk_level, "confidence": confidence,
            "reason": reason, "status": risk_level,
            "timestamp": now_time, "date": now_date,
            "last_updated_epoch": now_epoch,
            "is_live": True,
            "source": source_id,
            "protocol": protocol
        })

        sensor_history.append({
            "time": now_time, "date": now_date,
            "mq2": mq2, "mq135": mq135,
            "temp": temperature, "humidity": humidity,
            "flame": flame,
            "risk": risk_level,
            "confidence": round(confidence * 100, 1),
            "protocol": protocol
        })

        if risk_level == "CRITICAL" and (now_epoch - system_stats["last_auto_alert_time"]) > 60:
            system_stats["last_auto_alert_time"] = now_epoch
            trigger_background_alert("CRITICAL Emergency", risk_level, mq2, mq135, temperature, humidity)

    flame_str = "🔥 FLAME" if flame == 1 else "Safe"
    print(
        f"[{now_time}] 📡 [{protocol.upper()}] #{system_stats['packets_received']} "
        f"from {source_id} → MQ2:{mq2:.0f} | MQ135:{mq135:.0f} | "
        f"Temp:{temperature:.1f}°C | Hum:{humidity:.1f}% | "
        f"Flame:{flame_str} | AI:{risk_level} ({confidence*100:.1f}%)"
    )
    return prediction


# ================================================================
# MQTT SUBSCRIBER  (runs in its own daemon thread)
# ================================================================

def on_mqtt_connect(client, userdata, flags, reason_code, properties=None):
    if reason_code == 0:
        print(f"[MQTT] ✅ Connected to broker — subscribing to '{MQTT_TOPIC_DATA}'")
        client.subscribe(MQTT_TOPIC_DATA, qos=1)
        client.publish(MQTT_TOPIC_STATUS, "online", qos=1, retain=True)
        with data_lock:
            system_stats["mqtt_connected"] = True
    else:
        print(f"[MQTT] ❌ Connect failed (reason code {reason_code})")


def on_mqtt_disconnect(client, userdata, disconnect_flags, reason_code, properties=None):
    with data_lock:
        system_stats["mqtt_connected"] = False
    print(f"[MQTT] ⚠️  Disconnected (reason={reason_code}). Auto-reconnect enabled.")


def on_mqtt_message(client, userdata, msg):
    try:
        payload = json.loads(msg.payload.decode("utf-8"))
        mq2         = float(payload.get("mq2",         200))
        mq135       = float(payload.get("mq135",       180))
        temperature = float(payload.get("temperature", 25.0))
        humidity    = float(payload.get("humidity",    50.0))
        flame       = int(payload.get("flame",         0))
        process_telemetry(mq2, mq135, temperature, humidity, flame,
                          source_id=f"MQTT:{msg.topic}", protocol="mqtt")
    except (json.JSONDecodeError, ValueError, TypeError) as e:
        print(f"[MQTT] ❌ Bad payload on '{msg.topic}': {e}")


def start_mqtt_subscriber():
    """
    Creates a paho MQTT client and starts its network loop in a
    background daemon thread.  Auto-reconnects on disconnect.
    """
    client = mqtt_lib.Client(
        client_id=MQTT_CLIENT_ID,
        callback_api_version=mqtt_lib.CallbackAPIVersion.VERSION2
    )
    client.will_set(MQTT_TOPIC_STATUS, payload="offline", qos=1, retain=True)
    client.on_connect    = on_mqtt_connect
    client.on_disconnect = on_mqtt_disconnect
    client.on_message    = on_mqtt_message
    client.reconnect_delay_set(min_delay=2, max_delay=30)

    try:
        client.connect(MQTT_BROKER_HOST, MQTT_BROKER_PORT, keepalive=60)
        print(f"[MQTT] Connecting to broker at {MQTT_BROKER_HOST}:{MQTT_BROKER_PORT} ...")
    except Exception as e:
        print(f"[MQTT] ⚠️  Initial connect failed: {e}. Will retry automatically.")

    # loop_forever() blocks — run in daemon thread so Flask can start
    t = threading.Thread(target=client.loop_forever, name="mqtt-subscriber", daemon=True)
    t.start()
    return client


# ================================================================
# STATIC WEB DASHBOARD SERVING
# ================================================================

@app.route('/', methods=['GET'])
def serve_dashboard():
    """Serves the main Web Dashboard HTML file directly over HTTP."""
    if os.path.exists(os.path.join(FRONTEND_DIR, 'index.html')):
        return send_from_directory(FRONTEND_DIR, 'index.html')
    return jsonify({
        "status": "ONLINE",
        "system": "IoT- and AI-Enabled Multi-Tier Industrial Gas Leak Detection and Automated Community Emergency Alert System",
        "version": "2.4.0-mqtt",
        "protocol": "MQTT + HTTP",
        "endpoints": {
            "get_sensor_data": "/sensor-data [GET]",
            "post_sensor_data": "/sensor-data [POST]",
            "get_history": "/api/history [GET]",
            "get_status": "/api/status [GET]"
        }
    })

@app.route('/<path:filename>', methods=['GET'])
def serve_frontend_assets(filename):
    """Serves frontend static assets (CSS, JS, images)."""
    if os.path.exists(os.path.join(FRONTEND_DIR, filename)):
        return send_from_directory(FRONTEND_DIR, filename)
    return jsonify({"error": f"File '{filename}' not found"}), 404

@app.route('/firebase/<path:filename>', methods=['GET'])
def serve_firebase_assets(filename):
    """Serves firebase config files."""
    if os.path.exists(os.path.join(FIREBASE_DIR, filename)):
        return send_from_directory(FIREBASE_DIR, filename)
    return jsonify({"error": f"Firebase file '{filename}' not found"}), 404


# ================================================================
# HTTP REST ENDPOINTS
# ================================================================

@app.route('/sensor-data', methods=['GET'])
@app.route('/api/sensor-data', methods=['GET'])
def get_sensor_data():
    """
    HTTP GET — returns latest telemetry snapshot to the Web Dashboard.
    Optional: ?history=true includes the rolling history buffer.
    """
    with data_lock:
        now          = time.time()
        last_epoch   = latest_sensor_data["last_updated_epoch"]
        seconds_since= round(now - last_epoch, 1) if last_epoch > 0 else None
        is_active    = (last_epoch > 0) and ((now - last_epoch) < 15.0)

        response = {
            "status": "success",
            "is_live": latest_sensor_data["is_live"],
            "is_active": is_active,
            "seconds_since_last_reading": seconds_since,
            "timestamp": latest_sensor_data["timestamp"],
            "date": latest_sensor_data["date"],
            "protocol": latest_sensor_data["protocol"],
            "sensor_data": {
                "mq2":         latest_sensor_data["mq2"],
                "mq135":       latest_sensor_data["mq135"],
                "temperature": latest_sensor_data["temperature"],
                "humidity":    latest_sensor_data["humidity"],
                "flame":       latest_sensor_data["flame"]
            },
            "risk":       latest_sensor_data["risk"],
            "confidence": latest_sensor_data["confidence"],
            "reason":     latest_sensor_data["reason"],
            "source":     latest_sensor_data["source"],
            "stats": {
                "packets_received": system_stats["packets_received"],
                "mqtt_packets":     system_stats["mqtt_packets"],
                "http_packets":     system_stats["http_packets"],
                "mqtt_connected":   system_stats["mqtt_connected"],
                "last_sender_ip":   system_stats["last_sender_ip"],
                "uptime_seconds":   round(now - system_stats["server_start_time"], 1)
            }
        }

        if request.args.get('history') == 'true':
            response["history"] = list(sensor_history)

        return jsonify(response), 200


@app.route('/sensor-data', methods=['POST'])
def receive_sensor_data():
    """
    HTTP POST — Legacy endpoint for ESP32 firmware v2.3 and older (HTTP mode).
    For ESP32 v2.4+ the MQTT topic gasleak/sensor-data is the primary ingest.
    """
    try:
        data = request.get_json(silent=True)
        if not data:
            return jsonify({"error": "Invalid or missing JSON payload"}), 400

        try:
            mq2         = float(data.get('mq2', 200))
            mq135       = float(data.get('mq135', 180))
            temperature = float(data.get('temperature', 25.0))
            humidity    = float(data.get('humidity', 50.0))
            flame       = int(data.get('flame', 0))
        except (ValueError, TypeError) as conv_err:
            return jsonify({"error": f"Invalid sensor data types: {conv_err}"}), 400

        sender_ip  = request.remote_addr or "ESP32-HTTP"
        prediction = process_telemetry(mq2, mq135, temperature, humidity, flame,
                                       source_id=sender_ip, protocol="http")

        return jsonify({
            "status": "success",
            "timestamp": latest_sensor_data["timestamp"],
            "risk":       prediction["risk"],
            "confidence": prediction["confidence"],
            "reason":     prediction["reason"],
            "sensor_data": {
                "mq2": mq2, "mq135": mq135,
                "temperature": temperature,
                "humidity": humidity, "flame": flame
            }
        }), 200

    except Exception as e:
        print(f"[HTTP POST Error] {e}")
        return jsonify({"error": str(e)}), 500


@app.route('/api/history', methods=['GET'])
def get_sensor_history():
    """Returns rolling historical data points (up to 100 items)."""
    with data_lock:
        return jsonify({
            "status": "success",
            "count":   len(sensor_history),
            "history": list(sensor_history)
        }), 200


@app.route('/api/status', methods=['GET'])
def get_status():
    """Returns overall system status, MQTT state, ESP32 connection, and telemetry count."""
    with data_lock:
        now          = time.time()
        last_epoch   = latest_sensor_data["last_updated_epoch"]
        seconds_since= round(now - last_epoch, 1) if last_epoch > 0 else None
        is_active    = (last_epoch > 0) and ((now - last_epoch) < 15.0)

        return jsonify({
            "status":                  "ONLINE",
            "version":                 "2.4.0-mqtt",
            "protocol":                "MQTT + HTTP",
            "esp32_connected":         is_active,
            "is_live_data":            latest_sensor_data["is_live"],
            "last_protocol":           latest_sensor_data["protocol"],
            "seconds_since_last_packet": seconds_since,
            "packets_received":        system_stats["packets_received"],
            "mqtt_packets":            system_stats["mqtt_packets"],
            "http_packets":            system_stats["http_packets"],
            "mqtt_connected":          system_stats["mqtt_connected"],
            "mqtt_broker":             f"{MQTT_BROKER_HOST}:{MQTT_BROKER_PORT}",
            "last_sender_ip":          system_stats["last_sender_ip"],
            "uptime_seconds":          round(now - system_stats["server_start_time"], 1)
        }), 200


# ================================================================
# EMAIL & SMS ALERT DISPATCHER
# ================================================================

def trigger_background_alert(subject_prefix, risk, mq2, mq135, temp, hum):
    """Spawns non-blocking background threads for SMS and Email alerts."""
    if not ALERT_EMAILS and not ALERT_PHONES:
        print("[ALERT] Skipped: configure ALERT_EMAILS or ALERT_PHONES.")
        return False
    if not SENDER_EMAIL or not SENDER_PASSWORD:
        print("[ALERT] Skipped: configure SENDER_EMAIL and SENDER_PASSWORD.")
        return False

    subject = f"[{subject_prefix}] Gas Leak Alert — {risk} Risk Detected"
    sms_msg = (
        f"[GAS LEAK ALERT] {risk} RISK!\n"
        f"MQ2:{mq2} MQ135:{mq135} Temp:{temp}C Hum:{hum}%\n"
        f"EVACUATE IMMEDIATELY!\n"
        f"AI+IoT Gas Detection System"
    )

    if ALERT_EMAILS:
        threading.Thread(
            target=send_email_alert,
            args=(subject, "Emergency Response Team", risk, mq2, mq135, temp, hum, ALERT_EMAILS),
            daemon=True
        ).start()

    if ALERT_PHONES:
        threading.Thread(
            target=send_sms_alert,
            args=(sms_msg, ALERT_PHONES),
            daemon=True
        ).start()
    return True


def send_sms_alert(message, phones):
    """Send SMS to configured phone numbers via email-to-SMS gateway."""
    if not phones:
        print("[SMS] Skipped: no recipient numbers are configured.")
        return
    if not SENDER_EMAIL or not SENDER_PASSWORD:
        print("[SMS] Skipped: configure SENDER_EMAIL and SENDER_PASSWORD.")
        return

    for phone in phones:
        sms_email = f"{phone}@airtelmail.in"
        try:
            msg = MIMEMultipart()
            msg["Subject"] = "GAS LEAK ALERT"
            msg["From"]    = SENDER_EMAIL
            msg["To"]      = sms_email
            msg.attach(MIMEText(message, "plain"))
            with smtplib.SMTP_SSL("smtp.gmail.com", 465) as server:
                server.login(SENDER_EMAIL, SENDER_PASSWORD)
                server.sendmail(SENDER_EMAIL, [sms_email], msg.as_string())
            print(f"[SMS Airtel] ✅ Sent to {phone} via {sms_email}")
        except Exception as e:
            print(f"[SMS Airtel] ❌ Note for {phone}: {e}")


def send_email_alert(subject, recipient, risk, mq2, mq135, temp, hum, to_list):
    """Send a fully formatted HTML email alert via Gmail SMTP."""
    if not to_list:
        print("[EMAIL] Skipped: no recipient addresses are configured.")
        return False
    if not SENDER_EMAIL or not SENDER_PASSWORD:
        print("[EMAIL] Skipped: configure SENDER_EMAIL and SENDER_PASSWORD.")
        return False

    try:
        msg = MIMEMultipart("alternative")
        msg["Subject"] = subject
        msg["From"]    = SENDER_EMAIL
        msg["To"]      = ", ".join(to_list)

        timestamp  = time.strftime("%Y-%m-%d %H:%M:%S")
        risk_color = "#dc2626" if risk == "CRITICAL" else "#d97706" if risk == "WARNING" else "#16a34a"

        plain = (
            f"EMERGENCY ALERT — IoT- and AI-Enabled Multi-Tier Industrial Gas Leak Detection & Automated Community Emergency Alert System\n"
            f"{'='*50}\n"
            f"Recipient   : {recipient}\n"
            f"Risk Level  : {risk}\n"
            f"MQ2  Gas    : {mq2} ADC\n"
            f"MQ135 Air   : {mq135} ADC\n"
            f"Temperature : {temp} C\n"
            f"Humidity    : {hum} %\n"
            f"Time        : {timestamp}\n"
            f"{'='*50}\n"
            "Emergency contacts are configured privately for this deployment.\n"
            f"\nTake immediate action. Evacuate if necessary."
        )

        html = f"""<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0">
    <tr><td align="center" style="padding:30px 20px;">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.1);">
        <tr><td style="background:{risk_color};padding:24px 30px;">
          <h1 style="margin:0;color:#fff;font-size:22px;">⚠️ GAS LEAK ALERT — {risk}</h1>
          <p style="margin:6px 0 0;color:rgba(255,255,255,0.85);font-size:14px;">
            IoT- and AI-Enabled Multi-Tier Industrial Gas Leak Detection and Automated Community Emergency Alert System &nbsp;|&nbsp; Protocol: MQTT
          </p>
        </td></tr>
        <tr><td style="padding:24px 30px;">
          <p style="margin:0 0 16px;font-size:15px;color:#1e293b;">
            <strong>Alert for:</strong> {recipient}<br>
            <strong>Time:</strong> {timestamp}
          </p>
          <table width="100%" cellpadding="10" cellspacing="0" style="border-collapse:collapse;border-radius:8px;font-size:14px;">
            <tr style="background:#f8fafc;">
              <th align="left"   style="padding:10px 14px;color:#475569;border-bottom:1px solid #e2e8f0;">Sensor</th>
              <th align="center" style="padding:10px 14px;color:#475569;border-bottom:1px solid #e2e8f0;">Reading</th>
              <th align="center" style="padding:10px 14px;color:#475569;border-bottom:1px solid #e2e8f0;">Threshold</th>
            </tr>
            <tr>
              <td style="padding:10px 14px;border-bottom:1px solid #f1f5f9;"><strong>MQ2 Gas Sensor</strong></td>
              <td align="center" style="padding:10px 14px;border-bottom:1px solid #f1f5f9;font-weight:700;color:{risk_color};">{mq2} ADC</td>
              <td align="center" style="padding:10px 14px;border-bottom:1px solid #f1f5f9;color:#94a3b8;">Warn: 300 | Crit: 400</td>
            </tr>
            <tr style="background:#fafafa;">
              <td style="padding:10px 14px;border-bottom:1px solid #f1f5f9;"><strong>MQ135 Air Quality</strong></td>
              <td align="center" style="padding:10px 14px;border-bottom:1px solid #f1f5f9;font-weight:700;color:{risk_color};">{mq135} ADC</td>
              <td align="center" style="padding:10px 14px;border-bottom:1px solid #f1f5f9;color:#94a3b8;">Warn: 300 | Crit: 350</td>
            </tr>
            <tr>
              <td style="padding:10px 14px;border-bottom:1px solid #f1f5f9;"><strong>Temperature</strong></td>
              <td align="center" style="padding:10px 14px;border-bottom:1px solid #f1f5f9;font-weight:700;">{temp} &deg;C</td>
              <td align="center" style="padding:10px 14px;border-bottom:1px solid #f1f5f9;color:#94a3b8;">Warn: 35&deg;C | Crit: 40&deg;C</td>
            </tr>
            <tr style="background:#fafafa;">
              <td style="padding:10px 14px;"><strong>Humidity</strong></td>
              <td align="center" style="padding:10px 14px;font-weight:700;">{hum} %</td>
              <td align="center" style="padding:10px 14px;color:#94a3b8;">Warn: 70% | Crit: 85%</td>
            </tr>
          </table>
          <div style="margin:20px 0;padding:14px;background:{risk_color}1a;border:1px solid {risk_color}33;border-radius:8px;text-align:center;">
            <span style="font-size:18px;font-weight:800;color:{risk_color};">RISK LEVEL: {risk}</span>
          </div>
          <p style="margin:0;font-size:13px;color:#dc2626;font-weight:600;">
            ⚠️ Take immediate action. Evacuate personnel if CRITICAL.
          </p>
        </td></tr>
        <tr><td style="background:#f8fafc;padding:16px 30px;border-top:1px solid #e2e8f0;">
          <p style="margin:0;font-size:12px;color:#94a3b8;">
            Emergency contacts are configured privately for this deployment.<br>
            🤖 IoT- and AI-Enabled Multi-Tier Industrial Gas Leak Detection and Automated Community Emergency Alert System — Automated Alert
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>"""

        msg.attach(MIMEText(plain, "plain"))
        msg.attach(MIMEText(html,  "html"))

        with smtplib.SMTP_SSL("smtp.gmail.com", 465) as server:
            server.login(SENDER_EMAIL, SENDER_PASSWORD)
            server.sendmail(SENDER_EMAIL, to_list, msg.as_string())

        print(f"[EMAIL] ✅ Alert sent to: {', '.join(to_list)}")
        return True
    except Exception as e:
        print(f"[EMAIL] ❌ Alert failed: {e}")
        return False


@app.route('/send-alert', methods=['POST'])
def manual_send_alert():
    """Manual or UI-triggered test alert endpoint."""
    try:
        data      = request.get_json(silent=True) or {}
        recipient = data.get('recipient', 'Officer')
        with data_lock:
            mq2   = data.get('mq2',  latest_sensor_data["mq2"])
            mq135 = data.get('mq135',latest_sensor_data["mq135"])
            temp  = data.get('temp', latest_sensor_data["temperature"])
            hum   = data.get('hum',  latest_sensor_data["humidity"])
            risk  = data.get('risk', latest_sensor_data["risk"])

        if not trigger_background_alert("MANUAL / TEST", risk, mq2, mq135, temp, hum):
            return jsonify({
                "status": "error",
                "message": "Alert dispatch is not configured. Set recipients and sender credentials."
            }), 503

        return jsonify({
            "status":   "sent",
            "email_to": ", ".join(ALERT_EMAILS),
            "sms_to":   ", ".join(ALERT_PHONES),
            "message":  f"Email + SMS alert dispatched for {recipient}"
        }), 200

    except Exception as e:
        print(f"[ALERT Error] {e}")
        return jsonify({"status": "error", "message": str(e)}), 500


# ================================================================
# ENTRYPOINT
# ================================================================

if __name__ == '__main__':
    port = int(os.environ.get('PORT', 5001))

    print("==================================================================")
    print("  AI + IoT GAS LEAK DETECTION  —  v2.4 (MQTT + HTTP)")
    print("==================================================================")
    print(f"  Web Dashboard  : http://localhost:{port}")
    print(f"  MQTT Broker    : {MQTT_BROKER_HOST}:{MQTT_BROKER_PORT}  (Mosquitto must be running)")
    print(f"  MQTT Topic     : {MQTT_TOPIC_DATA}")
    print(f"  HTTP POST (legacy): http://localhost:{port}/sensor-data")
    print("==================================================================")

    # Start MQTT subscriber daemon thread before Flask blocks
    start_mqtt_subscriber()

    # Start Flask HTTP server (blocking)
    app.run(host='0.0.0.0', port=port, debug=False)
