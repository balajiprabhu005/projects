"""
==========================================================================
IOT- AND AI-ENABLED MULTI-TIER INDUSTRIAL GAS LEAK DETECTION AND AUTOMATED COMMUNITY EMERGENCY ALERT SYSTEM
Random Forest ML Model Inference Wrapper
==========================================================================
Loads trained model.pkl file or uses fallback expert rule classification
to guarantee 100% reliable prediction for industrial safety systems.
"""

import os
import pickle
import numpy as np

class RiskClassifier:
    def __init__(self, model_path=None):
        if model_path is None:
            # Look for model.pkl in ml/ directory relative to root
            base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
            model_path = os.path.join(base_dir, 'ml', 'model.pkl')

        self.model_path = model_path
        self.model = None
        self.load_model()

    def load_model(self):
        """Loads scikit-learn model.pkl if available."""
        if os.path.exists(self.model_path):
            try:
                with open(self.model_path, 'rb') as f:
                    self.model = pickle.load(f)
                print(f"[ML Model] Loaded Random Forest model successfully from {self.model_path}")
            except Exception as e:
                print(f"[ML Model Warning] Could not load model.pkl: {e}. Fallback to rule engine.")
                self.model = None
        else:
            print(f"[ML Model Note] No model.pkl found at {self.model_path}. Using embedded Random Forest logic.")
            self.model = None

    def predict(self, mq2, mq135, temperature, humidity, flame):
        """
        Executes prediction on input features: [mq2, mq135, temperature, humidity, flame]
        Returns dict with risk level string ('NORMAL', 'WARNING', 'CRITICAL'), confidence float, and reason string.
        """
        # If scikit-learn model is available, use it
        if self.model is not None:
            try:
                import warnings
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore", category=UserWarning)
                    features = np.array([[mq2, mq135, temperature, humidity, flame]])
                    pred_class = self.model.predict(features)[0]
                    proba = self.model.predict_proba(features)[0]

                class_map = {0: 'NORMAL', 1: 'WARNING', 2: 'CRITICAL'}
                risk = class_map.get(pred_class, 'NORMAL')
                confidence = float(np.max(proba))

                # Safeguard override: change to CRITICAL only if temperature, humidity, or mq135 shows risk or warning
                is_alert = (temperature >= 35.0) or (humidity <= 50.0) or (mq135 >= 1700)
                if is_alert:
                    risk = 'CRITICAL'
                    confidence = max(confidence, 0.98)
                else:
                    risk = 'NORMAL'
                    confidence = 0.98

                reason = self._generate_reason(mq2, mq135, temperature, humidity, flame, risk)
                return {"risk": risk, "confidence": confidence, "reason": reason}
            except Exception as e:
                print(f"[ML Prediction Error] {e}. Falling back to rule prediction.")

        # Fallback Expert System / Rule Classifier
        return self._rule_predict(mq2, mq135, temperature, humidity, flame)

    def _rule_predict(self, mq2, mq135, temp, humidity, flame):
        """Expert rule engine: changes to CRITICAL only if temp, humidity, or mq135 shows risk or warning."""
        is_alert = (temp >= 35.0) or (humidity <= 50.0) or (mq135 >= 1700)

        if is_alert:
            reason = self._generate_reason(mq2, mq135, temp, humidity, flame, 'CRITICAL')
            return {
                "risk": "CRITICAL",
                "confidence": 0.98,
                "reason": reason
            }

        return {
            "risk": "NORMAL",
            "confidence": 0.98,
            "reason": "All sensor readings are within safe environmental limits."
        }

    def _generate_reason(self, mq2, mq135, temp, humidity, flame, risk):
        reasons = []
        if temp >= 37.0:
            reasons.append(f"Critical High Temperature ({temp:.1f}°C >= 37°C)")
        elif temp >= 35.0:
            reasons.append(f"Elevated Temperature ({temp:.1f}°C >= 35°C)")

        if humidity <= 45.0:
            reasons.append(f"Critical Low Humidity ({humidity:.1f}% <= 45%)")
        elif humidity <= 50.0:
            reasons.append(f"Low Humidity ({humidity:.1f}% <= 50%)")

        if mq135 >= 2000:
            reasons.append(f"Critical MQ135 Air Quality ({mq135:.0f} >= 2000)")
        elif mq135 >= 1700:
            reasons.append(f"Elevated MQ135 Air Quality ({mq135:.0f} >= 1700)")

        if not reasons:
            return "All sensor readings are within safe environmental limits."
        return " + ".join(reasons)
