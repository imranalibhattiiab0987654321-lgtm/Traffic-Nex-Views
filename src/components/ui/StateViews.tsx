import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { ApiClientError } from '../../lib/api';

export const LoadingSkeleton: React.FC<{ rows?: number }> = ({ rows = 4 }) => (
  <div className="space-y-3" aria-busy="true" aria-label="Loading content">
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {[0, 1, 2, 3].map((idx) => (
        <div
          key={idx}
          className="h-24 rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] animate-pulse"
        />
      ))}
    </div>
    <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-4 space-y-3">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-9 rounded-lg bg-[var(--tn-surface-2)] animate-pulse" />
      ))}
    </div>
  </div>
);

export const ErrorState: React.FC<{ error: unknown; onRetry?: () => void }> = ({ error, onRetry }) => {
  const message = error instanceof Error ? error.message : 'Something went wrong';
  const requestId = error instanceof ApiClientError ? error.requestId : undefined;

  return (
    <div
      role="alert"
      className="rounded-xl border border-[var(--tn-danger)]/40 bg-[var(--tn-surface)] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-[var(--tn-danger)] shrink-0 mt-0.5" />
        <div>
          <h3 className="text-sm font-semibold text-[var(--tn-text)]">Unable to load view</h3>
          <p className="text-sm text-[var(--tn-muted)] mt-1">{message}</p>
          {requestId && (
            <p className="text-xs font-mono text-[var(--tn-muted)] mt-1">Request ID: {requestId}</p>
          )}
        </div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg bg-[var(--tn-primary)] text-white text-sm font-medium hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
        >
          <RefreshCw className="w-4 h-4" />
          Retry
        </button>
      )}
    </div>
  );
};

export const InlineRecoverBanner: React.FC<{ onRetry?: () => void }> = ({ onRetry }) => (
  <div
    role="status"
    className="rounded-lg border border-[var(--tn-warning)]/40 bg-[var(--tn-warning)]/10 px-3.5 py-2 flex items-center justify-between gap-3 text-xs"
  >
    <span className="inline-flex items-center gap-2 text-[var(--tn-text)]">
      <RefreshCw className="w-3.5 h-3.5 text-[var(--tn-warning)] animate-spin shrink-0" />
      Syncing live connection in background — your active tabs continue running smoothly.
    </span>
    {onRetry && (
      <button
        type="button"
        onClick={onRetry}
        className="px-2.5 py-1 rounded border border-[var(--tn-warning)]/50 text-[var(--tn-warning)] font-semibold hover:bg-[var(--tn-warning)]/10 shrink-0"
      >
        Sync Now
      </button>
    )}
  </div>
);

export const EmptyState: React.FC<{
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}> = ({ title, description, actionLabel, onAction }) => (
  <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-8 text-center">
    <h3 className="text-base font-semibold text-[var(--tn-text)]">{title}</h3>
    <p className="text-sm text-[var(--tn-muted)] max-w-md mx-auto mt-2">{description}</p>
    {actionLabel && onAction && (
      <button
        type="button"
        onClick={onAction}
        className="mt-5 inline-flex items-center justify-center px-4 py-2.5 min-h-[44px] rounded-lg bg-[var(--tn-primary)] text-white text-sm font-medium hover:opacity-90 transition-opacity whitespace-nowrap"
      >
        {actionLabel}
      </button>
    )}
  </div>
);

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen p-6 max-w-3xl mx-auto flex items-center justify-center">
          <ErrorState
            error={this.state.error}
            onRetry={() => this.setState({ hasError: false, error: null })}
          />
        </div>
      );
    }
    return this.props.children;
  }
}
