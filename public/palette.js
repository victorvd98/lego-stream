// Piece types and colours. No three.js here, so the server can load it too (models.js depends on it).

// Heights count plates: a plate is 0.4 studs tall, a brick is 3 plates (1.2).
export const ROW_H = 0.4;

// Footprints are [long, short]; a piece's long side runs along local x.
const SIZES = [[1, 1], [2, 1], [3, 1], [4, 1], [6, 1], [2, 2], [3, 2], [4, 2], [6, 2]];
// Slopes are 1x1 wedges that fill the steps of a shape. 'straight' rises toward local +x, 'inner' toward +x and +z
// (inside corner), 'outer' only toward the +x/+z corner (outside corner). Their height is 1-3 plates.
export const SLOPE_SHAPES = ['straight', 'inner', 'outer'];
export const TYPES = [
  ...SIZES.map(([a, b]) => ({ kind: 'brick', a, b, rows: 3 })),
  ...SIZES.map(([a, b]) => ({ kind: 'plate', a, b, rows: 1 })),
  ...SLOPE_SHAPES.flatMap((shape) => [1, 2, 3].map((rows) => ({ kind: 'slope', shape, a: 1, b: 1, rows }))),
];
TYPES.forEach((t, i) => { t.id = i; });
export const slopeType = (shape, rows) => TYPES.findIndex((t) => t.kind === 'slope' && t.shape === shape && t.rows === rows);

// Classic brick colours (sRGB). Models refer to them by name.
export const PALETTE = {
  red: 0xc91a09, yellow: 0xf2cd37, blue: 0x0055bf, white: 0xf4f4f4, black: 0x1b2a34,
  lightgray: 0xa0a5a9, darkgray: 0x6c6e68, green: 0x237841, lime: 0xbbe90b, orange: 0xfe8a18,
  brown: 0x582a12, tan: 0xe4cd9e, azure: 0x36aebf, pink: 0xfc97ac, darkblue: 0x0a3463, purple: 0x81007b,
};
export const COLOR_NAMES = Object.keys(PALETTE);
