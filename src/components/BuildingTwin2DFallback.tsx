import React from 'react';
import type { TwinViewMode, ZoneStatusLevel, ZoneTwinData } from '../types';

interface FallbackProps {
  floorsCount: number;
  zones: ZoneTwinData[];
  visibleFloors: number[];
  selectedZoneId: number | null;
  viewMode: TwinViewMode;
  onSelectZone: (zone: ZoneTwinData) => void;
}

const STATUS_BADGE: Record<ZoneStatusLevel, string> = {
  efficient: 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300',
  normal: 'border-emerald-500/45 bg-emerald-500/12 text-emerald-300',
  elevated: 'border-yellow-400/50 bg-yellow-400/15 text-yellow-200',
  anomaly: 'border-orange-500/55 bg-orange-500/15 text-orange-300',
  critical: 'border-red-500/65 bg-red-500/20 text-red-300',
};

export const BuildingTwin2DFallback: React.FC<FallbackProps> = ({
  floorsCount,
  zones,
  visibleFloors,
  selectedZoneId,
  viewMode,
  onSelectZone,
}) => {
  const floors = Array.from({ length: floorsCount }, (_, i) => floorsCount - i).filter((f) =>
    visibleFloors.includes(f)
  );

  return (
    <div
      className="w-full h-full overflow-y-auto p-4 space-y-4 bg-[#04070D]"
      aria-label="2D Architectural Floor Schematic Fallback"
    >
      <div className="flex items-center justify-between text-xs font-mono text-slate-400">
        <span>2D Architectural Floor Schematic ({viewMode} mode)</span>
        <span>Click any zone to inspect</span>
      </div>
      {floors.map((f) => {
        const floorZones = zones.filter((z) => z.floor_number === f && !z.is_corridor);
        return (
          <div key={f} className="p-3 bg-[#0A0F18] border border-slate-800/80 rounded-md space-y-2">
            <div className="text-xs font-mono font-semibold text-cyan-400">Floor {f}</div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {floorZones.map((z) => {
                const isSel = z.id === selectedZoneId;
                return (
                  <button
                    key={z.id}
                    onClick={() => onSelectZone(z)}
                    className={`p-2.5 rounded border text-left transition-colors cursor-pointer ${
                      STATUS_BADGE[z.status_level]
                    } ${isSel ? 'ring-2 ring-cyan-400' : ''}`}
                  >
                    <div className="text-xs font-medium truncate">{z.room_name}</div>
                    <div className="text-[11px] font-mono tabular-nums mt-1">
                      {z.current_kwh.toFixed(2)} kWh · {z.energy_intensity.toFixed(3)} kWh/m²
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
};
