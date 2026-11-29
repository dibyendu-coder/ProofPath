import { describe, expect, it } from 'vitest';
import { ocrShouldTile, ocrTargetSide } from './ocr-sizing.js';

describe('OCR raster sizing', () => {
  it('uses 1200 px except for very long portraits', () => {
    expect(ocrTargetSide(1200, 280)).toBe(1200);
    expect(ocrTargetSide(1080, 1920)).toBe(1200);
    expect(ocrTargetSide(1920, 1080)).toBe(1200);
    expect(ocrTargetSide(1080, 3000)).toBe(1600);
    expect(ocrTargetSide(3200, 2400)).toBe(1200);
    expect(ocrTargetSide(4000, 3000)).toBe(1200);
  });

  it('tiles long and high-pixel inputs', () => {
    expect(ocrShouldTile(1080, 3000, 576, 1600)).toBe(true);
    expect(ocrShouldTile(4000, 3000, 1200, 900)).toBe(true);
    expect(ocrShouldTile(1080, 1920, 675, 1200)).toBe(false);
    expect(ocrShouldTile(1920, 1080, 1200, 675)).toBe(false);
  });
});
