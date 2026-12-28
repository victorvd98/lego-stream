// Brick sizes and colours. No three.js here, so the server can load it too (models.js depends on it).
// Sizes are [long, short]; a brick's long side runs along local x.
export const TYPES = [[1, 1], [2, 1], [3, 1], [4, 1], [6, 1], [2, 2], [3, 2], [4, 2], [6, 2]];
export const typeIndex = (a, b) => TYPES.findIndex(([x, y]) => x === Math.max(a, b) && y === Math.min(a, b));

// Classic brick colours (sRGB). Models refer to them by name.
export const PALETTE = {
  red: 0xc91a09, yellow: 0xf2cd37, blue: 0x0055bf, white: 0xf4f4f4, black: 0x1b2a34,
  lightgray: 0xa0a5a9, darkgray: 0x6c6e68, green: 0x237841, lime: 0xbbe90b, orange: 0xfe8a18,
  brown: 0x582a12, tan: 0xe4cd9e, azure: 0x36aebf, pink: 0xfc97ac, darkblue: 0x0a3463, purple: 0x81007b,
};
export const COLOR_NAMES = Object.keys(PALETTE);
