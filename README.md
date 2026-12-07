# EnergyMind AI — Adaptive Energy Intelligence Platform

EnergyMind AI is a full-stack research platform for intelligent building energy prediction, contextual waste detection, constraint-aware optimization, and adaptive model governance powered by the **AERO (Adaptive Energy Regulation and Optimization)** framework and **Context-Drift Gate (CDG)**.

## Architecture Overview

1. **Live Full-Stack Application (Port 3000)**
   - **Frontend**: React 19, TypeScript, Tailwind CSS v4, Recharts, Lucide icons, `react-markdown`.
   - **Backend**: Node.js + Express (`server.ts`) exposing REST + SSE streaming endpoints (`/api/*`).
   - **Database**: SQLite (`better-sqlite3`) with automatic schema migrations across 14 relational tables (`users`, `buildings`, `datasets`, `energy_readings`, `forecasts`, `anomalies`, `recommendations`, `experiments`, `experiment_results`, `model_versions`, `learning_events`, `chat_sessions`, `chat_messages`, `user_settings`).
   - **AI Provider**: Server-side `@google/genai` SDK (`GeminiProvider` primary with `gemini-4-hydrogen` / `gemini-3.1-flash-lite`, plus optional `OpenAIProvider` abstraction).
   - **ML & Optimization Pipeline (`server/aeroEngine.ts`)**:
     - **Stage 1 (Context Learning)**: Cyclical time encodings, operating schedules, heating/cooling degree deltas, occupancy, holidays, special events, and autoregressive lags.
     - **Stage 2 (Demand Prediction)**: Chronological train/validation/test split (zero temporal leakage) using Ridge Regression + Gradient-Boosted Stumps with empirical conformal `[p10, p90]` uncertainty intervals and cadence enforcement (`hourly`, `daily`, `monthly`).
     - **Stage 3 (Waste Detection)**: Multi-tree Isolation Forest coupled with contextual residual classification (`waste` vs `justified_event` vs `sensor_spike`).
     - **Stage 4 (Constraint-Aware Optimization)**: Projected coordinate-descent solver minimizing `J = λE·Energy + λP·PeakPenalty + λC·ComfortPenalty + λV·ServicePenalty` while strictly enforcing comfort bands and essential service floors.
     - **Stage 5 & Original Component (Context-Drift Gate + Confidence-Aware Adaptation)**: Monitors residual shifts across an evidence window to distinguish persistent distribution drift from transient anomalies, applying `θ(t+1) = θ(t) − η(t)·∇L(t)`.

2. **Python / FastAPI Reference Deployment (`/python_backend`)**
   - Because the preview container runs Node.js without Python ML wheels (`fastapi`, `ortools`, `xgboost`, `scikit-learn`), a production-ready Python/FastAPI/OR-Tools/XGBoost microservice configuration (`Dockerfile`, `requirements.txt`, `app/main.py`) is provided under `/python_backend` for containerized Docker/Cloud Run deployment with PostgreSQL.

## Environment Variables

Configure via server environment / Secrets panel (never expose secrets to browser code):

- `GEMINI_API_KEY`: Required for EnergyMind Intelligence (`@google/genai`).
- `OPENAI_API_KEY`: Optional secondary provider key.
- `DATABASE_PATH`: Optional SQLite path (defaults to `./data/energymind.db`).

## Running & Testing

```bash
npm run dev      # Start full-stack Express + Vite server on port 3000
npm run test     # Run Vitest unit & API integration test suite
npm run lint     # TypeScript typecheck (tsc --noEmit)
npm run build    # Production Vite frontend build
```
