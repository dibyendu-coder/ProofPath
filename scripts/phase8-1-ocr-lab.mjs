/** Reproducible fictional OCR workload. Run after npm ci: node scripts/phase8-1-ocr-lab.mjs. */
import { spawnSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { clearInterval, setInterval } from 'node:timers';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { createWorker } from 'tesseract.js';

const require = createRequire(import.meta.url);
const languagePath = join(
  dirname(require.resolve('@tesseract.js-data/eng')),
  '4.0.0_best_int',
);
const out = resolve('artifacts/phase8-1');
const lines = [
  'Frontend Engineering Internship',
  'Nexora Learning Foundation',
  'Monthly stipend ₹18,000',
  'Registration fee ₹1,499',
  'Pay within 30 minutes',
  'Recruiter: maya.recruiter@example.org',
  'This fictional offer asks for payment before a formal interview.',
  'Please verify the organization using an independent channel.',
];
const cases = [
  ['mobile', 1080, 1920, 34, 'png'],
  ['long-mobile', 1080, 3000, 30, 'png'],
  ['desktop', 1920, 1080, 46, 'jpeg'],
  ['low-resolution', 640, 480, 22, 'png'],
  ['large', 3200, 2400, 70, 'webp'],
  ['twelve-megapixel', 4000, 3000, 92, 'png'],
];

function escapeXml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

async function makeFixtures() {
  await mkdir(out, { recursive: true });
  for (const [name, width, height, fontSize, format] of cases) {
    const copy =
      name === 'long-mobile' ? [...lines, ...lines, ...lines] : lines;
    const leading = fontSize * 1.7;
    const text = copy
      .map(
        (line, i) =>
          `<text x="${Math.round(fontSize * 0.9)}" y="${Math.round(fontSize * 2 + i * leading)}" font-size="${fontSize}" font-family="Arial, sans-serif" fill="#242424">${escapeXml(line)}</text>`,
      )
      .join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#f7f5ee"/>${text}</svg>`;
    const file = join(out, `${name}.${format}`);
    await writeFile(
      file,
      await sharp(Buffer.from(svg)).toFormat(format).toBuffer(),
    );
  }
}

function similarity(actual) {
  const normalize = (value) =>
    value
      .toLowerCase()
      .normalize('NFKC')
      .replace(/[^\p{L}\p{N}@₹]+/gu, ' ')
      .split(/\s+/)
      .filter(Boolean);
  const expected = normalize(lines.join(' '));
  const observed = new Set(normalize(actual));
  return Math.round(
    (100 * expected.filter((word) => observed.has(word)).length) /
      expected.length,
  );
}

async function runWorker(file, dimension, grayscale = false, tileHeight = 0) {
  sharp.cache(false);
  sharp.concurrency(1);
  const bytes = await readFile(file);
  let stage = 'validation';
  const peaks = {};
  const sample = () => {
    peaks[stage] = Math.max(peaks[stage] || 0, process.memoryUsage().rss);
  };
  const timer = setInterval(sample, 10);
  const started = performance.now();
  let worker;
  try {
    const metadata = await sharp(bytes, {
      failOn: 'warning',
      limitInputPixels: 12_000_000,
      pages: 1,
    }).metadata();
    stage = 'preprocessing';
    sample();
    let pipeline = sharp(bytes, {
      failOn: 'warning',
      limitInputPixels: 12_000_000,
      pages: 1,
    })
      .rotate()
      .resize({
        width: dimension,
        height: dimension,
        fit: 'inside',
        withoutEnlargement: true,
      });
    if (grayscale) pipeline = pipeline.grayscale();
    const decoded = await pipeline.png().toBuffer({ resolveWithObject: true });
    stage = 'initialization';
    sample();
    worker = await createWorker('eng', 1, {
      langPath: languagePath,
      cacheMethod: 'none',
    });
    stage = 'recognition';
    sample();
    const tileTexts = [];
    if (tileHeight > 0) {
      for (let top = 0; top < decoded.info.height; top += tileHeight) {
        const height = Math.min(tileHeight, decoded.info.height - top);
        const tile = await sharp(decoded.data)
          .extract({ left: 0, top, width: decoded.info.width, height })
          .png()
          .toBuffer();
        tileTexts.push((await worker.recognize(tile)).data.text.trim());
      }
    } else {
      tileTexts.push((await worker.recognize(decoded.data)).data.text.trim());
    }
    const recognizedText = tileTexts.filter(Boolean).join('\n');
    stage = 'termination';
    sample();
    await worker.terminate();
    worker = undefined;
    sample();
    console.log(
      JSON.stringify({
        file,
        dimension,
        grayscale,
        tileHeight,
        input: [metadata.width, metadata.height],
        normalized: [decoded.info.width, decoded.info.height],
        bytes: bytes.length,
        ms: Math.round(performance.now() - started),
        peaksMiB: Object.fromEntries(
          Object.entries(peaks).map(([k, v]) => [k, Math.round(v / 1048576)]),
        ),
        similarity: similarity(recognizedText),
        required: {
          title: recognizedText.includes('Frontend Engineering Internship'),
          organization: recognizedText.includes('Nexora'),
          stipend: /(?<!\d)18[,.]?000(?!\d)/.test(recognizedText),
          fee: /(?<!\d)1[,.]?499(?!\d)/.test(recognizedText),
          deadline: /30 minutes/i.test(recognizedText),
          email: /maya\.recruiter@example\.org/i.test(recognizedText),
          rupee: recognizedText.includes('₹'),
        },
        text: recognizedText.slice(0, 700),
      }),
    );
  } finally {
    clearInterval(timer);
    await worker?.terminate();
  }
}

if (process.argv[2] === '--worker') {
  await runWorker(
    process.argv[3],
    Number(process.argv[4]),
    process.argv[5] === 'gray',
    Number(process.argv[6] || 0),
  );
} else {
  await makeFixtures();
  for (const [name, , , , format] of cases) {
    const file = join(out, `${name}.${format}`);
    for (const dimension of name === 'low-resolution'
      ? [1600]
      : [1200, 1600, 2048, 2400]) {
      const result = spawnSync(
        process.execPath,
        [process.argv[1], '--worker', file, String(dimension)],
        { encoding: 'utf8', timeout: 25000 },
      );
      if (result.status === 0) process.stdout.write(result.stdout);
      else
        console.log(
          JSON.stringify({
            file,
            dimension,
            exit: result.status,
            stderr: result.stderr?.slice(0, 250),
          }),
        );
    }
  }
}
