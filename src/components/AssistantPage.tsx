import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  Bot,
  Check,
  Copy,
  Database,
  Loader2,
  MessageSquarePlus,
  Send,
  Terminal,
  Trash2,
  Wrench,
} from 'lucide-react';
import { apiDelete, apiGet, apiPost, getAuthFetchHeaders } from '../lib/api';
import type { AIStatusResponse, Building, ChatMessage, ChatSession } from '../types';

const SUGGESTED_PROMPTS = [
  'Analyze my building energy usage.',
  "Predict tomorrow's electricity demand.",
  'Explain the detected anomalies.',
  'Suggest energy optimization strategies.',
  'Explain how AERO learns.',
  'Compare two building profiles.',
  'Generate an experiment report.',
];

interface AssistantPageProps {
  building: Building | null;
}

export const AssistantPage: React.FC<AssistantPageProps> = ({ building }) => {
  const [aiStatus, setAiStatus] = useState<AIStatusResponse | null>(null);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [streamingText, setStreamingText] = useState('');
  const [activeTools, setActiveTools] = useState<{ name: string; args: Record<string, unknown> }[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);

  const loadSessionsAndStatus = async () => {
    try {
      const [statusRes, sessRes] = await Promise.all([
        apiGet<AIStatusResponse>('/api/ai/status'),
        apiGet<{ sessions: ChatSession[] }>('/api/chat/sessions'),
      ]);
      setAiStatus(statusRes);
      setSessions(sessRes.sessions);
      if (sessRes.sessions.length > 0 && !activeSessionId) {
        setActiveSessionId(sessRes.sessions[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to initialize EnergyMind Intelligence.');
    }
  };

  useEffect(() => {
    void loadSessionsAndStatus();
  }, []);

  useEffect(() => {
    if (!activeSessionId) {
      setMessages([]);
      return;
    }
    apiGet<{ messages: ChatMessage[] }>(`/api/chat/sessions/${activeSessionId}/messages`)
      .then((res) => setMessages(res.messages))
      .catch(() => setMessages([]));
  }, [activeSessionId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingText]);

  const handleNewConversation = async () => {
    setError(null);
    const res = await apiPost<{ session: ChatSession }>('/api/chat/sessions', {
      buildingId: building?.id ?? null,
      title: 'New Research Session',
    });
    setSessions((prev) => [res.session, ...prev]);
    setActiveSessionId(res.session.id);
    setMessages([]);
  };

  const handleClearConversation = async () => {
    if (!activeSessionId) return;
    await apiDelete(`/api/chat/sessions/${activeSessionId}`);
    const remaining = sessions.filter((s) => s.id !== activeSessionId);
    setSessions(remaining);
    setActiveSessionId(remaining[0]?.id ?? null);
    setMessages([]);
  };

  const handleCopy = (text: string, id: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleSend = async (promptOverride?: string) => {
    const text = (promptOverride ?? input).trim();
    if (!text || isStreaming) return;

    setError(null);
    setInput('');
    setIsStreaming(true);
    setStreamingText('');
    setActiveTools([]);

    const optimisticUserMsg: ChatMessage = {
      id: Date.now(),
      session_id: activeSessionId ?? 0,
      role: 'user',
      content: text,
      tool_calls_json: null,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUserMsg]);

    try {
      const resp = await fetch('/api/chat/stream', {
        method: 'POST',
        credentials: 'include',
        headers: getAuthFetchHeaders(),
        body: JSON.stringify({
          sessionId: activeSessionId || undefined,
          buildingId: building?.id ?? null,
          message: text,
        }),
      });

      if (!resp.ok || !resp.body) {
        const errBody = await resp.json().catch(() => ({}));
        throw new Error((errBody as { error?: string }).error || `HTTP ${resp.status}`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let resolvedSessionId = activeSessionId;
      let accumulatedText = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          const lines = frame.split('\n');
          let evtName = 'message';
          let dataStr = '';
          for (const line of lines) {
            if (line.startsWith('event:')) evtName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
          }
          if (!dataStr) continue;
          const payload = JSON.parse(dataStr);

          if (evtName === 'session') {
            resolvedSessionId = payload.sessionId;
            setActiveSessionId(payload.sessionId);
          } else if (evtName === 'tool') {
            setActiveTools((prev) => [...prev, { name: payload.name, args: payload.args }]);
          } else if (evtName === 'token') {
            accumulatedText += payload.text;
            setStreamingText(accumulatedText);
          } else if (evtName === 'error') {
            setError(payload.error || 'EnergyMind AI Intelligence encountered an error.');
          } else if (evtName === 'done') {
            if (resolvedSessionId) {
              const [sessRes, msgRes] = await Promise.all([
                apiGet<{ sessions: ChatSession[] }>('/api/chat/sessions'),
                apiGet<{ messages: ChatMessage[] }>(`/api/chat/sessions/${resolvedSessionId}/messages`),
              ]);
              setSessions(sessRes.sessions);
              setMessages(msgRes.messages);
            }
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Streaming request failed.');
    } finally {
      setIsStreaming(false);
      setStreamingText('');
      setActiveTools([]);
    }
  };

  const isKeyMissing = aiStatus && !aiStatus.activeModelConfirmed;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 h-[calc(100vh-8.5rem)] min-h-[540px]">
      {/* Conversation History Sidebar */}
      <aside className="lg:col-span-3 bg-[#0C121D] border border-slate-800/80 rounded-lg flex flex-col overflow-hidden">
        <div className="p-3.5 border-b border-slate-800/80 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-200">Conversations</span>
          <button
            onClick={handleNewConversation}
            className="px-2.5 py-1.5 text-xs font-medium bg-cyan-500 text-slate-950 rounded hover:bg-cyan-400 transition-colors inline-flex items-center gap-1 cursor-pointer"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" />
            New
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {sessions.length === 0 ? (
            <div className="p-4 text-xs text-slate-500 text-center">
              Start a conversation to save your research history.
            </div>
          ) : (
            sessions.map((s) => (
              <button
                key={s.id}
                onClick={() => setActiveSessionId(s.id)}
                className={`w-full text-left px-3 py-2.5 rounded-md text-xs transition-colors cursor-pointer ${
                  activeSessionId === s.id
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
                }`}
              >
                <div className="font-medium truncate">{s.title}</div>
                <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                  Multi-Agent Session · {s.created_at.slice(0, 10)}
                </div>
              </button>
            ))
          )}
        </div>

        {activeSessionId && (
          <div className="p-3 border-t border-slate-800/80">
            <button
              onClick={handleClearConversation}
              className="w-full px-3 py-1.5 text-xs text-rose-400 hover:bg-rose-500/10 border border-slate-800 rounded-md inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Conversation
            </button>
          </div>
        )}
      </aside>

      {/* Main Chat Studio */}
      <div className="lg:col-span-9 bg-[#0C121D] border border-slate-800/80 rounded-lg flex flex-col overflow-hidden">
        {/* Top Studio Bar */}
        <div className="px-4 py-3 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bot className="w-4 h-4 text-cyan-400" />
            <span className="text-sm font-semibold text-slate-100">EnergyMind AI — Multi-Agent Intelligence</span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className="text-xs font-mono text-cyan-400">
              {aiStatus ? (aiStatus.activeModelConfirmed ? 'Intelligence Core Ready' : 'Channel Credential Required') : 'Checking status...'}
            </span>
          </div>
          {building && (
            <span className="text-xs font-mono text-slate-400">
              Context: {building.name}
            </span>
          )}
        </div>

        {/* Helpful Setup Screen when Server API Key is not configured */}
        {isKeyMissing ? (
          <div className="flex-1 flex items-center justify-center p-8">
            <div className="max-w-lg p-6 bg-[#070B12] border border-amber-500/40 rounded-lg space-y-3">
              <div className="flex items-center gap-2 text-amber-400 font-semibold text-sm">
                <AlertTriangle className="w-4 h-4" />
                Server AI Intelligence Credential Required
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                EnergyMind AI — Multi-Agent Intelligence connects strictly through server-side environment credentials. No active cloud intelligence channel key is currently detected in the server environment, so live conversational inference is paused rather than returning simulated answers.
              </p>
              <p className="text-xs text-slate-400 leading-relaxed">
                Configure your server intelligence secret in <strong>Settings &gt; Secrets</strong> and reload. All local ML forecasting, Isolation Forest anomaly detection, simulator, and AERO optimization modules remain fully operational.
              </p>
            </div>
          </div>
        ) : (
          <>
            {/* Message Stream */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {messages.length === 0 && !isStreaming && (
                <div className="max-w-2xl mx-auto py-8 space-y-5">
                  <div className="space-y-1.5">
                    <h2 className="text-base font-semibold text-slate-100">
                      Grounded Energy Research Assistant
                    </h2>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      EnergyMind Intelligence inspects live database summaries, AERO forecasts, Isolation Forest anomalies, optimization schedules, and Context-Drift Gate logs via controlled backend tools.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {SUGGESTED_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        onClick={() => void handleSend(prompt)}
                        className="text-left p-3 bg-[#070B12] hover:bg-slate-800/70 border border-slate-800 rounded-md text-xs text-slate-200 transition-colors cursor-pointer"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((m) => {
                const isUser = m.role === 'user';
                const toolCalls = m.tool_calls_json
                  ? (JSON.parse(m.tool_calls_json) as { name: string; args: Record<string, unknown> }[])
                  : [];

                return (
                  <div
                    key={m.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    {!isUser && toolCalls.length > 0 && (
                      <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[11px] font-mono text-cyan-400/90">
                        <Database className="w-3 h-3" />
                        <span>Queried backend:</span>
                        {toolCalls.map((tc, idx) => (
                          <span key={idx} className="text-slate-300">
                            {tc.name}
                            {idx < toolCalls.length - 1 ? ',' : ''}
                          </span>
                        ))}
                      </div>
                    )}

                    <div
                      className={`max-w-3xl rounded-lg px-4 py-3 text-sm ${
                        isUser
                          ? 'bg-cyan-500/15 border border-cyan-500/30 text-slate-100'
                          : 'bg-[#070B12] border border-slate-800/80 text-slate-200 w-full'
                      }`}
                    >
                      {isUser ? (
                        <p className="whitespace-pre-wrap leading-relaxed">{m.content}</p>
                      ) : (
                        <div className="prose prose-invert prose-sm max-w-none prose-pre:bg-[#0B111C] prose-pre:border prose-pre:border-slate-800 prose-code:text-cyan-300">
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
                        </div>
                      )}
                    </div>

                    {!isUser && (
                      <button
                        onClick={() => handleCopy(m.content, String(m.id))}
                        className="mt-1.5 text-[11px] text-slate-500 hover:text-slate-300 inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedId === String(m.id) ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-400" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            Copy response
                          </>
                        )}
                      </button>
                    )}
                  </div>
                );
              })}

              {isStreaming && (
                <div className="space-y-2">
                  {activeTools.length > 0 && (
                    <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
                      <Wrench className="w-3.5 h-3.5" />
                      <span>Executed tools: {activeTools.map((t) => t.name).join(' · ')}</span>
                    </div>
                  )}
                  <div className="max-w-3xl rounded-lg px-4 py-3 bg-[#070B12] border border-slate-800/80 text-sm text-slate-200">
                    {streamingText ? (
                      <div className="prose prose-invert prose-sm max-w-none">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{streamingText}</ReactMarkdown>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 text-xs text-slate-400">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" />
                        Querying building telemetry and generating analysis...
                      </div>
                    )}
                  </div>
                </div>
              )}

              {error && (
                <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-md text-xs text-rose-300 flex items-start gap-2">
                  <Terminal className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <div ref={bottomRef} />
            </div>

            {/* Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSend();
              }}
              className="p-3.5 border-t border-slate-800/80 bg-[#070B12]/60 flex items-center gap-3"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask EnergyMind Intelligence about forecasts, anomalies, AERO optimization, or experiments..."
                className="flex-1 bg-[#0C121D] border border-slate-800 rounded-md px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
              />
              <button
                type="submit"
                disabled={isStreaming || !input.trim()}
                className="px-4 py-2.5 text-xs font-medium bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                Send
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
};
