/** Preserve extra width on very long portraits; bound ordinary raster memory. */
export function ocrTargetSide(width: number, height: number): number {
  return width * height < 7_000_000 && height / width > 2.2 ? 1_600 : 1_200;
}

/** Tiling caps Tesseract's working raster for tall or high-pixel inputs. */
export function ocrShouldTile(
  sourceWidth: number,
  sourceHeight: number,
  rasterWidth: number,
  rasterHeight: number,
): boolean {
  return (
    sourceWidth * sourceHeight >= 7_000_000 || rasterHeight / rasterWidth > 2.2
  );
}
