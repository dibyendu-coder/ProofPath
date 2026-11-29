import sharp from 'sharp';
import type { ImageMetadata } from './image-metadata.js';
import { ocrShouldTile, ocrTargetSide } from './ocr-sizing.js';

const MAX_PIXELS = 12_000_000;
const MAX_RSS_BYTES = 160 * 1024 * 1024;

sharp.cache(false);
sharp.concurrency(1);

process.once(
  'message',
  ({ bytes, expected }: { bytes: Buffer; expected: ImageMetadata }) => {
    let finished = false;
    let peakRssBytes = process.memoryUsage().rss;
    const send = (result: object) => {
      if (finished) return;
      finished = true;
      clearInterval(memoryWatch);
      peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss);
      process.send?.(
        { ...result, peakRssBytes, peakStage: 'preprocessing' },
        () => process.exit(0),
      );
    };
    const memoryWatch = setInterval(() => {
      peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss);
      if (peakRssBytes > MAX_RSS_BYTES)
        send({
          ok: false,
          code: 'ocr_memory_limit',
          message: 'This screenshot requires too much memory to process.',
        });
    }, 20);

    (async () => {
      const metadata = await sharp(bytes, {
        failOn: 'warning',
        limitInputPixels: MAX_PIXELS,
        pages: 1,
      }).metadata();
      if (
        metadata.format !== expected.format ||
        metadata.width !== expected.width ||
        metadata.height !== expected.height ||
        (metadata.pages ?? 1) !== 1
      ) {
        send({
          ok: false,
          code: 'invalid_image',
          message: 'The image could not be validated.',
        });
        return;
      }
      const side = ocrTargetSide(expected.width, expected.height);
      const decoded = await sharp(bytes, {
        failOn: 'warning',
        limitInputPixels: MAX_PIXELS,
        pages: 1,
      })
        .rotate()
        .resize({
          width: side,
          height: side,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .png()
        .toBuffer({ resolveWithObject: true });
      const rasters: Buffer[] = [];
      if (
        ocrShouldTile(
          expected.width,
          expected.height,
          decoded.info.width,
          decoded.info.height,
        )
      ) {
        for (let top = 0; top < decoded.info.height; top += 400) {
          rasters.push(
            await sharp(decoded.data)
              .extract({
                left: 0,
                top,
                width: decoded.info.width,
                height: Math.min(400, decoded.info.height - top),
              })
              .png()
              .toBuffer(),
          );
        }
      } else rasters.push(decoded.data);
      send({
        ok: true,
        rasters,
        width: decoded.info.width,
        height: decoded.info.height,
      });
    })().catch(() =>
      send({
        ok: false,
        code: 'invalid_image',
        message: 'The image is incomplete or malformed.',
      }),
    );
  },
);
