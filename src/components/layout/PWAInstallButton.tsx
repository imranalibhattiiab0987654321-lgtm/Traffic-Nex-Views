import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center gap-2 px-3 py-2 min-h-[44px] rounded-lg bg-[var(--tn-primary)] text-white text-xs font-medium hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5" />
        Install App
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-xs font-medium text-[var(--tn-text)] whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          Install iOS
        </button>
        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
            <div className="w-full max-w-sm rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-6">
              <h3 className="text-base font-semibold text-[var(--tn-text)]">Install TrafficNexViews on iOS</h3>
              <p className="text-sm text-[var(--tn-muted)] mt-2">
                1. Tap the Share button in Safari.
                <br />
                2. Tap Add to Home Screen to launch TrafficNexViews as standalone software.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full min-h-[44px] rounded-lg bg-[var(--tn-primary)] text-white text-sm font-medium"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
