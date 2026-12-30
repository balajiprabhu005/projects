
/* ==========================================================================
   IOT- AND AI-ENABLED MULTI-TIER INDUSTRIAL GAS LEAK DETECTION AND AUTOMATED COMMUNITY EMERGENCY ALERT SYSTEM
   Core JavaScript Application Logic
   ========================================================================== */

// Global Alert Recipients Configuration
const ALERT_CONTACTS = { phones: [], emails: [] };

// --- Global State Variables ---
let isDemoMode = false;  // Default to LIVE HTTP Protocol mode from hardware components
let buzzerMuted = false;
let pollingTimer = null;
let currentRiskLevel = 'NORMAL';
let currentConfidence = 98;
let graphTimeframe = '1h';
let httpConnectionState = 'connecting'; // 'connected' | 'idle' | 'waiting' | 'offline' | 'demo'

// Current Sensor Reading Memory State
let sensorState = {
    mq2: 220,         // Analog Value (MQ2 Sensor)
    mq135: 180,       // Analog Value (MQ135 Air Quality)
    temperature: 26.5,// °C (DHT11)
    humidity: 52,     // % (DHT11)
    flame: 0          // 0 = Safe, 1 = Flame Detected (Flame Sensor)
};

// Historical Data Buffers (sliding window for charts & statistics)
let historyData = {
    timestamps: [],
    mq2: [],
    mq135: [],
    temp: [],
    humidity: [],
    flame: [],
    risk: []
};

// Alerts Log Memory Buffer
let alertHistoryLog = [];

// Chart Instances
let sparkMQ2, sparkMQ135, sparkTemp, sparkHum;
let chartHumidityTrend, chartRealtimeSensors, chartGasMonitoring;
let chartLiveFull, chartHumidityFull, chartGasFull;
let leafletMap = null;

// ==========================================================================
// Initialization on DOM Loaded
// ==========================================================================
document.addEventListener('DOMContentLoaded', () => {
    initClock();
    initTabs();
    initApiEndpoint();          // Auto-detect backend HTTP URL
    seedInitialHistoryData();   // Baseline fallback before sync
    initCharts();
    initLeafletMap();
    startDataLoop();            // Begin live HTTP polling
    syncHistoryFromBackend();   // Sync real sensor history if available on server
    updateUI();
});

// Real-time Header Clock
function initClock() {
    function updateClock() {
        const now = new Date();
        document.getElementById('last-update-time').innerText = now.toTimeString().split(' ')[0];
    }
    updateClock();
    setInterval(updateClock, 1000);
}

// Navigation Tab Switching
function initTabs() {
    const navLinks = document.querySelectorAll('.nav-link');
    navLinks.forEach(link => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            const tabId = link.getAttribute('data-tab');
            switchTab(tabId);
        });
    });
}

function switchTab(tabId) {
    document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
    document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));

    const activeLink = document.querySelector(`.nav-link[data-tab="${tabId}"]`);
    const activePane = document.getElementById(`pane-${tabId}`);

    if (activeLink) activeLink.classList.add('active');
    if (activePane) activePane.classList.add('active');

    // Resize and update all charts so they render correctly in newly visible panes
    setTimeout(() => {
        if (chartRealtimeSensors) { chartRealtimeSensors.resize(); chartRealtimeSensors.update('none'); }
        if (chartLiveFull) { chartLiveFull.resize(); chartLiveFull.update('none'); }
        if (chartGasFull) { chartGasFull.resize(); chartGasFull.update('none'); }
        if (chartSensorRadar) { chartSensorRadar.resize(); chartSensorRadar.update('none'); }
        if (leafletMap && tabId === 'dashboard') leafletMap.invalidateSize();
    }, 50);
}

// ==========================================================================
// Seed Initial 20 Historical Data Points for Realistic Initial Display
// ==========================================================================
function seedInitialHistoryData() {
    const now = new Date();
    for (let i = 20; i >= 1; i--) {
        const t = new Date(now.getTime() - i * 3000);
        const timeStr = t.toTimeString().split(' ')[0];

        // Baseline safe values with slight noise
        const mq2Val = Math.floor(210 + Math.random() * 20);
        const mq135Val = Math.floor(175 + Math.random() * 15);
        const tempVal = parseFloat((26.0 + Math.random() * 1.5).toFixed(1));
        const humVal = Math.floor(50 + Math.random() * 4);

        pushDataPoint(timeStr, mq2Val, mq135Val, tempVal, humVal, 0, 'NORMAL');
    }
}

function pushDataPoint(timeStr, mq2, mq135, temp, hum, flame, risk) {
    historyData.timestamps.push(timeStr);
    historyData.mq2.push(mq2);
    historyData.mq135.push(mq135);
    historyData.temp.push(temp);
    historyData.humidity.push(hum);
    historyData.flame.push(flame);
    historyData.risk.push(risk);

    // Keep max 50 points in active buffer
    if (historyData.timestamps.length > 50) {
        historyData.timestamps.shift();
        historyData.mq2.shift();
        historyData.mq135.shift();
        historyData.temp.shift();
        historyData.humidity.shift();
        historyData.flame.shift();
        historyData.risk.shift();
    }
}

// ==========================================================================
// Main AI Risk Classification Logic (Random Forest Simulation & Rule Engine)
// ==========================================================================
function evaluateAIRisk(mq2, mq135, temp, humidity, flame) {
    let risk = 'NORMAL';
    let confidence = 98;
    let reasons = [];
    let factors = [];
    let recommendation = '';

    // Condition Check: Trigger CRITICAL only if temperature, humidity, or mq135 shows risk or warning
    const isTempAlert = temp >= 35.0;
    const isHumAlert = humidity <= 50.0;
    const isMq135Alert = mq135 >= 1700;

    // Evaluate temperature parameter
    if (temp >= 37.0) {
        reasons.push(`Critical Ambient Temperature (${temp.toFixed(1)}°C >= 37°C)`);
        factors.push('Hazardous temperature threshold breached');
    } else if (temp >= 35.0) {
        reasons.push(`Elevated Ambient Temperature (${temp.toFixed(1)}°C >= 35°C)`);
        factors.push('Temperature approaching warning limit');
    }

    // Evaluate humidity parameter
    if (humidity <= 45.0) {
        reasons.push(`Critical Low Humidity Level (${humidity}% <= 45%)`);
        factors.push('Dry atmosphere fire risk condition active');
    } else if (humidity <= 50.0) {
        reasons.push(`Abnormal Low Humidity (${humidity}% <= 50%)`);
        factors.push('Low humidity warning range');
    }

    // Evaluate MQ135 air quality parameter
    if (mq135 >= 2000) {
        reasons.push(`Critical MQ135 Air Quality (${mq135} >= 2000)`);
        factors.push('MQ135 toxic gas threshold breached');
    } else if (mq135 >= 1700) {
        reasons.push(`Elevated MQ135 Air Quality (${mq135} >= 1700)`);
        factors.push('MQ135 approaching critical limit');
    }

    // Change to CRITICAL only if any one of temperature, humidity, or mq135 shows risk or warning
    if (isTempAlert || isHumAlert || isMq135Alert) {
        risk = 'CRITICAL';
        confidence = 99;
        recommendation = 'IMMEDIATE EMERGENCY RESPONSE RECOMMENDED! Automated alarm sequence initiated. Evacuate affected zone.';
    } else {
        risk = 'NORMAL';
        confidence = 98;
        reasons = ['All monitored environmental parameters within safe baseline limits.'];
        factors = [
            'MQ135 air quality safe (<1700)',
            'Temperature safe (<35°C)',
            'Humidity safe (>50%)'
        ];
        recommendation = 'System status is NORMAL. Continue routine automated environmental sampling every 2 seconds.';
    }

    const reasonText = reasons.join(' + ');

    return { risk, confidence, reasonText, factors, recommendation };
}


// Helper to compute humidity rate of change over past sliding window
function getHumidityRateOfChange(currentHum) {
    if (historyData.humidity.length < 5) return 0;
    const pastHum = historyData.humidity[historyData.humidity.length - 5];
    const diff = currentHum - pastHum;
    return Math.round((diff / pastHum) * 100);
}

// ==========================================================================
// Chart.js Setup & Instantiation
// ==========================================================================
function initCharts() {
    const commonSparkConfig = {
        type: 'line',
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false }, tooltip: { enabled: false } },
            scales: { x: { display: false }, y: { display: false } },
            elements: { point: { radius: 0 }, line: { borderWidth: 2 } }
        }
    };

    // Sparklines
    sparkMQ2 = new Chart(document.getElementById('spark-mq2'), {
        ...commonSparkConfig,
        data: { labels: historyData.timestamps, datasets: [{ data: historyData.mq2, borderColor: '#475569', backgroundColor: 'rgba(71,85,105,0.1)', fill: true }] }
    });

    sparkMQ135 = new Chart(document.getElementById('spark-mq135'), {
        ...commonSparkConfig,
        data: { labels: historyData.timestamps, datasets: [{ data: historyData.mq135, borderColor: '#0284c7', backgroundColor: 'rgba(2,132,199,0.1)', fill: true }] }
    });

    sparkTemp = new Chart(document.getElementById('spark-temp'), {
        ...commonSparkConfig,
        data: { labels: historyData.timestamps, datasets: [{ data: historyData.temp, borderColor: '#ea580c', backgroundColor: 'rgba(234,88,12,0.1)', fill: true }] }
    });

    sparkHum = new Chart(document.getElementById('spark-hum'), {
        ...commonSparkConfig,
        data: { labels: historyData.timestamps, datasets: [{ data: historyData.humidity, borderColor: '#16a34a', backgroundColor: 'rgba(22,163,74,0.1)', fill: true }] }
    });

    // Humidity Variation Trend Chart (if element exists)
    const elHumTrend = document.getElementById('chart-humidity-trend');
    if (elHumTrend) {
        chartHumidityTrend = new Chart(elHumTrend, {
            type: 'line',
            data: {
                labels: historyData.timestamps,
                datasets: [{
                    label: 'Humidity %',
                    data: historyData.humidity,
                    borderColor: '#16a34a',
                    backgroundColor: 'rgba(22,163,74,0.1)',
                    fill: true,
                    tension: 0.3
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                    x: { grid: { display: false }, ticks: { font: { size: 10 } } },
                    y: { min: 20, max: 100, ticks: { font: { size: 10 } } }
                }
            }
        });
    }

    // Real-time Main Multi-Sensor Chart
    const elRealtime = document.getElementById('chart-realtime-sensors');
    if (elRealtime) {
        chartRealtimeSensors = new Chart(elRealtime, {
            type: 'line',
            data: {
                labels: historyData.timestamps,
                datasets: [
                    { label: 'MQ2 Sensor', data: historyData.mq2, borderColor: '#475569', tension: 0.3, yAxisID: 'yGas' },
                    { label: 'MQ135 Air Quality', data: historyData.mq135, borderColor: '#0284c7', tension: 0.3, yAxisID: 'yGas' },
                    { label: 'Temperature (°C)', data: historyData.temp, borderColor: '#ea580c', tension: 0.3, yAxisID: 'yEnv' },
                    { label: 'Humidity (%)', data: historyData.humidity, borderColor: '#16a34a', tension: 0.3, yAxisID: 'yEnv' }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                scales: {
                    x: { grid: { color: '#f1f5f9' } },
                    yGas: { type: 'linear', display: true, position: 'left', title: { display: true, text: 'Gas Analog Sensor Values' } },
                    yEnv: { type: 'linear', display: true, position: 'right', grid: { drawOnChartArea: false }, title: { display: true, text: 'Temp (°C) / Humidity (%)' } }
                }
            }
        });
    }

    // Gas Monitoring Chart
    const elGas = document.getElementById('chart-gas-monitoring');
    if (elGas) {
        chartGasMonitoring = new Chart(elGas, {
            type: 'line',
            data: {
                labels: historyData.timestamps,
                datasets: [
                    { label: 'MQ2 Gas Sensor', data: historyData.mq2, borderColor: '#475569', backgroundColor: 'rgba(71,85,105,0.05)', fill: true, tension: 0.3 },
                    { label: 'MQ135 Air Quality', data: historyData.mq135, borderColor: '#0284c7', backgroundColor: 'rgba(2,132,199,0.05)', fill: true, tension: 0.3 }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: { y: { min: 0, max: 1000 } }
            }
        });
    }

    // Full Tab Charts
    initFullTabCharts();
}

function initFullTabCharts() {
    // Live Monitoring Tab — independent full chart
    const elLiveFull = document.getElementById('chart-live-full');
    if (elLiveFull) {
        chartLiveFull = new Chart(elLiveFull, {
            type: 'line',
            data: {
                labels: historyData.timestamps,
                datasets: [
                    { label: 'MQ2 Gas', data: [...historyData.mq2], borderColor: '#475569', backgroundColor: 'rgba(71,85,105,0.08)', fill: true, tension: 0.3, yAxisID: 'yGas' },
                    { label: 'MQ135 Air', data: [...historyData.mq135], borderColor: '#0284c7', backgroundColor: 'rgba(2,132,199,0.08)', fill: true, tension: 0.3, yAxisID: 'yGas' },
                    { label: 'Temp (°C)', data: [...historyData.temp], borderColor: '#ea580c', backgroundColor: 'rgba(234,88,12,0.08)', fill: true, tension: 0.3, yAxisID: 'yEnv' },
                    { label: 'Humidity (%)', data: [...historyData.humidity], borderColor: '#16a34a', backgroundColor: 'rgba(22,163,74,0.08)', fill: true, tension: 0.3, yAxisID: 'yEnv' }
                ]
            },
            options: {
                responsive: true, maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                plugins: { legend: { position: 'top' } },
                scales: {
                    x: { grid: { color: '#f1f5f9' } },
                    yGas: { type: 'linear', display: true, position: 'left', title: { display: true, text: 'Gas Sensor ADC' } },
                    yEnv: { type: 'linear', display: true, position: 'right', grid: { drawOnChartArea: false }, title: { display: true, text: 'Temp °C / Humidity %' } }
                }
            }
        });
    }

    // Gas Monitoring Tab — independent MQ2 + MQ135 chart
    const elGasFull = document.getElementById('chart-gas-full');
    if (elGasFull) {
        chartGasFull = new Chart(elGasFull, {
            type: 'line',
            data: {
                labels: historyData.timestamps,
                datasets: [
                    { label: 'MQ2 Combustible Gas', data: [...historyData.mq2], borderColor: '#dc2626', backgroundColor: 'rgba(220,38,38,0.08)', fill: true, tension: 0.3 },
                    { label: 'MQ135 Air Quality', data: [...historyData.mq135], borderColor: '#2563eb', backgroundColor: 'rgba(37,99,235,0.08)', fill: true, tension: 0.3 }
                ]
            },
            options: {
                responsive: true, maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                plugins: { legend: { position: 'top' } },
                scales: {
                    x: { grid: { color: '#f1f5f9' } },
                    y: { min: 0, max: 1000, title: { display: true, text: 'Analog ADC Value (0–1023)' } }
                }
            }
        });
    }
}

function updateCharts() {
    if (sparkMQ2) {
        sparkMQ2.data.labels = historyData.timestamps;
        sparkMQ2.data.datasets[0].data = historyData.mq2;
        sparkMQ2.update('none');
    }

    if (sparkMQ135) {
        sparkMQ135.data.labels = historyData.timestamps;
        sparkMQ135.data.datasets[0].data = historyData.mq135;
        sparkMQ135.update('none');
    }

    if (sparkTemp) {
        sparkTemp.data.labels = historyData.timestamps;
        sparkTemp.data.datasets[0].data = historyData.temp;
        sparkTemp.update('none');
    }

    if (sparkHum) {
        sparkHum.data.labels = historyData.timestamps;
        sparkHum.data.datasets[0].data = historyData.humidity;
        sparkHum.update('none');
    }

    if (chartHumidityTrend) {
        chartHumidityTrend.data.labels = historyData.timestamps;
        chartHumidityTrend.data.datasets[0].data = historyData.humidity;
        chartHumidityTrend.update('none');
    }

    if (chartRealtimeSensors) {
        chartRealtimeSensors.data.labels = historyData.timestamps;
        chartRealtimeSensors.data.datasets[0].data = historyData.mq2;
        chartRealtimeSensors.data.datasets[1].data = historyData.mq135;
        chartRealtimeSensors.data.datasets[2].data = historyData.temp;
        chartRealtimeSensors.data.datasets[3].data = historyData.humidity;
        chartRealtimeSensors.update('none');
    }

    if (chartGasMonitoring) {
        chartGasMonitoring.data.labels = historyData.timestamps;
        chartGasMonitoring.data.datasets[0].data = historyData.mq2;
        chartGasMonitoring.data.datasets[1].data = historyData.mq135;
        chartGasMonitoring.update('none');
    }

    if (chartLiveFull) {
        chartLiveFull.data.labels = historyData.timestamps;
        chartLiveFull.data.datasets[0].data = historyData.mq2;
        chartLiveFull.data.datasets[1].data = historyData.mq135;
        chartLiveFull.data.datasets[2].data = historyData.temp;
        chartLiveFull.data.datasets[3].data = historyData.humidity;
        chartLiveFull.update('none');
    }
    if (chartGasFull) {
        chartGasFull.data.labels = historyData.timestamps;
        chartGasFull.data.datasets[0].data = historyData.mq2;
        chartGasFull.data.datasets[1].data = historyData.mq135;
        chartGasFull.update('none');
    }
}

// ==========================================================================
// Main UI Render & State Update Engine
// ==========================================================================
function updateUI() {
    try {
        const timeStr = new Date().toTimeString().split(' ')[0];

        // 1. Evaluate AI Model Classification
        const aiResult = evaluateAIRisk(
            sensorState.mq2,
            sensorState.mq135,
            sensorState.temperature,
            sensorState.humidity,
            sensorState.flame
        );

        currentRiskLevel = aiResult.risk;
        currentConfidence = aiResult.confidence;

        // Push point into history log
        pushDataPoint(
            timeStr,
            sensorState.mq2,
            sensorState.mq135,
            sensorState.temperature,
            sensorState.humidity,
            sensorState.flame,
            currentRiskLevel
        );

        // Helper safe setters
        const setEl = (id, val) => { const el = document.getElementById(id); if (el) el.innerText = val; };
        const setClass = (id, cls) => { const el = document.getElementById(id); if (el) el.className = cls; };

        // 2. Render Top Cards Values & Dynamic Risk Badges
        setEl('val-mq2', sensorState.mq2);
        setEl('val-mq135', sensorState.mq135);
        setEl('val-temp', sensorState.temperature.toFixed(1));
        setEl('val-hum', sensorState.humidity);

        // MQ2 Status Badge (Stays NORMAL below 2500, changes to WARNING after crossing 2500)
        const elStatusMq2 = document.getElementById('status-mq2');
        if (elStatusMq2) {
            if (sensorState.mq2 >= 2500) {
                elStatusMq2.className = 'sensor-status status-warning';
                elStatusMq2.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> WARNING';
            } else {
                elStatusMq2.className = 'sensor-status status-normal';
                elStatusMq2.innerHTML = '<i class="fa-solid fa-circle-check"></i> NORMAL';
            }
        }

        // MQ135 Status Badge (Highest threshold: 2000 -> RISK)
        const elStatusMq135 = document.getElementById('status-mq135');
        if (elStatusMq135) {
            if (sensorState.mq135 >= 2000) {
                elStatusMq135.className = 'sensor-status status-critical';
                elStatusMq135.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> RISK';
            } else if (sensorState.mq135 >= 1700) {
                elStatusMq135.className = 'sensor-status status-warning';
                elStatusMq135.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> WARNING';
            } else {
                elStatusMq135.className = 'sensor-status status-normal';
                elStatusMq135.innerHTML = '<i class="fa-solid fa-circle-check"></i> SAFE AIR';
            }
        }

        // Temperature Status Badge (Highest threshold: 37-38°C -> RISK)
        const elTrendTemp = document.getElementById('trend-temp');
        if (elTrendTemp) {
            if (sensorState.temperature >= 37.0) {
                elTrendTemp.className = 'sensor-status status-critical';
                elTrendTemp.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> RISK';
            } else if (sensorState.temperature >= 35.0) {
                elTrendTemp.className = 'sensor-status status-warning';
                elTrendTemp.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> WARNING';
            } else {
                elTrendTemp.className = 'sensor-trend';
                elTrendTemp.innerHTML = '<i class="fa-solid fa-arrow-right"></i> Stable';
            }
        }

        // Humidity Status Badge (Low value: 45-50% -> RISK)
        const elTrendHum = document.getElementById('trend-hum');
        if (elTrendHum) {
            if (sensorState.humidity <= 45.0) {
                elTrendHum.className = 'sensor-status status-critical';
                elTrendHum.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> RISK';
            } else if (sensorState.humidity <= 50.0) {
                elTrendHum.className = 'sensor-status status-critical';
                elTrendHum.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> RISK';
            } else {
                elTrendHum.className = 'sensor-trend';
                const changeRate = getHumidityRateOfChange(sensorState.humidity);
                elTrendHum.innerHTML = `<i class="fa-solid fa-arrow-right"></i> Stable (${changeRate >= 0 ? '+' : ''}${changeRate}%)`;
            }
        }

        // Flame Card Status (guarded)
        const flameBox = document.getElementById('flame-status-box');
        const flameText = document.getElementById('val-flame-text');
        const flameStatus = document.getElementById('status-flame');
        const flameIcon = document.getElementById('flame-icon');

        if (sensorState.flame === 1) {
            if (flameBox) flameBox.className = 'flame-status-box detected';
            if (flameText) flameText.innerText = 'FLAME DETECTED!';
            if (flameStatus) {
                flameStatus.className = 'sensor-status status-critical';
                flameStatus.innerText = 'CRITICAL FIRE RISK';
            }
            if (flameIcon) flameIcon.className = 'fa-solid fa-fire-flame-curved fa-beat';
        } else {
            if (flameBox) flameBox.className = 'flame-status-box safe';
            if (flameText) flameText.innerText = 'NO FLAME';
            if (flameStatus) {
                flameStatus.className = 'sensor-status status-normal';
                flameStatus.innerText = 'SAFE CONDITION';
            }
            if (flameIcon) flameIcon.className = 'fa-solid fa-shield-check';
        }

        // 3. Render AI Risk Badge & Meter
        const riskBadge = document.getElementById('main-risk-badge');
        const confFill = document.getElementById('confidence-fill');

        setEl('main-risk-level', currentRiskLevel);
        setEl('ai-confidence-val', `${currentConfidence}%`);
        setEl('ai-reason-text', aiResult.reasonText);

        if (riskBadge) riskBadge.className = `risk-badge-large ${currentRiskLevel.toLowerCase()}`;
        if (confFill) {
            confFill.style.width = `${currentConfidence}%`;
            confFill.className = `meter-bar-fill ${currentRiskLevel.toLowerCase()}`;
        }

        // Hardware LED Indicators
        setClass('led-green', `led-indicator ${currentRiskLevel === 'NORMAL' ? 'active' : ''}`);
        setClass('led-yellow', `led-indicator ${currentRiskLevel === 'WARNING' ? 'active' : ''}`);
        setClass('led-red', `led-indicator ${currentRiskLevel === 'CRITICAL' ? 'active' : ''}`);

        const buzzerText = document.getElementById('buzzer-status-text');
        const buzzerContainer = document.getElementById('buzzer-state');
        if (buzzerText && buzzerContainer) {
            if (currentRiskLevel === 'CRITICAL' && !buzzerMuted) {
                buzzerText.innerText = 'ALARM ACTIVE (GPIO5)';
                buzzerContainer.className = 'led-indicator active text-danger';
            } else {
                buzzerText.innerText = buzzerMuted ? 'MUTED' : 'SILENT';
                buzzerContainer.className = 'led-indicator';
            }
        }

        // 4. Render Humidity Analysis Metrics
        updateHumidityAnalysisSection(aiResult.reasonText);

        // 5. Render Gas Monitoring Summary Values (Safely guarded)
        if (historyData.mq2.length > 0) {
            const mq2Max = Math.max(...historyData.mq2);
            const mq2Avg = Math.round(historyData.mq2.reduce((a, b) => a + b, 0) / historyData.mq2.length);
            const mq135Max = Math.max(...historyData.mq135);
            const mq135Avg = Math.round(historyData.mq135.reduce((a, b) => a + b, 0) / historyData.mq135.length);

            setEl('mq2-peak-val', mq2Max);
            setEl('mq2-avg-val', mq2Avg);
            setEl('mq135-peak-val', mq135Max);
            setEl('mq135-avg-val', mq135Avg);
        }

        // 6. Emergency Dispatch & Recipient Status (banner removed from dashboard)
        if (currentRiskLevel === 'CRITICAL') {
            dispatchEmergencyAlerts(timeStr, aiResult.reasonText);
        } else {
            resetEmergencyRecipients();
        }

        // 7. Render AI Factors & Recommendation Box
        const factorsList = document.getElementById('ai-factors-list');
        if (factorsList) {
            factorsList.innerHTML = '';
            aiResult.factors.forEach(f => {
                const li = document.createElement('li');
                li.innerHTML = `<i class="fa-solid fa-angle-right text-primary"></i> ${f}`;
                factorsList.appendChild(li);
            });
        }
        setEl('ai-rec-text', aiResult.recommendation);

        // 8. Update Charts & Tables
        updateCharts();
        appendSensorHistoryRow(timeStr);

        // 9. Update Result Output Rows across all tabs
        const flameLabel = sensorState.flame === 1 ? 'FLAME DETECTED!' : 'No Flame';
        const gasStatus = currentRiskLevel === 'NORMAL' ? 'NORMAL — No Leak Detected' : currentRiskLevel === 'WARNING' ? 'WARNING — Elevated Levels' : 'CRITICAL — Gas Leak Detected!';
        const histRows = document.getElementById('sensor-history-tbody');
        const histCount = histRows ? histRows.children.length : 0;

        // Dashboard AI Risk card
        setEl('ro-risk-level', currentRiskLevel);
        setEl('ro-confidence', `${currentConfidence}%`);
        setEl('ro-flame-out', flameLabel);
        // Dashboard graph card
        setEl('ro-graph-mq2', sensorState.mq2);
        setEl('ro-graph-mq135', sensorState.mq135);
        setEl('ro-graph-temp', `${sensorState.temperature.toFixed(1)}°C`);
        setEl('ro-graph-hum', `${sensorState.humidity}%`);
        // Live Monitoring tab
        setEl('ro-live-mq2', sensorState.mq2);
        setEl('ro-live-mq135', sensorState.mq135);
        setEl('ro-live-temp', `${sensorState.temperature.toFixed(1)}°C`);
        setEl('ro-live-hum', `${sensorState.humidity}%`);
        setEl('ro-live-flame', sensorState.flame === 1 ? 'FLAME DETECTED (GPIO2=1)' : 'Safe (GPIO2=0)');
        // AI Risk tab
        setEl('ro-ai-class', `${currentRiskLevel} (${currentConfidence}% Confidence)`);
        // Gas Monitoring tab
        setEl('ro-gas-mq2', sensorState.mq2);
        setEl('ro-gas-mq135', sensorState.mq135);
        setEl('ro-gas-status', gasStatus);
        // Sensor History tab
        setEl('ro-history-count', `${histCount} rows`);
        setEl('ro-hist-mq2', sensorState.mq2);
        setEl('ro-hist-mq135', sensorState.mq135);
        setEl('ro-hist-temp', `${sensorState.temperature.toFixed(1)}°C`);
        // Alert History tab counters
        setEl('ro-alert-count', alertHistoryLog.length);
        if (alertHistoryLog.length > 0) {
            setEl('ro-last-risk', alertHistoryLog[0].risk || '—');
            setEl('ro-last-alert-time', alertHistoryLog[0].time || '—');
        }
        // Telemetry bar live values
        setEl('sim-mq2-val', sensorState.mq2);
        setEl('sim-mq135-val', sensorState.mq135);
        setEl('sim-temp-val', sensorState.temperature.toFixed(1));
        setEl('sim-hum-val', sensorState.humidity);
        setEl('sim-flame-val', flameLabel);
    } catch (uiErr) {
        console.error('[UI Update Error]', uiErr);
    }
}

// Humidity Analysis Calculator
function updateHumidityAnalysisSection(reasonText) {
    const elCur = document.getElementById('hum-stat-current');
    if (!elCur) return;
    const hums = historyData.humidity;
    const currentH = sensorState.humidity;
    const avgH = (hums.reduce((a, b) => a + b, 0) / hums.length).toFixed(1);
    const minH = Math.min(...hums);
    const maxH = Math.max(...hums);
    const changeRate = getHumidityRateOfChange(currentH);

    elCur.innerText = `${currentH}%`;
    const elAvg = document.getElementById('hum-stat-avg');
    if (elAvg) elAvg.innerText = `${avgH}%`;
    const elMinMax = document.getElementById('hum-stat-minmax');
    if (elMinMax) elMinMax.innerText = `${minH}% / ${maxH}%`;

    const changeEl = document.getElementById('hum-stat-change');
    if (changeEl) {
        changeEl.innerText = `${changeRate >= 0 ? '+' : ''}${changeRate}%`;
        if (changeRate > 5) changeEl.className = 'h-val trend-up';
        else if (changeRate < -5) changeEl.className = 'h-val trend-down';
        else changeEl.className = 'h-val trend-neutral';
    }

    const trendEl = document.getElementById('hum-stat-trend');
    if (trendEl) {
        if (changeRate > 2) trendEl.innerHTML = '↑ Increasing';
        else if (changeRate < -2) trendEl.innerHTML = '↓ Decreasing';
        else trendEl.innerHTML = '→ Stable';
    }

    // AI Interpretation box
    const interpBody = document.getElementById('humidity-interp-body');
    if (interpBody) {
        if (Math.abs(changeRate) > 10 && (sensorState.mq135 > 280 || sensorState.mq2 > 280)) {
            interpBody.innerText = `Abnormal environmental variation (${changeRate}%) detected in correlation with elevated toxic gas sensor values. Potential chemical leak or combustion moisture byproduct.`;
        } else {
            interpBody.innerText = 'Humidity is within standard ambient bounds. No abnormal moisture-gas correlation detected.';
        }
    }
}

// Emergency Alert Dispatcher Simulation
function dispatchEmergencyAlerts(timeStr, reason) {
    const recipients = ['police', 'hospital', 'fire', 'panchayat', 'residents'];
    recipients.forEach(r => {
        const pill = document.getElementById(`status-recip-${r}`);
        const timeTd = document.getElementById(`time-recip-${r}`);
        if (pill) {
            pill.className = 'status-pill status-sent';
            pill.innerText = 'DISPATCHED';
        }
        if (timeTd) timeTd.innerText = timeStr;

        const tableTime = document.getElementById(`table-time-${r}`);
        if (tableTime) tableTime.innerText = timeStr;
    });

    // Add entry to Alert History if not duplicate
    if (alertHistoryLog.length === 0 || alertHistoryLog[0].time !== timeStr) {
        const alertItem = {
            date: new Date().toLocaleDateString('en-GB'),
            time: timeStr,
            risk: 'CRITICAL',
            mq2: sensorState.mq2,
            mq135: sensorState.mq135,
            temp: `${sensorState.temperature}°C`,
            hum: `${sensorState.humidity}%`,
            flame: sensorState.flame ? 'Detected' : 'No Flame',
            confidence: `${currentConfidence}%`,
            status: 'Sent'
        };
        alertHistoryLog.unshift(alertItem);
        renderAlertHistoryTable();
    }
}

function resetEmergencyRecipients() {
    const recipients = ['police', 'hospital', 'fire', 'panchayat', 'residents'];
    recipients.forEach(r => {
        const pill = document.getElementById(`status-recip-${r}`);
        if (pill && pill.innerText !== 'TEST SENT') {
            pill.className = 'status-pill status-ready';
            pill.innerText = 'Standby';
        }
    });
}

function triggerTestAlert(recipientName) {
    const apiBase = document.getElementById('setting-api-url')?.value?.replace('/sensor-data', '') || 'http://localhost:5001';
    const payload = {
        recipient: recipientName,
        phones: ALERT_CONTACTS.phones,
        emails: ALERT_CONTACTS.emails,
        mq2: sensorState.mq2,
        mq135: sensorState.mq135,
        temp: sensorState.temperature,
        hum: sensorState.humidity,
        risk: currentRiskLevel
    };

    // Show sending state
    showNotification(`Dispatching alert for ${recipientName}...`, 'info');

    fetch(`${apiBase}/send-alert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    })
        .then(res => res.json())
        .then(data => {
            if (data.status === 'sent') {
                showNotification(`✅ Alert sent to ${data.email_to} via Email!`, 'success');
            } else {
                showNotification(`⚠️ Alert attempted — ${data.message || 'Check Flask logs'}`, 'warning');
            }
        })
        .catch(err => {
            showNotification(`❌ Flask backend offline. Start backend first.\n${err}`, 'error');
        });
}

function showNotification(msg, type) {
    let el = document.getElementById('alert-notification-toast');
    if (!el) {
        el = document.createElement('div');
        el.id = 'alert-notification-toast';
        el.style.cssText = 'position:fixed;bottom:24px;right:24px;z-index:9999;padding:14px 22px;border-radius:10px;font-size:0.88rem;font-weight:600;max-width:360px;box-shadow:0 4px 20px rgba(0,0,0,0.18);transition:opacity 0.4s;';
        document.body.appendChild(el);
    }
    const colors = { success: '#16a34a', info: '#2563eb', warning: '#d97706', error: '#dc2626' };
    el.style.background = colors[type] || '#475569';
    el.style.color = '#fff';
    el.innerText = msg;
    el.style.opacity = '1';
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.style.opacity = '0'; }, 5000);
}

// ==========================================================================
// Manual Sensor Scan Trigger
// ==========================================================================
let isScanInProgress = false;

function triggerManualScan() {
    if (isScanInProgress) return;
    isScanInProgress = true;

    const scanBtns = document.querySelectorAll('.btn-scan, .btn-scan-sm');
    scanBtns.forEach(btn => {
        btn.classList.add('scanning');
        const icon = btn.querySelector('i');
        const text = btn.querySelector('span');
        if (icon) icon.className = 'fa-solid fa-radar fa-spin';
        if (text) text.innerText = 'Scanning...';
    });

    // Add active radar scanning highlight to sensor cards
    const sensorCards = document.querySelectorAll('.sensor-card');
    sensorCards.forEach(card => card.classList.add('scanning-active'));

    showNotification('📡 Initiating real-time sensor array scan...', 'info');

    // Make sure data polling loop is running
    if (!pollingTimer) startDataLoop();

    // Trigger immediate hardware or demo read
    setTimeout(() => {
        if (!isDemoMode) {
            fetchFromBackendAPI();
        } else {
            generateDemoDataStep();
            updateUI();
        }

        setTimeout(() => {
            sensorCards.forEach(card => card.classList.remove('scanning-active'));
            scanBtns.forEach(btn => {
                btn.classList.remove('scanning');
                const icon = btn.querySelector('i');
                const text = btn.querySelector('span');
                if (icon) icon.className = 'fa-solid fa-check';
                if (text) text.innerText = 'Scan Complete';
            });

            const statusType = currentRiskLevel === 'CRITICAL' ? 'error' : currentRiskLevel === 'WARNING' ? 'warning' : 'success';
            showNotification(`✅ Scan Complete: MQ2=${sensorState.mq2} | MQ135=${sensorState.mq135} | Temp=${sensorState.temperature}°C | Hum=${sensorState.humidity}% [${currentRiskLevel}]`, statusType);

            setTimeout(() => {
                scanBtns.forEach(btn => {
                    const icon = btn.querySelector('i');
                    const text = btn.querySelector('span');
                    if (icon) icon.className = 'fa-solid fa-radar';
                    if (text) text.innerText = 'Start Scan';
                });
                isScanInProgress = false;
            }, 1200);
        }, 600);
    }, 300);
}

function silenceBuzzer() {
    buzzerMuted = true;
    updateUI();
}

// ==========================================================================
// Tables & CSV Export Utilities
// ==========================================================================
function appendSensorHistoryRow(timeStr) {
    const tbody = document.getElementById('sensor-history-tbody');
    if (!tbody) return;

    const tr = document.createElement('tr');
    tr.innerHTML = `
        <td>${timeStr}</td>
        <td>${sensorState.mq2}</td>
        <td>${sensorState.mq135}</td>
        <td>${sensorState.temperature.toFixed(1)}°C</td>
        <td>${sensorState.humidity}%</td>
        <td>${sensorState.flame ? '<span class="text-danger">DETECTED</span>' : 'Safe'}</td>
        <td><span class="badge ${currentRiskLevel === 'NORMAL' ? 'badge-focus' : currentRiskLevel === 'WARNING' ? 'badge-warning-subtle' : 'badge-info'}">${currentRiskLevel}</span></td>
    `;

    tbody.insertBefore(tr, tbody.firstChild);

    // Limit DOM rows
    if (tbody.children.length > 30) {
        tbody.removeChild(tbody.lastChild);
    }
}

function renderAlertHistoryTable() {
    const tbody = document.getElementById('alert-history-tbody');
    if (!tbody) return;

    const filterVal = document.getElementById('alert-level-filter')?.value || 'ALL';
    tbody.innerHTML = '';

    alertHistoryLog
        .filter(item => filterVal === 'ALL' || item.risk === filterVal)
        .forEach(item => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${item.date}</td>
                <td>${item.time}</td>
                <td><span class="badge ${item.risk === 'CRITICAL' ? 'badge-danger' : item.risk === 'WARNING' ? 'badge-warning-subtle' : 'badge-focus'}">${item.risk}</span></td>
                <td>${item.mq2}</td>
                <td>${item.mq135}</td>
                <td>${item.temp}</td>
                <td>${item.hum}</td>
                <td>${item.flame}</td>
                <td>${item.confidence}</td>
                <td><span class="status-pill status-sent">${item.status}</span></td>
            `;
            tbody.appendChild(tr);
        });
}

function filterAlertHistory() {
    renderAlertHistoryTable();
}

function exportSensorDataCSV() {
    let csv = 'Timestamp,MQ2_Value,MQ135_Value,Temperature_C,Humidity_Pct,Flame_Status,Risk_Level\n';
    for (let i = 0; i < historyData.timestamps.length; i++) {
        csv += `${historyData.timestamps[i]},${historyData.mq2[i]},${historyData.mq135[i]},${historyData.temp[i]},${historyData.humidity[i]},${historyData.flame[i]},${historyData.risk[i]}\n`;
    }

    const blob = new Blob([csv], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.setAttribute('href', url);
    a.setAttribute('download', `sensor_history_${new Date().toISOString().slice(0, 10)}.csv`);
    a.click();
}

// ==========================================================================
// Simulation Controls & Data Generator Loop
// ==========================================================================
function startDataLoop() {
    if (pollingTimer) clearInterval(pollingTimer);
    pollingTimer = setInterval(() => {
        if (isDemoMode) {
            generateDemoDataStep();
        } else {
            fetchFromBackendAPI();
        }
        updateUI();
    }, 2000);
}

function generateDemoDataStep() {
    // Add small organic micro-fluctuations around current sliders/preset
    const mq2Noise = Math.floor((Math.random() - 0.5) * 8);
    const mq135Noise = Math.floor((Math.random() - 0.5) * 6);
    const tempNoise = parseFloat(((Math.random() - 0.5) * 0.4).toFixed(1));
    const humNoise = Math.floor((Math.random() - 0.5) * 2);

    sensorState.mq2 = Math.max(100, Math.min(950, sensorState.mq2 + mq2Noise));
    sensorState.mq2 = Math.max(100, Math.min(4000, sensorState.mq2 + mq2Noise));
    sensorState.mq135 = Math.max(100, Math.min(4000, sensorState.mq135 + mq135Noise));
    sensorState.temperature = Math.max(15, Math.min(55, parseFloat((sensorState.temperature + tempNoise).toFixed(1))));
    sensorState.humidity = Math.max(10, Math.min(95, sensorState.humidity + humNoise));
}

function applyPreset(presetName) {
    if (presetName === 'NORMAL') {
        sensorState.mq2 = 1800;
        sensorState.mq135 = 1100;
        sensorState.temperature = 28.5;
        sensorState.humidity = 62;
        sensorState.flame = 0;
        buzzerMuted = false;
    } else if (presetName === 'WARNING') {
        sensorState.mq2 = 2300;
        sensorState.mq135 = 1800;
        sensorState.temperature = 35.5;
        sensorState.humidity = 48;
        sensorState.flame = 0;
        buzzerMuted = false;
    } else if (presetName === 'CRITICAL') {
        sensorState.mq2 = 2650;
        sensorState.mq135 = 2150;
        sensorState.temperature = 38.0;
        sensorState.humidity = 40;
        sensorState.flame = 1;
        buzzerMuted = false;
    }

    // Sync telemetry UI labels
    updateSimSliderLabels();
    updateUI();
}

function updateSimFromSliders() {
    const elMq2 = document.getElementById('sim-mq2');
    if (elMq2) sensorState.mq2 = parseInt(elMq2.value);
    const elMq135 = document.getElementById('sim-mq135');
    if (elMq135) sensorState.mq135 = parseInt(elMq135.value);
    const elTemp = document.getElementById('sim-temp');
    if (elTemp) sensorState.temperature = parseFloat(elTemp.value);
    const elHum = document.getElementById('sim-hum');
    if (elHum) sensorState.humidity = parseInt(elHum.value);
    const elFlame = document.getElementById('sim-flame');
    if (elFlame) sensorState.flame = elFlame.checked ? 1 : 0;

    updateSimSliderLabels();
    updateUI();
}

function updateSimSliderLabels() {
    const elMq2 = document.getElementById('sim-mq2-val');
    const elMq135 = document.getElementById('sim-mq135-val');
    const elTemp = document.getElementById('sim-temp-val');
    const elHum = document.getElementById('sim-hum-val');
    const elFlame = document.getElementById('sim-flame-val');

    if (elMq2) elMq2.innerText = sensorState.mq2;
    if (elMq135) elMq135.innerText = sensorState.mq135;
    if (elTemp) elTemp.innerText = sensorState.temperature;
    if (elHum) elHum.innerText = sensorState.humidity;
    if (elFlame) elFlame.innerText = sensorState.flame === 1 ? 'DETECTED (Critical)' : 'Normal (Safe)';
}

// ==========================================================================
// HTTP Protocol Telemetry Engine & Connection Management
// ==========================================================================

function initApiEndpoint() {
    const elInput = document.getElementById('setting-api-url');
    const elDisplay = document.getElementById('api-url-display');
    if (elInput) {
        const host = window.location.hostname || 'localhost';
        const port = window.location.port || '5001';
        elInput.value = `http://${host}:${port}/sensor-data`;
    }
    if (elDisplay && elInput) {
        elDisplay.innerText = elInput.value;
    }
    updateConnectionStatus('waiting');
}

function getBackendUrl() {
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
        return '/sensor-data';
    }
    const customUrl = document.getElementById('setting-api-url')?.value?.trim();
    if (customUrl) return customUrl;
    const host = window.location.hostname || 'localhost';
    return `http://${host}:5001/sensor-data`;
}

function getBackendBaseUrl() {
    const url = getBackendUrl();
    return url.replace(/\/sensor-data.*$/, '').replace(/\/+$/, '');
}

function updateConnectionStatus(state, details = {}) {
    httpConnectionState = state;
    const serverDot = document.getElementById('status-dot');
    const serverText = document.getElementById('status-text');
    const serverBadge = document.getElementById('system-status-badge');

    const espDot = document.getElementById('esp32-status-dot');
    const espText = document.getElementById('esp32-status-text');
    const espBadge = document.getElementById('esp32-status-badge');
    const setStatus = document.getElementById('settings-status-indicator');

    if (state === 'connected') {
        // Flask Server is healthy
        if (serverDot) serverDot.className = 'pulse-dot online';
        if (serverText) serverText.innerText = 'SERVER ONLINE';
        if (serverBadge) {
            serverBadge.style.backgroundColor = 'var(--bg-normal-light)';
            serverBadge.style.borderColor = 'var(--border-normal)';
            serverBadge.style.color = 'var(--color-normal)';
        }

        // ESP32 is actively streaming
        if (espDot) espDot.className = 'pulse-dot online';
        const sourceStr = details.source ? ` (${details.source})` : '';
        if (espText) espText.innerText = `ESP32: ONLINE${sourceStr}`;
        if (espBadge) {
            espBadge.style.backgroundColor = 'var(--bg-normal-light)';
            espBadge.style.borderColor = 'var(--border-normal)';
            espBadge.style.color = 'var(--color-normal)';
        }
        if (setStatus) setStatus.innerText = `ESP32 Streaming from ${details.source || 'Hardware'}`;

    } else if (state === 'idle') {
        // Server online, but ESP32 hasn't sent data in >15s
        if (serverDot) serverDot.className = 'pulse-dot online';
        if (serverText) serverText.innerText = 'SERVER ONLINE';

        if (espDot) espDot.className = 'pulse-dot warning';
        const sec = details.seconds ? `${Math.round(details.seconds)}s ago` : 'idle';
        if (espText) espText.innerText = `ESP32: IDLE (${sec})`;
        if (espBadge) {
            espBadge.style.backgroundColor = 'var(--bg-warning-light)';
            espBadge.style.borderColor = 'var(--border-warning)';
            espBadge.style.color = 'var(--color-warning)';
        }
        if (setStatus) setStatus.innerText = `ESP32 Idle (${sec})`;

    } else if (state === 'waiting') {
        // Server online, waiting for first ESP32 packet
        if (serverDot) serverDot.className = 'pulse-dot online';
        if (serverText) serverText.innerText = 'SERVER ONLINE';

        if (espDot) espDot.className = 'pulse-dot warning';
        if (espText) espText.innerText = 'ESP32: WAITING FOR DATA';
        if (espBadge) {
            espBadge.style.backgroundColor = 'var(--bg-warning-light)';
            espBadge.style.borderColor = 'var(--border-warning)';
            espBadge.style.color = 'var(--color-warning)';
        }
        if (setStatus) setStatus.innerText = 'Waiting for ESP32';

    } else if (state === 'offline') {
        // Backend offline
        if (serverDot) serverDot.className = 'pulse-dot offline';
        if (serverText) serverText.innerText = 'SERVER OFFLINE';
        if (serverBadge) {
            serverBadge.style.backgroundColor = 'var(--bg-critical-light)';
            serverBadge.style.borderColor = 'var(--border-critical)';
            serverBadge.style.color = 'var(--color-critical)';
        }

        if (espDot) espDot.className = 'pulse-dot offline';
        if (espText) espText.innerText = 'ESP32: OFFLINE';
        if (espBadge) {
            espBadge.style.backgroundColor = 'var(--bg-critical-light)';
            espBadge.style.borderColor = 'var(--border-critical)';
            espBadge.style.color = 'var(--color-critical)';
        }
        if (setStatus) setStatus.innerText = 'Offline (Start Flask)';

    } else if (state === 'demo') {
        if (serverDot) serverDot.className = 'pulse-dot demo';
        if (serverText) serverText.innerText = 'DEMO SIMULATION';
        if (espDot) espDot.className = 'pulse-dot demo';
        if (espText) espText.innerText = 'ESP32: SIMULATED';
        if (setStatus) setStatus.innerText = 'Demo Active';
    }
}

// Fetch live telemetry from Flask REST API via HTTP GET protocol
async function fetchFromBackendAPI() {
    const apiUrl = getBackendUrl();
    try {
        const response = await fetch(apiUrl, {
            method: 'GET',
            headers: { 'Accept': 'application/json' },
            cache: 'no-store'
        });

        if (!response.ok) {
            updateConnectionStatus('offline');
            return;
        }

        const data = await response.json();
        if (data && data.sensor_data) {
            // Update sensorState directly from hardware components
            sensorState.mq2 = Math.round(Number(data.sensor_data.mq2));
            sensorState.mq135 = Math.round(Number(data.sensor_data.mq135));
            sensorState.temperature = parseFloat(Number(data.sensor_data.temperature).toFixed(1));
            sensorState.humidity = Math.round(Number(data.sensor_data.humidity));
            sensorState.flame = parseInt(data.sensor_data.flame, 10);

            // Sync with backend AI classification if provided
            if (data.risk) {
                currentRiskLevel = data.risk;
                currentConfidence = Math.round((data.confidence || 0.98) * 100);
            }

            // Connection state classification
            if (data.is_live) {
                if (data.is_active) {
                    updateConnectionStatus('connected', { source: data.source, time: data.timestamp });
                } else {
                    updateConnectionStatus('idle', { seconds: data.seconds_since_last_reading, time: data.timestamp });
                }
            } else {
                updateConnectionStatus('waiting');
            }

            // Keep telemetry labels updated
            updateSimSliderLabels();
            updateUI(data);
        }
    } catch (err) {
        updateConnectionStatus('offline');
    }
}

// Fetch historical component telemetry buffer from Flask on startup
async function syncHistoryFromBackend() {
    const apiUrl = `${getBackendUrl()}?history=true`;
    try {
        const response = await fetch(apiUrl, { cache: 'no-store' });
        if (response.ok) {
            const data = await response.json();
            if (data.history && data.history.length > 0) {
                // Clear initial placeholder data and fill with real readings
                historyData.timestamps = [];
                historyData.mq2 = [];
                historyData.mq135 = [];
                historyData.temp = [];
                historyData.humidity = [];
                historyData.flame = [];
                historyData.risk = [];

                data.history.forEach(pt => {
                    historyData.timestamps.push(pt.time);
                    historyData.mq2.push(pt.mq2);
                    historyData.mq135.push(pt.mq135);
                    historyData.temp.push(pt.temp);
                    historyData.humidity.push(pt.humidity);
                    historyData.flame.push(pt.flame);
                    historyData.risk.push(pt.risk || 'NORMAL');
                });

                updateCharts();
                console.log(`[HTTP Telemetry] Synchronized ${data.history.length} historical data points from server.`);
            }
        }
    } catch (err) {
        // Fallback to initial seeded historical data
    }
}

function startDataLoop() {
    if (pollingTimer) clearInterval(pollingTimer);

    // Initial immediate invocation
    if (isDemoMode) {
        generateDemoDataStep();
        updateUI();
    } else {
        fetchFromBackendAPI();
    }

    const intervalInput = document.getElementById('setting-interval');
    const intervalSec = intervalInput ? Math.max(1, parseInt(intervalInput.value || '2', 10)) : 2;

    pollingTimer = setInterval(() => {
        if (isDemoMode) {
            generateDemoDataStep();
            updateUI();
        } else {
            fetchFromBackendAPI();
        }
    }, intervalSec * 1000);
}

function toggleDemoMode() {
    isDemoMode = !isDemoMode;
    const btnText = document.getElementById('demo-btn-text');
    const simBar = document.getElementById('sim-controls-bar');
    if (isDemoMode) {
        if (btnText) btnText.innerHTML = '<i class="fa-solid fa-flask"></i> Demo: ON';
        if (simBar) simBar.style.display = 'flex';
        updateConnectionStatus('demo');
        showNotification('Switched to Demo Simulation Mode', 'info');
        updateUI();
    } else {
        if (btnText) btnText.innerHTML = '<i class="fa-solid fa-tower-broadcast"></i> Live HTTP';
        if (simBar) simBar.style.display = 'none';
        updateConnectionStatus('waiting');
        showNotification('Switched to Live HTTP Mode (Polling Component Telemetry)', 'success');
        fetchFromBackendAPI();
    }
}

// ==========================================================================
// Leaflet Emergency Location Map
// ==========================================================================
function initLeafletMap() {
    const mapEl = document.getElementById('emergency-map');
    if (!mapEl) return;

    // Industrial Plant Location (Demo coordinates)
    const plantLat = 13.0827;
    const plantLng = 80.2707;

    leafletMap = L.map('emergency-map').setView([plantLat, plantLng], 13);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors'
    }).addTo(leafletMap);

    // Plant Site Marker
    L.marker([plantLat, plantLng])
        .addTo(leafletMap)
        .bindPopup('<b>Industrial Plant Facility</b><br>IoT Sensor Node #1 Active')
        .openPopup();

    // Emergency Responder Markers
    L.circle([plantLat + 0.015, plantLng + 0.02], { color: 'blue', radius: 400 })
        .addTo(leafletMap).bindPopup('Police Station Command');

    L.circle([plantLat - 0.02, plantLng - 0.01], { color: 'red', radius: 400 })
        .addTo(leafletMap).bindPopup('City Fire Station');

    L.circle([plantLat + 0.01, plantLng - 0.025], { color: 'green', radius: 400 })
        .addTo(leafletMap).bindPopup('Emergency Hospital');
}

function setGraphTimeframe(tf) {
    graphTimeframe = tf;
    document.querySelectorAll('.chart-controls .filter-btn').forEach(b => b.classList.remove('active'));
    event.target.classList.add('active');
}

function saveSettings() {
    alert('Configuration saved successfully. System updated.');
}

// ==========================================================================
// SENSOR GAUGE INSTRUMENTS — Live Update Functions
// ==========================================================================

// Arc path total length is 172.8 (half-circle arc for gauge)
// dashoffset = 172.8 * (1 - fraction) => lower offset = more filled

function updateGaugeArc(arcId, fillId, statusId, valId, value, min, max, threshWarn, threshCrit, unit) {
    const fraction = Math.min(Math.max((value - min) / (max - min), 0), 1);
    const offset = 172.8 * (1 - fraction);

    const arc = document.getElementById(arcId);
    const fill = document.getElementById(fillId);
    const status = document.getElementById(statusId);
    const valEl = document.getElementById(valId);

    if (arc) arc.setAttribute('stroke-dashoffset', offset.toFixed(1));
    if (fill) fill.style.width = (fraction * 100).toFixed(1) + '%';
    if (valEl) valEl.innerText = typeof value === 'number' ? value.toFixed(value % 1 === 0 ? 0 : 1) : value;

    if (status) {
        if (arcId.includes('hum')) {
            // Low humidity threshold condition (<= 50% or <= 45% -> RISK)
            if (value <= threshCrit || value <= threshWarn) {
                status.className = 'gm-badge crit';
                status.innerText = 'RISK';
            } else {
                status.className = 'gm-badge safe';
                status.innerText = 'STABLE';
            }
        } else {
            if (value >= threshCrit) {
                status.className = 'gm-badge crit';
                status.innerText = 'RISK';
            } else if (value >= threshWarn) {
                status.className = 'gm-badge warn';
                status.innerText = 'WARNING';
            } else {
                status.className = 'gm-badge safe';
                status.innerText = unit === 'ADC' ? (arcId.includes('mq2') ? 'NORMAL' : 'SAFE AIR') : 'STABLE';
            }
        }
    }
}

function updateFlameOrb(flameVal) {
    const orb = document.getElementById('flame-orb');
    const orbIcon = document.getElementById('flame-orb-icon');
    const orbLabel = document.getElementById('flame-gauge-label');
    const orbStatus = document.getElementById('gauge-status-flame');
    if (!orb) return;
    if (flameVal === 1) {
        orb.className = 'flame-orb detected';
        if (orbIcon) { orbIcon.className = 'fa-solid fa-fire-flame-curved'; }
        if (orbLabel) orbLabel.innerText = 'FLAME DETECTED!';
        if (orbStatus) { orbStatus.className = 'gm-badge crit'; orbStatus.innerText = 'CRITICAL'; }
    } else {
        orb.className = 'flame-orb safe';
        if (orbIcon) { orbIcon.className = 'fa-solid fa-shield-check'; }
        if (orbLabel) orbLabel.innerText = 'NO FLAME';
        if (orbStatus) { orbStatus.className = 'gm-badge safe'; orbStatus.innerText = 'SAFE CONDITION'; }
    }
}

function updateAllGauges() {
    updateGaugeArc('gauge-arc-mq2', 'gauge-fill-mq2', 'gauge-status-mq2', 'gauge-val-mq2', sensorState.mq2, 0, 3000, 2500, 2800, 'ADC');
    updateGaugeArc('gauge-arc-mq135', 'gauge-fill-mq135', 'gauge-status-mq135', 'gauge-val-mq135', sensorState.mq135, 0, 2500, 1700, 2000, 'ADC');
    updateGaugeArc('gauge-arc-temp', 'gauge-fill-temp', 'gauge-status-temp', 'gauge-val-temp', sensorState.temperature, 0, 60, 35, 37, '°C');
    updateGaugeArc('gauge-arc-hum', 'gauge-fill-hum', 'gauge-status-hum', 'gauge-val-hum', sensorState.humidity, 0, 100, 50, 45, '%');
    updateFlameOrb(sensorState.flame);
    // Gauge tab result-output-row
    const setEl = (id, v) => { const el = document.getElementById(id); if (el) el.innerText = v; };
    setEl('ro-gauge-mq2', sensorState.mq2);
    setEl('ro-gauge-mq135', sensorState.mq135);
    setEl('ro-gauge-temp', sensorState.temperature.toFixed(1) + '°C');
    setEl('ro-gauge-hum', sensorState.humidity + '%');
    setEl('ro-gauge-risk', currentRiskLevel);
    updateRadarChart();
}

// ==========================================================================
// RADAR CHART
// ==========================================================================
let chartSensorRadar = null;

function initRadarChart() {
    const el = document.getElementById('chart-sensor-radar');
    if (!el) return;
    chartSensorRadar = new Chart(el, {
        type: 'radar',
        data: {
            labels: ['MQ2 Gas', 'MQ135 Air', 'Temperature', 'Humidity', 'Flame'],
            datasets: [{
                label: 'Sensor Levels (%)',
                data: [55, 51, 44, 52, 0],
                backgroundColor: 'rgba(99,102,241,0.15)',
                borderColor: 'rgba(99,102,241,0.8)',
                borderWidth: 2,
                pointBackgroundColor: '#6366f1',
                pointRadius: 5
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                r: {
                    beginAtZero: true,
                    max: 100,
                    ticks: { stepSize: 25, font: { size: 10 } },
                    grid: { color: 'rgba(0,0,0,0.07)' },
                    angleLines: { color: 'rgba(0,0,0,0.07)' },
                    pointLabels: { font: { size: 11, weight: '600' } }
                }
            }
        }
    });
}

function updateRadarChart() {
    if (!chartSensorRadar) return;
    chartSensorRadar.data.datasets[0].data = [
        Math.min((sensorState.mq2 / 2500) * 100, 100).toFixed(0),
        Math.min((sensorState.mq135 / 2000) * 100, 100).toFixed(0),
        Math.min((sensorState.temperature / 38) * 100, 100).toFixed(0),
        sensorState.humidity,
        sensorState.flame * 100
    ];
    chartSensorRadar.update('none');
}

// Hook into existing updateUI to also update gauges
const _origUpdateUI = typeof updateUI === 'function' ? updateUI : null;
// Patch: call gauge updates after each telemetry tick
const _origStartDataLoop = typeof startDataLoop === 'function' ? startDataLoop : null;

// Override startDataLoop to chain gauge updates
document.addEventListener('DOMContentLoaded', () => {
    initRadarChart();
    // Patch updateUI to also update gauges
    const originalUpdateUI = window.updateUI;
    if (originalUpdateUI) {
        window.updateUI = function () {
            originalUpdateUI.call(this);
            updateAllGauges();
            // Live monitoring result row
            const setEl2 = (id, v) => { const e = document.getElementById(id); if (e) e.innerText = v; };
            setEl2('ro-live-mq2', sensorState.mq2);
            setEl2('ro-live-mq135', sensorState.mq135);
            setEl2('ro-live-temp', sensorState.temperature.toFixed(1) + '°C');
            setEl2('ro-live-hum', sensorState.humidity + '%');
            setEl2('ro-live-flame', sensorState.flame === 1 ? 'FLAME!' : 'Safe');
            setEl2('ro-gas-mq2', sensorState.mq2);
            setEl2('ro-gas-mq135', sensorState.mq135);
            setEl2('ro-gas-status', currentRiskLevel === 'NORMAL' ? 'NORMAL — No Leak' : currentRiskLevel === 'WARNING' ? 'WARNING — Elevated' : 'CRITICAL — Leak!');
            setEl2('ro-ai-class', currentRiskLevel + ' (' + currentConfidence + '%)');
        };
    }
});
