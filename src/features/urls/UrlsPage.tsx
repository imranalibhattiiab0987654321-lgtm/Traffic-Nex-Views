import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Globe, HelpCircle, Layers, Link2, Play, Plus, Save, Trash2, Video, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AdSlotRenderer } from '../../components/ads/AdSlotRenderer';
import { ErrorState, InlineRecoverBanner, LoadingSkeleton } from '../../components/ui/StateViews';
import { apiFetch, normalizeUrlInput } from '../../lib/api';
import type { TargetUrlItem } from '../../types';

export const UrlsPage: React.FC<{ activeSiteId: string }> = ({ activeSiteId }) => {
  const [activeTab, setActiveTab] = useState<'website' | 'direct_link' | 'video_link'>('website');
  const [urlInput, setUrlInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [targetVisits, setTargetVisits] = useState('25');
  const [minDwellSec, setMinDwellSec] = useState('10');
  const [maxDwellSec, setMaxDwellSec] = useState('60');
  const [ctaText, setCtaText] = useState('Read More');
  const [showHowItWorks, setShowHowItWorks] = useState(false);
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [bulkRawList, setBulkRawList] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [savedFeedback, setSavedFeedback] = useState<string | null>(null);
  const [draftEdits, setDraftEdits] = useState<
    Record<string, { targetVisits: number; minDwellSec: number; maxDwellSec: number }>
  >({});

  const queryClient = useQueryClient();

  const urlsQuery = useQuery({
    queryKey: ['target-urls', activeSiteId],
    queryFn: () =>
      apiFetch<{
        websiteUrls: TargetUrlItem[];
        directLinkUrls: TargetUrlItem[];
        videoLinkUrls?: TargetUrlItem[];
      }>(`/api/v1/urls?siteId=${encodeURIComponent(activeSiteId)}`),
  });

  const switchTab = (tab: 'website' | 'direct_link' | 'video_link') => {
    setActiveTab(tab);
    setFormError(null);
    if (tab === 'video_link') {
      setMinDwellSec('20');
      setMaxDwellSec('25');
    } else if (minDwellSec === '20' && maxDwellSec === '25') {
      setMinDwellSec('10');
      setMaxDwellSec('60');
    }
  };

  const detectClientVideoPlatform = (raw: string): string | null => {
    const low = raw.trim().toLowerCase();
    if (!low || (!low.includes('.') && !low.startsWith('http'))) return null;
    if (low.includes('tiktok.com')) return 'TikTok';
    if (low.includes('youtube.com') || low.includes('youtu.be')) return 'YouTube';
    if (low.includes('instagram.com/reel') || low.includes('instagram.com/p/') || low.includes('instagram.com/tv/')) {
      return 'Instagram';
    }
    if (low.includes('facebook.com/reel') || low.includes('facebook.com/watch') || low.includes('fb.watch')) {
      return 'Facebook';
    }
    if (low.includes('vimeo.com')) return 'Vimeo';
    if (low.includes('dailymotion.com') || low.includes('dai.ly')) return 'Dailymotion';
    if (low.includes('twitch.tv')) return 'Twitch';
    if (/\.(mp4|webm|ogg|m4v|mov)(\?|$)/i.test(low)) return 'Direct Video';
    return null;
  };

  const detectedInputPlatform = detectClientVideoPlatform(urlInput);

  const addMutation = useMutation({
    mutationFn: () =>
      apiFetch<{
        item: TargetUrlItem;
        detectedPlatform?: string;
        autoSwitchedToVideo?: boolean;
        adultDetected?: boolean;
      }>('/api/v1/urls', {
        method: 'POST',
        body: JSON.stringify({
          siteId: activeSiteId,
          type: activeTab,
          url: normalizeUrlInput(urlInput),
          label:
            labelInput.trim() ||
            (detectedInputPlatform
              ? `${detectedInputPlatform} Video`
              : activeTab === 'website'
              ? 'Website Article'
              : activeTab === 'video_link'
              ? 'Video Media Player'
              : 'Direct Landing Link'),
          targetVisits: Number(targetVisits),
          minDwellSec: Number(minDwellSec),
          maxDwellSec: Number(maxDwellSec),
          ctaText: ctaText.trim(),
        }),
      }),
    onSuccess: (res) => {
      setFormError(null);
      setUrlInput('');
      setLabelInput('');
      if (res.item.type === 'video_link' && activeTab !== 'video_link') {
        switchTab('video_link');
      }
      setSavedFeedback(
        res.adultDetected
          ? 'URL saved · Adult (18+) link auto-detected, notification sent, and enabled for QA runs.'
          : res.detectedPlatform && res.detectedPlatform !== 'Web'
          ? `${res.detectedPlatform} link auto-detected · Configured for multi-device app playback (20–25s, no scroll).`
          : 'URL saved to current tab.',
      );
      void queryClient.invalidateQueries({ queryKey: ['target-urls', activeSiteId] });
      void queryClient.invalidateQueries({ queryKey: ['notifications', activeSiteId] });
    },
    onError: (err) => setFormError(err instanceof Error ? err.message : 'Unable to save URL'),
  });

  const saveAllMutation = useMutation({
    mutationFn: async (items: TargetUrlItem[]) => {
      for (const item of items) {
        const draft = draftEdits[item.id];
        if (!draft) continue;
        await apiFetch(`/api/v1/urls/${encodeURIComponent(item.id)}`, {
          method: 'PUT',
          body: JSON.stringify(draft),
        });
      }
    },
    onSuccess: () => {
      setDraftEdits({});
      setSavedFeedback('All URL parameters saved.');
      void queryClient.invalidateQueries({ queryKey: ['target-urls', activeSiteId] });
    },
    onError: (err) => setFormError(err instanceof Error ? err.message : 'Unable to save edits'),
  });

  const clearTabMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/urls/clear?siteId=${encodeURIComponent(activeSiteId)}&type=${activeTab}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      setSavedFeedback(
        `Cleared ${
          activeTab === 'website'
            ? 'Website URLs'
            : activeTab === 'video_link'
            ? 'Video URLs'
            : 'Direct Link URLs'
        } tab.`,
      );
      void queryClient.invalidateQueries({ queryKey: ['target-urls', activeSiteId] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/urls/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['target-urls', activeSiteId] }),
  });

  const bulkAddMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ added: number; adultDetectedCount?: number; rejectedCount: number }>('/api/v1/urls/bulk', {
        method: 'POST',
        body: JSON.stringify({
          siteId: activeSiteId,
          type: activeTab,
          rawList: bulkRawList,
          targetVisits: Number(targetVisits) || 25,
          minDwellSec: Number(minDwellSec) || 10,
          maxDwellSec: Number(maxDwellSec) || 60,
          ctaText: ctaText.trim() || 'Read More',
        }),
      }),
    onSuccess: (res) => {
      setFormError(null);
      setBulkRawList('');
      setShowBulkImport(false);
      setSavedFeedback(
        res.adultDetectedCount && res.adultDetectedCount > 0
          ? `Bulk import complete: ${res.added} added (${res.adultDetectedCount} Adult 18+ detected & notified), ${res.rejectedCount} skipped.`
          : `Bulk import complete: ${res.added} added, ${res.rejectedCount} blocked/invalid skipped.`,
      );
      void queryClient.invalidateQueries({ queryKey: ['target-urls', activeSiteId] });
      void queryClient.invalidateQueries({ queryKey: ['notifications', activeSiteId] });
    },
    onError: (err) => setFormError(err instanceof Error ? err.message : 'Bulk import failed'),
  });

  if (urlsQuery.isLoading && !urlsQuery.data) return <LoadingSkeleton rows={5} />;
  if (urlsQuery.isError && !urlsQuery.data) {
    return <ErrorState error={urlsQuery.error} onRetry={() => void urlsQuery.refetch()} />;
  }

  const websiteUrls = urlsQuery.data?.websiteUrls ?? [];
  const directLinkUrls = urlsQuery.data?.directLinkUrls ?? [];
  const videoLinkUrls = urlsQuery.data?.videoLinkUrls ?? [];
  const visibleList =
    activeTab === 'website' ? websiteUrls : activeTab === 'video_link' ? videoLinkUrls : directLinkUrls;

  return (
    <div className="space-y-6">
      {urlsQuery.isError && <InlineRecoverBanner onRetry={() => void urlsQuery.refetch()} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[var(--tn-text)]">Target URLs Workspace</h2>
          <p className="text-xs text-[var(--tn-muted)] mt-1">
            Manage Website URLs, Direct Link URLs, and Video URLs with custom dwell durations (5s–3600s) and domain safety validation.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowBulkImport((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg border border-[var(--tn-primary)]/50 bg-[var(--tn-primary)]/10 text-xs font-semibold text-[var(--tn-primary)]"
          >
            <Layers className="w-4 h-4" />
            Bulk Import URLs
          </button>

          <button
            type="button"
            onClick={() => setShowHowItWorks((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] text-xs font-medium"
          >
            <HelpCircle className="w-4 h-4 text-[var(--tn-primary)]" />
            How it works
          </button>
        </div>
      </div>

      {showBulkImport && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            bulkAddMutation.mutate();
          }}
          className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">
                Bulk Import{' '}
                {activeTab === 'website'
                  ? 'Website URLs'
                  : activeTab === 'video_link'
                  ? 'Video URLs'
                  : 'Direct Link URLs'}
              </h3>
              <p className="text-xs text-[var(--tn-muted)]">
                Paste up to 200 public http/https URLs (one per line). Uses current Visits ({targetVisits}) and Dwell ({minDwellSec}–{maxDwellSec}s) defaults.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowBulkImport(false)}
              aria-label="Close bulk URL import"
              className="text-[var(--tn-muted)] hover:text-[var(--tn-text)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <textarea
            rows={4}
            required
            value={bulkRawList}
            onChange={(e) => setBulkRawList(e.target.value)}
            placeholder={`https://yoursite.com/article-1\nhttps://yoursite.com/article-2`}
            className="w-full rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] p-3 text-xs font-mono"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowBulkImport(false)}
              className="px-3.5 py-2 rounded-lg border border-[var(--tn-border)] text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={bulkAddMutation.isPending || !bulkRawList.trim()}
              className="px-4 py-2 rounded-lg bg-[var(--tn-primary)] text-white text-xs font-semibold disabled:opacity-50"
            >
              {bulkAddMutation.isPending ? 'Validating URLs...' : 'Import Validated URLs'}
            </button>
          </div>
        </form>
      )}

      {showHowItWorks && (
        <div className="rounded-xl border border-[var(--tn-primary)]/40 bg-[var(--tn-surface)] p-4 flex items-start justify-between gap-4 text-xs">
          <div className="space-y-1.5 text-[var(--tn-muted)]">
            <div className="font-semibold text-[var(--tn-text)]">Safe Website &amp; Direct Link QA Workflow</div>
            <p>
              1. Add your blog/website pages under <strong className="text-[var(--tn-text)]">Website URLs</strong> and your verified campaign/landing pages under{' '}
              <strong className="text-[var(--tn-text)]">Direct Link URLs</strong>.
            </p>
            <p>
              2. Configure <strong className="text-[var(--tn-text)]">Visits</strong> and <strong className="text-[var(--tn-text)]">Min / Max Dwell (10s–60s)</strong>.
              Third-party ad-network domains are blocked by policy so automated sessions stay strictly scoped to your own properties.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowHowItWorks(false)}
            aria-label="Close help"
            className="text-[var(--tn-muted)] hover:text-[var(--tn-text)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Separate Tabs: Website URLs, Direct Link URLs, and Video URLs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-1 w-full max-w-2xl p-1 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)]">
        <button
          type="button"
          onClick={() => switchTab('website')}
          className={`min-h-[42px] px-3 rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
            activeTab === 'website' ? 'bg-[var(--tn-primary)] text-white' : 'text-[var(--tn-muted)]'
          }`}
        >
          <Globe className="w-4 h-4" />
          Website URLs ({websiteUrls.length})
        </button>
        <button
          type="button"
          onClick={() => switchTab('direct_link')}
          className={`min-h-[42px] px-3 rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
            activeTab === 'direct_link' ? 'bg-[var(--tn-primary)] text-white' : 'text-[var(--tn-muted)]'
          }`}
        >
          <Link2 className="w-4 h-4" />
          Direct Link URLs ({directLinkUrls.length})
        </button>
        <button
          type="button"
          onClick={() => switchTab('video_link')}
          className={`min-h-[42px] px-3 rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
            activeTab === 'video_link' ? 'bg-[var(--tn-primary)] text-white' : 'text-[var(--tn-muted)]'
          }`}
        >
          <Video className="w-4 h-4" />
          Video URLs ({videoLinkUrls.length})
        </button>
      </div>

      {/* Add URL Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          addMutation.mutate();
        }}
        className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">
            {activeTab === 'website'
              ? 'Add Website / Article URL'
              : activeTab === 'video_link'
              ? 'Add Video Link URL (Centered 20–25s QA Playback · No Scroll)'
              : 'Add Direct Link Landing URL'}
          </h3>
          {activeTab === 'video_link' && (
            <span className="text-[11px] font-mono text-[var(--tn-accent)]">
              Viewport stays centered without scrolling for 20–25s, then stops &amp; rotates proxy
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <input
            type="text"
            inputMode="url"
            required
            placeholder={
              activeTab === 'website'
                ? 'https://yoursite.com/article'
                : activeTab === 'video_link'
                ? 'https://yoursite.com/watch/video'
                : 'https://yoursite.com/landing'
            }
            value={urlInput}
            onChange={(e) => {
              const nextVal = e.target.value;
              setUrlInput(nextVal);
              if (detectClientVideoPlatform(nextVal) && activeTab !== 'video_link') {
                switchTab('video_link');
              }
            }}
            className="lg:col-span-2 h-11 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs font-mono"
          />
          <input
            type="text"
            placeholder="Label (optional)"
            value={labelInput}
            onChange={(e) => setLabelInput(e.target.value)}
            className="h-11 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs"
          />
          <input
            type="number"
            min={1}
            max={5000}
            title="Target Visits"
            value={targetVisits}
            onChange={(e) => setTargetVisits(e.target.value)}
            placeholder="Visits"
            className="h-11 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs font-mono"
          />
          <div className="flex items-center gap-1.5">
            <input
              type="number"
              min={5}
              max={3600}
              title="Min dwell seconds (5-3600)"
              value={minDwellSec}
              onChange={(e) => setMinDwellSec(e.target.value)}
              className="w-full h-11 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-2 text-xs font-mono text-center"
            />
            <span className="text-xs text-[var(--tn-muted)]">–</span>
            <input
              type="number"
              min={5}
              max={3600}
              title="Max dwell seconds (5-3600)"
              value={maxDwellSec}
              onChange={(e) => setMaxDwellSec(e.target.value)}
              className="w-full h-11 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-2 text-xs font-mono text-center"
            />
            <span className="text-xs text-[var(--tn-muted)]">s</span>
          </div>
          <button
            type="submit"
            disabled={addMutation.isPending}
            className="h-11 rounded-lg bg-[var(--tn-primary)] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            {activeTab === 'website'
              ? 'Add Website URL'
              : activeTab === 'video_link'
              ? 'Add Video URL'
              : 'Add Direct Link'}
          </button>
        </div>

        {activeTab !== 'video_link' && (
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="cta-text" className="text-xs text-[var(--tn-muted)] whitespace-nowrap">
              Article Title / CTA Text to Click:
            </label>
            <input
              id="cta-text"
              type="text"
              placeholder="e.g. Read More, Tech News, Full Guide..."
              value={ctaText}
              onChange={(e) => setCtaText(e.target.value)}
              className="h-10 w-full sm:w-72 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs"
            />
          </div>
        )}
        {detectedInputPlatform && (
          <p className="text-xs text-[var(--tn-accent)] font-medium">
            Auto-detected {detectedInputPlatform} video link — will open across matched mobile/desktop apps &amp; play automatically.
          </p>
        )}
        {formError && <p className="text-xs text-[var(--tn-danger)]">{formError}</p>}
        {savedFeedback && (
          <p className="text-xs text-[var(--tn-success)] inline-flex items-center gap-1.5">
            <Check className="w-3.5 h-3.5" />
            {savedFeedback}
          </p>
        )}
      </form>

      {/* URL List with Inline Visits/Min/Max */}
      <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] divide-y divide-[var(--tn-border)]">
        {visibleList.length === 0 ? (
          <div className="p-8 text-center text-xs text-[var(--tn-muted)]">
            No {activeTab === 'website' ? 'website' : activeTab === 'video_link' ? 'video' : 'direct link'} URLs added yet. Add your first URL above.
          </div>
        ) : (
          visibleList.map((item, idx) => {
            const draft = draftEdits[item.id] ?? {
              targetVisits: item.targetVisits,
              minDwellSec: item.minDwellSec,
              maxDwellSec: item.maxDwellSec,
            };
            return (
              <div key={item.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-semibold text-[var(--tn-text)]">
                    <span>
                      {idx + 1}. {item.label}
                    </span>
                    {item.contentRating === 'adult_18plus' && (
                      <span className="text-[10px] font-mono font-semibold text-[var(--tn-warning)]">
                        [18+ Adult · Notified]
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-[var(--tn-primary)] truncate mt-0.5">{item.url}</div>
                </div>

                <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                  <label className="inline-flex items-center gap-1 text-[var(--tn-muted)]">
                    Visits
                    <input
                      type="number"
                      min={1}
                      max={5000}
                      value={draft.targetVisits}
                      onChange={(e) =>
                        setDraftEdits((prev) => ({
                          ...prev,
                          [item.id]: { ...draft, targetVisits: Math.max(1, Number(e.target.value) || 1) },
                        }))
                      }
                      className="w-16 h-9 rounded border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-2 text-center text-[var(--tn-text)]"
                    />
                  </label>

                  <label className="inline-flex items-center gap-1 text-[var(--tn-muted)]">
                    Time
                    <input
                      type="number"
                      min={5}
                      max={3600}
                      value={draft.minDwellSec}
                      onChange={(e) =>
                        setDraftEdits((prev) => ({
                          ...prev,
                          [item.id]: { ...draft, minDwellSec: Math.min(3600, Math.max(5, Number(e.target.value) || 5)) },
                        }))
                      }
                      className="w-16 h-9 rounded border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-1.5 text-center text-[var(--tn-text)]"
                    />
                    <span>–</span>
                    <input
                      type="number"
                      min={5}
                      max={3600}
                      value={draft.maxDwellSec}
                      onChange={(e) =>
                        setDraftEdits((prev) => ({
                          ...prev,
                          [item.id]: { ...draft, maxDwellSec: Math.min(3600, Math.max(5, Number(e.target.value) || 60)) },
                        }))
                      }
                      className="w-16 h-9 rounded border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-1.5 text-center text-[var(--tn-text)]"
                    />
                    <span>s</span>
                  </label>

                  <button
                    type="button"
                    onClick={() => deleteMutation.mutate(item.id)}
                    aria-label="Remove URL"
                    className="inline-flex items-center gap-1 px-3 py-2 min-h-[36px] rounded-lg border border-[var(--tn-border)] text-[var(--tn-danger)] hover:bg-[var(--tn-danger)]/10 font-sans"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Bottom Action Bar matching Video: Save All URLs & Clear Current Tab */}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => saveAllMutation.mutate(visibleList)}
          disabled={saveAllMutation.isPending || visibleList.length === 0}
          className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[42px] rounded-lg bg-[var(--tn-success)] text-[#0B0F17] text-xs font-bold disabled:opacity-50"
        >
          <Save className="w-4 h-4" />
          Save All URLs
        </button>

        <button
          type="button"
          onClick={() => clearTabMutation.mutate()}
          disabled={clearTabMutation.isPending || visibleList.length === 0}
          className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg border border-[var(--tn-danger)] text-[var(--tn-danger)] text-xs font-semibold disabled:opacity-40"
        >
          <Trash2 className="w-4 h-4" />
          Clear Current Tab
        </button>

        <Link
          to="/sessions"
          className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg border border-[var(--tn-primary)]/50 bg-[var(--tn-primary)]/10 text-[var(--tn-primary)] text-xs font-semibold ml-auto"
        >
          <Play className="w-3.5 h-3.5" />
          Launch QA Sessions →
        </Link>
      </div>

      <AdSlotRenderer slotId="slot_4_watch_banner" />
    </div>
  );
};
