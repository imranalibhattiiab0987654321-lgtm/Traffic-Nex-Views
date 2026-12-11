import React, { useEffect, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { FloatingAdNetworks } from './components/layout/FloatingAdNetworks';
import { FloatingAssistant } from './components/layout/FloatingAssistant';
import { ErrorBoundary, LoadingSkeleton } from './components/ui/StateViews';
import { GeoAnalyticsPage } from './features/analytics/GeoAnalyticsPage';
import { AssistantPage } from './features/assistant/AssistantPage';
import { AuthScreen } from './features/auth/AuthScreen';
import { CampaignsPage } from './features/campaigns/CampaignsPage';
import { DashboardPage } from './features/dashboard/DashboardPage';
import { LandingPortal } from './features/landing/LandingPortal';
import { OwnerControlPage } from './features/owner/OwnerControlPage';
import { ProxiesPage } from './features/proxies/ProxiesPage';
import { SecurityPage } from './features/security/SecurityPage';
import { SessionsPage } from './features/sessions/SessionsPage';
import { SettingsPage } from './features/settings/SettingsPage';
import { TrafficDevicesPage } from './features/traffic/TrafficDevicesPage';
import { UrlsPage } from './features/urls/UrlsPage';
import { ApiClientError, apiFetch } from './lib/api';
import { AuthProvider, OWNER_REDIRECT_KEY, useAuth } from './lib/auth';
import type { SiteRecord } from './types';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => {
        if (error instanceof ApiClientError) {
          if (error.status >= 400 && error.status < 500 && error.status !== 429) {
            return false;
          }
        }
        return failureCount < 3;
      },
      retryDelay: (attempt) => Math.min(4_000, 500 * 2 ** attempt),
      refetchOnWindowFocus: false,
      staleTime: 10_000,
    },
  },
});

const OWNER_EMAIL = 'imranaliking1126@gmail.com';

const WorkspaceRouter: React.FC = () => {
  const { user, loading, signInAsGuest } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [selectedSiteId, setSelectedSiteId] = useState<string>('');
  const [showAuth, setShowAuth] = useState<boolean>(false);
  const [activeRightDrawer, setActiveRightDrawer] = useState<'none' | 'networks' | 'assistant'>('none');
  const autoGuestTriggeredRef = useRef(false);

  const sitesQuery = useQuery({
    queryKey: ['sites'],
    queryFn: () => apiFetch<{ sites: SiteRecord[] }>('/api/v1/sites'),
    enabled: Boolean(user),
  });

  const isOwner = Boolean(user && user.role === 'owner' && user.email.toLowerCase() === OWNER_EMAIL);

  useEffect(() => {
    if (user || loading || autoGuestTriggeredRef.current) return;
    const params = new URLSearchParams(location.search);
    const wantsInstantStart =
      location.pathname === '/start' ||
      location.pathname === '/share' ||
      params.get('start') === '1' ||
      params.get('guest') === '1';
    if (!wantsInstantStart) return;
    autoGuestTriggeredRef.current = true;
    void signInAsGuest().then(() => {
      navigate('/', { replace: true });
    });
  }, [user, loading, location.pathname, location.search, signInAsGuest, navigate]);

  useEffect(() => {
    if (!isOwner) return;
    try {
      if (window.sessionStorage.getItem(OWNER_REDIRECT_KEY) === '1') {
        window.sessionStorage.removeItem(OWNER_REDIRECT_KEY);
        navigate('/owner-control', { replace: true });
      }
    } catch {
      // ignore storage failure
    }
  }, [isOwner, navigate]);

  if (loading && !user) {
    return (
      <div className="min-h-screen p-6 max-w-5xl mx-auto">
        <LoadingSkeleton rows={5} />
      </div>
    );
  }

  if (!user) {
    return showAuth ? (
      <AuthScreen onBackToHome={() => setShowAuth(false)} />
    ) : (
      <LandingPortal
        onOpenAuth={() => setShowAuth(true)}
        onInstantStart={() => {
          void signInAsGuest().then(() => navigate('/', { replace: true }));
        }}
      />
    );
  }

  if (sitesQuery.isLoading && !sitesQuery.data) {
    return (
      <div className="min-h-screen p-6 max-w-5xl mx-auto">
        <LoadingSkeleton rows={5} />
      </div>
    );
  }

  const sites = sitesQuery.data?.sites ?? [];
  const activeSite = sites.find((s) => s.id === selectedSiteId) ?? sites[0];
  const activeSiteId = activeSite?.id ?? '';

  return (
    <>
      <AppShell sites={sites} activeSiteId={activeSiteId} onSelectSite={setSelectedSiteId}>
        <Routes>
          <Route path="/" element={<DashboardPage activeSite={activeSite} />} />
          <Route path="/sessions" element={<SessionsPage activeSiteId={activeSiteId} />} />
          <Route path="/urls" element={<UrlsPage activeSiteId={activeSiteId} />} />
          <Route path="/traffic" element={<TrafficDevicesPage activeSiteId={activeSiteId} />} />
          <Route path="/devices" element={<Navigate to="/traffic" replace />} />
          <Route path="/proxies" element={<ProxiesPage />} />
          <Route path="/analytics" element={<GeoAnalyticsPage activeSiteId={activeSiteId} />} />
          <Route path="/campaigns" element={<CampaignsPage activeSiteId={activeSiteId} />} />
          <Route path="/security" element={<SecurityPage activeSiteId={activeSiteId} />} />
          <Route path="/download" element={<LandingPortal onOpenAuth={() => {}} embedded />} />
          <Route path="/assistant" element={<AssistantPage activeSiteId={activeSiteId} />} />
          <Route
            path="/owner-control"
            element={isOwner ? <OwnerControlPage /> : <Navigate to="/" replace />}
          />
          <Route
            path="/settings"
            element={<SettingsPage sites={sites} activeSite={activeSite} onSelectSite={setSelectedSiteId} />}
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppShell>
      <div className="fixed bottom-20 sm:bottom-5 right-4 sm:right-5 z-40 flex flex-col items-end gap-2.5">
        <FloatingAdNetworks
          open={activeRightDrawer === 'networks'}
          onToggle={(next) => setActiveRightDrawer(next ? 'networks' : 'none')}
        />
        <FloatingAssistant
          activeSiteId={activeSiteId}
          open={activeRightDrawer === 'assistant'}
          onOpenChange={(next) => setActiveRightDrawer(next ? 'assistant' : 'none')}
        />
      </div>
    </>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <BrowserRouter>
            <WorkspaceRouter />
          </BrowserRouter>
        </AuthProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
