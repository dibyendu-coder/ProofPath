import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { ImageMetadata } from './image-metadata.js';
import { IntakeError } from './intake-validation.js';
import { trackWorker } from './worker-registry.js';

type WorkerFailure = {
  ok: false;
  code: string;
  message: string;
  peakRssBytes?: number;
  peakStage?: string;
};
type PreprocessSuccess = {
  ok: true;
  rasters: Buffer[];
  width: number;
  height: number;
  peakRssBytes: number;
  peakStage: string;
};
type RecognitionSuccess = {
  ok: true;
  text: string;
  peakRssBytes: number;
  peakStage: string;
};
type LegacySuccess = RecognitionSuccess & { width: number; height: number };

function workerUrl(name: 'ocr-worker' | 'ocr-preprocess-worker'): URL {
  return import.meta.url.endsWith('.ts')
    ? new URL(`../dist-server/server/${name}.js`, import.meta.url)
    : new URL(`./${name}.js`, import.meta.url);
}

function runWorker<
  T extends { ok: true; peakRssBytes: number; peakStage: string },
>(
  url: URL,
  payload: object,
  signal: AbortSignal | undefined,
  timeoutMs: number,
  stage: string,
): Promise<T> {
  const child = fork(fileURLToPath(url), [], {
    execArgv: ['--max-old-space-size=128'],
    serialization: 'advanced',
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    windowsHide: true,
  });
  trackWorker(child);
  return new Promise((resolve, reject) => {
    let finished = false;
    let result: T | WorkerFailure | undefined;
    const finish = (error?: Error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (error) {
        child.kill();
        reject(error);
      } else if (result?.ok) resolve(result);
      else if (result)
        reject(new IntakeError(422, result.code, result.message));
      else
        reject(
          new IntakeError(
            500,
            'ocr_processing_failed',
            'Screenshot text extraction could not be completed.',
          ),
        );
    };
    const onAbort = () =>
      finish(new IntakeError(499, 'cancelled', 'Submission cancelled.'));
    const timer = setTimeout(
      () =>
        finish(
          new IntakeError(
            422,
            'ocr_timeout',
            'This screenshot took too long to process. Try a clearer image.',
          ),
        ),
      Math.max(1, timeoutMs),
    );
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) {
      onAbort();
      return;
    }
    child.on('message', (message: T | WorkerFailure) => {
      result = message;
      if (process.env.NODE_ENV === 'production' && message.peakRssBytes)
        console.info(
          JSON.stringify({
            event: 'ocr_worker',
            stage,
            result: message.ok ? 'complete' : message.code,
            peakStage: message.peakStage,
            peakWorkerRssMiB: Math.round(message.peakRssBytes / 1048576),
            serverRssMiB: Math.round(process.memoryUsage().rss / 1048576),
          }),
        );
    });
    child.on('error', () =>
      finish(
        new IntakeError(
          500,
          'ocr_processing_failed',
          'Screenshot text extraction could not be completed.',
        ),
      ),
    );
    child.on('exit', () => finish());
    child.send(payload, (error) => {
      if (error)
        finish(
          new IntakeError(
            500,
            'ocr_processing_failed',
            'Screenshot text extraction could not be completed.',
          ),
        );
    });
  });
}

export async function extractImageText(
  bytes: Buffer,
  expected: ImageMetadata,
  signal?: AbortSignal,
  options: { workerUrl?: URL; timeoutMs?: number } = {},
): Promise<{
  text: string;
  width: number;
  height: number;
  peakRssBytes: number;
}> {
  const deadline = Date.now() + (options.timeoutMs ?? 15_000);
  // The injected worker is used only by process-isolation fault tests.
  if (options.workerUrl)
    return runWorker<LegacySuccess>(
      options.workerUrl,
      { bytes, expected },
      signal,
      deadline - Date.now(),
      'test',
    );

  const raster = await runWorker<PreprocessSuccess>(
    workerUrl('ocr-preprocess-worker'),
    { bytes, expected },
    signal,
    deadline - Date.now(),
    'preprocessing',
  );
  // runWorker resolves only after the Sharp child exits, so its native memory
  // is released before Tesseract initializes in the next child.
  const recognized = await runWorker<RecognitionSuccess>(
    workerUrl('ocr-worker'),
    { rasters: raster.rasters },
    signal,
    deadline - Date.now(),
    'recognition',
  );
  return {
    text: recognized.text,
    width: raster.width,
    height: raster.height,
    peakRssBytes: Math.max(raster.peakRssBytes, recognized.peakRssBytes),
  };
}
