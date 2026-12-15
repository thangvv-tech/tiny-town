/**
 * Procedural props (`proc:<kind>`): simple, readable low-poly builders for Vietnamese collective-housing items
 * that have no verified asset in the library. Dimensions come from the world config (`props`), colours from
 * configs/art/palette.json (`props`). Local space: origin = centre bottom, front = +Z (same as Kenney).
 */
export type Mat = 'matte' | 'metal' | 'glass' | 'lit';
export interface Part {
  shape: 'box' | 'cyl';
  p: [number, number, number]; // centre
  s: [number, number, number]; // size (cyl: diameter x height x diameter)
  c: string;
  m?: Mat;
  r?: [number, number, number];
}
export interface PropDims {
  width: number;
  depth: number;
  height: number;
}
export type PropColors = Record<string, string | string[]>;

const box = (p: Part['p'], s: Part['s'], c: string, m?: Mat, r?: Part['r']): Part => ({ shape: 'box', p, s, c, m, r });
const cyl = (p: Part['p'], s: Part['s'], c: string, m?: Mat, r?: Part['r']): Part => ({ shape: 'cyl', p, s, c, m, r });
const pick = (v: string | string[] | undefined, seed: number, fallback = '#888888') => (Array.isArray(v) ? v[seed % v.length]! : (v ?? fallback));

type Builder = (d: PropDims, C: PropColors, seed: number) => Part[];
const col = (C: PropColors, k: string, seed = 0) => pick(C[k], seed);

const plant = (x: number, z: number, y: number, r: number, C: PropColors): Part[] => [
  box([x, y + r * 0.5, z], [r * 1.6, r, r * 1.6], col(C, 'leaf')),
  box([x + r * 0.3, y + r * 1.1, z - r * 0.2], [r * 1.1, r * 0.9, r * 1.1], col(C, 'leafDark'), undefined, [0, 0.6, 0]),
];

export const PROP_BUILDERS: Record<string, Builder> = {
  'water-tank': (d, C) => [
    box([0, 0.15, 0], [d.width, 0.3, d.depth], '#8d8a80'),
    cyl([0, 0.3 + (d.height - 0.3) / 2, 0], [d.width * 0.95, d.height - 0.3, d.depth * 0.95], col(C, 'stainless'), 'metal', [0, 0, 0]),
    cyl([0, d.height + 0.04, 0], [d.width * 0.4, 0.08, d.width * 0.4], col(C, 'stainless'), 'metal'),
  ],
  'laundry-rack': (d, C, s) => {
    const parts: Part[] = [];
    for (const x of [-d.width / 2 + 0.03, d.width / 2 - 0.03]) parts.push(box([x, d.height / 2, 0], [0.04, d.height, d.depth], col(C, 'metal'), 'metal'));
    for (const z of [-d.depth / 3, d.depth / 3]) parts.push(box([0, d.height - 0.05, z], [d.width, 0.03, 0.03], col(C, 'metal'), 'metal'));
    for (let i = 0; i < 4; i++) {
      const fabric = pick(C.fabric, s + i);
      parts.push(
        box([-d.width / 2 + 0.3 + i * 0.4, d.height - 0.4 - (i % 2) * 0.1, (i % 2 ? 1 : -1) * (d.depth / 3)], [0.32, 0.6 + (i % 2) * 0.2, 0.02], fabric),
      );
    }
    return parts;
  },
  'laundry-line': (d, C, s) => {
    const parts: Part[] = [box([0, d.height, 0], [d.width, 0.015, 0.015], '#d9d4c8')];
    for (let i = 0; i < 5; i++) {
      const w = 0.22 + ((s >> i) % 3) * 0.08;
      const h = 0.35 + ((s >> (i + 2)) % 3) * 0.15;
      parts.push(box([-d.width / 2 + 0.3 + (i * (d.width - 0.5)) / 4, d.height - h / 2 - 0.02, 0], [w, h, 0.02], pick(C.fabric, s + i * 7)));
    }
    return parts;
  },
  scooter: (d, C, s) => {
    const body = pick(C.scooter, s);
    return [
      cyl([0, 0.25, d.depth / 2 - 0.3], [0.5, 0.1, 0.5], col(C, 'tire'), 'matte', [0, 0, Math.PI / 2]),
      cyl([0, 0.25, -d.depth / 2 + 0.3], [0.5, 0.1, 0.5], col(C, 'tire'), 'matte', [0, 0, Math.PI / 2]),
      box([0, 0.5, -0.15], [0.36, 0.4, 0.9], body),
      box([0, 0.78, -0.25], [0.32, 0.12, 0.62], '#2b2b2b'),
      box([0, 0.65, 0.45], [0.3, 0.6, 0.18], body, 'matte', [-0.3, 0, 0]),
      box([0, d.height - 0.05, 0.55], [0.62, 0.05, 0.05], col(C, 'metal'), 'metal'),
      box([0, d.height - 0.12, 0.6], [0.18, 0.14, 0.08], '#e8e0c8', 'lit'),
    ];
  },
  bicycle: (d, C) => [
    cyl([0, 0.33, d.depth / 2 - 0.33], [0.64, 0.04, 0.64], col(C, 'tire'), 'matte', [0, 0, Math.PI / 2]),
    cyl([0, 0.33, -d.depth / 2 + 0.33], [0.64, 0.04, 0.64], col(C, 'tire'), 'matte', [0, 0, Math.PI / 2]),
    box([0, 0.55, 0], [0.04, 0.04, d.depth - 0.6], '#2f5a4f', 'metal', [0.25, 0, 0]),
    box([0, 0.85, -0.25], [0.18, 0.05, 0.25], '#2b2b2b'),
    box([0, d.height - 0.03, 0.5], [0.5, 0.03, 0.03], col(C, 'metal'), 'metal'),
  ],
  mailboxes: (d) => {
    const parts: Part[] = [box([0, d.height / 2, 0], [d.width, d.height, d.depth], '#47695f', 'metal')];
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 4; c++)
        parts.push(
          box([-d.width / 2 + 0.15 + c * ((d.width - 0.3) / 3), 0.15 + r * ((d.height - 0.3) / 2), d.depth / 2 + 0.005], [0.22, 0.2, 0.01], '#5d8277', 'metal'),
        );
    return parts;
  },
  'meter-box': (d) => [
    box([0, d.height / 2, 0], [d.width, d.height, d.depth], '#8e9592', 'metal'),
    box([0, d.height * 0.6, d.depth / 2 + 0.005], [d.width * 0.5, d.height * 0.25, 0.01], '#cfe0de', 'glass'),
  ],
  pipe: (d) => [cyl([0, d.height / 2, 0], [d.width, d.height, d.depth], '#8a8f8c', 'metal')],
  awning: (d, C) => [
    box([0, d.height / 2, 0], [d.width, 0.03, d.depth], '#7d9a96', 'metal', [0.18, 0, 0]),
    box([0, 0.02, d.depth / 2], [d.width, 0.04, 0.04], col(C, 'metal'), 'metal'),
  ],
  'notice-board': (d, C) => [
    box([0, d.height / 2, 0], [d.width, d.height, d.depth], col(C, 'woodDark')),
    box([-0.25, d.height / 2 + 0.1, d.depth / 2 + 0.005], [0.3, 0.38, 0.01], col(C, 'paper')),
    box([0.2, d.height / 2 - 0.05, d.depth / 2 + 0.005], [0.36, 0.26, 0.01], '#f0d9a6'),
    box([0, d.height - 0.08, d.depth / 2 + 0.005], [d.width * 0.8, 0.08, 0.01], col(C, 'red')),
  ],
  'food-cabinet': (d, C) => [
    box([0, 0.45, 0], [d.width, 0.9, d.depth], col(C, 'stainless'), 'metal'),
    box([0, 0.9 + (d.height - 0.95) / 2, 0], [d.width - 0.04, d.height - 0.95, d.depth - 0.04], col(C, 'glassCabinet'), 'glass'),
    box([0, d.height - 0.02, 0], [d.width, 0.04, d.depth], col(C, 'red')),
    box([-0.25, 1.05, 0], [0.4, 0.12, 0.3], '#e8d6a8'),
    box([0.25, 1.05, 0], [0.35, 0.1, 0.3], '#d98f5c'),
  ],
  'rice-cooker': (d, C) => [
    cyl([0, d.height / 2, 0], [d.width, d.height, d.depth], '#f0ebe0'),
    cyl([0, d.height, 0], [d.width * 0.85, 0.04, d.depth * 0.85], col(C, 'plasticRed')),
  ],
  'standing-fan': (d, C) => [
    cyl([0, 0.03, 0], [0.4, 0.06, 0.4], '#e8e4da'),
    box([0, d.height / 2, 0], [0.04, d.height - 0.3, 0.04], '#e8e4da'),
    cyl([0, d.height - 0.18, 0.03], [d.width, 0.12, d.width], col(C, 'plasticBlue'), 'matte', [Math.PI / 2, 0, 0]),
  ],
  curtain: (d, C, s) => [
    box([0, d.height / 2, 0], [d.width, d.height, d.depth], pick(C.fabric, s + 3)),
    box([0, d.height + 0.02, 0], [d.width + 0.1, 0.03, 0.03], col(C, 'metal'), 'metal'),
  ],
  'shoe-rack': (d, C, s) => [
    box([0, d.height / 2, 0], [d.width, d.height, d.depth], col(C, 'wood')),
    box([-0.2, d.height + 0.04, 0], [0.26, 0.08, 0.12], pick(C.fabric, s)),
    box([0.15, d.height + 0.04, 0], [0.26, 0.08, 0.12], pick(C.fabric, s + 2)),
  ],
  calendar: (d, C) => [
    box([0, d.height / 2, 0], [d.width, d.height, d.depth], col(C, 'paper')),
    box([0, d.height * 0.75, d.depth], [d.width * 0.9, d.height * 0.3, 0.005], col(C, 'red')),
  ],
  'planter-veg': (d, C) => {
    const parts: Part[] = [box([0, 0.15, 0], [d.width, 0.3, d.depth], '#9a8f7c'), box([0, 0.31, 0], [d.width - 0.06, 0.02, d.depth - 0.06], col(C, 'soil'))];
    for (let i = 0; i < 4; i++)
      parts.push(box([-d.width / 2 + 0.15 + i * ((d.width - 0.3) / 3), 0.38, 0], [0.16, 0.14, 0.16], i % 2 ? col(C, 'leaf') : col(C, 'leafDark')));
    return parts;
  },
  'potted-plant': (d, C) => [cyl([0, 0.15, 0], [d.width * 0.6, 0.3, d.depth * 0.6], '#b67d65'), ...plant(0, 0, 0.3, d.height * 0.33, C)],
  'corrugated-shelter': (d, C) => {
    const parts: Part[] = [];
    for (const x of [-d.width / 2 + 0.05, d.width / 2 - 0.05])
      for (const z of [-d.depth / 2 + 0.05, d.depth / 2 - 0.05]) parts.push(box([x, d.height / 2, z], [0.05, d.height, 0.05], col(C, 'metal'), 'metal'));
    parts.push(box([0, d.height, 0], [d.width + 0.2, 0.03, d.depth + 0.2], '#8fa3a0', 'metal', [0.08, 0, 0]));
    return parts;
  },
  altar: (d, C) => [
    box([0, d.height * 0.35, 0], [d.width, d.height * 0.7, d.depth], col(C, 'woodDark')),
    box([0, d.height * 0.75, 0.05], [0.14, 0.12, 0.1], col(C, 'gold'), 'metal'),
    box([-0.25, d.height * 0.75, 0.05], [0.08, 0.1, 0.08], col(C, 'red'), 'lit'),
    box([0.25, d.height * 0.75, 0.05], [0.08, 0.1, 0.08], col(C, 'red'), 'lit'),
  ],
  'plastic-stool': (d, C, s) => [
    box([0, d.height / 2, 0], [d.width, d.height, d.depth], [col(C, 'plasticRed'), col(C, 'plasticBlue'), col(C, 'plasticGreen')][s % 3]!),
  ],
  'low-table': (d, C) => [
    box([0, d.height - 0.03, 0], [d.width, 0.05, d.depth], col(C, 'wood')),
    ...[-1, 1].flatMap((sx) =>
      [-1, 1].map((sz) =>
        box([sx * (d.width / 2 - 0.05), (d.height - 0.05) / 2, sz * (d.depth / 2 - 0.05)], [0.05, d.height - 0.05, 0.05], col(C, 'woodDark')),
      ),
    ),
    box([0.15, d.height + 0.04, 0], [0.12, 0.08, 0.12], '#e8e2d2'),
  ],
  'goods-shelf': (d, C, s) => {
    const parts: Part[] = [box([0, d.height / 2, -d.depth / 2 + 0.02], [d.width, d.height, 0.04], col(C, 'metal'), 'metal')];
    for (let i = 0; i < 4; i++) {
      const y = 0.1 + i * ((d.height - 0.2) / 3);
      parts.push(box([0, y, 0], [d.width, 0.03, d.depth], col(C, 'metal'), 'metal'));
      for (let k = 0; k < 5; k++)
        parts.push(box([-d.width / 2 + 0.16 + k * ((d.width - 0.3) / 4), y + 0.12, 0.02], [0.18, 0.2, 0.22], pick(C.fabric, s + i * 5 + k)));
    }
    return parts;
  },
  'ac-unit': (d) => [
    box([0, d.height / 2, 0], [d.width, d.height, d.depth], '#e4e2da'),
    cyl([0.15, d.height / 2, d.depth / 2], [0.36, 0.01, 0.36], '#9da19c', 'metal', [Math.PI / 2, 0, 0]),
  ],
  'guard-desk': (d, C) => [
    box([0, d.height / 2, 0], [d.width, d.height, d.depth], col(C, 'wood')),
    box([0, d.height + 0.01, 0], [d.width + 0.04, 0.03, d.depth + 0.04], col(C, 'woodDark')),
    box([0.3, d.height + 0.08, 0], [0.3, 0.12, 0.22], '#26282a'),
  ],
  'roof-vent': (d, C) => [
    box([0, d.height / 2, 0], [d.width, d.height, d.depth], '#9a9688'),
    box([0, d.height + 0.04, 0], [d.width + 0.12, 0.06, d.depth + 0.12], col(C, 'metal'), 'metal'),
  ],
  'wall-photo': (d, C, s) => [
    box([0, d.height / 2, 0], [d.width, d.height, d.depth], col(C, 'gold'), 'metal'),
    box([0, d.height / 2, d.depth / 2 + 0.002], [d.width - 0.08, d.height - 0.08, 0.004], pick(C.fabric, s + 1)),
  ],
  'wood-wardrobe': (d, C) => [
    box([0, d.height / 2, 0], [d.width, d.height, d.depth], col(C, 'wood')),
    box([0, d.height / 2, d.depth / 2 + 0.005], [0.01, d.height - 0.1, 0.01], col(C, 'woodDark')),
    box([-0.06, d.height / 2, d.depth / 2 + 0.02], [0.02, 0.12, 0.02], col(C, 'gold'), 'metal'),
    box([0.06, d.height / 2, d.depth / 2 + 0.02], [0.02, 0.12, 0.02], col(C, 'gold'), 'metal'),
  ],
  'street-tree': (d, C) => [
    cyl([0, d.height * 0.3, 0], [0.28, d.height * 0.6, 0.28], '#6b5644'),
    box([0, d.height * 0.72, 0], [d.width, d.height * 0.36, d.depth], col(C, 'leaf'), 'matte', [0, 0.4, 0]),
    box([0.3, d.height * 0.88, -0.2], [d.width * 0.7, d.height * 0.25, d.depth * 0.7], col(C, 'leafDark'), 'matte', [0, 1.1, 0]),
  ],
  'street-stall': (d, C) => [
    box([0, 0.45, 0], [d.width, 0.9, d.depth], col(C, 'wood')),
    box([0, 0.92, 0], [d.width + 0.04, 0.04, d.depth + 0.04], col(C, 'woodDark')),
    box([-0.4, 1.05, 0], [0.24, 0.22, 0.24], col(C, 'stainless'), 'metal'),
    box([0, d.height, 0], [d.width + 0.6, 0.04, d.depth + 0.6], col(C, 'plasticBlue'), 'matte', [0.12, 0, 0]),
    ...[-1, 1].map((sx) => box([sx * (d.width / 2 + 0.2), d.height / 2, d.depth / 2 + 0.2], [0.04, d.height, 0.04], col(C, 'metal'), 'metal')),
  ],
};
