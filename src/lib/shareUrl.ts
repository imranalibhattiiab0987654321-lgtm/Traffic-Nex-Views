export function getShareWorkspaceUrl(): string {
  if (typeof window === 'undefined') {
    return 'https://ais-pre-3lb24bekhbwapukdlwq5jb-899371400806.asia-northeast1.run.app/start';
  }
  return `${window.location.origin}/start`;
}
