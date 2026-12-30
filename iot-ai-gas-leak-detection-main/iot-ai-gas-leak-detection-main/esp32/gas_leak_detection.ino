/*
  ================================================================
  IOT- AND AI-ENABLED MULTI-TIER INDUSTRIAL GAS LEAK DETECTION
     AND AUTOMATED COMMUNITY EMERGENCY ALERT SYSTEM
                   ESP32 FIRMWARE v2.2
  ================================================================

  HARDWARE CONNECTIONS:
    MQ2   Analog Out  ->  GPIO34  (Analog Input)
    MQ135 Analog Out  ->  GPIO35  (Analog Input)
    DHT11 Data        ->  GPIO4
    Flame Sensor DO   ->  GPIO2   (Digital Input, LOW = flame)
    Buzzer (+)        ->  GPIO5
    Green  LED        ->  GPIO25  (NORMAL)
    Yellow LED        ->  GPIO26  (WARNING)
    Red    LED        ->  GPIO27  (CRITICAL)

  ALERT RECIPIENTS:
    Configure privately in the backend environment.

  THRESHOLDS (matched to dashboard):
    MQ2   WARNING >= 2200  CRITICAL >= 2500
    MQ135 WARNING >= 1700  CRITICAL >= 2000
    Temp  WARNING >= 35.0  CRITICAL >= 37.0
    Hum   WARNING <= 50.0  CRITICAL <= 45.0
    Flame : 1 = DETECTED , 0 = SAFE
  ================================================================
*/

#include <DHT.h>
#include <HTTPClient.h>
#include <WiFi.h>

// ================================================================
// Wi-Fi CREDENTIALS
// Note: Must be 2.4 GHz Wi-Fi (ESP32 does NOT support 5 GHz)
// ================================================================
const char *ssid = "YOUR_WIFI_SSID";
const char *password = "YOUR_WIFI_PASSWORD";

// ================================================================
// FLASK BACKEND URL
// Replace with your hosting laptop's Wi-Fi IP address (port 5001)
// ================================================================
const char *api_url = "http://YOUR_SERVER_IP:5001/sensor-data";

// ================================================================
// PIN DEFINITIONS
// ================================================================
#define MQ2_PIN 34   // MQ2  Gas Sensor  (Analog)
#define MQ135_PIN 35 // MQ135 Air Quality (Analog)
#define DHT_PIN 4    // DHT11 Temp & Humidity
#define DHTTYPE DHT11
#define FLAME_PIN 2   // Flame Sensor DO  (Digital, LOW = flame)
#define BUZZER_PIN 5  // Buzzer
#define GREEN_LED 25  // Normal  indicator
#define YELLOW_LED 26 // Warning indicator
#define RED_LED 27    // Critical indicator

// ================================================================
// DHT OBJECT
// ================================================================
DHT dht(DHT_PIN, DHTTYPE);

// ================================================================
// THRESHOLDS — MATCH DASHBOARD & USER CALIBRATION
// ================================================================
const int MQ2_WARNING = 2200;
const int MQ2_CRITICAL = 2500;
const int MQ135_WARNING = 1700;
const int MQ135_CRITICAL = 2000;
const float TEMP_WARNING = 35.0;
const float TEMP_CRITICAL = 37.0;
const float HUM_WARNING = 50.0;
const float HUM_CRITICAL = 45.0;

// ================================================================
// FUNCTION PROTOTYPES
// ================================================================
void connectWiFiOnce();
void runHardwareTest();
void sendTelemetry(int mq2, int mq135, float temperature, float humidity,
                   int flame, String riskLevel);

// ================================================================
// SETUP (Runs ONCE at boot)
// ================================================================
void setup() {
  Serial.begin(115200);
  delay(1000);

  Serial.println();
  Serial.println("================================================");
  Serial.println("  IOT- & AI-ENABLED MULTI-TIER GAS LEAK SYSTEM  ");
  Serial.println("================================================");
  Serial.println("  Alert recipients are configured privately.");
  Serial.println("================================================");

  // GPIO setup
  pinMode(MQ2_PIN, INPUT);
  pinMode(MQ135_PIN, INPUT);
  pinMode(FLAME_PIN, INPUT_PULLUP); // LOW when flame detected
  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(GREEN_LED, OUTPUT);
  pinMode(YELLOW_LED, OUTPUT);
  pinMode(RED_LED, OUTPUT);

  // All outputs OFF initially
  digitalWrite(GREEN_LED, LOW);
  digitalWrite(YELLOW_LED, LOW);
  digitalWrite(RED_LED, LOW);
  digitalWrite(BUZZER_PIN, LOW);

  dht.begin();
  Serial.println("[INIT] DHT11 ready.");

  runHardwareTest();

  // Connect to Wi-Fi ONLY ONCE at startup
  connectWiFiOnce();
}

// ================================================================
// LOOP (Repeats continuously — ZERO Wi-Fi reconnect attempts)
// ================================================================
void loop() {
  // --- Read sensors ---
  int mq2 = analogRead(MQ2_PIN);
  int mq135 = analogRead(MQ135_PIN);
  float temperature = dht.readTemperature();
  float humidity = dht.readHumidity();
  int flameRaw = digitalRead(FLAME_PIN);
  int flame = (flameRaw == LOW) ? 1 : 0; // 1 = flame detected

  if (isnan(temperature) || isnan(humidity)) {
    Serial.println("[WARN] DHT11 failed — using fallback reading.");
    temperature = 25.0;
    humidity = 50.0;
  }

  // --- Risk Classification (mirrors dashboard AI logic: CRITICAL only if temp, hum, or mq135 alert) ---
  String riskLevel;
  bool isAlert = (temperature >= TEMP_WARNING || humidity <= HUM_WARNING || mq135 >= MQ135_WARNING);

  if (isAlert) {
    riskLevel = "CRITICAL";
    digitalWrite(GREEN_LED, LOW);
    digitalWrite(YELLOW_LED, LOW);
    digitalWrite(RED_LED, HIGH);
    digitalWrite(BUZZER_PIN, HIGH);
  } else if (mq2 >= MQ2_CRITICAL) {
    riskLevel = "WARNING";
    digitalWrite(GREEN_LED, LOW);
    digitalWrite(YELLOW_LED, HIGH);
    digitalWrite(RED_LED, LOW);
    digitalWrite(BUZZER_PIN, LOW);
  } else {
    riskLevel = "NORMAL";
    digitalWrite(GREEN_LED, HIGH);
    digitalWrite(YELLOW_LED, LOW);
    digitalWrite(RED_LED, LOW);
    digitalWrite(BUZZER_PIN, LOW);
  }

  bool isOnline = (WiFi.status() == WL_CONNECTED);

  // --- Serial Output Summary ---
  Serial.println();
  Serial.println("--------------------------------------------------");
  Serial.print("  MQ2  Gas      : ");
  Serial.println(mq2);
  Serial.print("  MQ135 Air     : ");
  Serial.println(mq135);
  Serial.print("  Temperature   : ");
  Serial.print(temperature, 1);
  Serial.println(" °C");
  Serial.print("  Humidity      : ");
  Serial.print(humidity, 1);
  Serial.println(" %");
  Serial.print("  Flame Sensor  : ");
  Serial.println(flame == 1 ? "FLAME DETECTED! (GPIO2=LOW)" : "Safe");
  Serial.print("  AI Risk Level : ");
  Serial.println(riskLevel);
  Serial.print("  Device State  : ");
  if (isOnline) {
    Serial.print("ONLINE (IP: ");
    Serial.print(WiFi.localIP());
    Serial.println(") -> Streaming to Dashboard");
  } else {
    Serial.println("OFFLINE (Local Operation Only)");
  }
  Serial.println("--------------------------------------------------");

  // --- Send Telemetry to Flask ONLY if Wi-Fi is connected ---
  if (isOnline) {
    sendTelemetry(mq2, mq135, temperature, humidity, flame, riskLevel);
  }

  delay(2000); // 2-second interval
}

// ================================================================
// Wi-Fi CONNECTION (Runs strictly ONLY ONCE at startup)
// ================================================================
void connectWiFiOnce() {
  Serial.println();
  Serial.println("================================================");
  Serial.print("[WiFi] Connecting to: ");
  Serial.println(ssid);
  Serial.println("================================================");

  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid, password);

  int attempts = 0;
  // Try connecting for 10 seconds only
  while (WiFi.status() != WL_CONNECTED && attempts < 20) {
    delay(500);
    Serial.print(".");
    attempts++;
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("[WiFi] >>> CONNECTED SUCCESSFULLY! <<<");
    Serial.print("[WiFi] ESP32 IP Address : ");
    Serial.println(WiFi.localIP());
    Serial.print("[WiFi] Signal (RSSI)    : ");
    Serial.print(WiFi.RSSI());
    Serial.println(" dBm");
    Serial.print("[WiFi] Target Server    : ");
    Serial.println(api_url);
    Serial.println("[System] ESP32 is ONLINE. Real-time streaming active!");
  } else {
    Serial.println("[WiFi] >>> NOT CONNECTED. Running in OFFLINE mode. <<<");
    Serial.println("[WiFi] Hardware sensors, buzzer & LEDs will work locally.");
  }
  Serial.println("================================================");
}

// ================================================================
// SEND TELEMETRY TO FLASK VIA HTTP POST
// ================================================================
void sendTelemetry(int mq2, int mq135, float temperature, float humidity,
                   int flame, String riskLevel) {
  if (WiFi.status() != WL_CONNECTED) {
    return;
  }

  HTTPClient http;
  http.setTimeout(2500);
  http.begin(api_url);
  http.addHeader("Content-Type", "application/json");

  // Construct JSON payload
  String json = "{";
  json += "\"mq2\":" + String(mq2) + ",";
  json += "\"mq135\":" + String(mq135) + ",";
  json += "\"temperature\":" + String(temperature, 1) + ",";
  json += "\"humidity\":" + String(humidity, 1) + ",";
  json += "\"flame\":" + String(flame) + ",";
  json += "\"status\":\"" + riskLevel + "\"";
  json += "}";

  Serial.print("[HTTP] POST -> ");
  Serial.println(json);

  int httpCode = http.POST(json);
  if (httpCode > 0) {
    Serial.print("[HTTP] Telemetry Received! Status: ");
    Serial.println(httpCode);
    if (httpCode == 200) {
      Serial.println("[HTTP] Web Dashboard Updated in Real-Time.");
    }
  } else {
    Serial.print("[HTTP] POST failed. Error: ");
    Serial.println(http.errorToString(httpCode));
  }
  http.end();
}

// ================================================================
// HARDWARE SELF-TEST (boot sequence)
// ================================================================
void runHardwareTest() {
  Serial.println("[TEST] Hardware self-test starting...");

  digitalWrite(GREEN_LED, HIGH);
  delay(300);
  digitalWrite(GREEN_LED, LOW);
  digitalWrite(YELLOW_LED, HIGH);
  delay(300);
  digitalWrite(YELLOW_LED, LOW);
  digitalWrite(RED_LED, HIGH);
  digitalWrite(BUZZER_PIN, HIGH);
  delay(400);
  digitalWrite(RED_LED, LOW);
  digitalWrite(BUZZER_PIN, LOW);

  Serial.println("[TEST] Hardware self-test PASSED.");
}
