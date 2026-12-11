import React, { useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Bot, Paperclip, Send, ShieldCheck, X } from 'lucide-react';
import { apiFetch } from '../../lib/api';

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  attachmentName?: string;
}

interface AttachmentPayload {
  mimeType: string;
  dataBase64: string;
  fileName: string;
}

interface FloatingAssistantProps {
  activeSiteId: string;
  open?: boolean;
  onOpenChange?: (nextOpen: boolean) => void;
}

export const FloatingAssistant: React.FC<FloatingAssistantProps> = ({
  activeSiteId,
  open: controlledOpen,
  onOpenChange,
}) => {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setOpen = (next: boolean) => {
    if (onOpenChange) onOpenChange(next);
    else setInternalOpen(next);
  };
  const [input, setInput] = useState('');
  const [attachment, setAttachment] = useState<AttachmentPayload | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const aiStatusQuery = useQuery({
    queryKey: ['ai-status'],
    queryFn: () => apiFetch<{ configured: boolean; model: string; envVarName: string }>('/api/v1/ai/status'),
    enabled: open,
  });

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'init-1',
      role: 'model',
      text: 'Assalam-o-Alaikum! Ask any question about what is installed in TrafficNexViews (URLs, proxies, 90 Android/iOS/Web/Desktop models across 20 browsers, Ad Networks RPM, 1,500+ sessions, download) or any general topic in English, Urdu, or Roman Urdu.',
    },
  ]);

  const chatMutation = useMutation({
    mutationFn: (payload: {
      message: string;
      history: Array<{ role: 'user' | 'model'; text: string }>;
      attachment?: AttachmentPayload;
    }) =>
      apiFetch<{ reply: string }>('/api/v1/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: payload.message,
          history: payload.history,
          siteId: activeSiteId,
          includeWorkspaceContext: true,
          attachment: payload.attachment,
        }),
      }),
    onSuccess: (res) => {
      setMessages((prev) => [...prev, { id: `m-${Date.now()}`, role: 'model', text: res.reply }]);
    },
    onError: (err) => {
      setMessages((prev) => [
        ...prev,
        { id: `e-${Date.now()}`, role: 'model', text: err instanceof Error ? err.message : 'Unable to reach AI assistant' },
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

  const handleSend = () => {
    const trimmed = input.trim();
    if (!trimmed || chatMutation.isPending) return;
    const history = messages.slice(-8).map((m) => ({ role: m.role, text: m.text }));
    const currentAttachment = attachment ?? undefined;
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: 'user', text: trimmed, attachmentName: currentAttachment?.fileName },
    ]);
    setInput('');
    setAttachment(null);
    chatMutation.mutate({ message: trimmed, history, attachment: currentAttachment });
  };

  return (
    <>
      {open ? (
        <div
          role="dialog"
          aria-label="TrafficNexViews AI Assistant"
          className="w-[92vw] sm:w-[390px] h-[500px] rounded-2xl border border-[var(--tn-border)] bg-[var(--tn-surface)] shadow-2xl flex flex-col overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-[var(--tn-border)] bg-[var(--tn-surface-2)] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-[var(--tn-primary)]" />
              <span className="text-sm font-semibold text-[var(--tn-text)]">TrafficNexViews AI Assistant</span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close AI assistant"
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[var(--tn-border)] text-[var(--tn-muted)] hover:text-[var(--tn-text)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {aiStatusQuery.data && (
            <div
              className={`px-3.5 py-1.5 border-b border-[var(--tn-border)] text-[11px] flex items-center gap-1.5 ${
                aiStatusQuery.data.configured
                  ? 'bg-[var(--tn-success)]/10 text-[var(--tn-success)]'
                  : 'bg-[var(--tn-warning)]/10 text-[var(--tn-warning)]'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {aiStatusQuery.data.configured
                  ? `Server ${aiStatusQuery.data.envVarName} Active`
                  : `Add ${aiStatusQuery.data.envVarName} in AI Studio Secrets (Backend)`}
              </span>
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
            {messages.map((m) => (
              <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[85%] rounded-xl px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap ${
                    m.role === 'user'
                      ? 'bg-[var(--tn-primary)] text-white'
                      : 'bg-[var(--tn-surface-2)] border border-[var(--tn-border)] text-[var(--tn-text)]'
                  }`}
                >
                  {m.attachmentName && <div className="font-mono opacity-80 mb-1">Attached: {m.attachmentName}</div>}
                  {m.text}
                </div>
              </div>
            ))}
            {chatMutation.isPending && (
              <div className="text-xs text-[var(--tn-muted)]">Thinking...</div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="p-3 border-t border-[var(--tn-border)] space-y-2 bg-[var(--tn-surface)]"
          >
            {attachment && (
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded bg-[var(--tn-surface-2)] border border-[var(--tn-border)] text-[11px] font-mono">
                <span className="truncate max-w-[220px]">{attachment.fileName}</span>
                <button type="button" onClick={() => setAttachment(null)} aria-label="Remove attachment">
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}
            {fileError && <p className="text-[11px] text-[var(--tn-danger)]">{fileError}</p>}

            <div className="flex items-center gap-1.5">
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
                aria-label="Attach screenshot or video"
                className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-[var(--tn-text)] shrink-0"
              >
                <Paperclip className="w-4 h-4" />
              </button>
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask in English, Urdu, or Roman Urdu..."
                className="flex-1 h-9 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs focus:outline-none focus:ring-2 focus:ring-[var(--tn-primary)]"
              />
              <button
                type="submit"
                disabled={!input.trim() || chatMutation.isPending}
                aria-label="Send message"
                className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-[var(--tn-primary)] text-white disabled:opacity-50 shrink-0"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </form>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open AI Assistant"
          className="inline-flex items-center gap-2 px-4 h-11 rounded-xl bg-[var(--tn-primary)] text-white text-xs font-semibold shadow-lg hover:opacity-95"
        >
          <Bot className="w-4 h-4" />
          <span>AI Assistant</span>
        </button>
      )}
    </>
  );
};
