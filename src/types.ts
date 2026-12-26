import * as THREE from 'three';

export type MoodPreset = 'warm-night' | 'purple-dusk' | 'after-rain';

export type MovementState = 'idle' | 'walk' | 'run' | 'skate' | 'takeoff' | 'fly';

export type CameraMode = 'third-person' | 'first-person';

export interface ColliderBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  isRoof?: boolean;
}

export interface ThermalZone {
  position: THREE.Vector3;
  radius: number;
  minY: number;
  maxY: number;
  strength: number;
}

export interface StreetlightAnchor {
  lampPos: THREE.Vector3;
  groundPos: THREE.Vector3;
  insulators: THREE.Vector3[];
  side: -1 | 1;
  corridorKey: string;
}

export interface InputState {
  forward: number; // -1..1
  right: number;   // -1..1
  sprint: boolean;
  ascend: boolean;
  descend: boolean;
  lookDeltaX: number;
  lookDeltaY: number;
  cameraTogglePressed: boolean;
  zipperTogglePressed: boolean;
  flyTogglePressed: boolean;
  moodTogglePressed: boolean;
}
