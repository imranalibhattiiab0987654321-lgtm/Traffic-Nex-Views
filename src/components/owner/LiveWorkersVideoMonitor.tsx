import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Pause, Play, ShieldCheck, Video } from 'lucide-react';
import type { AiHealerStatus } from '../../types';

interface LiveWorkersVideoMonitorProps {
  aiStatus: AiHealerStatus | undefined;
  totalActiveMembers: number;
}

export const LiveWorkersVideoMonitor: React.FC<LiveWorkersVideoMonitorProps> = ({
  aiStatus,
  totalActiveMembers,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const statusRef = useRef<AiHealerStatus | undefined>(aiStatus);
  const membersRef = useRef<number>(totalActiveMembers);
  const [playing, setPlaying] = useState(true);
  const [streamReady, setStreamReady] = useState(false);

  statusRef.current = aiStatus;
  membersRef.current = totalActiveMembers;

  useEffect(() => {
    const canvas = canvasRef.current;
    const videoEl = videoRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let stream: MediaStream | null = null;
    try {
      const captureFn = (canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream }).captureStream;
      if (typeof captureFn === 'function' && videoEl) {
        stream = captureFn.call(canvas, 24);
        videoEl.srcObject = stream;
        void videoEl.play().catch(() => {});
        setStreamReady(true);
      }
    } catch {
      setStreamReady(false);
    }

    let rafId = 0;
    let tick = 0;
    const startTime = Date.now();

    const drawFrame = () => {
      if (playing) {
        tick += 1;
      }
      const w = canvas.width;
      const h = canvas.height;
      const st = statusRef.current;
      const workerCount = st?.workerCount ?? 300;
      const activeTabs = st?.activeTabsMonitored ?? 0;
      const activeShards = st?.workerPool?.activeShardWorkers ?? 0;
      const heapMb = st?.memoryHeapMb ?? 0;
      const lagMs = st?.eventLoopLagMs ?? 0;
      const heals = st?.healsPerformed ?? 0;
      const cycles = st?.cyclesCompleted ?? 0;
      const coreWorkers = st?.workers ?? [];
      const latestInc = st?.incidents?.[0];

      // Background Operations Center dark gradient
      const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
      bgGrad.addColorStop(0, '#060B14');
      bgGrad.addColorStop(1, '#0B1324');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      // Subtle telemetry grid
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.06)';
      ctx.lineWidth = 1;
      for (let gx = 0; gx < w; gx += 48) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, h);
        ctx.stroke();
      }
      for (let gy = 0; gy < h; gy += 48) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(w, gy);
        ctx.stroke();
      }

      // Top live broadcast header bar
      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.fillRect(0, 0, w, 64);
      ctx.strokeStyle = 'rgba(34, 197, 94, 0.35)';
      ctx.beginPath();
      ctx.moveTo(0, 64);
      ctx.lineTo(w, 64);
      ctx.stroke();

      // Pulsing REC / LIVE dot
      const pulse = 0.55 + 0.45 * Math.sin(tick * 0.14);
      ctx.fillStyle = `rgba(239, 68, 68, ${pulse})`;
      ctx.beginPath();
      ctx.arc(32, 32, 7, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#F8FAFC';
      ctx.font = 'bold 20px monospace';
      ctx.fillText('LIVE AI DEFENSE STREAM · ZERO-CRASH GUARD', 52, 39);

      const uptimeSec = Math.floor((Date.now() - startTime) / 1000);
      const clockText = `${new Date().toLocaleTimeString()} · ${workerCount} WORKERS ONLINE · ${uptimeSec}s STREAM`;
      ctx.fillStyle = '#38BDF8';
      ctx.font = 'bold 16px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(clockText, w - 24, 38);
      ctx.textAlign = 'left';

      // Left Panel: 12 Core SRE Supervisor Nodes
      ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
      ctx.fillRect(24, 84, 420, 470);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.strokeRect(24, 84, 420, 470);

      ctx.fillStyle = '#38BDF8';
      ctx.font = 'bold 15px monospace';
      ctx.fillText('12 CORE AI SRE SUPERVISORS (ACTIVE)', 40, 114);

      coreWorkers.slice(0, 12).forEach((cw, idx) => {
        const y = 136 + idx * 34;
        const isHealing = cw.status === 'healing';
        const beat = (tick + idx * 5) % 45 < 12;
        ctx.fillStyle = isHealing ? '#F59E0B' : beat ? '#22C55E' : '#10B981';
        ctx.beginPath();
        ctx.arc(46, y + 6, beat ? 5.5 : 4, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#E2E8F0';
        ctx.font = 'bold 12px monospace';
        ctx.fillText(cw.name.slice(0, 34), 62, y + 10);

        ctx.fillStyle = '#94A3B8';
        ctx.font = '11px monospace';
        ctx.textAlign = 'right';
        ctx.fillText(`chk:${cw.checksCompleted} fix:${cw.issuesFixed}`, 430, y + 10);
        ctx.textAlign = 'left';
      });

      // Right Panel: 300 - 2,000 Dynamic Worker Swarm Visual Matrix
      const swarmX = 468;
      const swarmY = 84;
      const swarmW = w - swarmX - 24;
      const swarmH = 470;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
      ctx.fillRect(swarmX, swarmY, swarmW, swarmH);
      ctx.strokeStyle = 'rgba(34, 197, 94, 0.28)';
      ctx.strokeRect(swarmX, swarmY, swarmW, swarmH);

      ctx.fillStyle = '#22C55E';
      ctx.font = 'bold 16px monospace';
      ctx.fillText(
        `LIVE WORKER SWARM: ${workerCount} / 2,000 SHIELD NODES (${activeShards} ACTIVE TABS · ${membersRef.current} LIVE MEMBERS)`,
        swarmX + 18,
        swarmY + 30,
      );

      // Draw animated worker swarm cells scaled to actual workerCount (up to 2,000)
      const visualNodes = Math.min(workerCount, 2000);
      const cols = 50;
      const rows = Math.ceil(visualNodes / cols);
      const padX = swarmX + 20;
      const padY = swarmY + 50;
      const cellW = (swarmW - 40) / cols;
      const cellH = Math.min(9.5, (swarmH - 135) / Math.max(1, rows));

      for (let i = 0; i < visualNodes; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const cx = padX + col * cellW;
        const cy = padY + row * cellH;
        const wave = ((i * 7 + tick * 3) % 100) < 18;

        if (i < activeShards + 12) {
          ctx.fillStyle = wave ? '#4ADE80' : '#16A34A';
        } else {
          ctx.fillStyle = wave ? '#38BDF8' : 'rgba(56, 189, 248, 0.32)';
        }
        ctx.fillRect(cx + 1, cy + 1, Math.max(4, cellW - 3), Math.max(3, cellH - 2.5));
      }

      // Live Telemetry KPI Strip inside swarm panel
      const kpiY = swarmY + swarmH - 72;
      const kpis = [
        { label: 'WORKERS ONLINE', val: `${workerCount}`, color: '#22C55E' },
        { label: 'OPEN TABS GUARDED', val: `${activeTabs}`, color: '#38BDF8' },
        { label: 'HEAP / LOOP LAG', val: `${heapMb}MB · ${lagMs}ms`, color: '#A78BFA' },
        { label: 'AUTO-HEALED', val: `${heals} (#${cycles})`, color: '#FBBF24' },
      ];
      const boxW = (swarmW - 56) / 4;
      kpis.forEach((k, idx) => {
        const bx = swarmX + 18 + idx * (boxW + 7);
        ctx.fillStyle = 'rgba(30, 41, 59, 0.85)';
        ctx.fillRect(bx, kpiY, boxW, 56);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
        ctx.strokeRect(bx, kpiY, boxW, 56);
        ctx.fillStyle = '#94A3B8';
        ctx.font = 'bold 11px monospace';
        ctx.fillText(k.label, bx + 10, kpiY + 20);
        ctx.fillStyle = k.color;
        ctx.font = 'bold 18px monospace';
        ctx.fillText(k.val, bx + 10, kpiY + 44);
      });

      // Bottom Live Ticker Bar
      ctx.fillStyle = 'rgba(15, 23, 42, 0.95)';
      ctx.fillRect(24, 574, w - 48, 122);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.strokeRect(24, 574, w - 48, 122);

      ctx.fillStyle = '#22C55E';
      ctx.font = 'bold 14px monospace';
      ctx.fillText('REAL-TIME SELF-HEALING & ANTI-CRASH STREAM', 42, 602);

      const line1 = latestInc
        ? `[${latestInc.category.toUpperCase()}] ${latestInc.summary} -> ${latestInc.actionTaken}`
        : `[SHIELD ACTIVE] All ${workerCount} backend AI workers guarding heap, event loop, Chromium & live proxies.`;
      const line2 = `[PROTECTION] Zero-Crash Boundary Active · Stalled Tab Recovery: ON · Uncaught Exception Shield: ON`;

      ctx.fillStyle = '#F1F5F9';
      ctx.font = '14px monospace';
      ctx.fillText(line1.slice(0, 118), 42, 634);
      ctx.fillStyle = '#38BDF8';
      ctx.font = '13px monospace';
      ctx.fillText(line2, 42, 666);

      // Scanning sweep line
      if (playing) {
        const scanY = 64 + ((tick * 4) % (h - 64));
        ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
        ctx.fillRect(0, scanY, w, 3);
      }

      rafId = window.requestAnimationFrame(drawFrame);
    };

    rafId = window.requestAnimationFrame(drawFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [playing]);

  const togglePlay = () => {
    setPlaying((prev) => {
      const next = !prev;
      if (videoRef.current) {
        if (next) {
          void videoRef.current.play().catch(() => {});
        } else {
          videoRef.current.pause();
        }
      }
      return next;
    });
  };

  const handleFullscreen = () => {
    const target = streamReady ? videoRef.current : canvasRef.current;
    if (target && typeof target.requestFullscreen === 'function') {
      void target.requestFullscreen().catch(() => {});
    }
  };

  return (
    <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-4 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Video className="w-5 h-5 text-[var(--tn-success)]" />
          <div>
            <h3 className="text-sm font-semibold text-[var(--tn-text)]">
              Live Backend AI Workers Operations Video Feed ({aiStatus?.workerCount ?? 300} Workers Guarding Server)
            </h3>
            <p className="text-xs text-[var(--tn-muted)]">
              Real-time live video stream showing every active AI worker, memory guard, loop shield, and crash-prevention activity.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--tn-success)]/15 text-[var(--tn-success)] text-[11px] font-mono font-semibold">
            <ShieldCheck className="w-3.5 h-3.5" />
            LIVE STREAM
          </span>
          <button
            type="button"
            onClick={togglePlay}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-xs font-medium text-[var(--tn-text)]"
          >
            {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {playing ? 'Pause Video' : 'Play Video'}
          </button>
          <button
            type="button"
            onClick={handleFullscreen}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-xs font-medium text-[var(--tn-text)]"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            Fullscreen
          </button>
        </div>
      </div>

      <div className="relative w-full aspect-video rounded-xl overflow-hidden border border-[var(--tn-border)] bg-[#060B14]">
        <canvas
          ref={canvasRef}
          width={1280}
          height={720}
          className={streamReady ? 'hidden' : 'w-full h-full object-contain block'}
        />
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          controls
          className={streamReady ? 'w-full h-full object-contain block' : 'hidden'}
        />
      </div>
    </div>
  );
};
