import { createWorker, PSM } from 'tesseract.js';
import { KNOWN_COMPONENTS_BY_CATEGORY } from '../data/seedData';
import type {
  AsopDetectedShip,
  AsopParseResult,
  ComponentCategory,
  LoadoutItem,
  OcrParseResult,
} from '../types';
import { cleanRawComponentName, stripObviousTrailingOcrNoise } from './componentCatalog';
import {
  inferManufacturerFromName,
  mapRawTypeToCategory,
  normalizeShipMatchKey,
  shipsMatchSameModel,
  stripManufacturerPrefix,
  type WikiVehicleSummary,
} from './wikiApi';

export interface OcrProgress {
  stage: string;
  percent: number;
}

function getSelfHostedTesseractBaseUrl(): string {
  const rawBase = import.meta.env.BASE_URL || '/';
  const normalizedBase = rawBase.startsWith('/') ? rawBase : '/';
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}${normalizedBase.replace(/\/$/, '')}/tesseract`;
}

async function createLocalOcrWorker() {
  const base = getSelfHostedTesseractBaseUrl();
  return createWorker('eng', 1, {
    workerPath: `${base}/worker.min.js`,
    corePath: `${base}/core`,
    langPath: `${base}/lang`,
    gzip: true,
    workerBlobURL: false,
  });
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const KNOWN_SC_TYPES: Array<{ pattern: RegExp; rawType: string; category: ComponentCategory }> = [
  { pattern: /mining\s*laser\s*heads?/i, rawType: 'Mining Laser Heads', category: 'Mining Laser' },
  { pattern: /mining\s*modules?/i, rawType: 'Mining Modules', category: 'Mining Module' },
  { pattern: /scrap[ae]r\s*beams?/i, rawType: 'Scraper Beam', category: 'Salvage' },
  { pattern: /salvage\s*(heads?|modules?|beams?)/i, rawType: 'Salvage', category: 'Salvage' },
  { pattern: /tractor\s*beams?/i, rawType: 'Tractor Beam', category: 'Salvage' },
  { pattern: /shield\s*generat\w*/i, rawType: 'Shield Generator', category: 'Shield Generator' },
  { pattern: /quantum\s*drives?/i, rawType: 'Quantum Drives', category: 'Quantum Drive' },
  { pattern: /jump\s*modules?/i, rawType: 'Jump Module', category: 'Jump Module' },
  { pattern: /power\s*plants?/i, rawType: 'Power Plant', category: 'Power Plant' },
  { pattern: /docking\s*collars?/i, rawType: 'Docking Collar', category: 'Docking Collar' },
  { pattern: /missile\s*racks?/i, rawType: 'Missile Rack', category: 'Missile Rack' },
  { pattern: /missiles?/i, rawType: 'Missiles', category: 'Missile' },
  { pattern: /containers?/i, rawType: 'Container', category: 'Container' },
  { pattern: /coolers?/i, rawType: 'Cooler', category: 'Cooler' },
  {
    pattern: /l[il1]v[ae]r[il1e]{1,2}s|l[il1]v[ae]ry|paints?/i,
    rawType: 'Liveries',
    category: 'Livery',
  },
  { pattern: /radars?/i, rawType: 'Radar', category: 'Radar' },
  { pattern: /turrets?/i, rawType: 'Turret', category: 'Turret' },
  { pattern: /vehicles?/i, rawType: 'Vehicle', category: 'Vehicle' },
  { pattern: /misc\.?/i, rawType: 'Misc.', category: 'Misc' },
  { pattern: /\bguns?\b/i, rawType: 'Gun', category: 'Weapon' },
];

/**
 * Broad warm amber/yellow/orange detector that handles classic bright orange,
 * glare-washed pale yellow (Grim HEX / Lorville), AND shadowed amber.
 */
function isWarmPanelColor(r: number, g: number, b: number): boolean {
  return r > 95 && r - b > 32 && g - b > 14 && r >= g - 12 && b < 155;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image file.'));
    img.src = src;
  });
}

/**
 * Detects the exact Star Citizen Loadout Estimate right info panel & left table,
 * even on dusty, glared, or orange-bezel ASOP terminals (Grim HEX, Pyro, Lorville).
 *
 * Strategy: Locate the solid, smooth, tall right info panel inside the screen interior
 * (ignoring rough/grimy outer terminal bezels), then derive the left table box directly
 * from Star Citizen's fixed Loadout Estimate UI proportions.
 */
export function detectLoadoutBoxesFromRGBA(
  data: Uint8ClampedArray,
  sw: number,
  sh: number,
  origW: number,
  origH: number,
): {
  modalBox: Box;
  tableBox: Box;
  infoBox: Box;
} {
  const scaleX = origW / sw;
  const scaleY = origH / sh;

  // Search interior monitor region (avoiding outer terminal bezels)
  // unless image is already tightly cropped (aspect ratio < 1.35)
  const isTightCrop = origW / Math.max(1, origH) < 1.35;
  const searchMinX = isTightCrop ? 1 : Math.floor(sw * 0.22);
  const searchMaxX = isTightCrop ? sw - 2 : Math.floor(sw * 0.78);
  const searchMinY = isTightCrop ? 1 : Math.floor(sh * 0.08);
  const searchMaxY = isTightCrop ? sh - 2 : Math.floor(sh * 0.94);
  const searchH = Math.max(1, searchMaxY - searchMinY);

  // Compute per-pixel brightness-weighted warmth inside interior monitor region.
  // The solid right info panel is BOTH warm (R > B + 35) AND significantly brighter
  // than the dark component table and dusty monitor glass around it!
  const lumArr = new Float32Array(sw * sh);
  const warmFlag = new Uint8Array(sw * sh);
  const lumHist = new Int32Array(256);
  let warmPixelCount = 0;

  for (let y = searchMinY; y <= searchMaxY; y++) {
    for (let x = searchMinX; x <= searchMaxX; x++) {
      const idx = (y * sw + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      if (!isWarmPanelColor(r, g, b)) continue;

      // Require clear yellow/orange saturation (rejects gray/brown dust)
      const sat = (r - b) / Math.max(1, r);
      if (sat < 0.38) continue;

      const lum = 0.35 * r + 0.55 * g + 0.1 * b;
      lumArr[y * sw + x] = lum;
      warmFlag[y * sw + x] = 1;
      lumHist[Math.min(255, Math.floor(lum))]++;
      warmPixelCount++;
    }
  }

  // Adaptive brightness threshold: find the 85th percentile luminance among warm interior pixels.
  // On dusty terminals (Grim HEX), the monitor glass is lum ~105 while the bright right panel is lum ~195!
  let peakLum = 150;
  if (warmPixelCount > 50) {
    const rank = Math.floor(warmPixelCount * 0.85);
    let acc = 0;
    for (let b = 0; b < 256; b++) {
      acc += lumHist[b];
      if (acc >= rank) {
        peakLum = Math.max(120, b);
        break;
      }
    }
  }
  const adaptiveLumThresh = Math.max(105, peakLum * 0.82);

  // Build bright-warm mask (isolates ONLY the solid right info panel!)
  const brightWarm = new Uint8Array(sw * sh);
  for (let y = searchMinY; y <= searchMaxY; y++) {
    for (let x = searchMinX; x <= searchMaxX; x++) {
      if (warmFlag[y * sw + x] && lumArr[y * sw + x] >= adaptiveLumThresh) {
        brightWarm[y * sw + x] = 1;
      }
    }
  }

  // Per-column bright-warm count within the vertical search band
  const colWarm = new Int32Array(sw);
  for (let x = searchMinX; x <= searchMaxX; x++) {
    let count = 0;
    for (let y = searchMinY; y <= searchMaxY; y++) {
      if (brightWarm[y * sw + x]) count++;
    }
    colWarm[x] = count;
  }

  // Right info panel columns are solid bright-warm for at least 40% of vertical interior
  const minColWarm = Math.max(18, Math.floor(searchH * 0.4));

  const runs: Array<{ start: number; end: number; avgWarm: number }> = [];
  let runStart = -1;
  let runSum = 0;
  for (let x = searchMinX; x <= searchMaxX + 1; x++) {
    const isSolid = x <= searchMaxX && colWarm[x] >= minColWarm;
    if (isSolid) {
      if (runStart === -1) {
        runStart = x;
        runSum = colWarm[x];
      } else {
        runSum += colWarm[x];
      }
    } else if (runStart !== -1) {
      const runEnd = x - 1;
      const runW = runEnd - runStart + 1;
      if (runW >= Math.max(12, Math.floor(sw * 0.06))) {
        runs.push({ start: runStart, end: runEnd, avgWarm: runSum / runW });
      }
      runStart = -1;
      runSum = 0;
    }
  }

  let bestRun: { start: number; end: number; top: number; bottom: number; score: number } | null =
    null;

  for (const run of runs) {
    const runW = run.end - run.start + 1;

    let top = searchMinY;
    let bottom = searchMaxY;
    const rowSolidThresh = Math.max(4, Math.floor(runW * 0.55));

    for (let y = searchMinY; y <= searchMaxY; y++) {
      let c = 0;
      for (let x = run.start; x <= run.end; x++) {
        if (brightWarm[y * sw + x]) c++;
      }
      if (c >= rowSolidThresh) {
        top = y;
        break;
      }
    }
    for (let y = searchMaxY; y >= searchMinY; y--) {
      let c = 0;
      for (let x = run.start; x <= run.end; x++) {
        if (brightWarm[y * sw + x]) c++;
      }
      if (c >= rowSolidThresh) {
        bottom = y;
        break;
      }
    }

    const panelH = Math.max(1, bottom - top);
    const aspect = runW / panelH; // True SC right panel w/h is ~0.36 to 0.52

    const leftProbeStart = Math.max(0, run.start - Math.round(runW * 1.1));
    const leftProbeEnd = Math.max(0, run.start - 4);
    let leftWarmPixels = 0;
    let leftTotalPixels = 0;
    for (let y = top + Math.round(panelH * 0.08); y < bottom - Math.round(panelH * 0.08); y += 2) {
      for (let x = leftProbeStart; x < leftProbeEnd; x += 2) {
        leftTotalPixels++;
        if (brightWarm[y * sw + x]) leftWarmPixels++;
      }
    }
    const leftNonWarmRatio = leftTotalPixels > 0 ? 1 - leftWarmPixels / leftTotalPixels : 0;

    const centerNorm = (run.start + run.end) / (2 * sw);
    const idealCenter = isTightCrop ? 0.76 : 0.55;
    const centerPenalty = Math.abs(centerNorm - idealCenter) * 140;
    const aspectPenalty = Math.abs(aspect - 0.43) * 140;

    const score =
      (run.avgWarm / sh) * 100 +
      leftNonWarmRatio * 75 -
      centerPenalty -
      aspectPenalty;

    if (!bestRun || score > bestRun.score) {
      bestRun = { start: run.start, end: run.end, top, bottom, score };
    }
  }

  if (!bestRun) {
    // Clean fallback for tightly cropped modal screenshots
    const modalBox: Box = { x: 0, y: 0, w: origW, h: origH };
    return {
      modalBox,
      tableBox: {
        x: Math.round(origW * 0.02),
        y: Math.round(origH * 0.08),
        w: Math.round(origW * 0.54),
        h: Math.round(origH * 0.88),
      },
      infoBox: {
        x: Math.round(origW * 0.57),
        y: Math.round(origH * 0.08),
        w: Math.round(origW * 0.41),
        h: Math.round(origH * 0.46),
      },
    };
  }

  // Convert exact right panel coords back to original image pixels
  const infoLeft = Math.round(bestRun.start * scaleX);
  const infoRight = Math.round(bestRun.end * scaleX);
  const infoTop = Math.round(bestRun.top * scaleY);
  const infoBottom = Math.round(bestRun.bottom * scaleY);
  const infoW = Math.max(20, infoRight - infoLeft);
  const infoH = Math.max(20, infoBottom - infoTop);

  // Derive exact left table using Star Citizen's fixed Loadout Estimate UI proportions:
  // In SC, the left dark table is ~1.34x the width of the right orange info column,
  // with a thin ~0.04*infoW gap/border between them.
  const tableW = Math.round(infoW * 1.32);
  const tableLeft = Math.max(0, infoLeft - Math.round(infoW * 1.38));
  const tableBox: Box = {
    x: tableLeft,
    y: infoTop + Math.round(infoH * 0.015),
    w: Math.min(origW - tableLeft, tableW),
    h: Math.min(origH - infoTop, Math.round(infoH * 0.95)),
  };

  // Right info text (ship name, role, total items, replacement fee, cooldown) lives in top 46%
  // (safely above the bottom SUBMIT button and most player shadows!)
  const infoBox: Box = {
    x: infoLeft + Math.round(infoW * 0.03),
    y: infoTop + Math.round(infoH * 0.01),
    w: Math.max(10, Math.round(infoW * 0.93)),
    h: Math.max(10, Math.round(infoH * 0.48)),
  };

  const modalLeft = Math.max(0, tableLeft - Math.round(infoW * 0.08));
  const modalTop = Math.max(0, infoTop - Math.round(infoH * 0.1));
  const modalRight = Math.min(origW, infoRight + Math.round(infoW * 0.05));
  const modalBottom = Math.min(origH, infoBottom + Math.round(infoH * 0.05));

  const modalBox: Box = {
    x: modalLeft,
    y: modalTop,
    w: Math.max(20, modalRight - modalLeft),
    h: Math.max(20, modalBottom - modalTop),
  };

  return { modalBox, tableBox, infoBox };
}

function detectLoadoutBoxes(img: HTMLImageElement): {
  modalBox: Box;
  tableBox: Box;
  infoBox: Box;
} {
  const maxScanW = 640;
  const scale = Math.min(1, maxScanW / img.width);
  const sw = Math.max(1, Math.round(img.width * scale));
  const sh = Math.max(1, Math.round(img.height * scale));

  const scanCanvas = document.createElement('canvas');
  scanCanvas.width = sw;
  scanCanvas.height = sh;
  const ctx = scanCanvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, sw, sh);
  const { data } = ctx.getImageData(0, 0, sw, sh);

  return detectLoadoutBoxesFromRGBA(data, sw, sh, img.width, img.height);
}

/**
 * Fast O(W*H) separable 2D box blur on a Float32 grayscale buffer.
 * Tracks uneven lighting, bright glare, and player shadows smoothly!
 */
function fastBoxBlur(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  const r = Math.max(1, Math.min(radius, Math.floor(Math.min(w, h) / 3)));

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    let sum = 0;
    let count = 0;
    for (let x = 0; x <= r && x < w; x++) {
      sum += src[rowOff + x];
      count++;
    }
    for (let x = 0; x < w; x++) {
      tmp[rowOff + x] = sum / count;
      const addX = x + r + 1;
      const remX = x - r;
      if (addX < w) {
        sum += src[rowOff + addX];
        count++;
      }
      if (remX >= 0) {
        sum -= src[rowOff + remX];
        count--;
      }
    }
  }

  // Vertical pass
  for (let x = 0; x < w; x++) {
    let sum = 0;
    let count = 0;
    for (let y = 0; y <= r && y < h; y++) {
      sum += tmp[y * w + x];
      count++;
    }
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / count;
      const addY = y + r + 1;
      const remY = y - r;
      if (addY < h) {
        sum += tmp[addY * w + x];
        count++;
      }
      if (remY >= 0) {
        sum -= tmp[remY * w + x];
        count--;
      }
    }
  }

  return dst;
}

export function preprocessRegionPixels(
  d: Uint8ClampedArray,
  w: number,
  h: number,
  mode: 'dark-table' | 'orange-info',
): void {
  const len = w * h;
  const gray = new Float32Array(len);

  for (let i = 0; i < len; i++) {
    const p = i * 4;
    gray[i] = 0.35 * d[p] + 0.55 * d[p + 1] + 0.1 * d[p + 2];
  }

  if (mode === 'orange-info') {
    // 2D local background subtraction removes bright glare AND dark player shadows smoothly!
    const bg = fastBoxBlur(gray, w, h, 24);
    const diff = new Float32Array(len);
    const hist = new Int32Array(256);

    for (let i = 0; i < len; i++) {
      const raw = bg[i] - gray[i];
      const v = raw > 0 ? raw : 0;
      diff[i] = v;
      hist[Math.min(255, Math.floor(v))]++;
    }

    const targetRank = Math.floor(len * 0.992);
    let acc = 0;
    let peak = 28;
    for (let b = 0; b < 256; b++) {
      acc += hist[b];
      if (acc >= targetRank) {
        peak = Math.max(16, b);
        break;
      }
    }

    const noiseFloor = Math.max(4, peak * 0.22);
    const span = Math.max(10, peak * 0.56);

    for (let i = 0; i < len; i++) {
      const norm = Math.max(0, Math.min(1, (diff[i] - noiseFloor) / span));
      const out = Math.round(255 * (1 - norm));
      const p = i * 4;
      d[p] = out;
      d[p + 1] = out;
      d[p + 2] = out;
      d[p + 3] = 255;
    }
    return;
  }

  // dark-table: per-row mean background floor (no fixed brightness cap, so dusty/glared rows work too!)
  // cleanly clips background noise to pure white while preserving thin light strokes.
  const diff = new Float32Array(len);
  const globalHist = new Int32Array(256);

  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    let rowSum = 0;
    for (let x = 0; x < w; x++) {
      rowSum += gray[rowOff + x];
    }
    const rowBg = (rowSum / w) * 1.05;

    for (let x = 0; x < w; x++) {
      const raw = gray[rowOff + x] - rowBg;
      const v = raw > 0 ? raw : 0;
      diff[rowOff + x] = v;
      globalHist[Math.min(255, Math.floor(v))]++;
    }
  }

  const targetRank = Math.floor(len * 0.992);
  let acc = 0;
  let peak = 36;
  for (let b = 0; b < 256; b++) {
    acc += globalHist[b];
    if (acc >= targetRank) {
      peak = Math.max(18, b);
      break;
    }
  }

  const gain = 255 / Math.max(18, peak * 0.72);

  for (let i = 0; i < len; i++) {
    const out = Math.max(0, Math.min(255, Math.round(255 - diff[i] * gain)));
    const p = i * 4;
    d[p] = out;
    d[p + 1] = out;
    d[p + 2] = out;
    d[p + 3] = 255;
  }
}

function renderCroppedRegion(
  img: HTMLImageElement,
  box: Box,
  mode: 'preview' | 'dark-table' | 'orange-info',
): HTMLCanvasElement {
  // Ensure consistent high text resolution regardless of whether screenshot is 1080p, 1440p, or 4K
  const targetWidth = mode === 'preview' ? Math.min(box.w, 680) : Math.max(box.w * 2.5, 920);
  const scaleFactor =
    mode === 'preview'
      ? Math.min(1, 680 / Math.max(1, box.w))
      : Math.min(4, Math.max(2, targetWidth / Math.max(1, box.w)));

  const outW = Math.max(1, Math.round(box.w * scaleFactor));
  const outH = Math.max(1, Math.round(box.h * scaleFactor));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, box.x, box.y, box.w, box.h, 0, 0, outW, outH);

  if (mode === 'preview') return canvas;

  const imgData = ctx.getImageData(0, 0, outW, outH);
  preprocessRegionPixels(imgData.data, outW, outH, mode);
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

function fuzzyCorrectComponentName(rawName: string, category: ComponentCategory): string {
  const fixed =
    category === 'Livery' || category === 'Misc'
      ? cleanRawComponentName(rawName)
      : stripObviousTrailingOcrNoise(rawName);
  if (!fixed) return rawName.trim();
  if (fixed === '<= PLACEHOLDER') return fixed;

  const candidates = KNOWN_COMPONENTS_BY_CATEGORY[category];
  if (!candidates || candidates.length === 0) return fixed;

  const lower = fixed.toLowerCase();
  let bestMatch: string | null = null;
  let bestDist = Infinity;

  for (const cand of candidates) {
    const cLower = cand.toLowerCase();
    if (cLower === lower) return cand;
    const dist = levenshtein(lower, cLower);
    const maxAllowed = Math.max(1, Math.floor(cand.length * 0.22));
    if (dist <= maxAllowed && dist < bestDist) {
      bestDist = dist;
      bestMatch = cand;
    }
  }

  return bestMatch || fixed;
}

export function parseInfoPanelText(text: string): {
  shipName: string;
  role: string;
  totalItems?: number;
  replacementFee?: number;
  cooldownTimer?: string;
} {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  let totalItems: number | undefined;
  let replacementFee: number | undefined;
  let cooldownTimer: string | undefined;

  const headerLines: string[] = [];
  let hitStats = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (/total\s*[a-z0-9]{0,3}ems?/i.test(line)) {
      hitStats = true;
      const m = line.match(/(\d+)/);
      if (m) totalItems = parseInt(m[1], 10);
      continue;
    }
    if (/replacem\w*|fee/i.test(line)) {
      hitStats = true;
      // Number may sit on the REPLACEMENT line (with aUEC symbol like "a 70,285" or "n 70,285")
      // OR on the following FEE line
      const m = line.match(/(\d[\d,.\s]*\d|\d+)/);
      if (m) {
        const num = parseInt(m[1].replace(/[^\d]/g, ''), 10);
        if (!Number.isNaN(num) && num > 0) replacementFee = num;
      }
      continue;
    }
    if (/cooldown|timer/i.test(line)) {
      hitStats = true;
      const m = line.match(/(\d{1,2}:\d{2}:\d{2})/);
      if (m) cooldownTimer = m[1];
      continue;
    }

    if (!hitStats) {
      if (!/^submit$/i.test(line) && !/^loadout/i.test(line) && line.length >= 2) {
        headerLines.push(line);
      }
    } else {
      if (!cooldownTimer) {
        const m = line.match(/(\d{1,2}:\d{2}:\d{2})/);
        if (m) cooldownTimer = m[1];
      }
      if (replacementFee == null && /\d{3,}/.test(line.replace(/,/g, ''))) {
        const m = line.match(/(\d[\d,]*)/);
        if (m) {
          const num = parseInt(m[1].replace(/[^\d]/g, ''), 10);
          if (!Number.isNaN(num) && num > 0) replacementFee = num;
        }
      }
    }
  }

  let shipName = '';
  let role = '';

  if (headerLines.length === 1) {
    shipName = headerLines[0];
  } else if (headerLines.length >= 2) {
    role = headerLines[headerLines.length - 1];
    shipName = headerLines.slice(0, -1).join(' ');
  }

  const formatShipName = (raw: string) =>
    raw
      .replace(/[^A-Za-z0-9\s\-']/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .filter(Boolean)
      .map((w) => {
        const up = w.toUpperCase();
        if (
          ['MISC', 'RSI', 'ARGO', 'CIG', 'F7C', 'F7A', 'F8C', 'M50', 'A1', 'A2', 'C1', 'C2', 'M2'].includes(
            up,
          )
        ) {
          return up;
        }
        return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
      })
      .join(' ');

  const formatRole = (raw: string) =>
    raw
      .replace(/[^A-Za-z0-9\s\-/]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(' ');

  return {
    shipName: formatShipName(shipName),
    role: formatRole(role),
    totalItems,
    replacementFee,
    cooldownTimer,
  };
}

export function parseTableText(text: string): LoadoutItem[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 3);

  const items: LoadoutItem[] = [];

  for (const rawLine of lines) {
    if (/^name\b.*\bqty\b/i.test(rawLine) || /^loadout\s*estimate/i.test(rawLine)) {
      continue;
    }

    let matchedType: { rawType: string; category: ComponentCategory; index: number } | null = null;
    for (const def of KNOWN_SC_TYPES) {
      const m = def.pattern.exec(rawLine);
      if (m && m.index > 2) {
        if (!matchedType || m.index > matchedType.index) {
          matchedType = { rawType: def.rawType, category: def.category, index: m.index };
        }
      }
    }

    if (matchedType) {
      const beforeType = rawLine.slice(0, matchedType.index).trim();
      const qtyMatch = beforeType.match(/^(.*?)\s+(\d{1,3}|[lI|])$/);
      let rawName = beforeType;
      let qty = 1;

      if (qtyMatch) {
        rawName = qtyMatch[1].trim();
        const qStr = qtyMatch[2];
        qty = /^[lI|]$/.test(qStr) ? 1 : Math.max(1, parseInt(qStr, 10));
      } else {
        const fallbackQty = beforeType.match(/^(.*?)\s+(\d{1,2})\b/);
        if (fallbackQty) {
          rawName = fallbackQty[1].trim();
          qty = Math.max(1, parseInt(fallbackQty[2], 10));
        }
      }

      const finalName = fuzzyCorrectComponentName(rawName, matchedType.category);
      if (finalName.length >= 2) {
        items.push({
          id: `ocr-${Date.now()}-${items.length}`,
          name: finalName,
          quantity: qty,
          category: matchedType.category,
          rawType: matchedType.rawType,
        });
      }
      continue;
    }

    const generic = rawLine.match(/^(.+?)\s+(\d{1,2})\s+([A-Za-z][A-Za-z\s.]{2,})$/);
    if (generic) {
      const guessedCat = mapRawTypeToCategory(generic[3]) || 'Misc';
      const finalName = fuzzyCorrectComponentName(generic[1], guessedCat);
      if (finalName.length >= 2) {
        items.push({
          id: `ocr-${Date.now()}-${items.length}`,
          name: finalName,
          quantity: Math.max(1, parseInt(generic[2], 10)),
          category: guessedCat,
          rawType: generic[3].trim(),
        });
      }
    }
  }

  return items;
}

export async function parseLoadoutScreenshot(
  imageDataUrl: string,
  onProgress?: (progress: OcrProgress) => void,
): Promise<OcrParseResult> {
  onProgress?.({ stage: 'Detecting Star Citizen loadout panel...', percent: 10 });
  const img = await loadImageElement(imageDataUrl);
  const { modalBox, tableBox, infoBox } = detectLoadoutBoxes(img);

  const previewCanvas = renderCroppedRegion(img, modalBox, 'preview');
  const croppedPreviewUrl = previewCanvas.toDataURL('image/jpeg', 0.82);

  const infoCanvas = renderCroppedRegion(img, infoBox, 'orange-info');
  const tableCanvas = renderCroppedRegion(img, tableBox, 'dark-table');

  onProgress?.({ stage: 'Starting local OCR engine...', percent: 25 });
  const worker = await createLocalOcrWorker();

  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });

    onProgress?.({ stage: 'Reading ship name & replacement fee...', percent: 48 });
    const infoResult = await worker.recognize(infoCanvas);

    onProgress?.({ stage: 'Reading component loadout table...', percent: 75 });
    const tableResult = await worker.recognize(tableCanvas);

    onProgress?.({ stage: 'Cleaning component names...', percent: 92 });
    const headerInfo = parseInfoPanelText(infoResult.data.text);
    const items = parseTableText(tableResult.data.text);

    const avgConfidence = Math.round(
      ((infoResult.data.confidence || 0) + (tableResult.data.confidence || 0)) / 2,
    );

    onProgress?.({ stage: 'Done!', percent: 100 });

    return {
      shipName: headerInfo.shipName || 'Unknown Ship',
      role: headerInfo.role || 'Spaceship',
      totalItems: headerInfo.totalItems,
      replacementFee: headerInfo.replacementFee,
      cooldownTimer: headerInfo.cooldownTimer,
      items,
      croppedPreviewUrl,
      rawHeaderText: infoResult.data.text,
      rawTableText: tableResult.data.text,
      confidence: avgConfidence,
    };
  } finally {
    await worker.terminate();
  }
}

/**
 * Post-OCR refinement: once the ship is matched on Star Citizen Wiki,
 * clean up minor OCR character typos (e.g. "RS-Barner" -> "RS-Barrier",
 * "Trawier Scraper" -> "Trawler Scraper") against the ship's known stock items.
 */
export function refineOcrItemsWithStock(
  items: LoadoutItem[],
  stockNamesByCategory: Array<{ name: string; category: ComponentCategory }>,
): LoadoutItem[] {
  if (stockNamesByCategory.length === 0) return items;

  return items.map((item) => {
    const candidates = stockNamesByCategory.filter((s) => s.category === item.category);
    if (candidates.length === 0) return item;

    const lower = item.name.toLowerCase();
    let best: string | null = null;
    let bestDist = Infinity;

    for (const c of candidates) {
      // Compare against full stock name AND shortened version (SC Loadout UI omits trailing words like "Module", "Repeater")
      const shortName = c.name.replace(/\s+(Module|Repeater|Gatling|Mount)$/i, '').trim();
      for (const variant of [c.name, shortName]) {
        const vLower = variant.toLowerCase();
        if (vLower === lower) return item;
        const dist = levenshtein(lower, vLower);
        const maxAllowed = Math.max(1, Math.floor(Math.min(lower.length, vLower.length) * 0.28));
        if (dist <= maxAllowed && dist < bestDist) {
          bestDist = dist;
          best = variant;
        }
      }
    }

    return best ? { ...item, name: best } : item;
  });
}

const GEMINI_KEY_STORAGE = 'hangar_ledger_gemini_api_key';

export function isGeminiApiKeyPersisted(): boolean {
  try {
    return Boolean(localStorage.getItem(GEMINI_KEY_STORAGE));
  } catch {
    return false;
  }
}

export function loadGeminiApiKey(): string {
  try {
    return sessionStorage.getItem(GEMINI_KEY_STORAGE) || localStorage.getItem(GEMINI_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

export function saveGeminiApiKey(key: string, rememberAcrossSessions = false): void {
  cachedWorkingGeminiModel = null;
  try {
    const trimmed = key.trim();
    if (!trimmed) {
      sessionStorage.removeItem(GEMINI_KEY_STORAGE);
      localStorage.removeItem(GEMINI_KEY_STORAGE);
      return;
    }
    sessionStorage.setItem(GEMINI_KEY_STORAGE, trimmed);
    if (rememberAcrossSessions) {
      localStorage.setItem(GEMINI_KEY_STORAGE, trimmed);
    } else {
      localStorage.removeItem(GEMINI_KEY_STORAGE);
    }
  } catch {
    // ignore
  }
}

const PREFERRED_GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-flash-latest',
  'gemini-3.8-flash',
  'gemini-3-flash-preview',
  'gemini-flash-lite-latest',
] as const;

let cachedWorkingGeminiModel: string | null = null;

function extractGeminiErrorMessage(errText: string): string {
  try {
    const parsed = JSON.parse(errText);
    const msg = parsed?.error?.message;
    if (typeof msg === 'string' && msg.trim()) return msg.trim();
  } catch {
    // ignore non-JSON body
  }
  return errText.trim().slice(0, 180);
}

function isGeminiApiKeyError(status: number, errText: string): boolean {
  if (status === 401 || status === 403) return true;
  if (status === 400) {
    return /API_KEY_INVALID|API key not valid|API key expired/i.test(errText);
  }
  return false;
}

function shouldFallbackGeminiModel(status: number, errText: string): boolean {
  if (status === 404) return true;
  if (status === 429 && /limit:\s*0\b|free_tier/i.test(errText)) return true;
  return false;
}

async function discoverGeminiFlashModels(trimmedKey: string): Promise<string[]> {
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: { 'x-goog-api-key': trimmedKey },
    });
    if (!res.ok) return [];
    const data = await res.json();
    const models: Array<{ name?: string; supportedGenerationMethods?: string[] }> = Array.isArray(
      data?.models,
    )
      ? data.models
      : [];
    const candidates = models
      .filter(
        (m) =>
          typeof m.name === 'string' &&
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent'),
      )
      .map((m) => m.name!.replace(/^models\//, ''))
      .filter(
        (id) =>
          /^gemini-/i.test(id) &&
          /flash/i.test(id) &&
          !/(embedding|tts|audio|live|image|robotics|computer-use|transcribe)/i.test(id),
      );
    return candidates.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  } catch {
    return [];
  }
}

async function callGeminiVisionJson<T = Record<string, unknown>>(
  apiKey: string,
  prompt: string,
  mimeType: string,
  base64Data: string,
): Promise<{ parsed: T; rawText: string }> {
  const trimmedKey = apiKey.trim();
  const payload = JSON.stringify({
    contents: [
      {
        parts: [
          { text: prompt },
          { inline_data: { mime_type: mimeType, data: base64Data } },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
    },
  });

  const tried = new Set<string>();
  const queue: string[] = [];
  if (cachedWorkingGeminiModel) queue.push(cachedWorkingGeminiModel);
  for (const model of PREFERRED_GEMINI_MODELS) {
    if (!queue.includes(model)) queue.push(model);
  }

  let discovered = false;
  let lastError: Error | null = null;

  while (queue.length > 0) {
    const model = queue.shift()!;
    if (tried.has(model)) continue;
    tried.add(model);

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': trimmedKey,
      },
      body: payload,
    });

    if (res.ok) {
      cachedWorkingGeminiModel = model;
      const json = await res.json();
      const rawText: string = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      if (!rawText) {
        throw new Error('Gemini Vision returned an empty response.');
      }
      const cleaned = rawText
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '');
      return { parsed: JSON.parse(cleaned) as T, rawText };
    }

    const errText = await res.text().catch(() => '');
    if (isGeminiApiKeyError(res.status, errText)) {
      throw new Error('Gemini API key was rejected — double-check your key in Google AI Studio.');
    }

    const detail = extractGeminiErrorMessage(errText);
    lastError = new Error(`Gemini Vision request failed (${res.status}): ${detail}`);

    if (shouldFallbackGeminiModel(res.status, errText)) {
      if (cachedWorkingGeminiModel === model) cachedWorkingGeminiModel = null;
      if (queue.length === 0 && !discovered) {
        discovered = true;
        const extraModels = await discoverGeminiFlashModels(trimmedKey);
        for (const extra of extraModels) {
          if (!tried.has(extra)) queue.push(extra);
        }
      }
      continue;
    }

    throw lastError;
  }

  throw lastError || new Error('No compatible Gemini Vision model is available for this API key.');
}

/**
 * Optional high-accuracy AI Vision OCR using the user's own Gemini API key (free tier supported).
 * Handles heavily glared, dusty, shadowed, or angled Star Citizen terminals with near-100% accuracy.
 */
export async function parseLoadoutWithGeminiVision(
  imageDataUrl: string,
  apiKey: string,
  onProgress?: (progress: OcrProgress) => void,
): Promise<OcrParseResult> {
  onProgress?.({ stage: 'Preparing screenshot for AI Vision...', percent: 20 });
  const img = await loadImageElement(imageDataUrl);
  const { modalBox } = detectLoadoutBoxes(img);
  const previewCanvas = renderCroppedRegion(img, modalBox, 'preview');
  const croppedPreviewUrl = previewCanvas.toDataURL('image/jpeg', 0.85);

  // Extract raw base64 and mime type from the full original screenshot
  const match = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) {
    throw new Error('Could not encode screenshot for AI Vision.');
  }
  const mimeType = match[1];
  const base64Data = match[2];

  onProgress?.({ stage: 'Reading Loadout Estimate with Gemini Vision...', percent: 55 });

  const prompt = `Extract the Star Citizen "LOADOUT ESTIMATE" terminal modal from this screenshot as strict JSON.
Return ONLY a JSON object with this exact shape:
{
  "shipName": "Title Case ship name, e.g. Aegis Reclaimer or MISC Prospector",
  "role": "Title Case ship role subtitle, e.g. Heavy Salvage or Light Mining",
  "totalItems": 43,
  "replacementFee": 70285,
  "cooldownTimer": "00:00:00",
  "items": [
    { "name": "exact item name from NAME column", "quantity": 1, "rawType": "exact type from TYPE column" }
  ]
}
Include EVERY single row in the NAME / QTY / TYPE table (including Liveries, Scraper Beam, Mining Modules, Guns, Turrets, Shield Generator, Quantum Drives, Jump Module, Cooler, Power Plant, Radar, Misc.). Do not include HUD elements outside the modal.`;

  const { parsed, rawText } = await callGeminiVisionJson<{
    shipName?: string;
    role?: string;
    totalItems?: number;
    replacementFee?: number;
    cooldownTimer?: string;
    items?: Array<{ name?: string; quantity?: number; rawType?: string }>;
  }>(apiKey, prompt, mimeType, base64Data);

  onProgress?.({ stage: 'Parsing structured loadout...', percent: 88 });
  const rawItems: Array<{ name?: string; quantity?: number; rawType?: string }> = Array.isArray(
    parsed.items,
  )
    ? parsed.items
    : [];

  const items: LoadoutItem[] = rawItems
    .filter((it) => it && typeof it.name === 'string' && it.name.trim().length > 0)
    .map((it, idx) => {
      const rawType = (it.rawType || 'Misc.').trim();
      let category: ComponentCategory = mapRawTypeToCategory(rawType) || 'Misc';
      for (const def of KNOWN_SC_TYPES) {
        if (def.pattern.test(rawType)) {
          category = def.category;
          break;
        }
      }
      return {
        id: `ai-${Date.now()}-${idx}`,
        name: it.name!.trim(),
        quantity: Math.max(1, Number(it.quantity) || 1),
        category,
        rawType,
      };
    });

  onProgress?.({ stage: 'Done!', percent: 100 });

  return {
    shipName: (parsed.shipName || 'Unknown Ship').trim(),
    role: (parsed.role || 'Spaceship').trim(),
    totalItems: typeof parsed.totalItems === 'number' ? parsed.totalItems : undefined,
    replacementFee: typeof parsed.replacementFee === 'number' ? parsed.replacementFee : undefined,
    cooldownTimer: typeof parsed.cooldownTimer === 'string' ? parsed.cooldownTimer : undefined,
    items,
    croppedPreviewUrl,
    rawHeaderText: rawText,
    rawTableText: rawText,
    confidence: 99,
  };
}

// ============================================================================
// ASOP FLEET MANAGER SCREENSHOT PARSER (Multi-ship list import)
// ============================================================================

function isAsopTablePixel(r: number, g: number, b: number): boolean {
  // Warm amber/orange terminals (Lorville, Area18, Grim HEX, Pyro)
  const isWarm = r > 105 && r - b > 40 && g - b > 16 && b < 145;
  // Cool cyan/blue terminals (New Babbage, Orison, Space Stations)
  const isCool = b > 105 && g > 95 && b - r > 32 && g - r > 18 && r < 155;
  return isWarm || isCool;
}

/**
 * Detects the main bright table body of a Star Citizen ASOP "FLEET MANAGER" terminal.
 * Works on 21:9 ultrawide, 16:9 standard, and tightly cropped captures, in both amber and blue themes.
 */
export function detectAsopTableBoxFromRGBA(
  data: Uint8ClampedArray,
  sw: number,
  sh: number,
  origW: number,
  origH: number,
): Box {
  const scaleX = origW / sw;
  const scaleY = origH / sh;

  const isTightCrop = origW / Math.max(1, origH) < 1.5;
  const minY = isTightCrop ? 0 : Math.floor(sh * 0.1);
  const maxY = isTightCrop ? sh - 1 : Math.floor(sh * 0.94);
  const minX = isTightCrop ? 0 : Math.floor(sw * 0.04);
  const maxX = isTightCrop ? sw - 1 : Math.floor(sw * 0.96);

  const mask = new Uint8Array(sw * sh);
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const p = (y * sw + x) * 4;
      if (isAsopTablePixel(data[p], data[p + 1], data[p + 2])) {
        mask[y * sw + x] = 1;
      }
    }
  }

  // Find tallest vertical run of rows that span at least 26% of image width
  const minRowWidth = Math.max(24, Math.floor(sw * 0.26));
  const rowCounts = new Int32Array(sh);
  for (let y = minY; y <= maxY; y++) {
    let c = 0;
    for (let x = minX; x <= maxX; x++) {
      if (mask[y * sw + x]) c++;
    }
    rowCounts[y] = c;
  }

  let bestTop = -1;
  let bestBot = -1;
  let runStart = -1;
  for (let y = minY; y <= maxY + 1; y++) {
    if (y <= maxY && rowCounts[y] >= minRowWidth) {
      if (runStart === -1) runStart = y;
    } else if (runStart !== -1) {
      const end = y - 1;
      if (end - runStart > bestBot - bestTop) {
        bestTop = runStart;
        bestBot = end;
      }
      runStart = -1;
    }
  }

  if (bestTop < 0 || bestBot - bestTop < Math.max(16, Math.floor(sh * 0.18))) {
    return {
      x: Math.round(origW * 0.15),
      y: Math.round(origH * 0.24),
      w: Math.round(origW * 0.7),
      h: Math.round(origH * 0.62),
    };
  }

  // Find widest horizontal run within [bestTop, bestBot]
  const bandH = bestBot - bestTop + 1;
  const minColH = Math.max(8, Math.floor(bandH * 0.5));
  const colCounts = new Int32Array(sw);
  for (let x = minX; x <= maxX; x++) {
    let c = 0;
    for (let y = bestTop; y <= bestBot; y++) {
      if (mask[y * sw + x]) c++;
    }
    colCounts[x] = c;
  }

  let bestLeft = -1;
  let bestRight = -1;
  runStart = -1;
  for (let x = minX; x <= maxX + 1; x++) {
    if (x <= maxX && colCounts[x] >= minColH) {
      if (runStart === -1) runStart = x;
    } else if (runStart !== -1) {
      const end = x - 1;
      if (end - runStart > bestRight - bestLeft) {
        bestLeft = runStart;
        bestRight = end;
      }
      runStart = -1;
    }
  }

  if (bestLeft < 0 || bestRight - bestLeft < Math.max(24, Math.floor(sw * 0.25))) {
    return {
      x: Math.round(origW * 0.15),
      y: Math.round(bestTop * scaleY),
      w: Math.round(origW * 0.7),
      h: Math.round(bandH * scaleY),
    };
  }

  return {
    x: Math.round(bestLeft * scaleX),
    y: Math.round(bestTop * scaleY),
    w: Math.round((bestRight - bestLeft + 1) * scaleX),
    h: Math.round(bandH * scaleY),
  };
}

/**
 * Finds the Y offsets (relative to tableBox.y, in original image pixels) of the 5 row boundaries
 * inside an ASOP Fleet Manager table by locating the horizontal dark separator lines.
 */
export function detectAsopRowDividers(
  data: Uint8ClampedArray,
  sw: number,
  sh: number,
  origW: number,
  origH: number,
  tableBox: Box,
): number[] {
  const scaleX = sw / origW;
  const scaleY = sh / origH;
  const tx = Math.max(0, Math.round(tableBox.x * scaleX));
  const ty = Math.max(0, Math.round(tableBox.y * scaleY));
  const tw = Math.min(sw - tx, Math.max(10, Math.round(tableBox.w * scaleX)));
  const th = Math.min(sh - ty, Math.max(10, Math.round(tableBox.h * scaleY)));

  const x0 = tx + Math.round(tw * 0.16);
  const x1 = tx + Math.round(tw * 0.78);
  const spanW = Math.max(1, x1 - x0);
  const rowLum = new Float32Array(th);

  for (let dy = 0; dy < th; dy++) {
    const y = ty + dy;
    let sum = 0;
    for (let x = x0; x < x1; x++) {
      const p = (y * sw + x) * 4;
      sum += 0.35 * data[p] + 0.55 * data[p + 1] + 0.1 * data[p + 2];
    }
    rowLum[dy] = sum / spanW;
  }

  const expectedRowH = th / 5;
  const dividers: number[] = [0];
  for (let k = 1; k < 5; k++) {
    const approx = Math.round(k * expectedRowH);
    const searchR = Math.max(2, Math.round(expectedRowH * 0.16));
    let minDy = approx;
    let minVal = Infinity;
    for (let dy = Math.max(2, approx - searchR); dy <= Math.min(th - 3, approx + searchR); dy++) {
      if (rowLum[dy] < minVal) {
        minVal = rowLum[dy];
        minDy = dy;
      }
    }
    dividers.push(Math.round(minDy / scaleY));
  }
  dividers.push(tableBox.h);
  return dividers;
}

function renderAsopCellCanvas(img: HTMLImageElement, box: Box): HTMLCanvasElement {
  const targetWidth = Math.max(box.w * 3, 520);
  const scaleFactor = Math.min(4.5, Math.max(2, targetWidth / Math.max(1, box.w)));
  const innerW = Math.max(1, Math.round(box.w * scaleFactor));
  const innerH = Math.max(1, Math.round(box.h * scaleFactor));

  const rawCanvas = document.createElement('canvas');
  rawCanvas.width = innerW;
  rawCanvas.height = innerH;
  const rawCtx = rawCanvas.getContext('2d')!;
  rawCtx.imageSmoothingEnabled = true;
  rawCtx.imageSmoothingQuality = 'high';
  rawCtx.drawImage(img, box.x, box.y, box.w, box.h, 0, 0, innerW, innerH);

  const imgData = rawCtx.getImageData(0, 0, innerW, innerH);
  preprocessRegionPixels(imgData.data, innerW, innerH, 'orange-info');
  rawCtx.putImageData(imgData, 0, 0);

  // Add clean white padding around the cell so Tesseract doesn't clip edge characters
  const pad = 16;
  const padded = document.createElement('canvas');
  padded.width = innerW + pad * 2;
  padded.height = innerH + pad * 2;
  const pCtx = padded.getContext('2d')!;
  pCtx.fillStyle = '#ffffff';
  pCtx.fillRect(0, 0, padded.width, padded.height);
  pCtx.drawImage(rawCanvas, pad, pad);
  return padded;
}

export function cleanAsopOcrName(raw: string): string {
  let s = raw
    .replace(/[\r\n]+/g, ' ')
    .replace(/([A-Za-z])!/g, '$1I')
    .replace(/!([A-Za-z])/g, 'I$1')
    .replace(/[|_—–~`•·><{}[\]]+/g, ' ')
    .replace(/^[^A-Za-z0-9]+/, '')
    .replace(/[^A-Za-z0-9]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip isolated trailing 1-char OCR artifacts like "RSI Skylark I" or "RSI Ursa Nedivac J"
  s = s.replace(/\s+[|!\\/:;,.\-_]+$/g, '').trim();
  // Common Roman numeral OCR fixes
  s = s
    .replace(/\bMk\s*(11|ll|lI|Il)\b/gi, 'Mk II')
    .replace(/\bMk\s*(1|l)\b/gi, 'Mk I')
    .replace(/\bMk\s*IV\b/gi, 'Mk IV')
    .replace(/\bMk\s*V\b/gi, 'Mk V');

  return s.replace(/\s+/g, ' ').trim();
}

export function cleanAsopOcrFocus(raw: string): string {
  return raw
    .replace(/[\r\n]+/g, ' ')
    .replace(/[|_—–~`•·><{}[\]]+/g, ' ')
    .replace(/\s+7\s+/g, ' / ')
    .replace(/\s+/g, ' ')
    .trim();
}

function similarityScore(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  return Math.max(0, 1 - levenshtein(a, b) / maxLen);
}

const SPECIAL_VARIANT_KEYWORDS = [
  'wikelo',
  'pirate',
  'executive',
  'fortuna',
  'best in show',
  'bis',
  'emerald',
  'carbon',
  'talon',
  'heartseeker',
  'wildfire',
  'renegade',
  'valiant',
  'comet',
  'master',
  'collector',
  'special',
];

/**
 * Matches a single cleaned ASOP row (ship name + focus/role) against the Star Citizen Wiki
 * vehicle catalog so OCR typos from glare/smudge (e.g. "PSI aataxy" + "Modular" -> "RSI Galaxy",
 * "RSI Conate'lation Mk V Centaurus" -> "RSI Constellation Mk V Centaurus") snap cleanly to canonical names.
 */
export function matchAsopShipToCatalog(
  rawName: string,
  rawFocus: string,
  catalog: WikiVehicleSummary[],
): {
  matched: boolean;
  name: string;
  role: string;
  manufacturer: string;
  shipUuid?: string;
  matchedScore: number;
  nameScore: number;
} {
  const cleanedName = cleanAsopOcrName(rawName);
  const cleanedFocus = cleanAsopOcrFocus(rawFocus);

  if (!cleanedName) {
    return {
      matched: false,
      name: '',
      role: cleanedFocus || 'Spaceship',
      manufacturer: 'Unknown Manufacturer',
      matchedScore: 0,
      nameScore: 0,
    };
  }

  // Remove a dangling single-letter trailing OCR artifact when scoring (e.g. "RSI Ursa Nedivac J")
  const normFull = normalizeShipMatchKey(cleanedName);
  const normTrimmed = normFull.replace(/\s+[a-z0-9]$/, '').trim();
  const strippedFull = normalizeShipMatchKey(stripManufacturerPrefix(cleanedName));
  const strippedTrimmed = strippedFull.replace(/\s+[a-z0-9]$/, '').trim();
  const focusNorm = normalizeShipMatchKey(cleanedFocus);

  // Reject pure noise with fewer than 3 letters
  if (normFull.replace(/[^a-z]/g, '').length < 3) {
    return {
      matched: false,
      name: '',
      role: cleanedFocus || 'Spaceship',
      manufacturer: 'Unknown Manufacturer',
      matchedScore: 0,
      nameScore: 0,
    };
  }

  let best: WikiVehicleSummary | null = null;
  let bestScore = 0;
  let bestNameScore = 0;
  let bestFocusSim = 0;

  for (const v of catalog) {
    const vFull = normalizeShipMatchKey(v.displayName);
    const vShort = normalizeShipMatchKey(v.name);
    const vFocus = normalizeShipMatchKey(v.role);

    const simFull = Math.max(
      similarityScore(normFull, vFull),
      normTrimmed.length >= 4 ? similarityScore(normTrimmed, vFull) : 0,
    );
    const simShort = Math.max(
      strippedFull.length >= 3 ? similarityScore(strippedFull, vShort) : 0,
      strippedTrimmed.length >= 3 ? similarityScore(strippedTrimmed, vShort) : 0,
    );

    // Token-level overlap (catches multi-word ships like Constellation Mk V Centaurus)
    // Require reasonable bidirectional coverage so garbage with 1 lucky 2-letter token doesn't score high
    const ocrTokens = normFull.split(' ').filter((t) => t.length >= 2);
    const candTokens = vFull.split(' ').filter((t) => t.length >= 2);
    let candCov = 0;
    for (const ct of candTokens) {
      let bestTok = 0;
      for (const ot of ocrTokens) {
        const ts = similarityScore(ot, ct);
        if (ts > bestTok) bestTok = ts;
      }
      candCov += bestTok;
    }
    const candAvg = candTokens.length > 0 ? candCov / candTokens.length : 0;

    let ocrCov = 0;
    for (const ot of ocrTokens) {
      let bestTok = 0;
      for (const ct of candTokens) {
        const ts = similarityScore(ot, ct);
        if (ts > bestTok) bestTok = ts;
      }
      ocrCov += bestTok;
    }
    const ocrAvg = ocrTokens.length > 0 ? ocrCov / ocrTokens.length : 0;
    const tokenScore = (candAvg + ocrAvg) / 2;

    const baseNameScore = Math.max(simFull, simShort * 0.96, tokenScore * 0.94);

    // Focus/role agreement bonus
    const focusSim =
      focusNorm.length >= 3 && vFocus.length >= 3 ? similarityScore(focusNorm, vFocus) : 0;
    const focusBonus = focusSim >= 0.7 ? 0.14 : focusSim >= 0.5 ? 0.07 : 0;

    // Penalize special edition variants (Wikelo, Executive, Collector, etc.) if OCR didn't contain that word
    let variantPenalty = 0;
    for (const kw of SPECIAL_VARIANT_KEYWORDS) {
      if (vFull.includes(kw) && !normFull.includes(kw)) {
        variantPenalty += 0.18;
      }
    }

    // Penalize large length mismatches (avoid matching short noise to long ship names or base vs variant)
    const lenRatio =
      Math.min(normFull.length, vFull.length) / Math.max(1, Math.max(normFull.length, vFull.length));
    const lenPenalty = lenRatio < 0.65 ? (0.65 - lenRatio) * 0.45 : 0;

    const score = baseNameScore + focusBonus - variantPenalty - lenPenalty;

    if (score > bestScore) {
      bestScore = score;
      bestNameScore = baseNameScore;
      bestFocusSim = focusSim;
      best = v;
    }
  }

  // Require a genuine ship match:
  // Either strong name similarity on its own (>= 0.68), OR solid name similarity (>= 0.55) corroborated by Focus/Role match (>= 0.65)
  const isStrongMatch =
    best !== null &&
    bestScore >= 0.66 &&
    (bestNameScore >= 0.66 || (bestNameScore >= 0.55 && bestFocusSim >= 0.65));

  if (isStrongMatch && best) {
    return {
      matched: true,
      name: best.displayName,
      role: best.role || cleanedFocus || 'Spaceship',
      manufacturer: best.manufacturer || inferManufacturerFromName(best.displayName),
      shipUuid: best.uuid,
      matchedScore: bestScore,
      nameScore: bestNameScore,
    };
  }

  return {
    matched: false,
    name: '',
    role: cleanedFocus || 'Spaceship',
    manufacturer: 'Unknown Manufacturer',
    matchedScore: bestScore,
    nameScore: bestNameScore,
  };
}

/**
 * Local Tesseract.js OCR parser for Star Citizen ASOP "FLEET MANAGER" screenshots.
 * Extracts one unique ship per table row and matches against the Star Citizen Wiki vehicle catalog.
 */
export async function parseAsopScreenshot(
  imageDataUrl: string,
  vehicleCatalog: WikiVehicleSummary[],
  onProgress?: (progress: OcrProgress) => void,
): Promise<AsopParseResult> {
  onProgress?.({ stage: 'Detecting ASOP Fleet Manager table...', percent: 10 });
  const img = await loadImageElement(imageDataUrl);

  const maxScanW = 640;
  const scale = Math.min(1, maxScanW / img.width);
  const sw = Math.max(1, Math.round(img.width * scale));
  const sh = Math.max(1, Math.round(img.height * scale));

  const scanCanvas = document.createElement('canvas');
  scanCanvas.width = sw;
  scanCanvas.height = sh;
  const sCtx = scanCanvas.getContext('2d')!;
  sCtx.drawImage(img, 0, 0, sw, sh);
  const { data } = sCtx.getImageData(0, 0, sw, sh);

  const tableBox = detectAsopTableBoxFromRGBA(data, sw, sh, img.width, img.height);
  const dividers = detectAsopRowDividers(data, sw, sh, img.width, img.height, tableBox);

  // Preview includes slightly above the table so the "FLEET MANAGER" title bar is visible
  const previewBox: Box = {
    x: Math.max(0, tableBox.x - Math.round(tableBox.w * 0.03)),
    y: Math.max(0, tableBox.y - Math.round(tableBox.h * 0.22)),
    w: Math.min(img.width, Math.round(tableBox.w * 1.06)),
    h: Math.min(img.height, Math.round(tableBox.h * 1.28)),
  };
  const previewCanvas = renderCroppedRegion(img, previewBox, 'preview');
  const croppedPreviewUrl = previewCanvas.toDataURL('image/jpeg', 0.82);

  onProgress?.({ stage: 'Starting local OCR engine...', percent: 22 });
  const worker = await createLocalOcrWorker();

  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });

    const detected: AsopDetectedShip[] = [];
    const rawLines: string[] = [];
    let confSum = 0;
    let confCount = 0;
    let skippedUnmatchedCount = 0;

    const rowCount = dividers.length - 1;
    for (let r = 0; r < rowCount; r++) {
      const pct = Math.round(28 + ((r + 1) / Math.max(1, rowCount)) * 66);
      onProgress?.({ stage: `Reading ship row ${r + 1} of ${rowCount}...`, percent: pct });

      const rawTop = dividers[r];
      const rawBot = dividers[r + 1];
      const fullRowH = rawBot - rawTop;
      if (fullRowH < 12) continue;

      // Trim ~12% top/bottom so dark horizontal row separator lines never pollute OCR
      const insetY = Math.max(3, Math.round(fullRowH * 0.12));
      const ry = tableBox.y + rawTop + insetY;
      const rh = Math.max(10, fullRowH - insetY * 2);

      const nameBox: Box = {
        x: tableBox.x + Math.round(tableBox.w * 0.008),
        y: ry,
        w: Math.round(tableBox.w * 0.215),
        h: rh,
      };
      const focusBox: Box = {
        x: tableBox.x + Math.round(tableBox.w * 0.52),
        y: ry,
        w: Math.round(tableBox.w * 0.18),
        h: rh,
      };

      const nameCanvas = renderAsopCellCanvas(img, nameBox);
      const focusCanvas = renderAsopCellCanvas(img, focusBox);

      const [nameRes, focusRes] = [
        await worker.recognize(nameCanvas),
        await worker.recognize(focusCanvas),
      ];

      const rawName = (nameRes.data.text || '').replace(/\s+/g, ' ').trim();
      const rawFocus = (focusRes.data.text || '').replace(/\s+/g, ' ').trim();
      rawLines.push(`Row ${r + 1}: ${rawName} | ${rawFocus}`);

      // Skip blank/empty rows (e.g. player has fewer than 5 ships on this page)
      const alnumOnly = rawName.replace(/[^A-Za-z0-9]/g, '');
      if (alnumOnly.length < 3) continue;

      const conf = Math.round(nameRes.data.confidence || 0);

      if (vehicleCatalog.length > 0) {
        // Strict Wiki catalog match: skip lines that do not match any real Star Citizen ship
        const matched = matchAsopShipToCatalog(rawName, rawFocus, vehicleCatalog);
        if (!matched.matched || !matched.name) {
          skippedUnmatchedCount++;
          continue;
        }

        // Deduplicate within the same screenshot
        if (detected.some((s) => shipsMatchSameModel(s.name, matched.name))) continue;

        confSum += conf;
        confCount++;

        detected.push({
          id: `asop-${Date.now()}-${r}-${Math.random().toString(36).slice(2, 6)}`,
          name: matched.name,
          rawOcrName: rawName,
          role: matched.role,
          manufacturer: matched.manufacturer,
          shipUuid: matched.shipUuid,
          confidence: Math.max(conf, Math.round(Math.min(99, matched.matchedScore * 100))),
        });
      } else {
        // Offline fallback (no Wiki catalog): require clean OCR text with a recognized manufacturer prefix
        const cleaned = cleanAsopOcrName(rawName);
        const inferredMfr = inferManufacturerFromName(cleaned);
        if (
          !cleaned ||
          cleaned.length < 4 ||
          conf < 45 ||
          inferredMfr === 'Unknown Manufacturer'
        ) {
          skippedUnmatchedCount++;
          continue;
        }
        if (detected.some((s) => shipsMatchSameModel(s.name, cleaned))) continue;

        confSum += conf;
        confCount++;
        detected.push({
          id: `asop-${Date.now()}-${r}-${Math.random().toString(36).slice(2, 6)}`,
          name: cleaned,
          rawOcrName: rawName,
          role: cleanAsopOcrFocus(rawFocus) || 'Spaceship',
          manufacturer: inferredMfr,
          confidence: conf,
        });
      }
    }

    onProgress?.({ stage: 'Done!', percent: 100 });
    return {
      ships: detected,
      croppedPreviewUrl,
      rawText: rawLines.join('\n'),
      confidence: confCount > 0 ? Math.round(confSum / confCount) : 0,
      skippedUnmatchedCount,
    };
  } finally {
    await worker.terminate();
  }
}

/**
 * Gemini Vision AI parser for Star Citizen ASOP "FLEET MANAGER" screenshots.
 * Extracts every unique ship row cleanly even with heavy screen smudge, glare, or ultrawide framing.
 */
export async function parseAsopWithGeminiVision(
  imageDataUrl: string,
  apiKey: string,
  vehicleCatalog: WikiVehicleSummary[],
  onProgress?: (progress: OcrProgress) => void,
): Promise<AsopParseResult> {
  onProgress?.({ stage: 'Preparing ASOP screenshot for AI Vision...', percent: 20 });
  const img = await loadImageElement(imageDataUrl);
  const maxScanW = 640;
  const scale = Math.min(1, maxScanW / img.width);
  const sw = Math.max(1, Math.round(img.width * scale));
  const sh = Math.max(1, Math.round(img.height * scale));
  const scanCanvas = document.createElement('canvas');
  scanCanvas.width = sw;
  scanCanvas.height = sh;
  const sCtx = scanCanvas.getContext('2d')!;
  sCtx.drawImage(img, 0, 0, sw, sh);
  const { data } = sCtx.getImageData(0, 0, sw, sh);
  const tableBox = detectAsopTableBoxFromRGBA(data, sw, sh, img.width, img.height);
  const previewBox: Box = {
    x: Math.max(0, tableBox.x - Math.round(tableBox.w * 0.03)),
    y: Math.max(0, tableBox.y - Math.round(tableBox.h * 0.22)),
    w: Math.min(img.width, Math.round(tableBox.w * 1.06)),
    h: Math.min(img.height, Math.round(tableBox.h * 1.28)),
  };
  const previewCanvas = renderCroppedRegion(img, previewBox, 'preview');
  const croppedPreviewUrl = previewCanvas.toDataURL('image/jpeg', 0.85);

  const match = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) {
    throw new Error('Could not encode screenshot for AI Vision.');
  }
  const mimeType = match[1];
  const base64Data = match[2];

  onProgress?.({ stage: 'Reading ASOP Fleet Manager with Gemini Vision...', percent: 55 });

  const prompt = `Extract every vehicle/ship row visible in this Star Citizen "FLEET MANAGER" (ASOP terminal) screenshot as strict JSON.
Return ONLY a JSON object with this exact shape:
{
  "ships": [
    { "name": "exact full vehicle name from VEHICLE column (join wrapped lines with a space, e.g. RSI Constellation Mk V Centaurus)", "role": "value from FOCUS column, e.g. Medium Freight / Gun Ship" }
  ]
}
Include every visible vehicle row in top-to-bottom order. Do not include column headers, buttons, or HUD overlays.`;

  const { parsed, rawText } = await callGeminiVisionJson<{
    ships?: Array<{ name?: string; role?: string }>;
  }>(apiKey, prompt, mimeType, base64Data);

  onProgress?.({ stage: 'Matching detected ships to Wiki catalog...', percent: 88 });
  const rawShips: Array<{ name?: string; role?: string }> = Array.isArray(parsed.ships)
    ? parsed.ships
    : [];

  const ships: AsopDetectedShip[] = [];
  let skippedUnmatchedCount = 0;
  for (let i = 0; i < rawShips.length; i++) {
    const entry = rawShips[i];
    if (!entry || typeof entry.name !== 'string' || !entry.name.trim()) continue;
    const rawName = entry.name.trim();
    const rawRole = typeof entry.role === 'string' ? entry.role.trim() : '';

    if (vehicleCatalog.length > 0) {
      const matched = matchAsopShipToCatalog(rawName, rawRole, vehicleCatalog);
      if (!matched.matched || !matched.name) {
        skippedUnmatchedCount++;
        continue;
      }
      if (ships.some((s) => shipsMatchSameModel(s.name, matched.name))) continue;

      ships.push({
        id: `asop-ai-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        name: matched.name,
        rawOcrName: rawName,
        role: rawRole || matched.role || 'Spaceship',
        manufacturer: matched.manufacturer,
        shipUuid: matched.shipUuid,
        confidence: 99,
      });
    } else {
      if (ships.some((s) => shipsMatchSameModel(s.name, rawName))) continue;
      ships.push({
        id: `asop-ai-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        name: rawName,
        rawOcrName: rawName,
        role: rawRole || 'Spaceship',
        manufacturer: inferManufacturerFromName(rawName),
        confidence: 99,
      });
    }
  }

  onProgress?.({ stage: 'Done!', percent: 100 });
  return {
    ships,
    croppedPreviewUrl,
    rawText,
    confidence: 99,
    skippedUnmatchedCount,
  };
}
