import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { apiGet, apiUpload, getAuthFetchHeaders } from '../lib/api';
import type { Building, Dataset } from '../types';
import { SourceOriginLabel } from './SourceBadge';

interface DatasetRow extends Dataset {
  building_name?: string;
  building_type?: string;
}

interface CsvInspection {
  headers: string[];
  previewRows: Record<string, string>[];
  rowCount: number;
  suggestedTimestampCol: string | null;
  suggestedEnergyCol: string | null;
  suggestedTempCol: string | null;
  suggestedOccupancyCol: string | null;
  fileName: string;
}

interface DatasetsPageProps {
  buildings: Building[];
  activeBuildingId: number | null;
  onDatasetImported: (buildingId: number) => void;
}

export const DatasetsPage: React.FC<DatasetsPageProps> = ({
  buildings,
  activeBuildingId,
  onDatasetImported,
}) => {
  const [datasets, setDatasets] = useState<DatasetRow[]>([]);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [inspection, setInspection] = useState<CsvInspection | null>(null);
  const [targetBuildingId, setTargetBuildingId] = useState<number>(activeBuildingId ?? buildings[0]?.id ?? 1);
  const [datasetName, setDatasetName] = useState('');
  const [timestampCol, setTimestampCol] = useState('');
  const [energyCol, setEnergyCol] = useState('');
  const [temperatureCol, setTemperatureCol] = useState('');
  const [occupancyCol, setOccupancyCol] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadDatasets = () => {
    apiGet<{ datasets: DatasetRow[] }>('/api/datasets').then((res) => setDatasets(res.datasets));
  };

  useEffect(() => {
    loadDatasets();
  }, []);

  const downloadCsv = async (url: string, filename: string) => {
    const resp = await fetch(url, {
      credentials: 'include',
      headers: getAuthFetchHeaders(),
    });
    if (!resp.ok) return;
    const blob = await resp.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
  };

  useEffect(() => {
    if (activeBuildingId) setTargetBuildingId(activeBuildingId);
  }, [activeBuildingId]);

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setStatusMsg(null);
    setSelectedFile(file);
    setDatasetName(file.name.replace(/\.csv$/i, ''));
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const data = await apiUpload<CsvInspection>('/api/datasets/inspect-csv', form);
      setInspection(data);
      setTimestampCol(data.suggestedTimestampCol ?? data.headers[0] ?? '');
      setEnergyCol(data.suggestedEnergyCol ?? data.headers[1] ?? '');
      setTemperatureCol(data.suggestedTempCol ?? '');
      setOccupancyCol(data.suggestedOccupancyCol ?? '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid CSV file.');
      setInspection(null);
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    if (!selectedFile || !timestampCol || !energyCol) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', selectedFile);
      form.append('buildingId', String(targetBuildingId));
      form.append('datasetName', datasetName || selectedFile.name);
      form.append('timestampCol', timestampCol);
      form.append('energyCol', energyCol);
      if (temperatureCol) form.append('temperatureCol', temperatureCol);
      if (occupancyCol) form.append('occupancyCol', occupancyCol);

      const data = await apiUpload<{
        cleaningSummary: {
          rowsImported: number;
          detectedCadence: string;
          qualityScore: number;
          missingCount: number;
          duplicateCount: number;
        };
      }>('/api/datasets/import-csv', form);

      const s = data.cleaningSummary;
      setStatusMsg(
        `Imported ${s.rowsImported} rows (Real Dataset · ${s.detectedCadence} cadence · ${s.qualityScore}% quality · ${s.missingCount} missing interpolated, ${s.duplicateCount} duplicates removed).`
      );
      setInspection(null);
      setSelectedFile(null);
      loadDatasets();
      onDatasetImported(targetBuildingId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">Dataset Manager & Real-World Data Mode</h1>
          <p className="text-xs text-slate-400 mt-1">
            Upload real building CSV datasets (compatible with Building Data Genome Project 2 & ASHRAE Great Energy Predictor III schemas), map columns, clean duplicates/missing values, and train AERO.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void downloadCsv('/api/datasets/sample-csv', 'energymind_sample_building.csv')}
          className="px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          Download Sample CSV
        </button>
      </div>

      {/* CSV Upload & Column Mapping */}
      <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Upload & Validate CSV Dataset</h2>
            <p className="text-xs text-slate-400">
              Max 5 MB · Automatically detects hourly, daily, or monthly cadence and uses strict chronological splits to prevent temporal leakage.
            </p>
          </div>
          <label className="px-4 py-2 text-xs font-medium bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 inline-flex items-center gap-1.5 cursor-pointer self-start">
            <Upload className="w-3.5 h-3.5" />
            Select CSV File
            <input
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => void handleFileChange(e.target.files?.[0] ?? null)}
            />
          </label>
        </div>

        {statusMsg && (
          <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded text-xs text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusMsg}</span>
          </div>
        )}

        {error && (
          <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded text-xs text-rose-300">
            {error}
          </div>
        )}

        {inspection && (
          <div className="pt-4 border-t border-slate-800/80 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="space-y-1">
                <label className="text-slate-300">Target Building Profile</label>
                <select
                  value={targetBuildingId}
                  onChange={(e) => setTargetBuildingId(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-[#070B12] border border-slate-800 rounded text-slate-100"
                >
                  {buildings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.building_type})
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-slate-300">Dataset Label</label>
                <input
                  type="text"
                  value={datasetName}
                  onChange={(e) => setDatasetName(e.target.value)}
                  className="w-full px-3 py-2 bg-[#070B12] border border-slate-800 rounded text-slate-100"
                />
              </div>
              <div className="space-y-1">
                <label className="text-slate-300">Detected Rows</label>
                <div className="px-3 py-2 bg-[#070B12] border border-slate-800 rounded font-mono text-cyan-400">
                  {inspection.rowCount} rows · {inspection.headers.length} columns
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
              <div className="space-y-1">
                <label className="text-slate-300">Timestamp Column *</label>
                <select
                  value={timestampCol}
                  onChange={(e) => setTimestampCol(e.target.value)}
                  className="w-full px-3 py-2 bg-[#070B12] border border-slate-800 rounded text-slate-100"
                >
                  {inspection.headers.map((h) => (
                    <option key={h} value={h}>{h}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-slate-300">Energy (kWh) Column *</label>
                <select
                  value={energyCol}
                  onChange={(e) => setEnergyCol(e.target.value)}
                  className="w-full px-3 py-2 bg-[#070B12] border border-slate-800 rounded text-slate-100"
                >
                  {inspection.headers.map((h) => (
                    <option key={h} value={h}>{h}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-slate-300">Temperature Column (Optional)</label>
                <select
                  value={temperatureCol}
                  onChange={(e) => setTemperatureCol(e.target.value)}
                  className="w-full px-3 py-2 bg-[#070B12] border border-slate-800 rounded text-slate-100"
                >
                  <option value="">None</option>
                  {inspection.headers.map((h) => (
                    <option key={h} value={h}>{h}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-slate-300">Occupancy Column (Optional)</label>
                <select
                  value={occupancyCol}
                  onChange={(e) => setOccupancyCol(e.target.value)}
                  className="w-full px-3 py-2 bg-[#070B12] border border-slate-800 rounded text-slate-100"
                >
                  <option value="">None</option>
                  {inspection.headers.map((h) => (
                    <option key={h} value={h}>{h}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Preview Table */}
            <div className="overflow-x-auto border border-slate-800/80 rounded">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#070B12] text-slate-400">
                  <tr>
                    {inspection.headers.map((h) => (
                      <th key={h} className="px-3 py-2 font-mono">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono">
                  {inspection.previewRows.slice(0, 5).map((row, idx) => (
                    <tr key={idx}>
                      {inspection.headers.map((h) => (
                        <td key={h} className="px-3 py-2 text-slate-300">{row[h]}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end">
              <button
                onClick={() => void handleImport()}
                disabled={busy}
                className="px-4 py-2 text-xs font-medium bg-emerald-500 text-slate-950 rounded-md hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
              >
                {busy ? 'Cleaning & Training AERO...' : 'Clean, Validate & Run AERO Pipeline'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Stored Datasets Registry */}
      <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
        <h2 className="text-base font-semibold text-slate-100 inline-flex items-center gap-2">
          <FileSpreadsheet className="w-4 h-4 text-cyan-400" />
          Ingested Datasets Registry
        </h2>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2.5 pr-4 font-medium">Dataset</th>
                <th className="py-2.5 pr-4 font-medium">Building</th>
                <th className="py-2.5 pr-4 font-medium">Origin & Cadence</th>
                <th className="py-2.5 pr-4 font-medium text-right">Rows</th>
                <th className="py-2.5 pr-4 font-medium text-right">Missing / Dup</th>
                <th className="py-2.5 pr-4 font-medium text-right">Quality</th>
                <th className="py-2.5 font-medium text-right">Export</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {datasets.map((ds) => (
                <tr key={ds.id} className="hover:bg-slate-800/30">
                  <td className="py-2.5 pr-4 font-medium text-slate-200">{ds.name}</td>
                  <td className="py-2.5 pr-4 text-slate-400">{ds.building_name ?? `Building #${ds.building_id}`}</td>
                  <td className="py-2.5 pr-4">
                    <SourceOriginLabel sourceType={ds.source_type} cadence={ds.cadence} />
                  </td>
                  <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-slate-200">{ds.row_count}</td>
                  <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-slate-400">
                    {ds.missing_count} / {ds.duplicate_count}
                  </td>
                  <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-emerald-400">
                    {ds.quality_score.toFixed(1)}%
                  </td>
                  <td className="py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => void downloadCsv(`/api/datasets/${ds.id}/download`, `cleaned_dataset_${ds.id}.csv`)}
                      className="text-cyan-400 hover:text-cyan-300 font-mono cursor-pointer"
                    >
                      CSV
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Public Research Datasets Reference */}
      <div className="p-4 bg-[#0C121D] border border-slate-800/80 rounded-lg text-xs text-slate-400 space-y-1">
        <div className="font-semibold text-slate-200">Public Research Dataset Compatibility</div>
        <p>
          Supported schemas include <strong>Building Data Genome Project 2 (BDG2)</strong> (<code className="text-cyan-300">timestamp, meter_reading, airTemperature</code>) and <strong>ASHRAE Great Energy Predictor III</strong> (<code className="text-cyan-300">timestamp, meter_reading, air_temperature</code>). Export any single-building slice as CSV and upload above—external datasets are never downloaded automatically without user consent.
        </p>
      </div>
    </div>
  );
};
