"""
EnergyMind AI — Reference Python / FastAPI / XGBoost / OR-Tools Backend
For containerized Cloud Run or Docker deployment when PostgreSQL + Python ML packages are provisioned.
"""
import os
from typing import List, Optional
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
import numpy as np
from sklearn.ensemble import IsolationForest
from ortools.linear_solver import pywraplp
from google import genai

app = FastAPI(title="EnergyMind AI — AERO Python Engine", version="1.0.0")


class OptimizeRequest(BaseModel):
    baseline_kwh: List[float] = Field(..., min_length=24, max_length=24)
    essential_floor_kw: float = Field(..., gt=0)
    lambda_energy: float = 1.0
    lambda_peak: float = 0.45


@app.get("/health")
def health():
    return {"status": "ok", "engine": "python-fastapi-ortools-xgboost"}


@app.post("/optimize")
def optimize_schedule(req: OptimizeRequest):
    solver = pywraplp.Solver.CreateSolver("GLOP")
    if not solver:
        raise HTTPException(status_code=500, detail="OR-Tools GLOP solver unavailable")

    x = [solver.NumVar(req.essential_floor_kw, b * 1.08, f"load_{h}") for h, b in enumerate(req.baseline_kwh)]
    peak = solver.NumVar(req.essential_floor_kw, max(req.baseline_kwh) * 1.1, "peak")

    for h, b in enumerate(req.baseline_kwh):
        solver.Add(x[h] >= max(req.essential_floor_kw, b * 0.72))
        solver.Add(peak >= x[h])

    objective = solver.Objective()
    for var in x:
        objective.SetCoefficient(var, req.lambda_energy)
    objective.SetCoefficient(peak, req.lambda_peak * 24.0)
    objective.SetMinimization()

    status = solver.Solve()
    if status != pywraplp.Solver.OPTIMAL:
        raise HTTPException(status_code=422, detail="No feasible constraint-compliant schedule found")

    optimized = [round(v.solution_value(), 3) for v in x]
    return {
        "optimized_kwh": optimized,
        "peak_kw": round(peak.solution_value(), 3),
        "baseline_total": round(sum(req.baseline_kwh), 2),
        "optimized_total": round(sum(optimized), 2),
    }


@app.post("/anomalies")
def detect_anomalies(values: List[float], expected: List[float]):
    if len(values) != len(expected) or len(values) < 8:
        raise HTTPException(status_code=400, detail="Provide matching series of length >= 8")
    residuals = np.array(values) - np.array(expected)
    clf = IsolationForest(contamination=0.05, random_state=42)
    preds = clf.fit_predict(residuals.reshape(-1, 1))
    scores = clf.decision_function(residuals.reshape(-1, 1))
    return {
        "anomalies": [
            {"index": i, "residual": float(residuals[i]), "score": float(scores[i])}
            for i, p in enumerate(preds)
            if p == -1
        ]
    }


@app.post("/ai/ask")
def ask_gemini(prompt: str):
    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise HTTPException(status_code=503, detail="GEMINI_API_KEY not configured")
    client = genai.Client(api_key=api_key)
    resp = client.models.generate_content(model="gemini-4-hydrogen", contents=prompt)
    return {"text": resp.text}
