import { Vector3 } from 'three';

export interface View {
  target: Vector3;
  height: number; // visible world height (m)
}

/**
 * Fits an axis-aligned box into an elevated, slightly yawed orthographic view. `safe` = fractions of
 * the frame height reserved at top/bottom (LIVE HUD + platform overlays); the box is centred in the rest.
 */
export function fitBox(min: number[], max: number[], aspect: number, elevationDeg: number, padding: number, yawDeg = 0, safe = { top: 0, bottom: 0 }): View {
  const el = (elevationDeg * Math.PI) / 180;
  const yaw = Math.abs((yawDeg * Math.PI) / 180);
  const w = max[0]! - min[0]!;
  const h = max[1]! - min[1]!;
  const d = max[2]! - min[2]!;
  const projW = w * Math.cos(yaw) + d * Math.sin(yaw);
  const projH = h * Math.cos(el) + (d * Math.cos(yaw) + w * Math.sin(yaw)) * Math.sin(el);
  const usable = Math.max(0.2, 1 - safe.top - safe.bottom);
  const height = Math.max(projH / usable, projW / aspect) * padding;
  const target = new Vector3((min[0]! + max[0]!) / 2, (min[1]! + max[1]!) / 2, (min[2]! + max[2]!) / 2);
  target.y -= (((safe.bottom - safe.top) / 2) * height) / Math.cos(el); // shift content into the usable band
  return { target, height };
}
