import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Bot,
  ChevronLeft,
  ChevronRight,
  Download,
  Globe,
  Layers,
  Link2,
  LogOut,
  Megaphone,
  Menu,
  Moon,
  Server,
  Settings,
  Share2,
  ShieldCheck,
  Sliders,
  Smartphone,
  Sun,
  Tv,
  WifiOff,
  X,
} from 'lucide-react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useOnlineStatus } from '../../hooks/usePWAInstall';
import { useAuth } from '../../lib/auth';
import { apiFetch } from '../../lib/api';
import { getShareWorkspaceUrl } from '../../lib/shareUrl';
import { measureAndAutoScaleSpeed } from '../../lib/speedTest';
import { useTheme } from '../../lib/theme';
import type { SiteRecord } from '../../types';
import { AdSlotRenderer, GlobalAdScriptsHost } from '../ads/AdSlotRenderer';
import { TopWatchAdStrip, useWatchAd, WatchAdProvider } from '../ads/WatchAdModal';
import { NotificationsBell } from './NotificationsBell';
import { PWAInstallButton } from './PWAInstallButton';
import { BrowserTrafficBridge } from './BrowserTrafficBridge';

export interface NavItem {
  to: string;
  label: string;
  shortLabel: string;
  icon: React.FC<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard', shortLabel: 'Home', icon: Activity },
  { to: '/sessions', label: 'QA Sessions', shortLabel: 'Sessions', icon: Layers },
  { to: '/urls', label: 'Website & Direct URLs', shortLabel: 'URLs', icon: Link2 },
  { to: '/traffic', label: 'Traffic & Devices', shortLabel: 'Traffic', icon: Smartphone },
  { to: '/proxies', label: 'Proxy Network', shortLabel: 'Proxies', icon: Server },
  { to: '/analytics', label: 'Geo & Sources', shortLabel: 'Geo', icon: Globe },
  { to: '/campaigns', label: 'Campaigns & Links', shortLabel: 'Links', icon: Sliders },
  { to: '/security', label: 'Security & Audit', shortLabel: 'Security', icon: ShieldCheck },
  { to: '/download', label: 'Download App', shortLabel: 'Download', icon: Download },
  { to: '/assistant', label: 'AI Assistant', shortLabel: 'AI Chat', icon: Bot },
  { to: '/settings', label: 'Settings', shortLabel: 'Settings', icon: Settings },
];

const MOBILE_PRIMARY = [
  NAV_ITEMS[0],
  NAV_ITEMS[1],
  NAV_ITEMS[2],
  NAV_ITEMS[3],
  NAV_ITEMS[4],
];

interface AppShellProps {
  sites: SiteRecord[];
  activeSiteId: string;
  onSelectSite: (id: string) => void;
  children: React.ReactNode;
}

const OWNER_EMAIL = 'imranaliking1126@gmail.com';
const OWNER_NAV_ITEM: NavItem = {
  to: '/owner-control',
  label: 'Owner Ads & AI',
  shortLabel: 'Owner',
  icon: Megaphone,
};

export const AppShell: React.FC<AppShellProps> = (props) => (
  <WatchAdProvider>
    <AppShellInner {...props} />
  </WatchAdProvider>
);

const AppShellInner: React.FC<AppShellProps> = ({ sites, activeSiteId, onSelectSite, children }) => {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const { theme, toggleTheme } = useTheme();
  const online = useOnlineStatus();
  const { user, signOut } = useAuth();
  const location = useLocation();
  const queryClient = useQueryClient();
  const autoScaledUserRef = useRef<string | null>(null);

  const handleCopyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(getShareWorkspaceUrl());
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  useEffect(() => {
    if (!user?.id || autoScaledUserRef.current === user.id) return;
    autoScaledUserRef.current = user.id;
    void measureAndAutoScaleSpeed(true)
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] });
        void queryClient.invalidateQueries({ queryKey: ['traffic-config'] });
      })
      .catch(() => {});
  }, [user?.id, queryClient]);

  const isOwner = Boolean(user && user.role === 'owner' && user.email?.toLowerCase() === OWNER_EMAIL);
  const { directAdUrl, startDirectAdWatch } = useWatchAd();
  const watchQuotaQuery = useQuery({
    queryKey: ['watch-quota'],
    queryFn: () => apiFetch<{ quota: { remainingViews: number; isUnlimited: boolean } }>('/api/v1/ads/watch-quota'),
    refetchInterval: 10_000,
  });
  const remainingViews = watchQuotaQuery.data?.quota?.remainingViews ?? 0;

  const visibleNavItems = isOwner ? [...NAV_ITEMS, OWNER_NAV_ITEM] : NAV_ITEMS;
  const mobileNavItems = isOwner
    ? [NAV_ITEMS[0], NAV_ITEMS[1], NAV_ITEMS[2], NAV_ITEMS[4], OWNER_NAV_ITEM]
    : MOBILE_PRIMARY;
  const currentNav = visibleNavItems.find((item) => item.to === location.pathname) ?? NAV_ITEMS[0];

  return (
    <div className="min-h-screen flex bg-[var(--tn-bg)] text-[var(--tn-text)]">
      <BrowserTrafficBridge />
      <GlobalAdScriptsHost />
      {/* Desktop Sidebar (1024px+) and Tablet Rail (640px-1023px) */}
      <aside
        className={`hidden sm:flex flex-col border-r border-[var(--tn-border)] bg-[var(--tn-surface)] transition-all duration-150 shrink-0 ${
          collapsed ? 'w-[72px]' : 'w-[72px] lg:w-[248px]'
        }`}
        aria-label="Primary Sidebar"
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-[var(--tn-border)]">
          <span className={`font-bold text-xs tracking-tight whitespace-nowrap ${collapsed ? 'hidden' : 'hidden lg:inline'}`}>
            TrafficNexViews
          </span>
          <span className={`font-bold text-sm tracking-tight ${collapsed ? 'inline' : 'inline lg:hidden'}`}>
            TNV
          </span>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden lg:inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[var(--tn-border)] text-[var(--tn-muted)] hover:text-[var(--tn-text)] hover:bg-[var(--tn-surface-2)]"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 p-2.5 space-y-1 overflow-y-auto" aria-label="Workspace sections">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3 min-h-[42px] rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-[var(--tn-primary)] text-white'
                      : 'text-[var(--tn-muted)] hover:text-[var(--tn-text)] hover:bg-[var(--tn-surface-2)]'
                  }`
                }
                title={item.label}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className={collapsed ? 'hidden' : 'hidden lg:inline truncate'}>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        {!collapsed && (
          <div className="hidden lg:block px-2.5 pb-2.5">
            <AdSlotRenderer slotId="slot_2_sidebar_card" />
          </div>
        )}

        <div className={`p-3 border-t border-[var(--tn-border)] text-xs text-[var(--tn-muted)] ${collapsed ? 'hidden' : 'hidden lg:flex items-center justify-between gap-2'}`}>
          <div className="min-w-0">
            <div className="truncate font-medium text-[var(--tn-text)]">{user?.displayName ?? 'Workspace'}</div>
            <div className="truncate mt-0.5">{user?.email ?? ''}</div>
          </div>
          <button
            type="button"
            onClick={() => signOut()}
            title="Sign out"
            aria-label="Sign out"
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[var(--tn-border)] text-[var(--tn-muted)] hover:text-[var(--tn-danger)] shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-x-hidden">
        <header className="h-14 sm:h-16 px-2.5 sm:px-6 border-b border-[var(--tn-border)] bg-[var(--tn-surface)] flex items-center justify-between gap-1.5 sm:gap-4 shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="sm:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[var(--tn-border)] text-[var(--tn-text)] shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="hidden sm:block text-sm sm:text-lg font-semibold tracking-tight truncate">{currentNav.label}</h1>
          </div>

          <div className="flex items-center gap-1 sm:gap-2.5 min-w-0 shrink-0">
            <label htmlFor="site-switcher" className="sr-only">
              Active Site
            </label>
            <select
              id="site-switcher"
              value={activeSiteId}
              onChange={(e) => onSelectSite(e.target.value)}
              className="h-9 sm:h-10 max-w-[88px] sm:max-w-[200px] rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-1.5 sm:px-3 text-xs sm:text-sm font-medium text-[var(--tn-text)] focus:outline-none focus:ring-2 focus:ring-[var(--tn-primary)]"
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>

            {isOwner && location.pathname !== '/owner-control' && (
              <Link
                to="/owner-control"
                className="inline-flex items-center gap-1.5 h-9 sm:h-10 px-2.5 sm:px-3 rounded-lg bg-[var(--tn-primary)] text-white text-xs font-semibold hover:opacity-90 whitespace-nowrap shrink-0"
              >
                <Megaphone className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Owner Live AI &amp; Members</span>
                <span className="sm:hidden">Owner</span>
              </Link>
            )}

            <NotificationsBell activeSiteId={activeSiteId} />

            <a
              href={directAdUrl}
              target="_blank"
              rel="noopener noreferrer sponsored"
              onClick={() => startDirectAdWatch()}
              className="inline-flex items-center gap-1.5 h-9 sm:h-10 px-2.5 sm:px-3 rounded-lg border border-[var(--tn-success)]/50 bg-[var(--tn-success)]/15 text-[var(--tn-success)] text-xs font-bold hover:bg-[var(--tn-success)]/25 whitespace-nowrap shrink-0"
              title="Watch Ad: 15s=+500 · 20s=+600 · 30s=+1,000 · 60s=+2,000 Views"
            >
              <Tv className="w-3.5 h-3.5" />
              <span>{remainingViews.toLocaleString()} Views</span>
            </a>

            <AdSlotRenderer slotId="slot_5_partner_button" compact />

            <button
              type="button"
              onClick={() => void handleCopyShareLink()}
              title="Copy Share Link for Direct Access"
              className="hidden sm:inline-flex items-center gap-1.5 h-9 sm:h-10 px-2.5 sm:px-3 rounded-lg border border-[var(--tn-accent)]/50 bg-[var(--tn-accent)]/10 text-[var(--tn-accent)] text-xs font-semibold hover:bg-[var(--tn-accent)]/20 whitespace-nowrap shrink-0"
            >
              <Share2 className="w-3.5 h-3.5 shrink-0" />
              <span>{shareCopied ? 'Copied!' : 'Share'}</span>
            </button>

            <div className="hidden md:block">
              <PWAInstallButton />
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="inline-flex items-center justify-center w-9 h-9 sm:w-10 sm:h-10 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-[var(--tn-text)] hover:opacity-85 transition-opacity shrink-0"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <TopWatchAdStrip />

        {!online && (
          <div
            role="status"
            className="px-4 py-2 bg-[var(--tn-warning)]/15 border-b border-[var(--tn-warning)]/40 text-xs font-medium text-[var(--tn-warning)] flex items-center gap-2"
          >
            <WifiOff className="w-4 h-4 shrink-0" />
            Offline mode detected. Showing cached workspace data until connectivity returns.
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 pb-24 sm:pb-8 max-w-[1440px] w-full mx-auto">
          <AdSlotRenderer slotId="slot_1_top_banner" className="mb-5" />
          {children}
          <div className="mt-6 space-y-3">
            <AdSlotRenderer slotId="slot_3_native_feed" />
            <div className="flex justify-end">
              <AdSlotRenderer slotId="slot_5_partner_button" />
            </div>
          </div>
        </main>
      </div>

      {/* Mobile Bottom Navigation (<640px) with Safe-Area Inset */}
      <nav
        aria-label="Mobile bottom navigation"
        className="sm:hidden fixed bottom-0 inset-x-0 z-30 min-h-[60px] pb-[env(safe-area-inset-bottom)] border-t border-[var(--tn-border)] bg-[var(--tn-surface)]/95 backdrop-blur-md grid grid-cols-5"
      >
        {mobileNavItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-1 min-h-[44px] text-[11px] font-medium ${
                  isActive ? 'text-[var(--tn-primary)]' : 'text-[var(--tn-muted)]'
                }`
              }
            >
              <Icon className="w-4 h-4" />
              <span className="truncate">{item.shortLabel}</span>
            </NavLink>
          );
        })}
      </nav>

      {/* Mobile Full Drawer for remaining routes */}
      {mobileMenuOpen && (
        <div className="sm:hidden fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-black/60" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative w-72 max-w-[82vw] bg-[var(--tn-surface)] border-r border-[var(--tn-border)] p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] flex flex-col z-10">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--tn-border)]">
              <span className="font-bold text-base">TrafficNexViews</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="inline-flex items-center justify-center w-11 h-11 rounded-lg border border-[var(--tn-border)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="mt-3 space-y-1 flex-1 overflow-y-auto">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    onClick={() => setMobileMenuOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-3 px-3 min-h-[44px] rounded-lg text-sm font-medium ${
                        isActive ? 'bg-[var(--tn-primary)] text-white' : 'text-[var(--tn-muted)]'
                      }`
                    }
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </div>
            <div className="pt-3 border-t border-[var(--tn-border)] space-y-2">
              <AdSlotRenderer slotId="slot_5_partner_button" className="w-full" />
              <PWAInstallButton />
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  signOut();
                }}
                className="w-full flex items-center gap-2 px-3 min-h-[44px] rounded-lg border border-[var(--tn-border)] text-xs font-medium text-[var(--tn-danger)]"
              >
                <LogOut className="w-4 h-4" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      <AdSlotRenderer slotId="slot_6_social_bar" />
    </div>
  );
};
