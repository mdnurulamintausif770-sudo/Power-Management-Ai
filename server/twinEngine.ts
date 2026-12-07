import type Database from 'better-sqlite3';
import type {
  AeroEngineStatus,
  Building,
  BuildingType,
  BuildingZone,
  Dataset,
  LearningEvent,
  ModelVersion,
  Recommendation,
  TwinBuildingPayload,
  TwinTimeRange,
  ZoneStatusLevel,
  ZoneTwinData,
} from '../src/types.ts';
import { mulberry32 } from './aeroEngine.ts';

function roomArchetypesForBuilding(type: BuildingType): string[] {
  switch (type) {
    case 'school':
      return ['Classroom', 'Science Lab', 'Faculty Office', 'Computer Lab', 'Common Hall', 'Library Wing'];
    case 'home':
      return ['Living Room', 'Kitchen & Dining', 'Primary Suite', 'Home Office', 'Guest Bedroom', 'HVAC Utility'];
    case 'office':
      return ['Open Workspace', 'Executive Office', 'Conference Suite', 'Server / IDF Room', 'Break Lounge', 'Design Studio'];
    case 'university':
      return ['Lecture Hall', 'Research Lab', 'Cleanroom Bay', 'Faculty Suite', 'Student Commons', 'Data Center'];
    case 'library':
      return ['Reading Room', 'Archive Vault', 'Media Studio', 'Staff Office', 'Study Commons', 'Atrium'];
    default:
      return ['Operations Zone', 'Mechanical Room', 'Suite A', 'Suite B', 'Common Area', 'Control Hub'];
  }
}

export function generateBuildingZonesLayout(
  building: Pick<Building, 'id' | 'building_type' | 'area_sqm'>,
  floorsCount?: number,
  roomsPerFloorCount?: number
): Omit<BuildingZone, 'id'>[] {
  const defaultFloors =
    building.building_type === 'home'
      ? 2
      : building.building_type === 'university'
      ? 5
      : building.building_type === 'office'
      ? 4
      : 3;
  const defaultRooms = building.building_type === 'home' ? 4 : 6;

  const floors = Math.max(1, Math.min(8, floorsCount ?? defaultFloors));
  const roomsPerFloor = Math.max(2, Math.min(12, roomsPerFloorCount ?? defaultRooms));
  const archetypes = roomArchetypesForBuilding(building.building_type);

  const zones: Omit<BuildingZone, 'id'>[] = [];
  const buildingWidth = 14;
  const buildingDepth = 9;
  const corridorDepth = 1.6;
  const sideDepth = (buildingDepth - corridorDepth) / 2;

  const totalArea = Math.max(60, building.area_sqm);
  const perFloorArea = totalArea / floors;

  const rng = mulberry32(building.id * 9973 + floors * 31 + roomsPerFloor);

  for (let f = 1; f <= floors; f++) {
    // Central corridor on each floor
    const corridorArea = Number((perFloorArea * 0.16).toFixed(1));
    zones.push({
      building_id: building.id,
      floor_number: f,
      room_code: `F${f}-COR`,
      room_name: `Floor ${f} Central Corridor`,
      room_type: 'Corridor',
      area_sqm: corridorArea,
      grid_x: 0,
      grid_z: 0,
      width: buildingWidth - 0.6,
      depth: corridorDepth,
      share_weight: 0.08,
      is_corridor: 1,
    });

    // Split rooms across North (-Z) and South (+Z) wings flanking the corridor
    const northCount = Math.ceil(roomsPerFloor / 2);
    const southCount = Math.floor(roomsPerFloor / 2);
    const remainingArea = perFloorArea - corridorArea;

    const placeWing = (count: number, zCenter: number, wingPrefix: string, startIdx: number) => {
      if (count <= 0) return;
      const roomWidth = (buildingWidth - 0.6 - (count - 1) * 0.18) / count;
      for (let i = 0; i < count; i++) {
        const roomIdx = startIdx + i;
        const archetype = archetypes[(roomIdx + f) % archetypes.length];
        const xPos = -((buildingWidth - 0.6) / 2) + roomWidth / 2 + i * (roomWidth + 0.18);
        const area = Number((remainingArea / roomsPerFloor).toFixed(1));
        const isHighIntensityType =
          archetype.includes('Server') ||
          archetype.includes('Data Center') ||
          archetype.includes('Lab') ||
          archetype.includes('Kitchen') ||
          archetype.includes('HVAC');
        const weight = Number(((isHighIntensityType ? 1.38 : 0.92) * (0.85 + rng() * 0.3)).toFixed(3));

        zones.push({
          building_id: building.id,
          floor_number: f,
          room_code: `F${f}-${wingPrefix}${i + 1}`,
          room_name: `${archetype} ${f}0${roomIdx + 1}`,
          room_type: archetype,
          area_sqm: area,
          grid_x: Number(xPos.toFixed(3)),
          grid_z: Number(zCenter.toFixed(3)),
          width: Number(roomWidth.toFixed(3)),
          depth: Number((sideDepth - 0.2).toFixed(3)),
          share_weight: weight,
          is_corridor: 0,
        });
      }
    };

    placeWing(northCount, -(corridorDepth / 2 + sideDepth / 2), 'N', 0);
    placeWing(southCount, corridorDepth / 2 + sideDepth / 2, 'S', northCount);
  }

  return zones;
}

export function ensureBuildingZones(
  db: Database.Database,
  building: Building,
  floors?: number,
  roomsPerFloor?: number
): BuildingZone[] {
  const existing = db
    .prepare('SELECT * FROM building_zones WHERE building_id = ? ORDER BY floor_number ASC, id ASC')
    .all(building.id) as BuildingZone[];

  if (existing.length > 0 && !floors && !roomsPerFloor) {
    return existing;
  }

  if (floors || roomsPerFloor) {
    db.prepare('DELETE FROM building_zones WHERE building_id = ?').run(building.id);
  }

  const layout = generateBuildingZonesLayout(building, floors, roomsPerFloor);
  const ins = db.prepare(`
    INSERT INTO building_zones (
      building_id, floor_number, room_code, room_name, room_type, area_sqm,
      grid_x, grid_z, width, depth, share_weight, is_corridor
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const tx = db.transaction(() => {
    for (const z of layout) {
      ins.run(
        z.building_id,
        z.floor_number,
        z.room_code,
        z.room_name,
        z.room_type,
        z.area_sqm,
        z.grid_x,
        z.grid_z,
        z.width,
        z.depth,
        z.share_weight,
        z.is_corridor
      );
    }
  });
  tx();

  return db
    .prepare('SELECT * FROM building_zones WHERE building_id = ? ORDER BY floor_number ASC, id ASC')
    .all(building.id) as BuildingZone[];
}

export function getAeroEngineStatus(db: Database.Database, buildingId: number): AeroEngineStatus {
  const activeModel = db
    .prepare('SELECT * FROM model_versions WHERE building_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1')
    .get(buildingId) as ModelVersion | undefined;

  if (!activeModel) return 'Initializing';

  const latestEvent = db
    .prepare('SELECT * FROM learning_events WHERE building_id = ? ORDER BY id DESC LIMIT 1')
    .get(buildingId) as LearningEvent | undefined;

  if (latestEvent?.event_type === 'cdg_drift_detected') {
    return 'Model Update Required';
  }

  const pendingRecs = (
    db
      .prepare("SELECT COUNT(*) as cnt FROM recommendations WHERE building_id = ? AND status = 'pending'")
      .get(buildingId) as { cnt: number }
  ).cnt;

  if (latestEvent?.event_type === 'initial_train') {
    return pendingRecs > 0 ? 'Optimizing' : 'Learning';
  }

  if (pendingRecs > 0) return 'Optimizing';
  return 'Monitoring';
}

export function computeTwinSnapshot(
  db: Database.Database,
  building: Building,
  range: TwinTimeRange,
  requestedTimeIndex?: number
): TwinBuildingPayload {
  const zonesMeta = ensureBuildingZones(db, building);
  const dataset = db
    .prepare('SELECT * FROM datasets WHERE building_id = ? ORDER BY id DESC LIMIT 1')
    .get(building.id) as Dataset | undefined;

  const aeroStatus = getAeroEngineStatus(db, building.id);
  const maxFloor = zonesMeta.reduce((acc, z) => Math.max(acc, z.floor_number), 1);

  const recommendations = dataset
    ? (db
        .prepare('SELECT * FROM recommendations WHERE dataset_id = ? ORDER BY estimated_savings_kwh DESC')
        .all(dataset.id) as Recommendation[])
    : [];

  if (!dataset) {
    return {
      building,
      dataset: null,
      aeroStatus,
      floorsCount: maxFloor,
      latestTimestamp: null,
      selectedTimestamp: null,
      selectedTimeIndex: 0,
      timeline: [],
      zones: [],
      recommendations,
    };
  }

  const allReadings = db
    .prepare(
      `SELECT timestamp, energy_kwh, predicted_kwh, temperature_c, occupancy_pct, is_anomaly, anomaly_score, is_special_event
       FROM energy_readings WHERE dataset_id = ? ORDER BY timestamp ASC`
    )
    .all(dataset.id) as {
    timestamp: string;
    energy_kwh: number;
    predicted_kwh: number | null;
    temperature_c: number | null;
    occupancy_pct: number | null;
    is_anomaly: number;
    anomaly_score: number | null;
    is_special_event: number;
  }[];

  const sliceCount =
    range === 'latest' ? Math.min(24, allReadings.length) : range === '24h' ? 24 : range === '7d' ? 168 : 720;
  const windowReadings = allReadings.slice(-sliceCount);
  const latestTimestamp = allReadings[allReadings.length - 1]?.timestamp ?? null;

  const clampedIdx =
    requestedTimeIndex !== undefined &&
    Number.isInteger(requestedTimeIndex) &&
    requestedTimeIndex >= 0 &&
    requestedTimeIndex < windowReadings.length
      ? requestedTimeIndex
      : Math.max(0, windowReadings.length - 1);

  const selectedReading = windowReadings[clampedIdx] ?? allReadings[allReadings.length - 1];
  const totalWeight = Math.max(0.1, zonesMeta.reduce((acc, z) => acc + z.share_weight, 0));

  // Mean building baseline across dataset for historical comparison
  const buildingHistMean =
    allReadings.reduce((acc, r) => acc + r.energy_kwh, 0) / Math.max(1, allReadings.length);

  // Build deterministic zone-level telemetry (explicitly labeled as Simulated Zone Telemetry)
  const zones: ZoneTwinData[] = zonesMeta.map((z, idx) => {
    const share = z.share_weight / totalWeight;
    const zoneRng = mulberry32(building.id * 101 + z.id * 37 + clampedIdx * 13);

    // Localized variance + realistic zone-specific anomaly patterns (e.g., HVAC damper stuck or server cooling spike)
    const dt = new Date(selectedReading.timestamp);
    const hour = dt.getUTCHours();
    const isOffHours = hour < building.operating_start_hour || hour > building.operating_end_hour;

    // Pick 1-2 specific zones to reflect any active building anomaly or structural hot-spot cleanly
    const isHotspotZone = idx % 7 === 3 || z.room_type.includes('Server') || z.room_type.includes('Data Center');
    const buildingAnomBoost =
      selectedReading.is_anomaly === 1 && isHotspotZone ? 1.52 : 1.0;

    // Subtle per-zone fluctuation around disaggregated share
    const microFactor = 0.88 + zoneRng() * 0.24;
    const isWasteCandidate = isOffHours && !z.is_corridor && idx % 6 === 2 && selectedReading.energy_kwh > buildingHistMean * 0.45;
    const zoneFactor = microFactor * buildingAnomBoost * (isWasteCandidate ? 1.42 : 1.0);

    const predictedKwh = Number(((selectedReading.predicted_kwh ?? selectedReading.energy_kwh) * share).toFixed(3));
    const currentKwh = Number((selectedReading.energy_kwh * share * zoneFactor).toFixed(3));
    const historicalAvgKwh = Number((buildingHistMean * share).toFixed(3));
    const energyIntensity = Number((currentKwh / Math.max(1, z.area_sqm)).toFixed(4));

    const occBase = selectedReading.occupancy_pct ?? (isOffHours ? 8 : 68);
    const occZone = Number(
      Math.max(0, Math.min(100, occBase * (z.is_corridor ? 0.45 : 0.85 + zoneRng() * 0.3))).toFixed(1)
    );

    // Context-aware residual & anomaly score (compares actual vs predicted, occupancy, schedule)
    const residualRatio = (currentKwh - predictedKwh) / Math.max(0.05, predictedKwh);
    const justifiedByEvent = selectedReading.is_special_event === 1 || (occZone > 82 && !isOffHours);
    const rawAnomScore = Math.max(
      0.05,
      Math.min(0.99, 0.35 + residualRatio * 0.72 + (selectedReading.anomaly_score ?? 0.35) * 0.25 - (justifiedByEvent ? 0.22 : 0))
    );
    const anomalyScore = Number(rawAnomScore.toFixed(3));

    let statusLevel: ZoneStatusLevel = 'normal';
    if (residualRatio <= -0.1) statusLevel = 'efficient';
    else if (anomalyScore >= 0.78 || residualRatio >= 0.45) statusLevel = 'critical';
    else if (anomalyScore >= 0.64 || residualRatio >= 0.26) statusLevel = 'anomaly';
    else if (residualRatio >= 0.12) statusLevel = 'elevated';

    let aeroRec = 'Operating within target envelope; maintain AERO baseline schedule.';
    if (statusLevel === 'critical') {
      aeroRec = isOffHours
        ? `Investigate off-hours load in ${z.room_name} (${currentKwh} kWh vs ${predictedKwh} kWh expected). Enforce HVAC damper setback.`
        : `High excess demand (+${(residualRatio * 100).toFixed(0)}%) detected in ${z.room_name}; inspect cooling/plug-load schedules.`;
    } else if (statusLevel === 'anomaly') {
      aeroRec = `Apply occupancy-coupled ventilation trim in ${z.room_name} while preserving ${building.comfort_min_c}°C–${building.comfort_max_c}°C comfort.`;
    } else if (statusLevel === 'elevated') {
      aeroRec = justifiedByEvent
        ? `Elevated consumption aligns with ${occZone}% occupancy / scheduled event; no waste penalty applied.`
        : `Pre-cool thermal mass 1 hour prior to peak tariff window to flatten ${z.room_name} load.`;
    } else if (statusLevel === 'efficient') {
      aeroRec = `Zone performing ${Math.abs(residualRatio * 100).toFixed(0)}% below predicted demand; suitable benchmark profile.`;
    }

    // Build 24-point sparkline ending at clampedIdx
    const sparkStart = Math.max(0, clampedIdx - 23);
    const historySeries = windowReadings.slice(sparkStart, clampedIdx + 1).map((r, sIdx) => {
      const sRng = mulberry32(building.id * 101 + z.id * 37 + (sparkStart + sIdx) * 13);
      const val = r.energy_kwh * share * (0.9 + sRng() * 0.2);
      return {
        timestamp: r.timestamp.slice(5, 16).replace('T', ' '),
        actual_kwh: Number(val.toFixed(2)),
        predicted_kwh: Number(((r.predicted_kwh ?? r.energy_kwh) * share).toFixed(2)),
      };
    });

    return {
      ...z,
      current_kwh: currentKwh,
      historical_avg_kwh: historicalAvgKwh,
      predicted_kwh: predictedKwh,
      energy_intensity: energyIntensity,
      occupancy_pct: occZone,
      anomaly_score: anomalyScore,
      status_level: statusLevel,
      aero_recommendation: aeroRec,
      data_source_label: 'Simulated Zone Telemetry (disaggregated from building telemetry)',
      history_series: historySeries,
    };
  });

  const timeline = windowReadings.map((r) => ({
    timestamp: r.timestamp,
    energy_kwh: r.energy_kwh,
    predicted_kwh: r.predicted_kwh ?? r.energy_kwh,
    is_anomaly: r.is_anomaly,
  }));

  return {
    building,
    dataset,
    aeroStatus,
    floorsCount: maxFloor,
    latestTimestamp,
    selectedTimestamp: selectedReading.timestamp,
    selectedTimeIndex: clampedIdx,
    timeline,
    zones,
    recommendations,
  };
}
