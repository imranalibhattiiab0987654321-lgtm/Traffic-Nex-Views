import React, { useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Bot, Paperclip, Send, ShieldCheck, X } from 'lucide-react';
import { apiFetch } from '../../lib/api';

interface ChatItem {
  id: string;
  role: 'user' | 'model';
  text: string;
  attachmentName?: string;
  timestamp: string;
}

interface AttachmentPayload {
  mimeType: string;
  dataBase64: string;
  fileName: string;
}

const STARTER_PROMPTS = [
  'Is software mein kya kya features aur modules installed hain? Complete guide batao.',
  'How do Website URLs, Direct Link URLs, and 1–2,000 active QA tabs work step by step?',
  'Which Australia / US / Switzerland proxy and iPhone/Samsung profile is best for clean QA?',
  'Ask any general question: Explain how HTTPS TLS proxies & DNS leak protection work.',
];

export const AssistantPage: React.FC<{ activeSiteId: string }> = ({ activeSiteId }) => {
  const [messages, setMessages] = useState<ChatItem[]>([
    {
      id: 'welcome-1',
      role: 'model',
      text: 'Assalam-o-Alaikum! I am the TrafficNexViews Universal AI Assistant. Ask me any question — about every feature installed in this software (URLs, 1–2,000 active tabs, AU/Tier-1 proxies, 90 Android/iOS/Web/Desktop models across 20 browsers, Ad Networks RPM, 7 QA engines, 12 AI self-healing workers, Continue with Google auth) or any general topic in English, Urdu, or Roman Urdu.',
      timestamp: new Date().toISOString(),
    },
  ]);
  const [input, setInput] = useState('');
  const [includeContext, setIncludeContext] = useState(true);
  const [attachment, setAttachment] = useState<AttachmentPayload | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const aiStatusQuery = useQuery({
    queryKey: ['ai-status'],
    queryFn: () => apiFetch<{ configured: boolean; model: string; envVarName: string }>('/api/v1/ai/status'),
  });

  const chatMutation = useMutation({
    mutationFn: (payload: {
      message: string;
      history: Array<{ role: 'user' | 'model'; text: string }>;
      attachment?: AttachmentPayload;
    }) =>
      apiFetch<{ reply: string; model: string; timestamp: string }>('/api/v1/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: payload.message,
          history: payload.history,
          siteId: activeSiteId,
          includeWorkspaceContext: includeContext,
          attachment: payload.attachment,
        }),
      }),
    onSuccess: (res) => {
      setMessages((prev) => [
        ...prev,
        {
          id: `model-${Date.now()}`,
          role: 'model',
          text: res.reply,
          timestamp: res.timestamp,
        },
      ]);
    },
    onError: (err) => {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'model',
          text: `Error: ${err instanceof Error ? err.message : 'Unable to reach AI assistant'}`,
          timestamp: new Date().toISOString(),
        },
      ]);
    },
  });

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 11 * 1024 * 1024) {
      setFileError('Attachment must be 11 MB or smaller.');
      return;
    }
    setFileError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      setAttachment({
        mimeType: file.type || 'application/octet-stream',
        dataBase64: base64,
        fileName: file.name,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleSend = (textToSend?: string) => {
    const trimmed = (textToSend ?? input).trim();
    if (!trimmed || chatMutation.isPending) return;

    const history = messages.slice(-10).map((m) => ({ role: m.role, text: m.text }));
    const currentAttachment = attachment ?? undefined;

    setMessages((prev) => [
      ...prev,
      {
        id: `user-${Date.now()}`,
        role: 'user',
        text: trimmed,
        attachmentName: currentAttachment?.fileName,
        timestamp: new Date().toISOString(),
      },
    ]);
    setInput('');
    setAttachment(null);

    chatMutation.mutate({
      message: trimmed,
      history,
      attachment: currentAttachment,
    });
  };

  return (
    <div className="flex flex-col h-[calc(100vh-11rem)] sm:h-[calc(100vh-9rem)] rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] overflow-hidden">
      {/* Header */}
      <div className="px-5 py-3.5 border-b border-[var(--tn-border)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Bot className="w-5 h-5 text-[var(--tn-primary)]" />
          <div>
            <h2 className="text-sm font-semibold text-[var(--tn-text)]">TrafficNexViews AI Assistant</h2>
            <p className="text-xs text-[var(--tn-muted)]">
              Answers every question (English, Urdu, Roman Urdu) · Supports video &amp; screenshot uploads
            </p>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-[var(--tn-muted)] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={includeContext}
            onChange={(e) => setIncludeContext(e.target.checked)}
            className="rounded border-[var(--tn-border)]"
          />
          Use live workspace metrics
        </label>
      </div>

      {/* Secure Backend Gemini Key Status */}
      {aiStatusQuery.data && (
        <div
          className={`px-5 py-2 border-b border-[var(--tn-border)] text-xs flex flex-wrap items-center justify-between gap-2 ${
            aiStatusQuery.data.configured
              ? 'bg-[var(--tn-success)]/10 text-[var(--tn-success)]'
              : 'bg-[var(--tn-warning)]/10 text-[var(--tn-warning)]'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            {aiStatusQuery.data.configured
              ? `Gemini Backend Key (${aiStatusQuery.data.envVarName}) Active & Encrypted on Server`
              : `Gemini Backend Key (${aiStatusQuery.data.envVarName}) Not Set Yet — Add it securely in AI Studio Settings → Secrets (Backend Env)`}
          </span>
          <span className="font-mono text-[11px] opacity-85">Model: {aiStatusQuery.data.model}</span>
        </div>
      )}

      {/* Quick Prompts */}
      <div className="px-5 py-2.5 border-b border-[var(--tn-border)] bg-[var(--tn-surface-2)] flex items-center gap-2 overflow-x-auto">
        {STARTER_PROMPTS.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => handleSend(p)}
            className="px-3 py-1.5 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] text-xs text-[var(--tn-text)] hover:border-[var(--tn-primary)] transition-colors whitespace-nowrap shrink-0"
          >
            {p}
          </button>
        ))}
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        {messages.map((m) => (
          <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[85%] sm:max-w-[75%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                m.role === 'user'
                  ? 'bg-[var(--tn-primary)] text-white'
                  : 'bg-[var(--tn-surface-2)] border border-[var(--tn-border)] text-[var(--tn-text)]'
              }`}
            >
              {m.attachmentName && (
                <div className="text-xs font-mono opacity-85 mb-1.5">Attached: {m.attachmentName}</div>
              )}
              {m.text}
            </div>
          </div>
        ))}
        {chatMutation.isPending && (
          <div className="flex justify-start">
            <div className="rounded-xl px-4 py-3 bg-[var(--tn-surface-2)] border border-[var(--tn-border)] text-xs text-[var(--tn-muted)]">
              Thinking...
            </div>
          </div>
        )}
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSend();
        }}
        className="p-4 border-t border-[var(--tn-border)] bg-[var(--tn-surface)] space-y-2"
      >
        {attachment && (
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)] text-xs font-mono">
            <span>
              {attachment.fileName} ({attachment.mimeType})
            </span>
            <button
              type="button"
              onClick={() => setAttachment(null)}
              aria-label="Remove attachment"
              className="text-[var(--tn-muted)] hover:text-[var(--tn-text)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {fileError && <p className="text-xs text-[var(--tn-danger)]">{fileError}</p>}

        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*,image/*"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Attach video or screenshot"
            aria-label="Attach video or screenshot"
            className="inline-flex items-center justify-center w-11 h-11 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-[var(--tn-text)] hover:opacity-85 shrink-0"
          >
            <Paperclip className="w-4 h-4" />
          </button>

          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask anything in English, Urdu, or Roman Urdu — or attach a video..."
            className="flex-1 h-11 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--tn-primary)]"
          />

          <button
            type="submit"
            disabled={!input.trim() || chatMutation.isPending}
            className="inline-flex items-center justify-center gap-1.5 px-4 h-11 rounded-lg bg-[var(--tn-primary)] text-white text-sm font-medium disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Send className="w-4 h-4" />
            Send
          </button>
        </div>
      </form>
    </div>
  );
};
