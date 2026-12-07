import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Boxes,
  Clock,
  Eye,
  EyeOff,
  Layers,
  Loader2,
  Maximize2,
  RotateCcw,
  Scissors,
} from 'lucide-react';
import { apiGet } from '../lib/api';
import type {
  TwinBuildingPayload,
  TwinTimeRange,
  TwinViewMode,
  ZoneStatusLevel,
  ZoneTwinData,
} from '../types';
import { BuildingTwin2DFallback } from './BuildingTwin2DFallback';
import { ZoneInspectionPanel } from './ZoneInspectionPanel';
import { SourceOriginLabel } from './SourceBadge';

const LazyBuildingTwin3D = React.lazy(() => import('./BuildingTwin3D'));

class WebGLErrorBoundary extends React.Component<
  { fallback: React.ReactNode; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { fallback: React.ReactNode; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

export const VIEW_MODES: { id: TwinViewMode; label: string; short: string; desc: string }[] = [
  { id: 'realistic', label: 'Realistic Architecture', short: 'Realistic', desc: 'Modern curtain-wall glass, concrete slabs, balconies & stair core' },
  { id: 'digital_twin', label: 'Digital Twin Wireframe', short: 'Digital Twin', desc: 'Glowing electric-blue architectural digital twin' },
  { id: 'heatmap', label: 'Energy Heatmap', short: 'Heatmap', desc: 'Contextual zone load vs expected historical baseline' },
  { id: 'xray', label: 'Structural X-Ray', short: 'X-Ray', desc: 'Transparent ghosted facade revealing interior zones & equipment' },
  { id: 'anomaly', label: 'Anomaly Focus', short: 'Anomaly', desc: 'Highlights significant & critical unusual consumption' },
  { id: 'forecast', label: 'Predicted Demand', short: 'Forecast', desc: 'Expected load density per square meter' },
  { id: 'recommendation', label: 'AERO Recommendation', short: 'AERO Actions', desc: 'Targets zones with actionable optimization savings' },
];

export const LEGEND_TIERS: { level: ZoneStatusLevel; label: string; hex: string; desc: string }[] = [
  { level: 'efficient', label: 'Efficient', hex: '#35D8FF', desc: 'Below expected demand' },
  { level: 'normal', label: 'Normal', hex: '#35D6A0', desc: 'Aligned with schedule & occupancy' },
  { level: 'elevated', label: 'Elevated', hex: '#F6BE57', desc: 'Moderately above baseline' },
  { level: 'anomaly', label: 'Anomaly', hex: '#F97316', desc: 'Significant unexpected demand' },
  { level: 'critical', label: 'Critical', hex: '#FF6A75', desc: 'Severe off-schedule or fault load' },
];

export const TIME_RANGES: { id: TwinTimeRange; label: string }[] = [
  { id: 'latest', label: 'Live / Latest' },
  { id: '24h', label: 'Last 24 Hours' },
  { id: '7d', label: 'Last 7 Days' },
  { id: '30d', label: 'Last 30 Days' },
];

interface Explorer3DPageProps {
  buildingId: number | null;
  animationsEnabled: boolean;
  initialSelectedZoneId?: number | null;
}

export const Explorer3DPage: React.FC<Explorer3DPageProps> = ({
  buildingId,
  animationsEnabled,
  initialSelectedZoneId,
}) => {
  const [payload, setPayload] = useState<TwinBuildingPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<TwinViewMode>('realistic');
  const [cutaway, setCutaway] = useState(false);
  const [floorInspectionMode, setFloorInspectionMode] = useState(false);
  const [selectedFloor, setSelectedFloor] = useState<number | null>(null);
  const [visibleFloors, setVisibleFloors] = useState<number[]>([]);
  const [selectedZoneId, setSelectedZoneId] = useState<number | null>(initialSelectedZoneId ?? null);
  const [timeRange, setTimeRange] = useState<TwinTimeRange>('latest');
  const [timeIndex, setTimeIndex] = useState<number | undefined>(undefined);
  const [cameraResetSignal, setCameraResetSignal] = useState(0);
  const [use2DFallback, setUse2DFallback] = useState(false);

  const fetchSnapshot = useCallback(
    async (range: TwinTimeRange, idx?: number) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (buildingId) params.set('buildingId', String(buildingId));
        params.set('range', range);
        if (idx !== undefined) params.set('timeIndex', String(idx));
        const res = await apiGet<TwinBuildingPayload>(`/api/twin/building?${params.toString()}`);
        setPayload(res);
        setVisibleFloors((prev) => {
          const all = Array.from({ length: res.floorsCount }, (_, i) => i + 1);
          if (prev.length === 0 || prev.some((f) => f > res.floorsCount)) return all;
          return prev;
        });
        setSelectedZoneId((prevId) => {
          if (initialSelectedZoneId && res.zones.some((z) => z.id === initialSelectedZoneId)) {
            return initialSelectedZoneId;
          }
          if (prevId && res.zones.some((z) => z.id === prevId)) return prevId;
          return (
            res.zones.find((z) => !z.is_corridor && (z.status_level === 'critical' || z.status_level === 'anomaly'))
              ?.id ??
            res.zones.find((z) => !z.is_corridor)?.id ??
            null
          );
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load 3D digital twin.');
      } finally {
        setLoading(false);
      }
    },
    [buildingId, initialSelectedZoneId]
  );

  useEffect(() => {
    setVisibleFloors([]);
    setSelectedFloor(null);
    setFloorInspectionMode(false);
    setTimeIndex(undefined);
    void fetchSnapshot(timeRange, undefined);
  }, [buildingId, fetchSnapshot, timeRange]);

  const handleTimelineScrub = (nextIdx: number) => {
    setTimeIndex(nextIdx);
    void fetchSnapshot(timeRange, nextIdx);
  };

  const handleRangeChange = (nextRange: TwinTimeRange) => {
    setTimeRange(nextRange);
    setTimeIndex(undefined);
  };

  const handleSelectZone = (zone: ZoneTwinData) => {
    setSelectedZoneId(zone.id);
    setSelectedFloor(zone.floor_number);
  };

  const handleResetCamera = () => {
    setFloorInspectionMode(false);
    setSelectedFloor(null);
    if (payload) {
      setVisibleFloors(Array.from({ length: payload.floorsCount }, (_, i) => i + 1));
    }
    setCameraResetSignal((c) => c + 1);
  };

  const toggleFloorVisibility = (floorNum: number) => {
    setVisibleFloors((prev) => {
      if (prev.includes(floorNum)) {
        if (prev.length === 1) return prev;
        return prev.filter((f) => f !== floorNum);
      }
      return [...prev, floorNum].sort((a, b) => a - b);
    });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      if (e.key === 'r' || e.key === 'R') {
        handleResetCamera();
      } else if (e.key === 'c' || e.key === 'C') {
        setCutaway((v) => !v);
      } else if (['1', '2', '3', '4', '5', '6', '7'].includes(e.key)) {
        const mode = VIEW_MODES[Number(e.key) - 1];
        if (mode) setViewMode(mode.id);
      } else if (e.key === '[' && payload) {
        setSelectedFloor((prev) => (prev && prev > 1 ? prev - 1 : 1));
      } else if (e.key === ']' && payload) {
        setSelectedFloor((prev) =>
          prev && prev < payload.floorsCount ? prev + 1 : payload.floorsCount
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const selectedZone = useMemo(
    () => payload?.zones.find((z) => z.id === selectedZoneId) ?? null,
    [payload, selectedZoneId]
  );

  const tierCounts = useMemo(() => {
    const counts: Record<ZoneStatusLevel, number> = {
      efficient: 0,
      normal: 0,
      elevated: 0,
      anomaly: 0,
      critical: 0,
    };
    if (!payload) return counts;
    for (const z of payload.zones) {
      if (!z.is_corridor) counts[z.status_level]++;
    }
    return counts;
  }, [payload]);

  const isHistoricalSlice =
    payload && payload.selectedTimestamp && payload.latestTimestamp
      ? payload.selectedTimestamp !== payload.latestTimestamp
      : false;

  if (loading && !payload) {
    return (
      <div className="min-h-[540px] flex flex-col items-center justify-center gap-3 text-xs text-[#9AAEC9]">
        <Loader2 className="w-6 h-6 animate-spin text-[#35D8FF]" />
        <span>Constructing 3D Building Digital Twin & architectural telemetry...</span>
      </div>
    );
  }

  if (error || !payload) {
    return (
      <div className="p-6 bg-[#101C2E] border border-[#FF6A75]/40 rounded-xl text-xs text-[#FF6A75]">
        {error ?? 'No digital twin data available.'}
      </div>
    );
  }

  const allFloors = Array.from({ length: payload.floorsCount }, (_, i) => i + 1);

  return (
    <div className="space-y-4">
      {/* Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#1D2F4A]">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-semibold text-[#F2F6FC]">
              3D Building Digital Twin · {payload.building.name}
            </h1>
            {payload.dataset && (
              <SourceOriginLabel
                sourceType={payload.dataset.source_type}
                cadence={payload.dataset.cadence}
              />
            )}
          </div>
          <p className="text-xs text-[#9AAEC9] mt-1">
            Interactive multi-storey architectural twin ({payload.floorsCount} floors ·{' '}
            {payload.building.area_sqm.toLocaleString()} m²). Disaggregated room loads are explicitly marked as{' '}
            <span className="text-[#35D8FF] font-mono">Simulated Zone Telemetry</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setUse2DFallback((v) => !v)}
            className="px-3 py-1.5 rounded-lg bg-[#101C2E] border border-[#223754] text-[#D7E4F5] hover:border-[#35D8FF]/55 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Boxes className="w-3.5 h-3.5 text-[#35D8FF]" />
            {use2DFallback ? 'Switch to 3D Twin' : '2D Schematic Mode'}
          </button>
          <button
            type="button"
            onClick={handleResetCamera}
            title="Reset camera view (Shortcut: R)"
            className="px-3 py-1.5 rounded-lg bg-[#101C2E] border border-[#223754] text-[#D7E4F5] hover:border-[#35D8FF]/55 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#35D8FF]" />
            Reset Camera
          </button>
        </div>
      </div>

      {/* Mode & Architectural View Controls (7 Modes) */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#101C2E]/95 border border-[#1D2F4A] rounded-xl p-3 text-xs">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="3D Visualization Modes">
          {VIEW_MODES.map((m, idx) => {
            const active = viewMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setViewMode(m.id)}
                title={`${m.desc} (Key ${idx + 1})`}
                className={`px-2.5 py-1.5 rounded-lg font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#35D8FF] text-slate-950 font-semibold'
                    : 'bg-[#0B1628] text-[#9AAEC9] border border-[#1D2F4A] hover:text-[#F2F6FC] hover:border-[#243B5C]'
                }`}
              >
                {m.short}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCutaway((v) => !v)}
            title="Toggle Cutaway / Exterior Curtain Glass (Key C)"
            className={`px-2.5 py-1.5 rounded-lg border inline-flex items-center gap-1.5 cursor-pointer ${
              cutaway
                ? 'bg-[#35D8FF]/15 border-[#35D8FF]/50 text-[#35D8FF]'
                : 'bg-[#0B1628] border-[#1D2F4A] text-[#D7E4F5]'
            }`}
          >
            <Scissors className="w-3.5 h-3.5" />
            {cutaway ? 'Cutaway View' : 'Exterior Glass'}
          </button>

          <button
            type="button"
            onClick={() => {
              const next = !floorInspectionMode;
              setFloorInspectionMode(next);
              if (next && !selectedFloor) setSelectedFloor(1);
            }}
            className={`px-2.5 py-1.5 rounded-lg border inline-flex items-center gap-1.5 cursor-pointer ${
              floorInspectionMode
                ? 'bg-[#438CFF]/20 border-[#438CFF]/60 text-[#438CFF]'
                : 'bg-[#0B1628] border-[#1D2F4A] text-[#D7E4F5]'
            }`}
          >
            <Maximize2 className="w-3.5 h-3.5" />
            {floorInspectionMode ? 'Exit Floor Focus' : 'Floor Inspection'}
          </button>
        </div>
      </div>

      {/* Main 3D Viewport + Right Inspection Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 space-y-3">
          <div className="relative h-[540px] w-full rounded-xl overflow-hidden border border-[#223754] bg-[#07111F]">
            {use2DFallback ? (
              <BuildingTwin2DFallback
                floorsCount={payload.floorsCount}
                zones={payload.zones}
                visibleFloors={visibleFloors}
                selectedZoneId={selectedZoneId}
                viewMode={viewMode}
                onSelectZone={handleSelectZone}
              />
            ) : (
              <WebGLErrorBoundary
                fallback={
                  <BuildingTwin2DFallback
                    floorsCount={payload.floorsCount}
                    zones={payload.zones}
                    visibleFloors={visibleFloors}
                    selectedZoneId={selectedZoneId}
                    viewMode={viewMode}
                    onSelectZone={handleSelectZone}
                  />
                }
              >
                <Suspense
                  fallback={
                    <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-xs text-[#9AAEC9]">
                      <Loader2 className="w-6 h-6 animate-spin text-[#35D8FF]" />
                      <span>Initializing Three.js Digital Twin Renderer...</span>
                    </div>
                  }
                >
                  <LazyBuildingTwin3D
                    buildingName={payload.building.name}
                    floorsCount={payload.floorsCount}
                    zones={payload.zones}
                    viewMode={viewMode}
                    cutaway={cutaway}
                    visibleFloors={visibleFloors}
                    selectedFloor={selectedFloor}
                    floorInspectionMode={floorInspectionMode}
                    selectedZoneId={selectedZoneId}
                    animationsEnabled={animationsEnabled}
                    cameraResetSignal={cameraResetSignal}
                    onSelectZone={handleSelectZone}
                    onWebGLUnsupported={() => setUse2DFallback(true)}
                  />
                </Suspense>
              </WebGLErrorBoundary>
            )}

            {/* Top-Left Floor Selection Overlay (solid dark overlay, no backdrop-blur) */}
            <div className="absolute top-3 left-3 z-10 bg-[#0B1628]/95 border border-[#1D2F4A] rounded-lg p-2 space-y-1.5 text-[11px]">
              <div className="flex items-center gap-1.5 text-[#D7E4F5] font-mono font-medium">
                <Layers className="w-3.5 h-3.5 text-[#35D8FF]" />
                Floors
              </div>
              <div className="flex flex-wrap gap-1 max-w-[230px]">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFloor(null);
                    setFloorInspectionMode(false);
                  }}
                  className={`px-2 py-0.5 rounded font-mono cursor-pointer ${
                    selectedFloor === null
                      ? 'bg-[#35D8FF] text-slate-950 font-semibold'
                      : 'bg-[#07111F] text-[#9AAEC9] border border-[#1D2F4A]'
                  }`}
                >
                  All
                </button>
                {allFloors.map((f) => {
                  const isVis = visibleFloors.includes(f);
                  const isSel = selectedFloor === f;
                  return (
                    <div key={f} className="inline-flex items-center rounded overflow-hidden border border-[#1D2F4A]">
                      <button
                        type="button"
                        onClick={() => setSelectedFloor(f)}
                        className={`px-2 py-0.5 font-mono cursor-pointer ${
                          isSel ? 'bg-[#35D8FF] text-slate-950 font-semibold' : 'bg-[#07111F] text-[#9AAEC9]'
                        }`}
                      >
                        F{f}
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleFloorVisibility(f)}
                        aria-label={`${isVis ? 'Hide' : 'Show'} Floor ${f}`}
                        title={`${isVis ? 'Hide' : 'Show'} Floor ${f}`}
                        className="px-1 py-0.5 bg-[#0B1628] text-[#6F84A4] hover:text-[#35D8FF] cursor-pointer"
                      >
                        {isVis ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 text-slate-600" />}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Bottom-Left Controls Hint Overlay */}
            <div className="hidden sm:block absolute bottom-3 left-3 z-10 bg-[#0B1628]/95 border border-[#1D2F4A] rounded px-2.5 py-1.5 text-[11px] font-mono text-[#9AAEC9]">
              Drag: Orbit · Right-Drag: Pan · Scroll: Zoom · Click Zone: Inspect · Keys: 1–7 Modes, R Reset, C Cutaway
            </div>
          </div>

          {/* Color Legend + Accessible Text Summary */}
          <div className="p-3.5 bg-[#101C2E]/95 border border-[#1D2F4A] rounded-xl space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-medium text-[#F2F6FC]">
                3D Energy Status Legend ({VIEW_MODES.find((m) => m.id === viewMode)?.label})
              </div>
              <div className="text-[11px] font-mono text-[#9AAEC9]">
                Intensity = Consumption (kWh) / Zone Area (m²)
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {LEGEND_TIERS.map((t) => (
                <div key={t.level} className="p-2 bg-[#0B1628] border border-[#1D2F4A] rounded-lg flex items-start gap-2">
                  <span
                    className="w-3 h-3 rounded-sm shrink-0 mt-0.5"
                    style={{ backgroundColor: t.hex }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="font-medium text-[#F2F6FC] flex items-center justify-between gap-1">
                      <span>{t.label}</span>
                      <span className="font-mono tabular-nums text-[11px] text-[#9AAEC9]">
                        {tierCounts[t.level]}
                      </span>
                    </div>
                    <div className="text-[10px] text-[#6F84A4] leading-tight mt-0.5">{t.desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Time Range & Timeline Scrubber */}
          <div className="p-4 bg-[#101C2E]/95 border border-[#1D2F4A] rounded-xl space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 font-mono text-[#D7E4F5]">
                <Clock className="w-3.5 h-3.5 text-[#35D8FF]" />
                <span>
                  {isHistoricalSlice ? 'Historical Snapshot:' : 'Latest Telemetry:'}{' '}
                  <strong className="text-[#F2F6FC]">
                    {payload.selectedTimestamp ? payload.selectedTimestamp.replace('T', ' ').slice(0, 16) + ' UTC' : 'N/A'}
                  </strong>
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {TIME_RANGES.map((tr) => (
                  <button
                    key={tr.id}
                    type="button"
                    onClick={() => handleRangeChange(tr.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer ${
                      timeRange === tr.id
                        ? 'bg-[#35D8FF]/20 text-[#35D8FF] border border-[#35D8FF]/50'
                        : 'bg-[#0B1628] text-[#9AAEC9] border border-[#1D2F4A] hover:text-[#F2F6FC]'
                    }`}
                  >
                    {tr.label}
                  </button>
                ))}
              </div>
            </div>

            {payload.timeline.length > 1 && (
              <div className="space-y-1">
                <input
                  type="range"
                  aria-label="Timeline Inspection Scrubber"
                  min={0}
                  max={payload.timeline.length - 1}
                  value={payload.selectedTimeIndex}
                  onChange={(e) => handleTimelineScrub(Number(e.target.value))}
                  className="w-full accent-[#35D8FF] cursor-pointer"
                />
                <div className="flex justify-between text-[11px] font-mono text-[#9AAEC9]">
                  <span>{payload.timeline[0].timestamp.slice(5, 16).replace('T', ' ')}</span>
                  <span>
                    Slice {payload.selectedTimeIndex + 1} / {payload.timeline.length} ·{' '}
                    {payload.timeline[payload.selectedTimeIndex]?.energy_kwh.toFixed(1)} kWh total
                  </span>
                  <span>Latest: {payload.latestTimestamp?.slice(5, 16).replace('T', ' ')}</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Inspection Column */}
        <div className="lg:col-span-4 space-y-4">
          <ZoneInspectionPanel
            buildingId={payload.building.id}
            zone={selectedZone}
            timestamp={payload.selectedTimestamp}
            sourceType={payload.dataset?.source_type}
          />
        </div>
      </div>
    </div>
  );
};
