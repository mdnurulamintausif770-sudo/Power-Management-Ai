import React, { useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Box, FlaskConical, Play } from 'lucide-react';
import { apiPost } from '../lib/api';
import type { Building, BuildingType, NavSection, TwinBuildingPayload } from '../types';

const SCENARIOS = [
  { id: 'normal', label: '1. Normal Operating Schedule', desc: 'Standard weekday occupancy & occasional overnight HVAC waste.' },
  { id: 'weekend', label: '2. Weekend', desc: 'Reduced weekend occupancy and curtailed commercial loads.' },
  { id: 'holiday', label: '3. Holiday', desc: 'Full holiday schedule with base essential services only.' },
  { id: 'high_occupancy', label: '4. Increased Occupancy', desc: 'Elevated occupancy event (+38% load, justified by schedule).' },
  { id: 'schedule_shift', label: '5. Changing Operating Hours', desc: 'Mid-window shift expanding operating hours by ±2h.' },
  { id: 'unexpected_demand', label: '6. Unexpected Energy Consumption', desc: 'Injected off-schedule HVAC chiller fault / energy spike.' },
  { id: 'seasonal_change', label: '7. Seasonal Weather Shift', desc: 'Progressive outdoor ambient temperature drift driving cooling load.' },
  { id: 'long_term_drift', label: '8. Persistent Energy Pattern Change', desc: '+28% structural load drift in latter 40% to test CDG.' },
] as const;

interface SimulatorPageProps {
  buildings: Building[];
  onSimulated: (newBuildingId: number) => void;
  onNavigate?: (nav: NavSection) => void;
}

export const SimulatorPage: React.FC<SimulatorPageProps> = ({ buildings, onSimulated, onNavigate }) => {
  const [targetMode, setTargetMode] = useState<'twin' | 'existing'>('twin');
  const [selectedBuildingId, setSelectedBuildingId] = useState<number>(buildings[0]?.id ?? 1);
  const [buildingName, setBuildingName] = useState('Simulated 3D Digital Twin Lab');
  const [buildingType, setBuildingType] = useState<BuildingType>('office');
  const [scenario, setScenario] = useState<string>('unexpected_demand');
  const [floors, setFloors] = useState(4);
  const [roomsPerFloor, setRoomsPerFloor] = useState(6);
  const [areaSqm, setAreaSqm] = useState(4800);
  const [days, setDays] = useState(14);
  const [operatingStartHour, setOperatingStartHour] = useState(8);
  const [operatingEndHour, setOperatingEndHour] = useState(18);
  const [baseLoadKw, setBaseLoadKw] = useState(32);
  const [peakLoadKw, setPeakLoadKw] = useState(195);
  const [baseTempC, setBaseTempC] = useState(20);
  const [tempAmplitudeC, setTempAmplitudeC] = useState(5);
  const [occupancyPeakPct, setOccupancyPeakPct] = useState(85);
  const [seed, setSeed] = useState(2026);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    building: Building;
    rowCount: number;
    readings: { timestamp: string; energy_kwh: number; predicted_kwh?: number }[];
    snapshot?: TwinBuildingPayload;
  } | null>(null);

  const handleTypeDefaults = (t: BuildingType) => {
    setBuildingType(t);
    const map: Record<BuildingType, { base: number; peak: number; start: number; end: number; area: number; fl: number; rpf: number }> = {
      school: { base: 22, peak: 135, start: 7, end: 16, area: 3800, fl: 3, rpf: 6 },
      home: { base: 0.7, peak: 6.2, start: 6, end: 23, area: 240, fl: 2, rpf: 4 },
      office: { base: 38, peak: 215, start: 8, end: 19, area: 5400, fl: 5, rpf: 6 },
      university: { base: 85, peak: 440, start: 7, end: 22, area: 12000, fl: 6, rpf: 8 },
      library: { base: 16, peak: 92, start: 9, end: 21, area: 2900, fl: 3, rpf: 5 },
      other: { base: 25, peak: 140, start: 8, end: 18, area: 3500, fl: 4, rpf: 6 },
    };
    const d = map[t];
    setBaseLoadKw(d.base);
    setPeakLoadKw(d.peak);
    setOperatingStartHour(d.start);
    setOperatingEndHour(d.end);
    setAreaSqm(d.area);
    setFloors(d.fl);
    setRoomsPerFloor(d.rpf);
  };

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setError(null);
    try {
      if (targetMode === 'twin') {
        const res = await apiPost<{
          building: Building;
          datasetId: number;
          snapshot: TwinBuildingPayload;
        }>('/api/twin/simulate', {
          buildingName,
          buildingType,
          floors,
          roomsPerFloor,
          areaSqm,
          operatingStartHour,
          operatingEndHour,
          occupancyPeakPct,
          days,
          scenario,
          seed,
        });
        setPreview({
          building: res.building,
          rowCount: res.snapshot.timeline.length,
          readings: res.snapshot.timeline.map((t) => ({
            timestamp: t.timestamp,
            energy_kwh: t.energy_kwh,
            predicted_kwh: t.predicted_kwh,
          })),
          snapshot: res.snapshot,
        });
        onSimulated(res.building.id);
      } else {
        const res = await apiPost<{
          building: Building;
          rowCount: number;
          preview: { timestamp: string; energy_kwh: number }[];
        }>('/api/simulator/run', {
          buildingId: selectedBuildingId,
          buildingType,
          scenario,
          days,
          operatingStartHour,
          operatingEndHour,
          baseLoadKw,
          peakLoadKw,
          baseTempC,
          tempAmplitudeC,
          occupancyPeakPct,
          seed,
        });
        setPreview({ building: res.building, rowCount: res.rowCount, readings: res.preview });
        onSimulated(res.building.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Simulation failed');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">3D Building Digital Twin Simulator</h1>
          <p className="text-xs text-slate-400 mt-1">
            Configure building geometry, floors, zones, operating schedule, and behavioral scenarios to synthesize telemetry and update the 3D Explorer & AERO Optimizer.
          </p>
        </div>
        <span className="text-xs font-mono text-cyan-400 inline-flex items-center gap-1.5">
          <FlaskConical className="w-3.5 h-3.5" />
          Synthetic Telemetry · Seeded & Reproducible
        </span>
      </div>

      <form onSubmit={handleRun} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 p-5 bg-[#0A0F18]/90 border border-slate-800/80 rounded-lg space-y-4 text-xs">
          <div className="flex items-center gap-2 p-1 bg-[#04070D] border border-slate-800 rounded-md">
            <button
              type="button"
              onClick={() => setTargetMode('twin')}
              className={`flex-1 py-1.5 rounded text-xs font-medium cursor-pointer ${
                targetMode === 'twin' ? 'bg-slate-800 text-cyan-300' : 'text-slate-400'
              }`}
            >
              Create 3D Digital Twin
            </button>
            <button
              type="button"
              onClick={() => setTargetMode('existing')}
              className={`flex-1 py-1.5 rounded text-xs font-medium cursor-pointer ${
                targetMode === 'existing' ? 'bg-slate-800 text-cyan-300' : 'text-slate-400'
              }`}
            >
              Simulate on Existing
            </button>
          </div>

          {targetMode === 'twin' ? (
            <div className="space-y-1.5">
              <label className="text-slate-300">Digital Twin Profile Name</label>
              <input
                type="text"
                value={buildingName}
                onChange={(e) => setBuildingName(e.target.value)}
                required
                className="w-full px-3 py-2 bg-[#04070D] border border-slate-800 rounded text-slate-100"
              />
            </div>
          ) : (
            <div className="space-y-1.5">
              <label className="text-slate-300">Target Building</label>
              <select
                value={selectedBuildingId}
                onChange={(e) => setSelectedBuildingId(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#04070D] border border-slate-800 rounded text-slate-100"
              >
                {buildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.building_type})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-slate-300">Building Type</label>
              <select
                value={buildingType}
                onChange={(e) => handleTypeDefaults(e.target.value as BuildingType)}
                className="w-full px-3 py-2 bg-[#04070D] border border-slate-800 rounded text-slate-100"
              >
                <option value="school">School</option>
                <option value="home">Home</option>
                <option value="office">Office</option>
                <option value="university">University</option>
                <option value="library">Library</option>
                <option value="other">Custom Building</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-slate-300">Duration (Days)</label>
              <input
                type="number"
                min={3}
                max={30}
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#04070D] border border-slate-800 rounded font-mono text-slate-100"
              />
            </div>
          </div>

          {targetMode === 'twin' && (
            <div className="grid grid-cols-3 gap-2.5">
              <div className="space-y-1">
                <label className="text-slate-300">Floors (1–8)</label>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={floors}
                  onChange={(e) => setFloors(Number(e.target.value))}
                  className="w-full px-2.5 py-2 bg-[#04070D] border border-slate-800 rounded font-mono text-slate-100"
                />
              </div>
              <div className="space-y-1">
                <label className="text-slate-300">Rooms / Floor</label>
                <input
                  type="number"
                  min={2}
                  max={12}
                  value={roomsPerFloor}
                  onChange={(e) => setRoomsPerFloor(Number(e.target.value))}
                  className="w-full px-2.5 py-2 bg-[#04070D] border border-slate-800 rounded font-mono text-slate-100"
                />
              </div>
              <div className="space-y-1">
                <label className="text-slate-300">Area (m²)</label>
                <input
                  type="number"
                  min={60}
                  value={areaSqm}
                  onChange={(e) => setAreaSqm(Number(e.target.value))}
                  className="w-full px-2.5 py-2 bg-[#04070D] border border-slate-800 rounded font-mono text-slate-100"
                />
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-slate-300">Simulation Scenario</label>
            <select
              value={scenario}
              onChange={(e) => setScenario(e.target.value)}
              className="w-full px-3 py-2 bg-[#04070D] border border-slate-800 rounded text-slate-100"
            >
              {SCENARIOS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-400">
              {SCENARIOS.find((s) => s.id === scenario)?.desc}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-slate-300">Op Start (UTC hr)</label>
              <input
                type="number"
                min={0}
                max={22}
                value={operatingStartHour}
                onChange={(e) => setOperatingStartHour(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#04070D] border border-slate-800 rounded font-mono text-slate-100"
              />
            </div>
            <div className="space-y-1">
              <label className="text-slate-300">Op End (UTC hr)</label>
              <input
                type="number"
                min={1}
                max={23}
                value={operatingEndHour}
                onChange={(e) => setOperatingEndHour(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#04070D] border border-slate-800 rounded font-mono text-slate-100"
              />
            </div>
            {targetMode === 'existing' && (
              <>
                <div className="space-y-1">
                  <label className="text-slate-300">Base Load (kW)</label>
                  <input
                    type="number"
                    step="0.5"
                    min={0.2}
                    value={baseLoadKw}
                    onChange={(e) => setBaseLoadKw(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-[#04070D] border border-slate-800 rounded font-mono text-slate-100"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300">Peak Load (kW)</label>
                  <input
                    type="number"
                    step="1"
                    min={1}
                    value={peakLoadKw}
                    onChange={(e) => setPeakLoadKw(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-[#04070D] border border-slate-800 rounded font-mono text-slate-100"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300">Mean Temp (°C)</label>
                  <input
                    type="number"
                    value={baseTempC}
                    onChange={(e) => setBaseTempC(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-[#04070D] border border-slate-800 rounded font-mono text-slate-100"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300">Temp Swing (±°C)</label>
                  <input
                    type="number"
                    min={0}
                    max={18}
                    value={tempAmplitudeC}
                    onChange={(e) => setTempAmplitudeC(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-[#04070D] border border-slate-800 rounded font-mono text-slate-100"
                  />
                </div>
              </>
            )}
            <div className="space-y-1">
              <label className="text-slate-300">Peak Occupancy (%)</label>
              <input
                type="number"
                min={10}
                max={100}
                value={occupancyPeakPct}
                onChange={(e) => setOccupancyPeakPct(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#04070D] border border-slate-800 rounded font-mono text-slate-100"
              />
            </div>
            <div className="space-y-1">
              <label className="text-slate-300">Deterministic Seed</label>
              <input
                type="number"
                min={1}
                value={seed}
                onChange={(e) => setSeed(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#04070D] border border-slate-800 rounded font-mono text-slate-100"
              />
            </div>
          </div>

          {error && <div className="text-rose-400">{error}</div>}

          <button
            type="submit"
            disabled={running}
            className="w-full py-2.5 text-xs font-medium bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            {running ? 'Generating Digital Twin & Running AERO...' : 'Generate Digital Twin & Train AERO'}
          </button>
        </div>

        {/* Simulation Preview Panel */}
        <div className="lg:col-span-7 p-5 bg-[#0A0F18]/90 border border-slate-800/80 rounded-lg space-y-4">
          {preview ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-slate-100">
                    Synthetic Telemetry · {preview.building.name}
                  </h2>
                  <p className="text-xs text-slate-400">
                    {preview.rowCount} time slices persisted & trained across AERO Stages 1–5
                    {preview.snapshot ? ` · ${preview.snapshot.floorsCount} floors · ${preview.snapshot.zones.filter((z) => !z.is_corridor).length} zones` : ''}
                  </p>
                </div>
                <span className="text-xs font-mono text-cyan-400">Simulated Data</span>
              </div>

              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={preview.readings.map((r) => ({
                      label: r.timestamp.slice(5, 16).replace('T', ' '),
                      kwh: r.energy_kwh,
                      pred: r.predicted_kwh,
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" vertical={false} />
                    <XAxis dataKey="label" stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} minTickGap={16} />
                    <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} unit=" kWh" width={54} />
                    <Tooltip contentStyle={{ backgroundColor: '#04070D', borderColor: '#1E293B', fontSize: '12px' }} />
                    <Line type="monotone" dataKey="kwh" name="Simulated Load (kWh)" stroke="#06B6D4" strokeWidth={2} dot={false} />
                    {preview.readings.some((r) => r.predicted_kwh !== undefined) && (
                      <Line type="monotone" dataKey="pred" name="AERO Expected" stroke="#3B82F6" strokeDasharray="4 4" dot={false} />
                    )}
                  </LineChart>
                </ResponsiveContainer>
              </div>

              {onNavigate && (
                <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-800/80">
                  <button
                    type="button"
                    onClick={() => onNavigate('explorer')}
                    className="px-3.5 py-2 text-xs font-medium bg-cyan-500 text-slate-950 rounded hover:bg-cyan-400 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Box className="w-3.5 h-3.5" />
                    Inspect in 3D Building Explorer
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('command')}
                    className="px-3.5 py-2 text-xs font-medium bg-slate-800 text-slate-100 rounded hover:bg-slate-700 cursor-pointer"
                  >
                    Open in Energy Command Center
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="h-full min-h-[360px] flex flex-col items-center justify-center text-center space-y-3 p-6">
              <FlaskConical className="w-8 h-8 text-cyan-400" />
              <div className="text-sm font-medium text-slate-200">Configure Digital Twin & Run Simulation</div>
              <p className="text-xs text-slate-400 max-w-md">
                Every simulated building creates real SQLite zones, hourly synthetic meter data, Isolation Forest anomalies, and AERO optimization plans ready to explore in 3D.
              </p>
            </div>
          )}
        </div>
      </form>
    </div>
  );
};
