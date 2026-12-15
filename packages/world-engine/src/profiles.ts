import { z } from 'zod';
import type { FurnishingSpec } from './placement.ts';

const Hex = z.string().regex(/^#[0-9a-f]{6}$/i);

export const InteriorProfile = z.object({
  id: z.string(),
  label: z.string(),
  paints: z.array(Hex).min(1),
  floorFinish: z.string(),
  lightColor: Hex,
  lightIntensity: z.number().positive().default(6.5),
  /** Optional accent tint for furniture/decor. */
  accentColor: Hex.optional(),
  /** Semantic furnishing rules applied to living/apartment/office/studio rooms. */
  furnishings: z.array(z.any()).default([]),
});
export type InteriorProfile = Omit<z.infer<typeof InteriorProfile>, 'furnishings'> & {
  furnishings: FurnishingSpec[];
};

export const INTERIOR_PROFILES: Record<string, InteriorProfile> = {
  'traditional-vietnamese': {
    id: 'traditional-vietnamese',
    label: 'Gia đình Việt truyền thống',
    paints: ['#efe3c8', '#e8d9b8', '#f2e6cf'],
    floorFinish: 'tile-terracotta',
    lightColor: '#ffd296',
    lightIntensity: 6.5,
    accentColor: '#9c5234',
    furnishings: [
      { assetId: 'furniture.kaykit-furniture.table-small', rule: 'against-back-wall', footprint: [0.8, 0.8], required: true },
      { assetId: 'furniture.kaykit-furniture.chair-a-wood', rule: 'corner-back-left', footprint: [0.55, 0.55] },
      { assetId: 'proc:standing-fan', rule: 'corner-back-right', footprint: [0.45, 0.45] },
    ],
  },
  'modern-minimalist': {
    id: 'modern-minimalist',
    label: 'Tối giản hiện đại',
    paints: ['#f4f4f0', '#eaeae4', '#e5e7eb'],
    floorFinish: 'wood-light',
    lightColor: '#fff2e0',
    lightIntensity: 7.0,
    accentColor: '#3f4a56',
    furnishings: [
      { assetId: 'furniture.kaykit-furniture.couch', rule: 'against-back-wall', footprint: [1.5, 0.8], required: true },
      { assetId: 'furniture.kaykit-furniture.lamp-standing', rule: 'corner-back-right', footprint: [0.45, 0.45] },
      { assetId: 'furniture.kaykit-furniture.rug-rectangle-a', rule: 'near-window', footprint: [1.2, 0.9] },
    ],
  },
  'cozy-scandinavian': {
    id: 'cozy-scandinavian',
    label: 'Bắc Âu ấm áp',
    paints: ['#f5efe6', '#ede4d5', '#e7dfd1'],
    floorFinish: 'wood-oak',
    lightColor: '#ffe4bd',
    lightIntensity: 6.8,
    accentColor: '#6f8776',
    furnishings: [
      { assetId: 'furniture.kaykit-furniture.armchair-pillows', rule: 'corner-back-left', footprint: [0.8, 0.8], required: true },
      { assetId: 'furniture.kaykit-furniture.lamp-table', rule: 'corner-back-right', footprint: [0.45, 0.45] },
      { assetId: 'props.kaykit-furniture.cactus-medium-a', rule: 'near-window', footprint: [0.45, 0.45] },
    ],
  },
  'young-professional': {
    id: 'young-professional',
    label: 'Người trẻ năng động',
    paints: ['#e8eef2', '#f0f2f4', '#e4e9ed'],
    floorFinish: 'wood-light',
    lightColor: '#fff0dd',
    lightIntensity: 7.0,
    accentColor: '#3b6e8c',
    furnishings: [
      { assetId: 'furniture.kaykit-furniture.table-medium', rule: 'against-back-wall', footprint: [1.1, 0.7], required: true },
      { assetId: 'furniture.kaykit-furniture.chair-b', rule: 'corner-back-left', footprint: [0.55, 0.55] },
      { assetId: 'furniture.kaykit-furniture.shelf-a-small', rule: 'corner-back-right', footprint: [0.7, 0.45] },
    ],
  },
  'family-household': {
    id: 'family-household',
    label: 'Gia đình nhiều thế hệ',
    paints: ['#f2e5cf', '#ebd8be', '#f5ebd9'],
    floorFinish: 'tile-warm',
    lightColor: '#ffd9a6',
    lightIntensity: 7.2,
    accentColor: '#b5673b',
    furnishings: [
      { assetId: 'furniture.kaykit-furniture.table-medium-long', rule: 'against-back-wall', footprint: [1.4, 0.8], required: true },
      { assetId: 'furniture.kaykit-furniture.cabinet-medium-decorated', rule: 'corner-back-left', footprint: [0.9, 0.5] },
      { assetId: 'furniture.kaykit-furniture.chair-a', rule: 'corner-back-right', footprint: [0.55, 0.55] },
    ],
  },
  'vintage-collector': {
    id: 'vintage-collector',
    label: 'Sưu tầm cổ điển',
    paints: ['#e4d4b7', '#dcc9a8', '#e9dcc3'],
    floorFinish: 'wood-dark',
    lightColor: '#ffbe78',
    lightIntensity: 5.8,
    accentColor: '#7a4b2a',
    furnishings: [
      { assetId: 'furniture.kaykit-furniture.shelf-b-large-decorated', rule: 'against-back-wall', footprint: [1.2, 0.5], required: true },
      { assetId: 'furniture.kaykit-furniture.cabinet-small-decorated', rule: 'corner-back-left', footprint: [0.7, 0.5] },
      { assetId: 'furniture.kaykit-furniture.lamp-standing', rule: 'corner-back-right', footprint: [0.45, 0.45] },
    ],
  },
  'artist-musician': {
    id: 'artist-musician',
    label: 'Nghệ sĩ & Âm nhạc',
    paints: ['#f2e4d8', '#e6ece4', '#f4ead5'],
    floorFinish: 'wood-oak',
    lightColor: '#ffdca8',
    lightIntensity: 6.8,
    accentColor: '#c45b42',
    furnishings: [
      { assetId: 'furniture.kaykit-furniture.shelf-b-small-decorated', rule: 'corner-back-left', footprint: [0.8, 0.45], required: true },
      { assetId: 'furniture.kaykit-furniture.chair-stool-wood', rule: 'against-back-wall', footprint: [0.5, 0.5] },
      { assetId: 'props.kaykit-furniture.pictureframe-standing-a', rule: 'corner-back-right', footprint: [0.45, 0.45] },
    ],
  },
  'programmer-gamer': {
    id: 'programmer-gamer',
    label: 'Lập trình viên & Game thủ',
    paints: ['#dfe5ec', '#d8e0e8', '#e5e9ef'],
    floorFinish: 'wood-dark',
    lightColor: '#e2eeff',
    lightIntensity: 6.4,
    accentColor: '#4c72b0',
    furnishings: [
      { assetId: 'furniture.kaykit-furniture.table-medium', rule: 'against-back-wall', footprint: [1.1, 0.7], required: true },
      { assetId: 'furniture.kaykit-furniture.chair-c', rule: 'corner-back-left', footprint: [0.55, 0.55] },
      { assetId: 'furniture.kaykit-furniture.shelf-a-big', rule: 'corner-back-right', footprint: [0.9, 0.45] },
    ],
  },
  'plant-enthusiast': {
    id: 'plant-enthusiast',
    label: 'Yêu cây xanh',
    paints: ['#e8efe4', '#eef3e8', '#e3ecdf'],
    floorFinish: 'tile-warm',
    lightColor: '#ffe8c2',
    lightIntensity: 7.0,
    accentColor: '#4f7d4b',
    furnishings: [
      { assetId: 'proc:potted-plant', rule: 'corner-back-left', footprint: [0.45, 0.45], required: true },
      { assetId: 'props.kaykit-furniture.cactus-medium-a', rule: 'near-window', footprint: [0.45, 0.45] },
      { assetId: 'props.kaykit-furniture.cactus-small-a', rule: 'corner-back-right', footprint: [0.4, 0.4] },
    ],
  },
};

export function getInteriorProfile(id?: string): InteriorProfile | undefined {
  return id ? INTERIOR_PROFILES[id] : undefined;
}
