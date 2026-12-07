import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Edges, Html, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { TwinViewMode, ZoneStatusLevel, ZoneTwinData } from '../types';

// @react-three/fiber v9 internally constructs `new THREE.Clock()` during Canvas store setup
// before `onCreated` runs; filter only that upstream deprecation notice while we drive animations with `THREE.Timer`.
if (typeof window !== 'undefined') {
  const g = window as unknown as { __emClockWarnPatched?: boolean };
  if (!g.__emClockWarnPatched) {
    g.__emClockWarnPatched = true;
    const origWarn = console.warn.bind(console);
    console.warn = (...args: unknown[]) => {
      if (
        typeof args[0] === 'string' &&
        args[0].includes('THREE.Clock: This module has been deprecated. Please use THREE.Timer instead.')
      ) {
        return;
      }
      origWarn(...args);
    };
  }
}

export interface BuildingTwin3DProps {
  buildingName: string;
  floorsCount: number;
  zones: ZoneTwinData[];
  viewMode: TwinViewMode;
  cutaway: boolean;
  visibleFloors: number[];
  selectedFloor: number | null;
  floorInspectionMode: boolean;
  selectedZoneId: number | null;
  animationsEnabled: boolean;
  cameraResetSignal: number;
  onSelectZone: (zone: ZoneTwinData) => void;
  onWebGLUnsupported?: () => void;
}

const STATUS_COLORS: Record<ZoneStatusLevel, string> = {
  efficient: '#35D8FF', // Electric Cyan
  normal: '#35D6A0',    // Emerald
  elevated: '#F6BE57',  // Amber
  anomaly: '#F97316',   // Orange
  critical: '#FF6A75',  // Soft Coral Red
};

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function getZoneDisplayColor(
  zone: ZoneTwinData,
  mode: TwinViewMode
): { color: string; emissiveIntensity: number; opacity: number } {
  if (zone.is_corridor) {
    if (mode === 'xray') return { color: '#1E3A5F', emissiveIntensity: 0.12, opacity: 0.28 };
    if (mode === 'realistic') return { color: '#273649', emissiveIntensity: 0.08, opacity: 0.72 };
    return { color: '#101C2E', emissiveIntensity: 0.1, opacity: 0.56 };
  }

  switch (mode) {
    case 'realistic': {
      // Warm architectural interior volumes tinted subtly by status on floor indicator
      return { color: '#1E344D', emissiveIntensity: 0.22, opacity: 0.78 };
    }

    case 'digital_twin':
    case 'normal':
      return { color: '#134074', emissiveIntensity: 0.24, opacity: 0.78 };

    case 'xray': {
      const hex = STATUS_COLORS[zone.status_level];
      return { color: hex, emissiveIntensity: 0.35, opacity: 0.34 };
    }

    case 'heatmap': {
      const hex = STATUS_COLORS[zone.status_level];
      const boost = zone.status_level === 'critical' ? 0.68 : zone.status_level === 'anomaly' ? 0.48 : 0.28;
      return { color: hex, emissiveIntensity: boost, opacity: 0.88 };
    }

    case 'anomaly': {
      if (zone.status_level === 'critical') return { color: '#FF6A75', emissiveIntensity: 0.82, opacity: 0.96 };
      if (zone.status_level === 'anomaly') return { color: '#F97316', emissiveIntensity: 0.64, opacity: 0.94 };
      if (zone.status_level === 'elevated') return { color: '#F6BE57', emissiveIntensity: 0.32, opacity: 0.78 };
      return { color: '#101C2E', emissiveIntensity: 0.05, opacity: 0.36 };
    }

    case 'efficiency': {
      const ratio = (zone.current_kwh - zone.predicted_kwh) / Math.max(0.05, zone.predicted_kwh);
      if (ratio <= -0.08) return { color: '#35D8FF', emissiveIntensity: 0.55, opacity: 0.92 };
      if (ratio <= 0.06) return { color: '#35D6A0', emissiveIntensity: 0.32, opacity: 0.86 };
      if (ratio <= 0.2) return { color: '#F6BE57', emissiveIntensity: 0.36, opacity: 0.88 };
      return { color: '#FF6A75', emissiveIntensity: 0.65, opacity: 0.94 };
    }

    case 'forecast': {
      const predIntensity = zone.predicted_kwh / Math.max(1, zone.area_sqm);
      if (predIntensity < 0.015) return { color: '#35D8FF', emissiveIntensity: 0.36, opacity: 0.88 };
      if (predIntensity < 0.03) return { color: '#35D6A0', emissiveIntensity: 0.36, opacity: 0.88 };
      if (predIntensity < 0.05) return { color: '#F6BE57', emissiveIntensity: 0.44, opacity: 0.9 };
      return { color: '#F97316', emissiveIntensity: 0.6, opacity: 0.94 };
    }

    case 'recommendation': {
      const needsAction =
        zone.status_level === 'critical' || zone.status_level === 'anomaly' || zone.status_level === 'elevated';
      if (needsAction) {
        return {
          color: zone.status_level === 'critical' ? '#FF6A75' : '#35D8FF',
          emissiveIntensity: 0.62,
          opacity: 0.94,
        };
      }
      return { color: '#101C2E', emissiveIntensity: 0.08, opacity: 0.45 };
    }
  }
}

// Reusable module-scope math objects (zero GC in render loop)
const _targetCamPos = new THREE.Vector3();
const _targetLookAt = new THREE.Vector3();
const _targetColor = new THREE.Color();
const _flowPoint = new THREE.Vector3();
const _dummyObj = new THREE.Object3D();

const CameraRig: React.FC<{
  floorsCount: number;
  selectedFloor: number | null;
  floorInspectionMode: boolean;
  cameraResetSignal: number;
  animationsEnabled: boolean;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
}> = ({ floorsCount, selectedFloor, floorInspectionMode, cameraResetSignal, animationsEnabled, controlsRef }) => {
  const { camera } = useThree();
  const animatingRef = useRef(false);
  const desiredPosRef = useRef(new THREE.Vector3(18.5, 13.5, 19.5));
  const desiredTargetRef = useRef(new THREE.Vector3(0, (floorsCount * 2.25) / 2, 0));

  useEffect(() => {
    const midY = (floorsCount * 2.25) / 2;
    if (floorInspectionMode && selectedFloor) {
      const fY = (selectedFloor - 1) * 2.75 + 0.9;
      desiredPosRef.current.set(12.2, fY + 7.8, 13.2);
      desiredTargetRef.current.set(0, fY, 0);
    } else if (selectedFloor) {
      const fY = (selectedFloor - 1) * 2.25 + 0.9;
      desiredPosRef.current.set(16.2, fY + 6.8, 17.2);
      desiredTargetRef.current.set(0, fY, 0);
    } else {
      desiredPosRef.current.set(18.5, midY + 9.2, 19.5);
      desiredTargetRef.current.set(0, midY, 0);
    }
    animatingRef.current = true;
  }, [floorsCount, selectedFloor, floorInspectionMode, cameraResetSignal]);

  useFrame((_, delta) => {
    if (!animatingRef.current) return;
    if (!animationsEnabled) {
      camera.position.copy(desiredPosRef.current);
      if (controlsRef.current) {
        controlsRef.current.target.copy(desiredTargetRef.current);
        controlsRef.current.update();
      }
      animatingRef.current = false;
      return;
    }

    const damp = 1 - Math.exp(-5.5 * Math.min(delta, 0.05));
    _targetCamPos.copy(desiredPosRef.current);
    _targetLookAt.copy(desiredTargetRef.current);

    camera.position.lerp(_targetCamPos, damp);
    if (controlsRef.current) {
      controlsRef.current.target.lerp(_targetLookAt, damp);
      controlsRef.current.update();
    }
    if (camera.position.distanceTo(_targetCamPos) < 0.06) {
      animatingRef.current = false;
    }
  });

  useEffect(() => {
    const ctrl = controlsRef.current;
    if (!ctrl) return;
    const cancelAuto = () => {
      animatingRef.current = false;
    };
    ctrl.addEventListener('start', cancelAuto);
    return () => ctrl.removeEventListener('start', cancelAuto);
  }, [controlsRef]);

  return null;
};

/**
 * Architectural & telemetry energy conduits around the building.
 */
const EnergyFlowPathways: React.FC<{ floorsCount: number; animationsEnabled: boolean; viewMode: TwinViewMode }> = ({
  floorsCount,
  animationsEnabled,
  viewMode,
}) => {
  const height = floorsCount * 2.25;
  const packetMeshRef = useRef<THREE.InstancedMesh>(null);
  const packetCount = 24;

  const { curves, tubeGeometries } = useMemo(() => {
    const w = 8.4;
    const d = 5.6;
    const cList = [
      new THREE.CatmullRomCurve3(
        [
          new THREE.Vector3(-w, 0.16, -d),
          new THREE.Vector3(w, 0.16, -d),
          new THREE.Vector3(w, 0.16, d),
          new THREE.Vector3(-w, 0.16, d),
        ],
        true
      ),
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-w, 0.16, -d),
        new THREE.Vector3(-w, height * 0.5, -d - 0.15),
        new THREE.Vector3(-w + 0.4, height + 0.22, -d + 0.4),
        new THREE.Vector3(-1.5, height + 0.4, 2.0),
      ]),
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(w, 0.16, d),
        new THREE.Vector3(w, height * 0.45, d + 0.15),
        new THREE.Vector3(w - 0.5, height + 0.18, 0),
        new THREE.Vector3(-2.8, height + 0.5, -1.3),
      ]),
    ];
    const tGeos = cList.map((c) => new THREE.TubeGeometry(c, 48, 0.032, 6, c.closed));
    return { curves: cList, tubeGeometries: tGeos };
  }, [height]);

  const timer = useMemo(() => new THREE.Timer(), []);

  useEffect(() => {
    timer.connect(document);
    return () => {
      timer.disconnect();
      timer.dispose();
      tubeGeometries.forEach((g) => g.dispose());
    };
  }, [timer, tubeGeometries]);

  useFrame(() => {
    if (!packetMeshRef.current) return;
    timer.update();
    const elapsed = timer.getElapsed();
    const tBase = animationsEnabled ? elapsed * 0.18 : 0.25;
    for (let i = 0; i < packetCount; i++) {
      const curve = curves[i % curves.length];
      const u = (tBase + (i / packetCount) * 1.37) % 1;
      curve.getPointAt(u, _flowPoint);
      _dummyObj.position.copy(_flowPoint);
      const pulse = animationsEnabled ? 0.85 + 0.3 * Math.sin(elapsed * 4 + i) : 1;
      _dummyObj.scale.setScalar(pulse);
      _dummyObj.updateMatrix();
      packetMeshRef.current.setMatrixAt(i, _dummyObj.matrix);
    }
    packetMeshRef.current.instanceMatrix.needsUpdate = true;
  });

  if (viewMode === 'realistic') return null;

  return (
    <group>
      {tubeGeometries.map((geo, idx) => (
        <mesh key={idx} geometry={geo}>
          <meshStandardMaterial
            color={idx === 0 ? '#35D8FF' : '#438CFF'}
            emissive={idx === 0 ? '#35D8FF' : '#438CFF'}
            emissiveIntensity={0.62}
            roughness={0.22}
            metalness={0.5}
            transparent
            opacity={0.72}
          />
        </mesh>
      ))}
      <instancedMesh ref={packetMeshRef} args={[undefined, undefined, packetCount]} frustumCulled={false}>
        <sphereGeometry args={[0.085, 10, 10]} />
        <meshBasicMaterial color="#67E8F9" />
      </instancedMesh>
    </group>
  );
};

const AmbientEnergyParticles: React.FC<{ enabled: boolean; height: number }> = ({ enabled, height }) => {
  const pointsRef = useRef<THREE.Points>(null);
  const count = 64;

  const positions = useMemo(() => {
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 * 3.7;
      const radius = 9.6 + (i % 7) * 1.1;
      arr[i * 3] = Math.cos(angle) * radius;
      arr[i * 3 + 1] = ((i * 0.37) % Math.max(6, height + 3));
      arr[i * 3 + 2] = Math.sin(angle) * radius * 0.78;
    }
    return arr;
  }, [height]);

  useFrame((_, delta) => {
    if (!enabled || !pointsRef.current) return;
    const posAttr = pointsRef.current.geometry.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    const maxH = Math.max(6, height + 3);
    for (let i = 0; i < count; i++) {
      arr[i * 3 + 1] += delta * 0.38;
      if (arr[i * 3 + 1] > maxH) arr[i * 3 + 1] = 0.2;
    }
    posAttr.needsUpdate = true;
  });

  if (!enabled) return null;

  return (
    <points ref={pointsRef}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial color="#35D8FF" size={0.075} transparent opacity={0.35} sizeAttenuation />
    </points>
  );
};

const ZoneVolumeMesh: React.FC<{
  zone: ZoneTwinData;
  viewMode: TwinViewMode;
  isSelected: boolean;
  animationsEnabled: boolean;
  onSelect: (z: ZoneTwinData) => void;
}> = ({ zone, viewMode, isSelected, animationsEnabled, onSelect }) => {
  const [hovered, setHovered] = useState(false);
  const pulseRef = useRef<THREE.Mesh>(null);
  const matRef = useRef<THREE.MeshStandardMaterial>(null);
  const { color, emissiveIntensity, opacity } = getZoneDisplayColor(zone, viewMode);
  const statusHex = STATUS_COLORS[zone.status_level];

  const zoneHeight = zone.is_corridor ? 0.24 : 1.56;
  const yCenter = zone.is_corridor ? 0.26 : 0.93;

  const zoneTimer = useMemo(() => new THREE.Timer(), []);

  useFrame((_, delta) => {
    zoneTimer.update();
    if (matRef.current) {
      _targetColor.set(color);
      if (animationsEnabled) {
        const lerpAlpha = 1 - Math.exp(-8 * Math.min(delta, 0.05));
        matRef.current.color.lerp(_targetColor, lerpAlpha);
        matRef.current.emissive.lerp(_targetColor, lerpAlpha);
      } else {
        matRef.current.color.copy(_targetColor);
        matRef.current.emissive.copy(_targetColor);
      }
    }

    if (!pulseRef.current) return;
    if (!animationsEnabled) {
      pulseRef.current.scale.set(1, 1, 1);
      return;
    }
    const t = zoneTimer.getElapsed();
    const s = 1 + 0.03 * Math.sin(t * 3.6);
    pulseRef.current.scale.set(s, 1, s);
  });

  useEffect(() => {
    zoneTimer.connect(document);
    return () => {
      zoneTimer.disconnect();
      zoneTimer.dispose();
      document.body.style.cursor = 'auto';
    };
  }, [zoneTimer]);

  return (
    <group position={[zone.grid_x, yCenter, zone.grid_z]}>
      <mesh
        onClick={(e) => {
          e.stopPropagation();
          onSelect(zone);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          setHovered(false);
          document.body.style.cursor = 'auto';
        }}
      >
        <boxGeometry args={[zone.width, zoneHeight, zone.depth]} />
        <meshStandardMaterial
          ref={matRef}
          color={color}
          emissive={color}
          emissiveIntensity={
            isSelected ? emissiveIntensity + 0.38 : hovered ? emissiveIntensity + 0.22 : emissiveIntensity
          }
          roughness={viewMode === 'realistic' ? 0.45 : 0.34}
          metalness={viewMode === 'realistic' ? 0.18 : 0.28}
          transparent
          opacity={isSelected ? Math.min(1, opacity + 0.12) : opacity}
        />
        <Edges
          scale={1.003}
          color={
            isSelected
              ? '#67E8F9'
              : hovered
                ? '#F2F6FC'
                : viewMode === 'realistic'
                  ? '#3B5475'
                  : '#438CFF'
          }
        />
      </mesh>

      {/* Energy Floor Indicator Plate */}
      {!zone.is_corridor && (
        <mesh position={[0, -zoneHeight / 2 + 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[zone.width * 0.86, zone.depth * 0.86]} />
          <meshBasicMaterial
            color={viewMode === 'realistic' ? statusHex : color}
            transparent
            opacity={viewMode === 'realistic' ? 0.45 : 0.4}
            polygonOffset
            polygonOffsetFactor={-1}
            polygonOffsetUnits={-1}
          />
        </mesh>
      )}

      {/* Interior HVAC / Workstation Equipment Bay */}
      {!zone.is_corridor && zone.width > 1.4 && (
        <mesh position={[0, -zoneHeight / 2 + 0.22, 0]}>
          <boxGeometry args={[zone.width * 0.44, 0.28, zone.depth * 0.38]} />
          <meshStandardMaterial color="#0E1726" roughness={0.58} metalness={0.42} />
        </mesh>
      )}

      {/* Selected Zone Energy Pulse Ring */}
      {isSelected && (
        <mesh ref={pulseRef} position={[0, -zoneHeight / 2 + 0.06, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[Math.min(zone.width, zone.depth) * 0.42, Math.min(zone.width, zone.depth) * 0.48, 4]} />
          <meshBasicMaterial color="#35D8FF" side={THREE.DoubleSide} transparent opacity={0.92} />
        </mesh>
      )}

      {/* Compact Hover Tooltip */}
      {hovered && (
        <Html position={[0, zoneHeight / 2 + 0.45, 0]} center distanceFactor={16} style={{ pointerEvents: 'none' }}>
          <div className="px-2.5 py-1.5 rounded bg-[#07111F]/95 border border-[#35D8FF]/55 text-[11px] font-mono text-[#F2F6FC] whitespace-nowrap shadow-lg">
            <div className="font-semibold text-[#35D8FF]">{zone.room_name}</div>
            <div className="text-[#9AAEC9]">
              {zone.current_kwh.toFixed(2)} kWh · {zone.energy_intensity.toFixed(3)} kWh/m²
            </div>
          </div>
        </Html>
      )}
    </group>
  );
};

/**
 * Architectural Curtain Wall Mullions & Transoms + Cantilevered Balconies + Glazed Stair Core
 */
const FloorAssembly: React.FC<{
  floorNumber: number;
  zones: ZoneTwinData[];
  viewMode: TwinViewMode;
  cutaway: boolean;
  isInspectedFloor: boolean;
  floorInspectionMode: boolean;
  selectedZoneId: number | null;
  animationsEnabled: boolean;
  onSelectZone: (z: ZoneTwinData) => void;
}> = ({
  floorNumber,
  zones,
  viewMode,
  cutaway,
  isInspectedFloor,
  floorInspectionMode,
  selectedZoneId,
  animationsEnabled,
  onSelectZone,
}) => {
  const groupRef = useRef<THREE.Group>(null);
  const spacing = floorInspectionMode ? 2.75 : 2.25;
  const targetY = (floorNumber - 1) * spacing;

  useFrame((_, delta) => {
    if (!groupRef.current) return;
    if (!animationsEnabled) {
      groupRef.current.position.y = targetY;
      return;
    }
    groupRef.current.position.y = THREE.MathUtils.damp(groupRef.current.position.y, targetY, 6, delta);
  });

  const slabW = 14.6;
  const slabD = 9.6;
  const isXray = viewMode === 'xray';
  const isRealistic = viewMode === 'realistic';
  const glassOpacity = isXray ? 0.08 : isRealistic ? 0.28 : 0.19;
  const mullionColor = isRealistic ? '#475569' : isXray ? '#1D4ED8' : '#35D8FF';
  const slabColor = isXray ? '#0B1628' : isInspectedFloor ? '#173052' : isRealistic ? '#273447' : '#101C2E';

  const frontMullionsX = [-5.4, -3.6, -1.8, 0, 1.8, 3.6, 5.4];
  const sideMullionsZ = [-3.2, -1.6, 0, 1.6, 3.2];

  return (
    <group ref={groupRef} position={[0, (floorNumber - 1) * 2.25, 0]}>
      {/* Concrete Structural Floor Slab */}
      <mesh position={[0, 0.07, 0]} receiveShadow>
        <boxGeometry args={[slabW, 0.16, slabD]} />
        <meshStandardMaterial
          color={slabColor}
          roughness={isRealistic ? 0.65 : 0.45}
          metalness={isRealistic ? 0.25 : 0.55}
          transparent={isXray}
          opacity={isXray ? 0.26 : 1}
        />
        <Edges color={isInspectedFloor ? '#35D8FF' : isRealistic ? '#475569' : '#2563EB'} />
      </mesh>

      {/* Architectural Slab Edge Band */}
      <mesh position={[0, 0.07, 0]}>
        <boxGeometry args={[slabW + 0.12, 0.05, slabD + 0.12]} />
        <meshStandardMaterial
          color={isRealistic ? '#334155' : '#0284C7'}
          emissive={isRealistic ? '#1E293B' : isInspectedFloor ? '#35D8FF' : '#438CFF'}
          emissiveIntensity={isRealistic ? 0.08 : isInspectedFloor ? 0.78 : 0.34}
          roughness={0.28}
          metalness={0.75}
          transparent={isXray}
          opacity={isXray ? 0.32 : 1}
        />
      </mesh>

      {/* Perimeter Structural Columns (Corners + Mid-span Piers) */}
      {[
        [slabW / 2 - 0.14, slabD / 2 - 0.14],
        [-slabW / 2 + 0.14, slabD / 2 - 0.14],
        [slabW / 2 - 0.14, -slabD / 2 + 0.14],
        [-slabW / 2 + 0.14, -slabD / 2 + 0.14],
        [0, slabD / 2 - 0.14],
        [0, -slabD / 2 + 0.14],
      ].map(([cx, cz], i) => (
        <mesh key={i} position={[cx, 1.02, cz]}>
          <boxGeometry args={[0.24, 1.98, 0.24]} />
          <meshStandardMaterial
            color={isRealistic ? '#334155' : '#1E293B'}
            roughness={0.4}
            metalness={0.78}
            transparent={isXray}
            opacity={isXray ? 0.3 : 1}
          />
          <Edges color={isRealistic ? '#64748B' : '#35D8FF'} />
        </mesh>
      ))}

      {/* Ground Floor Architectural Entrance Canopy */}
      {floorNumber === 1 && !floorInspectionMode && (
        <group position={[0, 1.48, slabD / 2 + 0.75]}>
          <mesh>
            <boxGeometry args={[4.4, 0.1, 1.5]} />
            <meshStandardMaterial color="#334155" roughness={0.35} metalness={0.8} />
            <Edges color={isRealistic ? '#94A3B8' : '#35D8FF'} />
          </mesh>
          {/* Canopy Support Tie Rods */}
          {[-1.8, 1.8].map((rx) => (
            <mesh key={rx} position={[rx, 0.35, -0.35]} rotation={[0.6, 0, 0]}>
              <cylinderGeometry args={[0.025, 0.025, 0.9, 6]} />
              <meshStandardMaterial color="#94A3B8" metalness={0.85} roughness={0.25} />
            </mesh>
          ))}
        </group>
      )}

      {/* Cantilevered Balcony with Glass Balustrade on Upper Floors (>= 2) */}
      {floorNumber >= 2 && !floorInspectionMode && (
        <group position={[slabW / 2 - 2.6, 0.08, slabD / 2 + 0.65]}>
          <mesh>
            <boxGeometry args={[4.6, 0.12, 1.25]} />
            <meshStandardMaterial color={isRealistic ? '#293548' : '#132238'} roughness={0.5} metalness={0.4} />
            <Edges color={isRealistic ? '#64748B' : '#35D8FF'} />
          </mesh>
          {/* Tempered Glass Railing */}
          <mesh position={[0, 0.42, 0.58]} renderOrder={5}>
            <boxGeometry args={[4.55, 0.7, 0.04]} />
            <meshPhysicalMaterial
              color="#93C5FD"
              roughness={0.08}
              metalness={0.12}
              transparent
              opacity={0.32}
              depthWrite={false}
            />
          </mesh>
          {/* Top Brushed Metal Handrail */}
          <mesh position={[0, 0.78, 0.58]}>
            <boxGeometry args={[4.6, 0.04, 0.07]} />
            <meshStandardMaterial color="#94A3B8" metalness={0.85} roughness={0.22} />
          </mesh>
        </group>
      )}

      {/* Glazed Exterior Staircase Core Tower (West Wing) */}
      {!floorInspectionMode && (
        <group position={[-slabW / 2 - 0.95, 0, 0]}>
          {/* Stair Landing Slab */}
          <mesh position={[0, 0.07, 0]}>
            <boxGeometry args={[1.8, 0.14, 3.6]} />
            <meshStandardMaterial
              color={slabColor}
              roughness={0.5}
              metalness={0.45}
              transparent={isXray}
              opacity={isXray ? 0.25 : 1}
            />
            <Edges color={mullionColor} />
          </mesh>
          {/* Diagonal Stair Flight */}
          <mesh position={[0, 1.1, 0]} rotation={[0.56, 0, 0]}>
            <boxGeometry args={[1.15, 0.14, 2.35]} />
            <meshStandardMaterial color="#334155" roughness={0.55} metalness={0.4} />
          </mesh>
          {/* Stair Tower Glazed Enclosure */}
          <mesh position={[-0.88, 1.02, 0]} renderOrder={4}>
            <boxGeometry args={[0.05, 1.85, 3.55]} />
            <meshPhysicalMaterial
              color="#7DD3FC"
              roughness={0.1}
              metalness={0.15}
              transparent
              opacity={glassOpacity}
              depthWrite={false}
            />
            <Edges color={mullionColor} />
          </mesh>
        </group>
      )}

      {/* Rooms & Corridors */}
      {zones.map((z) => (
        <ZoneVolumeMesh
          key={z.id}
          zone={z}
          viewMode={viewMode}
          isSelected={z.id === selectedZoneId}
          animationsEnabled={animationsEnabled}
          onSelect={onSelectZone}
        />
      ))}

      {/* Curtain Wall Facade System with Mullions & Transoms */}
      {!floorInspectionMode && (
        <group>
          {!cutaway && (
            <>
              {/* South Front Curtain Wall */}
              <mesh position={[0, 1.02, slabD / 2 - 0.03]} renderOrder={4}>
                <boxGeometry args={[slabW - 0.15, 1.78, 0.05]} />
                <meshPhysicalMaterial
                  color={isRealistic ? '#93C5FD' : '#7DD3FC'}
                  roughness={0.08}
                  metalness={0.18}
                  transparent
                  opacity={glassOpacity}
                  depthWrite={false}
                />
                <Edges color={mullionColor} />
              </mesh>
              {/* Front Vertical Aluminum Mullions */}
              {frontMullionsX.map((mx) => (
                <mesh key={`fm-${mx}`} position={[mx, 1.02, slabD / 2 - 0.01]}>
                  <boxGeometry args={[0.06, 1.84, 0.07]} />
                  <meshStandardMaterial color={mullionColor} metalness={0.82} roughness={0.28} />
                </mesh>
              ))}
              {/* Front Horizontal Transom */}
              <mesh position={[0, 1.38, slabD / 2 - 0.01]}>
                <boxGeometry args={[slabW - 0.15, 0.05, 0.07]} />
                <meshStandardMaterial color={mullionColor} metalness={0.82} roughness={0.28} />
              </mesh>

              {/* East Curtain Wall */}
              <mesh position={[slabW / 2 - 0.03, 1.02, 0]} renderOrder={4}>
                <boxGeometry args={[0.05, 1.78, slabD - 0.15]} />
                <meshPhysicalMaterial
                  color={isRealistic ? '#93C5FD' : '#7DD3FC'}
                  roughness={0.08}
                  metalness={0.18}
                  transparent
                  opacity={glassOpacity}
                  depthWrite={false}
                />
              </mesh>
              {sideMullionsZ.map((mz) => (
                <mesh key={`em-${mz}`} position={[slabW / 2 - 0.01, 1.02, mz]}>
                  <boxGeometry args={[0.07, 1.84, 0.06]} />
                  <meshStandardMaterial color={mullionColor} metalness={0.82} roughness={0.28} />
                </mesh>
              ))}
            </>
          )}

          {/* Rear & West Curtain Walls (always visible for realistic architectural enclosure) */}
          <mesh position={[0, 1.02, -slabD / 2 + 0.03]} renderOrder={4}>
            <boxGeometry args={[slabW - 0.15, 1.78, 0.05]} />
            <meshPhysicalMaterial
              color="#60A5FA"
              roughness={0.1}
              metalness={0.16}
              transparent
              opacity={cutaway ? glassOpacity * 0.72 : glassOpacity}
              depthWrite={false}
            />
            <Edges color={mullionColor} />
          </mesh>
          <mesh position={[-slabW / 2 + 0.03, 1.02, 0]} renderOrder={4}>
            <boxGeometry args={[0.05, 1.78, slabD - 0.15]} />
            <meshPhysicalMaterial
              color="#60A5FA"
              roughness={0.1}
              metalness={0.16}
              transparent
              opacity={cutaway ? glassOpacity * 0.72 : glassOpacity}
              depthWrite={false}
            />
          </mesh>
        </group>
      )}
    </group>
  );
};

const RooftopMechanicalAssembly: React.FC<{
  floorsCount: number;
  floorInspectionMode: boolean;
  cutaway: boolean;
  viewMode: TwinViewMode;
}> = ({ floorsCount, floorInspectionMode, cutaway, viewMode }) => {
  if (floorInspectionMode) return null;
  const roofY = floorsCount * 2.25;
  const isXray = viewMode === 'xray';
  const isRealistic = viewMode === 'realistic';

  return (
    <group position={[0, roofY, 0]}>
      {/* Roof Deck & Raised Parapet Rim */}
      <mesh position={[0, 0.08, 0]}>
        <boxGeometry args={[14.8, 0.14, 9.8]} />
        <meshStandardMaterial
          color={isXray ? '#0B1628' : isRealistic ? '#1F2A3A' : '#101C2E'}
          roughness={0.5}
          metalness={0.55}
          transparent={cutaway || isXray}
          opacity={isXray ? 0.18 : cutaway ? 0.38 : 0.96}
        />
        <Edges color={isRealistic ? '#64748B' : '#35D8FF'} />
      </mesh>

      {!cutaway && (
        <>
          {/* Stair Tower Roof Cap */}
          <mesh position={[-8.25, 0.08, 0]}>
            <boxGeometry args={[1.9, 0.16, 3.7]} />
            <meshStandardMaterial color={isRealistic ? '#273447' : '#132238'} roughness={0.45} metalness={0.6} />
            <Edges color={isRealistic ? '#64748B' : '#35D8FF'} />
          </mesh>

          {/* Skylight Atrium */}
          <group position={[1.6, 0.25, -1.6]}>
            <mesh>
              <boxGeometry args={[4.2, 0.22, 2.6]} />
              <meshPhysicalMaterial
                color="#93C5FD"
                roughness={0.08}
                metalness={0.2}
                transparent
                opacity={0.42}
              />
              <Edges color={isRealistic ? '#94A3B8' : '#35D8FF'} />
            </mesh>
          </group>

          {/* Mechanical HVAC Penthouse */}
          <group position={[-3.4, 0.62, -1.5]}>
            <mesh>
              <boxGeometry args={[3.6, 0.95, 2.6]} />
              <meshStandardMaterial color="#1E293B" roughness={0.42} metalness={0.75} />
              <Edges color={isRealistic ? '#64748B' : '#35D8FF'} />
            </mesh>
            {/* Twin Cooling Fan Housings */}
            {[-0.85, 0.85].map((fx) => (
              <mesh key={fx} position={[fx, 0.52, 0]}>
                <cylinderGeometry args={[0.48, 0.52, 0.14, 16]} />
                <meshStandardMaterial color="#0F172A" metalness={0.8} roughness={0.3} />
              </mesh>
            ))}
          </group>

          {/* Angled Solar PV Array Racks */}
          {[-2.2, 0.6, 3.4, 5.4].map((x, idx) => (
            <mesh key={idx} position={[x, 0.38, 2.1]} rotation={[-0.26, 0, 0]}>
              <boxGeometry args={[2.1, 0.06, 2.3]} />
              <meshStandardMaterial color="#0C4A6E" roughness={0.18} metalness={0.75} />
              <Edges color="#35D8FF" />
            </mesh>
          ))}
        </>
      )}

      {/* Telemetry Mast */}
      <mesh position={[-5.6, 1.25, -2.9]}>
        <cylinderGeometry args={[0.04, 0.08, 2.2, 8]} />
        <meshStandardMaterial
          color="#35D8FF"
          emissive="#35D8FF"
          emissiveIntensity={0.55}
          metalness={0.85}
          roughness={0.2}
        />
      </mesh>
    </group>
  );
};

const SiteLandscaping: React.FC<{ isRealistic: boolean }> = ({ isRealistic }) => {
  const treeCoords: [number, number][] = [
    [-9.4, 5.4],
    [-9.4, -5.4],
    [9.4, 5.4],
    [9.4, -5.4],
    [6.6, 6.1],
    [-6.6, 6.1],
  ];

  return (
    <group>
      {/* Main Architectural Concrete Plinth */}
      <mesh position={[0, -0.07, 0]} receiveShadow>
        <boxGeometry args={[22.5, 0.12, 15.5]} />
        <meshStandardMaterial
          color={isRealistic ? '#1A2434' : '#081220'}
          roughness={0.8}
          metalness={0.25}
        />
        <Edges color={isRealistic ? '#334155' : '#1D4ED8'} />
      </mesh>

      {/* Entrance Walkway Apron */}
      <mesh position={[0, 0.005, 6.1]} receiveShadow>
        <boxGeometry args={[5.2, 0.02, 3.2]} />
        <meshStandardMaterial color={isRealistic ? '#2A374C' : '#0E1E36'} roughness={0.75} />
      </mesh>

      {/* Planters & Low-Poly Architectural Trees */}
      {treeCoords.map(([tx, tz], i) => (
        <group key={i} position={[tx, 0, tz]}>
          <mesh position={[0, 0.15, 0]}>
            <boxGeometry args={[1.2, 0.28, 1.2]} />
            <meshStandardMaterial color="#1E293B" roughness={0.75} />
          </mesh>
          <mesh position={[0, 0.65, 0]}>
            <cylinderGeometry args={[0.08, 0.11, 0.85, 6]} />
            <meshStandardMaterial color="#475569" roughness={0.9} />
          </mesh>
          <mesh position={[0, 1.45, 0]}>
            <coneGeometry args={[0.58, 1.45, 7]} />
            <meshStandardMaterial color={isRealistic ? '#166534' : '#0E7490'} roughness={0.7} />
          </mesh>
        </group>
      ))}
    </group>
  );
};

export const BuildingTwin3D: React.FC<BuildingTwin3DProps> = ({
  floorsCount,
  zones,
  viewMode,
  cutaway,
  visibleFloors,
  selectedFloor,
  floorInspectionMode,
  selectedZoneId,
  animationsEnabled,
  cameraResetSignal,
  onSelectZone,
  onWebGLUnsupported,
}) => {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const envTexRef = useRef<THREE.Texture | null>(null);
  const r3fTimerRef = useRef<THREE.Timer | null>(null);
  const isSoftwareGl = useMemo(() => detectSoftwareWebGL(), []);
  const [contextLost, setContextLost] = useState(false);

  useEffect(() => {
    return () => {
      envTexRef.current?.dispose();
      r3fTimerRef.current?.disconnect();
      r3fTimerRef.current?.dispose();
    };
  }, []);

  const floorNumbers = useMemo(() => {
    const arr: number[] = [];
    for (let f = 1; f <= floorsCount; f++) {
      if (visibleFloors.includes(f)) {
        if (floorInspectionMode && selectedFloor && f !== selectedFloor) continue;
        arr.push(f);
      }
    }
    return arr;
  }, [floorsCount, visibleFloors, floorInspectionMode, selectedFloor]);

  if (contextLost) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#07111F] text-xs text-[#9AAEC9]">
        WebGL context paused. Reload or switch to 2D Schematic View.
      </div>
    );
  }

  return (
    <Canvas
      dpr={isSoftwareGl ? 1 : [1, 2]}
      camera={{ position: [18.5, floorsCount * 1.15 + 9.2, 19.5], fov: 40, near: 0.1, far: 180 }}
      gl={{ antialias: !isSoftwareGl, powerPreference: 'high-performance' }}
      onCreated={(state) => {
        const { gl, scene } = state;
        r3fTimerRef.current?.disconnect();
        r3fTimerRef.current?.dispose();
        const r3fTimer = new THREE.Timer();
        r3fTimerRef.current = r3fTimer;
        r3fTimer.connect(document);
        const timerAdapter = {
          autoStart: true,
          startTime: 0,
          oldTime: 0,
          elapsedTime: 0,
          running: true,
          start: () => r3fTimer.reset(),
          stop: () => r3fTimer.disconnect(),
          getElapsedTime: () => r3fTimer.getElapsed(),
          getDelta: () => {
            r3fTimer.update();
            const d = r3fTimer.getDelta();
            timerAdapter.elapsedTime = r3fTimer.getElapsed();
            return d;
          },
        };
        state.set({ clock: timerAdapter as unknown as THREE.Clock });

        scene.background = new THREE.Color('#07111F');
        scene.fog = new THREE.FogExp2('#07111F', 0.012);
        gl.toneMapping = THREE.ACESFilmicToneMapping;
        gl.toneMappingExposure = 1.15;

        const pmremGenerator = new THREE.PMREMGenerator(gl);
        const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
        envTexRef.current = envTex;
        scene.environment = envTex;
        pmremGenerator.dispose();

        const canvas = gl.domElement;
        canvas.addEventListener('webglcontextlost', (e) => {
          e.preventDefault();
          setContextLost(true);
          onWebGLUnsupported?.();
        });
        canvas.addEventListener('webglcontextrestored', () => {
          setContextLost(false);
        });
      }}
    >
      {/* 3-Point Architectural Lighting Rig */}
      <hemisphereLight args={['#60A5FA', '#07111F', 0.78]} />
      <directionalLight position={[18, 28, 16]} intensity={1.4} color="#F8FAFC" />
      <directionalLight position={[-16, 12, -14]} intensity={0.75} color="#35D8FF" />
      <pointLight position={[0, floorsCount * 2.5 + 3, 0]} intensity={0.9} color="#438CFF" distance={44} />

      <SiteLandscaping isRealistic={viewMode === 'realistic'} />
      <gridHelper args={[50, 50, '#1D4ED8', '#0F1C30']} position={[0, -0.004, 0]} />

      <group>
        {floorNumbers.map((fNum) => (
          <FloorAssembly
            key={fNum}
            floorNumber={fNum}
            zones={zones.filter((z) => z.floor_number === fNum)}
            viewMode={viewMode}
            cutaway={cutaway}
            isInspectedFloor={selectedFloor === fNum}
            floorInspectionMode={floorInspectionMode}
            selectedZoneId={selectedZoneId}
            animationsEnabled={animationsEnabled}
            onSelectZone={onSelectZone}
          />
        ))}
        <RooftopMechanicalAssembly
          floorsCount={floorsCount}
          floorInspectionMode={floorInspectionMode}
          cutaway={cutaway}
          viewMode={viewMode}
        />
        <EnergyFlowPathways floorsCount={floorsCount} animationsEnabled={animationsEnabled} viewMode={viewMode} />
      </group>

      <AmbientEnergyParticles enabled={animationsEnabled && !isSoftwareGl} height={floorsCount * 2.25} />

      <OrbitControls
        ref={controlsRef}
        enableDamping={animationsEnabled && !isSoftwareGl}
        dampingFactor={0.07}
        minDistance={7}
        maxDistance={48}
        maxPolarAngle={Math.PI / 2 - 0.04}
      />

      <CameraRig
        floorsCount={floorsCount}
        selectedFloor={selectedFloor}
        floorInspectionMode={floorInspectionMode}
        cameraResetSignal={cameraResetSignal}
        animationsEnabled={animationsEnabled}
        controlsRef={controlsRef}
      />
    </Canvas>
  );
};

export default BuildingTwin3D;
