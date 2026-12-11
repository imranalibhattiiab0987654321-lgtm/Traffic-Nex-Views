import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Compass, RotateCw } from 'lucide-react';
import type { QaSessionSlot } from '../../types';

interface GeoEntry {
  country: string;
  valid: number;
  suspicious: number;
  total: number;
}

interface CountryCoord {
  code: string;
  name: string;
  city: string;
  lat: number;
  lon: number;
}

const COUNTRY_COORDS: CountryCoord[] = [
  { code: 'AU', name: 'Australia', city: 'Sydney', lat: -33.87, lon: 151.21 },
  { code: 'US', name: 'United States', city: 'New York', lat: 40.71, lon: -74.01 },
  { code: 'GB', name: 'United Kingdom', city: 'London', lat: 51.51, lon: -0.13 },
  { code: 'CH', name: 'Switzerland', city: 'Zurich', lat: 47.37, lon: 8.54 },
  { code: 'CA', name: 'Canada', city: 'Toronto', lat: 43.65, lon: -79.38 },
  { code: 'DE', name: 'Germany', city: 'Frankfurt', lat: 50.11, lon: 8.68 },
  { code: 'FR', name: 'France', city: 'Paris', lat: 48.86, lon: 2.35 },
  { code: 'ES', name: 'Spain', city: 'Madrid', lat: 40.42, lon: -3.7 },
  { code: 'JP', name: 'Japan', city: 'Tokyo', lat: 35.68, lon: 139.65 },
  { code: 'NL', name: 'Netherlands', city: 'Amsterdam', lat: 52.37, lon: 4.9 },
  { code: 'SG', name: 'Singapore', city: 'Singapore', lat: 1.35, lon: 103.82 },
];

// Realistic simplified world continent polygons [lat, lon] for crisp 3D orthographic globe rendering
const CONTINENT_POLYGONS: Array<Array<[number, number]>> = [
  // North America
  [
    [70, -162], [71, -135], [68, -95], [62, -76], [53, -57], [45, -62], [41, -70],
    [35, -75], [25, -80], [29, -85], [28, -96], [21, -97], [21, -87], [15, -84],
    [9, -78], [8, -83], [15, -93], [22, -106], [31, -114], [33, -118], [41, -124],
    [49, -125], [58, -136], [60, -150], [64, -166],
  ],
  // Greenland
  [
    [82, -32], [81, -18], [72, -22], [60, -44], [65, -53], [76, -68], [82, -52],
  ],
  // South America
  [
    [11, -74], [10, -62], [5, -52], [0, -49], [-6, -35], [-15, -39], [-23, -42],
    [-34, -53], [-42, -64], [-54, -68], [-53, -74], [-41, -74], [-22, -70], [-12, -77],
    [-5, -81], [4, -77],
  ],
  // Europe (mainland)
  [
    [36, -9], [43, -9], [44, -2], [48, -4], [51, 2], [54, 8], [57, 9], [56, 12],
    [60, 5], [66, 12], [71, 26], [68, 38], [60, 30], [55, 22], [52, 24], [47, 30],
    [45, 29], [41, 29], [38, 24], [40, 18], [38, 15], [43, 13], [44, 9], [42, 3],
    [37, -1],
  ],
  // Great Britain & Ireland
  [
    [58, -5], [57, -2], [53, 1], [51, 1], [50, -5], [54, -4],
  ],
  // Africa
  [
    [36, -6], [37, 10], [32, 15], [31, 32], [22, 37], [12, 44], [11, 51], [2, 45],
    [-10, 40], [-25, 34], [-34, 26], [-34, 18], [-22, 14], [-10, 13], [4, 9],
    [5, -4], [10, -15], [21, -17], [30, -10],
  ],
  // Madagascar
  [
    [-12, 49], [-16, 50], [-25, 47], [-24, 44], [-15, 45],
  ],
  // Asia
  [
    [70, 40], [73, 75], [75, 105], [72, 140], [67, 175], [60, 165], [54, 142],
    [43, 134], [38, 128], [35, 129], [39, 121], [31, 122], [22, 114], [20, 106],
    [12, 109], [9, 105], [13, 100], [2, 103], [8, 98], [16, 97], [22, 91],
    [16, 81], [8, 77], [20, 72], [24, 67], [25, 57], [26, 50], [13, 45],
    [22, 39], [31, 34], [36, 36], [41, 29], [42, 41], [46, 48], [54, 48], [62, 44],
  ],
  // Japan
  [
    [44, 145], [40, 142], [35, 140], [32, 131], [34, 130], [38, 139], [42, 140],
  ],
  // Indonesia / SE Asia Islands
  [
    [5, 96], [-5, 105], [-8, 114], [-6, 106], [1, 103],
  ],
  [
    [2, 110], [5, 118], [-3, 117], [-3, 110],
  ],
  // Australia
  [
    [-12, 131], [-12, 136], [-15, 136], [-12, 142], [-18, 146], [-26, 153], [-34, 151],
    [-38, 148], [-38, 141], [-34, 136], [-32, 128], [-34, 115], [-26, 113], [-20, 119],
    [-15, 125],
  ],
  // New Zealand
  [
    [-35, 174], [-41, 176], [-46, 168], [-44, 167], [-38, 174],
  ],
];

const DEG2RAD = Math.PI / 180;

function wrapLonDelta(targetLon: number, currentLon: number): number {
  let diff = ((targetLon - currentLon + 180) % 360 + 360) % 360 - 180;
  if (diff < -180) diff += 360;
  return diff;
}

function projectPoint(
  lat: number,
  lon: number,
  rotLon: number,
  rotLat: number,
  cx: number,
  cy: number,
  radius: number,
): { x: number; y: number; visible: boolean; z: number } {
  const phi = lat * DEG2RAD;
  const lambda = (lon - rotLon) * DEG2RAD;
  const phi0 = rotLat * DEG2RAD;

  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const cosLambda = Math.cos(lambda);
  const sinLambda = Math.sin(lambda);
  const cosPhi0 = Math.cos(phi0);
  const sinPhi0 = Math.sin(phi0);

  const z = sinPhi0 * sinPhi + cosPhi0 * cosPhi * cosLambda;
  const x = cx + radius * cosPhi * sinLambda;
  const y = cy - radius * (cosPhi0 * sinPhi - sinPhi0 * cosPhi * cosLambda);

  return { x, y, visible: z > 0, z };
}

export const WorldVisitorMap: React.FC<{
  geoScorecard: GeoEntry[];
  activeCountries?: string[];
  activeSlots?: QaSessionSlot[];
}> = ({ geoScorecard, activeCountries = [], activeSlots = [] }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [autoRotate, setAutoRotate] = useState(true);
  const [manualFocusCode, setManualFocusCode] = useState<string | null>(null);
  const [cycleIndex, setCycleIndex] = useState(0);

  const visitMap = useMemo(() => new Map(geoScorecard.map((g) => [g.country, g.valid])), [geoScorecard]);

  // Build ordered list of active countries where links are currently opening
  const activeRouteQueue = useMemo(() => {
    const slotCodes = activeSlots.map((s) => s.countryCode);
    const merged = Array.from(new Set([...slotCodes, ...activeCountries]));
    if (merged.length > 0) return merged;
    const hotFromScorecard = geoScorecard.filter((g) => g.valid > 0).map((g) => g.country);
    return hotFromScorecard.length > 0 ? hotFromScorecard : ['AU', 'US', 'GB', 'CH', 'CA', 'DE', 'FR', 'ES'];
  }, [activeSlots, activeCountries, geoScorecard]);

  // Rotate focus every 3.2s across countries where tabs are opening
  useEffect(() => {
    if (!autoRotate || manualFocusCode) return;
    const timer = setInterval(() => {
      setCycleIndex((prev) => prev + 1);
    }, 3200);
    return () => clearInterval(timer);
  }, [autoRotate, manualFocusCode]);

  const focusedCode = manualFocusCode ?? activeRouteQueue[cycleIndex % activeRouteQueue.length] ?? 'AU';
  const focusedCountry = COUNTRY_COORDS.find((c) => c.code === focusedCode) ?? COUNTRY_COORDS[0];
  const focusedSlot = activeSlots.find((s) => s.countryCode === focusedCode);

  const rotationRef = useRef({ lon: focusedCountry.lon, lat: focusedCountry.lat * 0.55 });
  const targetRef = useRef({ lon: focusedCountry.lon, lat: focusedCountry.lat * 0.55 });
  const draggingRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });

  useEffect(() => {
    targetRef.current = {
      lon: focusedCountry.lon,
      lat: Math.max(-45, Math.min(45, focusedCountry.lat * 0.65)),
    };
  }, [focusedCountry]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let pulsePhase = 0;

    const renderFrame = () => {
      pulsePhase = (pulsePhase + 0.045) % (Math.PI * 2);

      // Smoothly spin the globe toward the active location unless user is dragging
      if (!draggingRef.current.active) {
        const dLon = wrapLonDelta(targetRef.current.lon, rotationRef.current.lon);
        const dLat = targetRef.current.lat - rotationRef.current.lat;
        rotationRef.current.lon += dLon * 0.075;
        rotationRef.current.lat += dLat * 0.075;
      }

      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(260, Math.floor(rect.width));
      const height = Math.max(200, Math.floor(rect.height));

      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const styles = getComputedStyle(document.documentElement);
      const bgOcean1 = styles.getPropertyValue('--tn-surface').trim() || '#0F1623';
      const bgOcean2 = styles.getPropertyValue('--tn-bg').trim() || '#0B0F17';
      const borderColor = styles.getPropertyValue('--tn-border').trim() || '#243044';
      const primaryColor = styles.getPropertyValue('--tn-primary').trim() || '#3B82F6';
      const accentColor = styles.getPropertyValue('--tn-accent').trim() || '#10B981';
      const successColor = styles.getPropertyValue('--tn-success').trim() || '#22C55E';
      const textColor = styles.getPropertyValue('--tn-text').trim() || '#F8FAFC';
      const mutedColor = styles.getPropertyValue('--tn-muted').trim() || '#94A3B8';

      const cx = width / 2;
      const cy = height / 2;
      const radius = Math.min(width, height) * 0.44;
      const { lon: rotLon, lat: rotLat } = rotationRef.current;

      // Outer atmospheric halo
      const halo = ctx.createRadialGradient(cx, cy, radius * 0.85, cx, cy, radius * 1.15);
      halo.addColorStop(0, 'rgba(59, 130, 246, 0.18)');
      halo.addColorStop(1, 'rgba(59, 130, 246, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 1.15, 0, Math.PI * 2);
      ctx.fill();

      // Earth sphere ocean fill
      const sphereGrad = ctx.createRadialGradient(
        cx - radius * 0.35,
        cy - radius * 0.35,
        radius * 0.1,
        cx,
        cy,
        radius,
      );
      sphereGrad.addColorStop(0, '#1D3557');
      sphereGrad.addColorStop(0.65, bgOcean1);
      sphereGrad.addColorStop(1, bgOcean2);

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = sphereGrad;
      ctx.fill();
      ctx.clip();

      // Latitude & Longitude graticule lines
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 0.6;
      ctx.globalAlpha = 0.45;

      for (let lat = -60; lat <= 60; lat += 30) {
        ctx.beginPath();
        let started = false;
        for (let lon = -180; lon <= 180; lon += 6) {
          const p = projectPoint(lat, lon, rotLon, rotLat, cx, cy, radius);
          if (p.visible) {
            if (!started) {
              ctx.moveTo(p.x, p.y);
              started = true;
            } else {
              ctx.lineTo(p.x, p.y);
            }
          } else {
            started = false;
          }
        }
        ctx.stroke();
      }

      for (let lon = -180; lon < 180; lon += 30) {
        ctx.beginPath();
        let started = false;
        for (let lat = -84; lat <= 84; lat += 6) {
          const p = projectPoint(lat, lon, rotLon, rotLat, cx, cy, radius);
          if (p.visible) {
            if (!started) {
              ctx.moveTo(p.x, p.y);
              started = true;
            } else {
              ctx.lineTo(p.x, p.y);
            }
          } else {
            started = false;
          }
        }
        ctx.stroke();
      }

      // Draw landmasses onto rotating sphere
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = '#2A4365';
      ctx.strokeStyle = '#3B6598';
      ctx.lineWidth = 0.8;

      for (const poly of CONTINENT_POLYGONS) {
        const dense: Array<{ x: number; y: number; visible: boolean }> = [];
        for (let i = 0; i < poly.length; i++) {
          const [lat1, lon1] = poly[i];
          const [lat2, lon2] = poly[(i + 1) % poly.length];
          for (let s = 0; s < 4; s++) {
            const t = s / 4;
            const lat = lat1 + (lat2 - lat1) * t;
            const lon = lon1 + (lon2 - lon1) * t;
            dense.push(projectPoint(lat, lon, rotLon, rotLat, cx, cy, radius));
          }
        }
        const visibleCount = dense.filter((p) => p.visible).length;
        if (visibleCount < 2) continue;

        ctx.beginPath();
        let penDown = false;
        for (const pt of dense) {
          // Project near-horizon edges smoothly to perimeter so polygons don't vanish abruptly
          const clampedX = pt.x;
          const clampedY = pt.y;
          if (!penDown) {
            ctx.moveTo(clampedX, clampedY);
            penDown = true;
          } else {
            ctx.lineTo(clampedX, clampedY);
          }
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      // Great-circle live connection arcs between AU & focused/active regions
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = primaryColor;
      ctx.lineWidth = 1.1;
      for (const code of activeRouteQueue.slice(0, 5)) {
        if (code === focusedCountry.code) continue;
        const targetCoord = COUNTRY_COORDS.find((c) => c.code === code);
        if (!targetCoord) continue;
        ctx.beginPath();
        let started = false;
        for (let step = 0; step <= 18; step++) {
          const t = step / 18;
          const lat = focusedCountry.lat + (targetCoord.lat - focusedCountry.lat) * t;
          const lon = focusedCountry.lon + wrapLonDelta(targetCoord.lon, focusedCountry.lon) * t;
          const p = projectPoint(lat, lon, rotLon, rotLat, cx, cy, radius);
          if (p.visible) {
            if (!started) {
              ctx.moveTo(p.x, p.y);
              started = true;
            } else {
              ctx.lineTo(p.x, p.y);
            }
          } else {
            started = false;
          }
        }
        ctx.stroke();
      }

      // Draw location beacons for all Tier-1 countries on front hemisphere
      ctx.globalAlpha = 1;
      for (const marker of COUNTRY_COORDS) {
        const p = projectPoint(marker.lat, marker.lon, rotLon, rotLat, cx, cy, radius);
        if (!p.visible) continue;

        const isFocused = marker.code === focusedCountry.code;
        const isActive = activeRouteQueue.includes(marker.code) || (visitMap.get(marker.code) ?? 0) > 0;

        if (isFocused) {
          const ringR = 7 + Math.sin(pulsePhase) * 3.5;
          ctx.beginPath();
          ctx.arc(p.x, p.y, ringR, 0, Math.PI * 2);
          ctx.strokeStyle = successColor;
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(p.x, p.y, isFocused ? 5.2 : isActive ? 3.8 : 2.6, 0, Math.PI * 2);
        ctx.fillStyle = isFocused ? successColor : isActive ? accentColor : mutedColor;
        ctx.fill();
        ctx.strokeStyle = bgOcean2;
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.font = `${isFocused ? 'bold ' : ''}10px "JetBrains Mono", monospace`;
        ctx.fillStyle = isFocused ? textColor : mutedColor;
        ctx.fillText(isFocused ? `${marker.code} · ${marker.city}` : marker.code, p.x + 8, p.y + 3);
      }

      ctx.restore();

      // Crisp sphere rim
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = primaryColor;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.globalAlpha = 1;

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [activeRouteQueue, focusedCountry, visitMap]);

  return (
    <div className="w-full rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)] p-3 space-y-2.5 overflow-hidden">
      {/* Globe Telemetry HUD Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 min-w-0">
          <Compass className="w-3.5 h-3.5 text-[var(--tn-success)] shrink-0" />
          <span className="font-semibold text-[var(--tn-text)] truncate">
            {focusedCountry.city}, {focusedCountry.name} ({focusedCountry.code})
          </span>
          {focusedSlot && (
            <span className="font-mono text-[10px] text-[var(--tn-accent)] truncate hidden sm:inline">
              · Tab #{focusedSlot.slotIndex} Active
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            setManualFocusCode(null);
            setAutoRotate((v) => !v);
          }}
          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--tn-border)] bg-[var(--tn-surface)] text-[10px] font-medium text-[var(--tn-text)] hover:border-[var(--tn-primary)] whitespace-nowrap"
        >
          <RotateCw className={`w-3 h-3 ${autoRotate && !manualFocusCode ? 'text-[var(--tn-success)]' : 'text-[var(--tn-muted)]'}`} />
          {autoRotate && !manualFocusCode ? 'Auto-Spinning to Active Links' : 'Resume Auto-Spin'}
        </button>
      </div>

      {/* Interactive 3D Round Earth Globe Canvas */}
      <div className="relative w-full h-56 flex items-center justify-center">
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`Interactive rotating 3D Earth globe focused on ${focusedCountry.city}, ${focusedCountry.name}`}
          onMouseDown={(e) => {
            draggingRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
          }}
          onMouseMove={(e) => {
            if (!draggingRef.current.active) return;
            const dx = e.clientX - draggingRef.current.lastX;
            const dy = e.clientY - draggingRef.current.lastY;
            draggingRef.current.lastX = e.clientX;
            draggingRef.current.lastY = e.clientY;
            rotationRef.current.lon -= dx * 0.45;
            rotationRef.current.lat = Math.max(-65, Math.min(65, rotationRef.current.lat + dy * 0.45));
          }}
          onMouseUp={() => {
            draggingRef.current.active = false;
          }}
          onMouseLeave={() => {
            draggingRef.current.active = false;
          }}
          className="w-full h-full cursor-grab active:cursor-grabbing select-none"
        />
      </div>

      {/* Clickable Country Jump Buttons (spins the globe directly to that country) */}
      <div className="flex flex-wrap items-center gap-1.5 pt-1">
        {COUNTRY_COORDS.slice(0, 8).map((c) => {
          const isFocused = focusedCountry.code === c.code;
          const hasSlot = activeRouteQueue.includes(c.code);
          const isSelected = isFocused || hasSlot;
          return (
            <button
              key={c.code}
              type="button"
              onClick={() => {
                setManualFocusCode((prev) => (prev === c.code ? null : c.code));
              }}
              className={`px-2.5 py-1 rounded text-[10px] font-mono border transition-colors whitespace-nowrap ${
                isSelected
                  ? 'bg-[var(--tn-success)] text-[#0B0F17] border-[var(--tn-success)] font-semibold'
                  : 'bg-[var(--tn-skyblue-bg)] text-[var(--tn-skyblue-text)] border-[var(--tn-skyblue-border)] font-medium hover:brightness-105'
              }`}
              title={`Rotate globe to ${c.city}, ${c.name}`}
            >
              {c.code}
            </button>
          );
        })}
      </div>
    </div>
  );
};
