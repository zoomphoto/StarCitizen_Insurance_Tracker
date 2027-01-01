import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const PUBLIC_TESS = join(ROOT, 'public', 'tesseract');
const CORE_OUT = join(PUBLIC_TESS, 'core');
const LANG_OUT = join(PUBLIC_TESS, 'lang');

mkdirSync(CORE_OUT, { recursive: true });
mkdirSync(LANG_OUT, { recursive: true });

function copyIfChanged(src, dest) {
  if (!existsSync(src)) {
    throw new Error(`Missing Tesseract asset: ${src}`);
  }
  if (existsSync(dest)) {
    const s = statSync(src);
    const d = statSync(dest);
    if (s.size === d.size && s.mtimeMs <= d.mtimeMs) {
      return false;
    }
  }
  copyFileSync(src, dest);
  return true;
}

// 1. Copy Tesseract browser worker from node_modules
const workerSrc = join(ROOT, 'node_modules', 'tesseract.js', 'dist', 'worker.min.js');
const workerDest = join(PUBLIC_TESS, 'worker.min.js');
copyIfChanged(workerSrc, workerDest);

// 2. Copy the three LSTM WASM-inlined JS cores used by OEM.LSTM_ONLY
const coreFiles = [
  'tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js',
  'tesseract-core-relaxedsimd-lstm.wasm.js',
];

for (const file of coreFiles) {
  const src = join(ROOT, 'node_modules', 'tesseract.js-core', file);
  const dest = join(CORE_OUT, file);
  copyIfChanged(src, dest);
}

// 3. Ensure gzipped English traineddata exists in public/tesseract/lang/eng.traineddata.gz
const gzDest = join(LANG_OUT, 'eng.traineddata.gz');
const rawRoot = join(ROOT, 'eng.traineddata');
if (!existsSync(gzDest) && existsSync(rawRoot)) {
  const buf = readFileSync(rawRoot);
  const isAlreadyGzipped = buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
  const outBuf = isAlreadyGzipped ? buf : gzipSync(buf, { level: 9 });
  writeFileSync(gzDest, outBuf);
  console.log(
    `Generated public/tesseract/lang/eng.traineddata.gz (${(outBuf.length / 1024 / 1024).toFixed(2)} MB)`,
  );
} else if (!existsSync(gzDest)) {
  console.warn(
    'Warning: public/tesseract/lang/eng.traineddata.gz is missing and no root eng.traineddata was found.',
  );
}
