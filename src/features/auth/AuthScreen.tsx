import React from 'react';
import { Check, ShieldCheck } from 'lucide-react';
import { AdSlotRenderer, GlobalAdScriptsHost } from '../../components/ads/AdSlotRenderer';
import { useAuth } from '../../lib/auth';

export const AuthScreen: React.FC<{ onBackToHome?: () => void }> = ({ onBackToHome }) => {
  const { loading, error, signInWithGoogle, signInAsOwner, signInAsGuest, clearError } = useAuth();

  return (
    <div className="min-h-screen bg-[var(--tn-bg)] text-[var(--tn-text)] flex flex-col items-center justify-between gap-6 p-4 sm:p-6">
      <GlobalAdScriptsHost />
      <div className="w-full max-w-[1100px] mx-auto">
        <AdSlotRenderer slotId="slot_1_top_banner" />
      </div>

      <div className="w-full max-w-md rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-6 sm:p-8 space-y-6">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--tn-accent)]">
              <ShieldCheck className="w-4 h-4" />
              <span>TrafficNexViews Control Center · Free Access</span>
            </div>
            {onBackToHome && (
              <button
                type="button"
                onClick={onBackToHome}
                className="text-xs text-[var(--tn-muted)] hover:text-[var(--tn-text)] underline"
              >
                Overview &amp; Download
              </button>
            )}
          </div>
          <h1 className="text-2xl font-bold tracking-tight">Open Your Workspace</h1>
          <p className="text-xs text-[var(--tn-muted)] leading-relaxed">
            Start working immediately in one click without login, or sign in with Google / Gmail to sync your personal workspace across devices.
          </p>
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              clearError();
              void signInAsGuest();
            }}
            className="w-full min-h-[50px] px-5 rounded-xl bg-[var(--tn-success)] text-[#0B0F17] hover:opacity-90 transition-all flex items-center justify-center gap-2 text-sm font-bold disabled:opacity-60 shadow-sm"
          >
            <span>{loading ? 'Opening Workspace...' : 'Start Work Now (Instant Free Access)'}</span>
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => {
              clearError();
              void signInWithGoogle();
            }}
            className="w-full min-h-[48px] px-5 rounded-xl border border-[var(--tn-primary)]/40 bg-[var(--tn-surface-2)] hover:border-[var(--tn-primary)] hover:bg-[var(--tn-primary)]/10 transition-all flex items-center justify-center gap-3 text-sm font-semibold text-[var(--tn-text)] disabled:opacity-60 shadow-sm"
          >
            <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
            <span>{loading ? 'Opening Google Accounts...' : 'Continue with Google'}</span>
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => {
              clearError();
              void signInAsOwner();
            }}
            className="w-full py-2 px-3 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] hover:border-[var(--tn-accent)]/60 text-[11px] font-medium text-[var(--tn-muted)] hover:text-[var(--tn-text)] transition-colors disabled:opacity-50"
          >
            Platform Owner? Quick-Verify Owner Gmail via Google
          </button>
        </div>

        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface-2)]/60 p-4 space-y-2">
          {[
            'Automatic Google / Gmail account selection — stays signed in on your device',
            'Isolated personal workspace for your own videos, links & websites',
            'Instant access to real active proxies across AU, US, UK, PK & Global',
          ].map((item) => (
            <div key={item} className="flex items-start gap-2 text-xs text-[var(--tn-muted)]">
              <Check className="w-3.5 h-3.5 text-[var(--tn-success)] shrink-0 mt-0.5" />
              <span>{item}</span>
            </div>
          ))}
        </div>

        {error && (
          <div role="alert" className="rounded-lg border border-[var(--tn-danger)]/40 bg-[var(--tn-danger)]/10 p-3 text-xs text-[var(--tn-danger)]">
            {error}
          </div>
        )}

        <div className="flex justify-center pt-1">
          <AdSlotRenderer slotId="slot_5_partner_button" />
        </div>
      </div>

      <div className="w-full max-w-[1100px] mx-auto pb-16 sm:pb-8">
        <AdSlotRenderer slotId="slot_3_native_feed" />
      </div>

      <AdSlotRenderer slotId="slot_6_social_bar" />
    </div>
  );
};
