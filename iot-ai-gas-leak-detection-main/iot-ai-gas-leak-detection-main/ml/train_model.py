"""
==========================================================================
IOT- AND AI-ENABLED MULTI-TIER INDUSTRIAL GAS LEAK DETECTION AND AUTOMATED COMMUNITY EMERGENCY ALERT SYSTEM
Random Forest Machine Learning Training Script
==========================================================================
Generates synthetic dataset of industrial environment sensor readings,
trains a scikit-learn RandomForestClassifier, evaluates classification metrics,
and exports model.pkl and sensor_data.csv.
"""

import os
import pickle
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.model_selection import train_test_split
from sklearn.metrics import classification_report, accuracy_score

def generate_synthetic_dataset(num_samples=2500):
    """
    Generates realistic industrial environment dataset based on user-calibrated thresholds:
    - MQ2 Critical Threshold: >= 2500 (Warning: >= 2200)
    - MQ135 Critical Threshold: >= 2000 (Warning: >= 1700)
    - Temperature Critical Threshold: >= 37.0°C (Warning: >= 35.0°C)
    - Humidity Critical Low Threshold: <= 45.0% (Warning: <= 50.0%)
    - Flame Sensor: 1 = CRITICAL
    Any one attribute reaching its threshold triggers CRITICAL alert.
    """
    np.random.seed(42)
    data = []

    def classify_point(mq2, mq135, temp, hum, flame):
        if flame == 1 or mq2 >= 2500.0 or mq135 >= 2000.0 or temp >= 37.0 or hum <= 45.0:
            return 2  # CRITICAL
        elif mq2 >= 2200.0 or mq135 >= 1700.0 or temp >= 35.0 or hum <= 50.0:
            return 1  # WARNING
        return 0  # NORMAL

    for _ in range(num_samples):
        mode = np.random.choice(['normal', 'warning', 'crit_mq2', 'crit_mq135', 'crit_temp', 'crit_hum', 'crit_flame', 'crit_multi'],
                                p=[0.45, 0.20, 0.07, 0.07, 0.07, 0.07, 0.04, 0.03])

        # Baseline safe readings
        mq2 = float(np.random.uniform(500, 2150))
        mq135 = float(np.random.uniform(300, 1650))
        temp = float(np.random.uniform(24.0, 34.5))
        hum = float(np.random.uniform(52.0, 75.0))
        flame = 0

        if mode == 'warning':
            w_choice = np.random.choice(['mq2', 'mq135', 'temp', 'hum'])
            if w_choice == 'mq2':
                mq2 = float(np.random.uniform(2200, 2490))
            elif w_choice == 'mq135':
                mq135 = float(np.random.uniform(1700, 1990))
            elif w_choice == 'temp':
                temp = float(np.random.uniform(35.0, 36.9))
            elif w_choice == 'hum':
                hum = float(np.random.uniform(46.0, 50.0))
        elif mode == 'crit_mq2':
            mq2 = float(np.random.uniform(2500, 3600))
        elif mode == 'crit_mq135':
            mq135 = float(np.random.uniform(2000, 3200))
        elif mode == 'crit_temp':
            temp = float(np.random.uniform(37.0, 46.0))
        elif mode == 'crit_hum':
            hum = float(np.random.uniform(20.0, 45.0))
        elif mode == 'crit_flame':
            flame = 1
        elif mode == 'crit_multi':
            mq2 = float(np.random.uniform(2500, 3500))
            mq135 = float(np.random.uniform(2000, 3000))
            temp = float(np.random.uniform(37.0, 44.0))
            hum = float(np.random.uniform(25.0, 44.0))
            flame = 1 if np.random.rand() > 0.5 else 0

        risk_label = classify_point(mq2, mq135, temp, hum, flame)
        data.append([round(mq2, 1), round(mq135, 1), round(temp, 1), round(hum, 1), flame, risk_label])

    df = pd.DataFrame(data, columns=['mq2', 'mq135', 'temperature', 'humidity', 'flame', 'risk_label'])
    return df

def train_and_save_model():
    print("------------------------------------------------------------------")
    print(" Training Random Forest AI Model for Gas Leak Risk Classification")
    print("------------------------------------------------------------------")

    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    data_dir = os.path.join(base_dir, 'data')
    os.makedirs(data_dir, exist_ok=True)
    csv_path = os.path.join(data_dir, 'sensor_data.csv')

    df = generate_synthetic_dataset(2500)
    df.to_csv(csv_path, index=False)
    print(f"[Dataset] Generated and saved {len(df)} samples to {csv_path}")

    # Features and Target split
    X = df[['mq2', 'mq135', 'temperature', 'humidity', 'flame']]
    y = df['risk_label']

    X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=0.2, random_state=42, stratify=y)

    # Train Random Forest Classifier
    rf = RandomForestClassifier(n_estimators=100, max_depth=10, random_state=42)
    rf.fit(X_train, y_train)

    # Model Evaluation
    y_pred = rf.predict(X_test)
    acc = accuracy_score(y_test, y_pred)
    print(f"\n[Model Evaluation] Test Accuracy: {acc * 100:.2f}%")
    print("\nClassification Report:\n", classification_report(y_test, y_pred, target_names=['NORMAL', 'WARNING', 'CRITICAL']))

    # Save Trained Model to ml/model.pkl
    ml_dir = os.path.join(base_dir, 'ml')
    os.makedirs(ml_dir, exist_ok=True)
    model_path = os.path.join(ml_dir, 'model.pkl')

    with open(model_path, 'wb') as f:
        pickle.dump(rf, f)
    print(f"[Model Saved] Exported Random Forest pkl file to {model_path}")
    print("------------------------------------------------------------------")

if __name__ == '__main__':
    train_and_save_model()
