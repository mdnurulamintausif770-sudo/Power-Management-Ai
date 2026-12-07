import React from 'react';
import { Database, FlaskConical, Radio } from 'lucide-react';
import type { DataCadence, DataSourceType } from '../types';

interface SourceLabelProps {
  sourceType: DataSourceType;
  cadence?: DataCadence;
  qualityScore?: number;
}

export const SourceOriginLabel: React.FC<SourceLabelProps> = ({
  sourceType,
  cadence,
  qualityScore,
}) => {
  const config = {
    real: {
      label: 'Real Dataset',
      colorClass: 'text-emerald-400',
      Icon: Database,
    },
    simulated: {
      label: 'Simulated Data',
      colorClass: 'text-cyan-400',
      Icon: FlaskConical,
    },
    demo: {
      label: 'Demo Data',
      colorClass: 'text-amber-400',
      Icon: Radio,
    },
  }[sourceType];

  const Icon = config.Icon;

  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-mono tabular-nums text-slate-300">
      <Icon className={`w-3.5 h-3.5 ${config.colorClass}`} />
      <span className={`font-medium ${config.colorClass}`}>{config.label}</span>
      {cadence && (
        <>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="text-slate-400 capitalize">{cadence}</span>
        </>
      )}
      {qualityScore !== undefined && (
        <>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="text-slate-400">{qualityScore.toFixed(1)}% quality</span>
        </>
      )}
    </span>
  );
};
