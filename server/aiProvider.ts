import { GoogleGenAI, Type, type FunctionDeclaration } from '@google/genai';
import type Database from 'better-sqlite3';
import type { Building, Dataset, LearningEvent, ModelVersion, Recommendation, UserSettings } from '../src/types.ts';

export interface AIStreamCallbacks {
  onToolCall?: (name: string, args: Record<string, unknown>, result: unknown) => void;
  onToken: (text: string) => void;
  onDone: (fullText: string, toolCalls: { name: string; args: Record<string, unknown>; result: unknown }[]) => void;
  onError: (errMessage: string, code?: string) => void;
}

export interface ChatTurnInput {
  sessionId: number;
  buildingId: number | null;
  history: { role: 'user' | 'assistant'; content: string }[];
  message: string;
}

export interface AIProvider {
  readonly name: 'gemini' | 'openai';
  isConfigured(): boolean;
  streamChat(input: ChatTurnInput, callbacks: AIStreamCallbacks): Promise<void>;
}

export function isGeminiKeyConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY' && key.length > 10);
}

export function isOpenAIKeyConfigured(): boolean {
  const key = process.env.OPENAI_API_KEY?.trim();
  return Boolean(key && key.length > 10);
}

// Controlled backend tool execution with strict validation
export function executeEnergyMindTool(
  db: Database.Database,
  toolName: string,
  rawArgs: Record<string, unknown>,
  fallbackBuildingId: number | null
): unknown {
  const parsedId =
    typeof rawArgs.building_id === 'number' && Number.isInteger(rawArgs.building_id) && rawArgs.building_id > 0
      ? rawArgs.building_id
      : fallbackBuildingId;

  const buildings = db.prepare('SELECT * FROM buildings ORDER BY id ASC').all() as Building[];
  const building =
    (parsedId ? buildings.find((b) => b.id === parsedId) : undefined) ?? buildings[0];

  if (!building) {
    return { available: false, message: 'No building profiles exist in the database yet.' };
  }

  const latestDataset = db
    .prepare('SELECT * FROM datasets WHERE building_id = ? ORDER BY id DESC LIMIT 1')
    .get(building.id) as Dataset | undefined;

  switch (toolName) {
    case 'get_building_profile': {
      return {
        available: true,
        building,
        all_buildings: buildings.map((b) => ({
          id: b.id,
          name: b.name,
          type: b.building_type,
          area_sqm: b.area_sqm,
        })),
      };
    }

    case 'get_energy_summary': {
      if (!latestDataset) {
        return { available: false, building_name: building.name, message: 'No dataset has been ingested for this building yet.' };
      }
      const stats = db
        .prepare(
          `SELECT
            COUNT(*) as reading_count,
            ROUND(SUM(energy_kwh), 2) as total_energy_kwh,
            ROUND(AVG(energy_kwh), 2) as avg_energy_kwh,
            ROUND(MAX(energy_kwh), 2) as peak_energy_kwh,
            ROUND(MIN(energy_kwh), 2) as min_energy_kwh,
            SUM(CASE WHEN is_anomaly = 1 THEN 1 ELSE 0 END) as anomaly_count
           FROM energy_readings WHERE dataset_id = ?`
        )
        .get(latestDataset.id) as Record<string, number>;

      const activeModel = db
        .prepare('SELECT version_tag, algorithm, val_mae, val_rmse, accuracy_pct, cadence FROM model_versions WHERE building_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1')
        .get(building.id) as Partial<ModelVersion> | undefined;

      return {
        available: true,
        building_name: building.name,
        building_type: building.building_type,
        dataset_name: latestDataset.name,
        source_type: latestDataset.source_type,
        cadence: latestDataset.cadence,
        data_quality_score: latestDataset.quality_score,
        time_window: { start: latestDataset.start_timestamp, end: latestDataset.end_timestamp },
        metrics: stats,
        active_model: activeModel ?? null,
      };
    }

    case 'get_energy_forecast': {
      if (!latestDataset) {
        return { available: false, message: 'No dataset available to forecast.' };
      }
      const horizonLimit =
        typeof rawArgs.horizon_hours === 'number' && rawArgs.horizon_hours > 0 && rawArgs.horizon_hours <= 720
          ? rawArgs.horizon_hours
          : 24;

      const rows = db
        .prepare(
          `SELECT horizon_hours, target_timestamp, predicted_kwh, lower_bound_kwh, upper_bound_kwh, mae, rmse
           FROM forecasts WHERE dataset_id = ? AND horizon_hours <= ? ORDER BY horizon_hours ASC`
        )
        .all(latestDataset.id, horizonLimit);

      return {
        available: rows.length > 0,
        building_name: building.name,
        source_type: latestDataset.source_type,
        cadence: latestDataset.cadence,
        note:
          latestDataset.cadence === 'monthly'
            ? 'Dataset cadence is monthly; only monthly predictions are valid (hourly predictions disabled).'
            : 'Forecast generated using time-based chronological split with conformal uncertainty bounds.',
        forecasts: rows,
      };
    }

    case 'get_anomalies': {
      if (!latestDataset) {
        return { available: false, message: 'No dataset available for anomaly inspection.' };
      }
      const limit = typeof rawArgs.limit === 'number' && rawArgs.limit > 0 && rawArgs.limit <= 30 ? rawArgs.limit : 12;
      const rows = db
        .prepare(
          `SELECT timestamp, actual_kwh, expected_kwh, residual_kwh, isolation_score, classification, severity, context_note
           FROM anomalies WHERE dataset_id = ? ORDER BY timestamp DESC LIMIT ?`
        )
        .all(latestDataset.id, limit);

      return {
        available: true,
        building_name: building.name,
        source_type: latestDataset.source_type,
        total_anomalies: rows.length,
        anomalies: rows,
      };
    }

    case 'get_optimization_results': {
      if (!latestDataset) {
        return { available: false, message: 'No optimization records available yet.' };
      }
      const recs = db
        .prepare(
          `SELECT title, category, description, estimated_savings_kwh, estimated_savings_pct, peak_reduction_kw, comfort_impact, service_impact, status
           FROM recommendations WHERE dataset_id = ? ORDER BY estimated_savings_kwh DESC`
        )
        .all(latestDataset.id) as Recommendation[];

      const totalSavingsKwh = Number(recs.reduce((a, r) => a + r.estimated_savings_kwh, 0).toFixed(2));
      const totalSavingsPct = Number(recs.reduce((a, r) => a + r.estimated_savings_pct, 0).toFixed(2));

      return {
        available: recs.length > 0,
        building_name: building.name,
        source_type: latestDataset.source_type,
        total_estimated_monthly_savings_kwh: totalSavingsKwh,
        estimated_savings_pct: totalSavingsPct,
        recommendations: recs,
      };
    }

    case 'get_learning_history': {
      const events = db
        .prepare(
          `SELECT event_type, drift_statistic, threshold, residual_mean, residual_std, confidence_score,
                  data_quality_score, learning_rate_eta, parameter_delta_norm, trigger_reason, action_taken, created_at
           FROM learning_events WHERE building_id = ? ORDER BY id DESC LIMIT 10`
        )
        .all(building.id) as LearningEvent[];

      const versions = db
        .prepare(
          `SELECT version_tag, algorithm, train_mae, val_mae, test_mae, val_rmse, accuracy_pct, training_rows, cadence, is_active, created_at
           FROM model_versions WHERE building_id = ? ORDER BY id DESC LIMIT 5`
        )
        .all(building.id) as ModelVersion[];

      return {
        available: true,
        building_name: building.name,
        model_versions: versions,
        cdg_learning_events: events,
      };
    }

    case 'generate_research_report': {
      const exps = db
        .prepare(
          `SELECT e.name, e.method, e.created_at, r.*
           FROM experiments e
           JOIN experiment_results r ON r.experiment_id = e.id
           WHERE e.building_id = ?
           ORDER BY e.id DESC LIMIT 10`
        )
        .all(building.id);

      return {
        available: true,
        building,
        dataset: latestDataset ?? null,
        experiments: exps,
        note: 'Report contains strictly measured/simulated database experiment metrics with zero fabricated values.',
      };
    }

    default:
      return { available: false, error: `Unknown tool: ${toolName}` };
  }
}

const TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'get_energy_summary',
    description: 'Get total, average, peak consumption, active model accuracy, and data source type (real/simulated/demo) for a building.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        building_id: { type: Type.INTEGER, description: 'Optional building ID. Omit to use currently active building.' },
      },
    },
  },
  {
    name: 'get_energy_forecast',
    description: 'Get multi-horizon demand predictions (1h, 6h, 24h or monthly) with conformal uncertainty bounds.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        building_id: { type: Type.INTEGER, description: 'Optional building ID.' },
        horizon_hours: { type: Type.INTEGER, description: 'Forecast horizon in hours (default 24).' },
      },
    },
  },
  {
    name: 'get_anomalies',
    description: 'Get recent Isolation Forest anomaly detections including residuals, severity, and waste vs justified_event context classification.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        building_id: { type: Type.INTEGER, description: 'Optional building ID.' },
        limit: { type: Type.INTEGER, description: 'Maximum anomalies to return (1-30).' },
      },
    },
  },
  {
    name: 'get_building_profile',
    description: 'Get building metadata, operating hours, comfort temperature bounds, essential service load floor, and list of all buildings.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        building_id: { type: Type.INTEGER, description: 'Optional building ID.' },
      },
    },
  },
  {
    name: 'get_optimization_results',
    description: 'Get constraint-aware AERO optimization recommendations, estimated kWh/percentage savings, and comfort/service compliance.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        building_id: { type: Type.INTEGER, description: 'Optional building ID.' },
      },
    },
  },
  {
    name: 'get_learning_history',
    description: 'Get AERO model versions, Context-Drift Gate (CDG) drift statistics, rejected transient anomalies, and confidence-aware learning rates.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        building_id: { type: Type.INTEGER, description: 'Optional building ID.' },
      },
    },
  },
  {
    name: 'generate_research_report',
    description: 'Retrieve actual experiment results and ablation comparisons for generating a scientific research summary.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        building_id: { type: Type.INTEGER, description: 'Optional building ID.' },
      },
    },
  },
];

export const MODEL_REGISTRY = {
  channel_a: {
    primary: 'gemini-4-hydrogen',
    fast: 'gemini-3.1-flash-lite',
    costPer1kInputUsd: 0.00025,
    costPer1kOutputUsd: 0.001,
  },
  channel_b: {
    primary: 'gpt-4o-mini',
    fast: 'gpt-4o-mini',
    costPer1kInputUsd: 0.00015,
    costPer1kOutputUsd: 0.0006,
  },
} as const;

export interface RoutedCompletionResult {
  text: string;
  channelUsed: 'channel_a' | 'channel_b' | 'deterministic';
  tokensIn: number;
  tokensOut: number;
  estimatedCostUsd: number;
  latencyMs: number;
}

export async function invokeRoutedCompletion(opts: {
  preferredChannel: 'auto' | 'channel_a' | 'channel_b';
  taskComplexity: 'standard' | 'lightweight';
  allowFailover: boolean;
  systemPrompt: string;
  userPrompt: string;
  jsonMode?: boolean;
}): Promise<RoutedCompletionResult> {
  const start = Date.now();
  const chanAConfigured = isGeminiKeyConfigured();
  const chanBConfigured = isOpenAIKeyConfigured();

  const tryChannelA = async (): Promise<RoutedCompletionResult> => {
    const model = opts.taskComplexity === 'lightweight' ? MODEL_REGISTRY.channel_a.fast : MODEL_REGISTRY.channel_a.primary;
    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const resp = await withRetry(
      () =>
        Promise.race([
          ai.models.generateContent({
            model,
            contents: opts.userPrompt,
            config: {
              systemInstruction: opts.systemPrompt,
              ...(opts.jsonMode ? { responseMimeType: 'application/json' } : {}),
            },
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Intelligence channel request timed out.')), 9000)
          ),
        ]),
      1
    );
    const usage = resp.usageMetadata;
    const tokensIn = usage?.promptTokenCount ?? Math.ceil((opts.systemPrompt.length + opts.userPrompt.length) / 4);
    const tokensOut = usage?.candidatesTokenCount ?? Math.ceil((resp.text?.length ?? 0) / 4);
    const cost = Number(
      (
        (tokensIn / 1000) * MODEL_REGISTRY.channel_a.costPer1kInputUsd +
        (tokensOut / 1000) * MODEL_REGISTRY.channel_a.costPer1kOutputUsd
      ).toFixed(6)
    );
    return {
      text: resp.text ?? '',
      channelUsed: 'channel_a',
      tokensIn,
      tokensOut,
      estimatedCostUsd: cost,
      latencyMs: Date.now() - start,
    };
  };

  const tryChannelB = async (): Promise<RoutedCompletionResult> => {
    const model = MODEL_REGISTRY.channel_b.primary;
    const resp = await withRetry(async () => {
      const r = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model,
          ...(opts.jsonMode ? { response_format: { type: 'json_object' } } : {}),
          messages: [
            { role: 'system', content: opts.systemPrompt },
            { role: 'user', content: opts.userPrompt },
          ],
        }),
      });
      if (!r.ok) {
        const txt = await r.text();
        throw new Error(`Channel B HTTP ${r.status}: ${txt}`);
      }
      return r.json() as Promise<{
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      }>;
    });
    const text = resp.choices?.[0]?.message?.content ?? '';
    const tokensIn = resp.usage?.prompt_tokens ?? Math.ceil((opts.systemPrompt.length + opts.userPrompt.length) / 4);
    const tokensOut = resp.usage?.completion_tokens ?? Math.ceil(text.length / 4);
    const cost = Number(
      (
        (tokensIn / 1000) * MODEL_REGISTRY.channel_b.costPer1kInputUsd +
        (tokensOut / 1000) * MODEL_REGISTRY.channel_b.costPer1kOutputUsd
      ).toFixed(6)
    );
    return {
      text,
      channelUsed: 'channel_b',
      tokensIn,
      tokensOut,
      estimatedCostUsd: cost,
      latencyMs: Date.now() - start,
    };
  };

  let target: 'channel_a' | 'channel_b' | null = null;
  if (opts.preferredChannel === 'channel_a') {
    target = chanAConfigured ? 'channel_a' : null;
  } else if (opts.preferredChannel === 'channel_b') {
    target = chanBConfigured ? 'channel_b' : null;
  } else {
    // Auto routing: Channel A primary for general/deep reasoning; Channel B optionally when configured for lightweight tasks
    if (chanAConfigured) target = 'channel_a';
    else if (chanBConfigured) target = 'channel_b';
  }

  if (!target) {
    if (opts.allowFailover) {
      if (chanAConfigured) target = 'channel_a';
      else if (chanBConfigured) target = 'channel_b';
    }
  }

  if (!target) {
    throw new Error('No configured AI intelligence channel is currently active on the server.');
  }

  try {
    return target === 'channel_a' ? await tryChannelA() : await tryChannelB();
  } catch (err) {
    if (opts.allowFailover) {
      const fallback = target === 'channel_a' ? (chanBConfigured ? 'channel_b' : null) : (chanAConfigured ? 'channel_a' : null);
      if (fallback) {
        return fallback === 'channel_a' ? await tryChannelA() : await tryChannelB();
      }
    }
    throw err;
  }
}

export async function testChannelHealth(channel: 'channel_a' | 'channel_b'): Promise<{ healthy: boolean; note: string; latencyMs: number }> {
  const start = Date.now();
  if (channel === 'channel_a') {
    if (!isGeminiKeyConfigured()) {
      return { healthy: false, note: 'Primary Intelligence Channel server credential is not configured.', latencyMs: 0 };
    }
    try {
      const res = await invokeRoutedCompletion({
        preferredChannel: 'channel_a',
        taskComplexity: 'lightweight',
        allowFailover: false,
        systemPrompt: 'Respond with OK.',
        userPrompt: 'Health check ping.',
      });
      return {
        healthy: Boolean(res.text),
        note: `Verified live response (${res.latencyMs} ms)`,
        latencyMs: res.latencyMs,
      };
    } catch (err) {
      return {
        healthy: false,
        note: `Health probe failed (${err instanceof Error ? err.message.slice(0, 90) : 'Error'})`,
        latencyMs: Date.now() - start,
      };
    }
  }

  if (!isOpenAIKeyConfigured()) {
    return { healthy: false, note: 'Secondary Intelligence Channel server credential is not configured.', latencyMs: 0 };
  }
  try {
    const res = await invokeRoutedCompletion({
      preferredChannel: 'channel_b',
      taskComplexity: 'lightweight',
      allowFailover: false,
      systemPrompt: 'Respond with OK.',
      userPrompt: 'Health check ping.',
    });
    return {
      healthy: Boolean(res.text),
      note: `Verified live response (${res.latencyMs} ms)`,
      latencyMs: res.latencyMs,
    };
  } catch (err) {
    return {
      healthy: false,
      note: `Health probe failed (${err instanceof Error ? err.message.slice(0, 90) : 'Error'})`,
      latencyMs: Date.now() - start,
    };
  }
}

const SYSTEM_INSTRUCTION = `You are EnergyMind AI — Multi-Agent Intelligence, the scientific AI system inside EnergyMind AI (Adaptive AI for Intelligent Building Energy Management).

Your role is to assist researchers, facility engineers, and data scientists with building energy analytics, demand forecasting, anomaly diagnosis, AERO optimization, Context-Drift Gate (CDG) behavior, and experimental reporting.

Strict Scientific Integrity & Branding Rules:
1. NEVER mention any external AI provider or third-party model brand names in responses. Refer to yourself strictly as EnergyMind AI — Multi-Agent Intelligence.
2. ALWAYS call the provided backend tools to inspect real database numbers before answering questions about building consumption, forecasts, anomalies, optimization results, learning history, or experiments.
3. NEVER fabricate energy readings, savings percentages, model accuracy, MAE/RMSE values, or experimental results.
4. Explicitly state the data origin ("demo data", "simulated data", or "real dataset") returned by the tools.
5. If requested data is missing or unavailable (e.g., hourly forecast on a monthly dataset, or no experiments run yet), state clearly that it is unavailable.
6. Format technical explanations cleanly using Markdown, concise equations or bulleted findings, and exact units (kWh, kW, °C, %).`;

async function withRetry<T>(fn: () => Promise<T>, retries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = msg.includes('429') || msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('ECONNRESET');
      if (!isTransient || attempt === retries) break;
      await new Promise((res) => setTimeout(res, 600 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

export class GeminiProvider implements AIProvider {
  readonly name = 'gemini' as const;
  private db: Database.Database;
  private model: string;

  constructor(db: Database.Database, model: string = MODEL_REGISTRY.channel_a.primary) {
    this.db = db;
    this.model = model;
  }

  isConfigured(): boolean {
    return isGeminiKeyConfigured();
  }

  async streamChat(input: ChatTurnInput, callbacks: AIStreamCallbacks): Promise<void> {
    if (!this.isConfigured()) {
      callbacks.onError(
        'Primary AI Intelligence Channel server credential is not configured. Configure server-side environment secrets to enable live AI chat inference.',
        'MISSING_API_KEY'
      );
      return;
    }

    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const contents: { role: string; parts: Record<string, unknown>[] }[] = input.history.map((h) => ({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: h.content }],
    }));
    contents.push({
      role: 'user',
      parts: [{ text: input.message }],
    });

    const executedTools: { name: string; args: Record<string, unknown>; result: unknown }[] = [];

    try {
      // Phase 1: Tool-resolution loop (up to 3 hops)
      let currentContents = [...contents];
      for (let hop = 0; hop < 3; hop++) {
        const turnResp = await withRetry(() =>
          ai.models.generateContent({
            model: this.model,
            contents: currentContents as never,
            config: {
              systemInstruction: SYSTEM_INSTRUCTION,
              tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
            },
          })
        );

        const candidateContent = turnResp.candidates?.[0]?.content;
        const fnCalls = turnResp.functionCalls;

        if (!fnCalls || fnCalls.length === 0) {
          const text = turnResp.text ?? '';
          if (text) {
            const chunks = text.match(/[\s\S]{1,28}/g) ?? [text];
            for (const c of chunks) {
              callbacks.onToken(c);
              await new Promise((r) => setTimeout(r, 12));
            }
            callbacks.onDone(text, executedTools);
            return;
          }
          break;
        }

        if (candidateContent) {
          currentContents.push(candidateContent as never);
        }

        const fnResponseParts: Record<string, unknown>[] = [];
        for (const call of fnCalls) {
          const safeArgs = (call.args ?? {}) as Record<string, unknown>;
          const result = executeEnergyMindTool(this.db, call.name ?? '', safeArgs, input.buildingId);
          executedTools.push({ name: call.name ?? '', args: safeArgs, result });
          callbacks.onToolCall?.(call.name ?? '', safeArgs, result);
          fnResponseParts.push({
            functionResponse: {
              id: call.id,
              name: call.name,
              response: { result },
            },
          });
        }

        currentContents.push({
          role: 'user',
          parts: fnResponseParts,
        });
      }

      // Phase 2: Stream final grounded explanation
      const stream = await withRetry(() =>
        ai.models.generateContentStream({
          model: this.model,
          contents: currentContents as never,
          config: {
            systemInstruction: SYSTEM_INSTRUCTION,
          },
        })
      );

      let fullText = '';
      for await (const chunk of stream) {
        const chunkText = chunk.text ?? '';
        if (chunkText) {
          fullText += chunkText;
          callbacks.onToken(chunkText);
        }
      }
      callbacks.onDone(fullText, executedTools);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'AI Intelligence request failed.';
      callbacks.onError(msg, 'AI_CHANNEL_ERROR');
    }
  }
}

export class OpenAIProvider implements AIProvider {
  readonly name = 'openai' as const;
  private db: Database.Database;
  private model: string;

  constructor(db: Database.Database, model: string = MODEL_REGISTRY.channel_b.primary) {
    this.db = db;
    this.model = model;
  }

  isConfigured(): boolean {
    return isOpenAIKeyConfigured();
  }

  async streamChat(input: ChatTurnInput, callbacks: AIStreamCallbacks): Promise<void> {
    if (!this.isConfigured()) {
      callbacks.onError(
        'Secondary AI Intelligence Channel credential is not configured on the server.',
        'MISSING_API_KEY'
      );
      return;
    }

    try {
      const summary = executeEnergyMindTool(this.db, 'get_energy_summary', {}, input.buildingId);
      const recs = executeEnergyMindTool(this.db, 'get_optimization_results', {}, input.buildingId);
      const contextPayload = JSON.stringify({ summary, recs });

      const resp = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages: [
            { role: 'system', content: `${SYSTEM_INSTRUCTION}\n\nDatabase Context:\n${contextPayload}` },
            ...input.history,
            { role: 'user', content: input.message },
          ],
        }),
      });

      if (!resp.ok) {
        const errText = await resp.text();
        callbacks.onError(`Intelligence Channel B returned HTTP ${resp.status}: ${errText}`, 'AI_CHANNEL_ERROR');
        return;
      }

      const data = (await resp.json()) as { choices?: { message?: { content?: string } }[] };
      const text = data.choices?.[0]?.message?.content ?? 'No response returned from intelligence channel.';
      callbacks.onToken(text);
      callbacks.onDone(text, [{ name: 'get_energy_summary', args: {}, result: summary }]);
    } catch (err: unknown) {
      callbacks.onError(err instanceof Error ? err.message : 'Intelligence channel request failed.', 'AI_CHANNEL_ERROR');
    }
  }
}

export function createAIProvider(db: Database.Database, settings: UserSettings): AIProvider {
  if (settings.ai_provider === 'openai' && isOpenAIKeyConfigured()) {
    return new OpenAIProvider(db, settings.openai_model || MODEL_REGISTRY.channel_b.primary);
  }
  return new GeminiProvider(db, settings.gemini_model || MODEL_REGISTRY.channel_a.primary);
}
