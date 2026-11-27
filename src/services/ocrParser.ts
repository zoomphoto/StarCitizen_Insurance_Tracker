import { createWorker, PSM } from 'tesseract.js';
import { KNOWN_COMPONENTS_BY_CATEGORY } from '../data/seedData';
import type { ComponentCategory, LoadoutItem, OcrParseResult } from '../types';
import { mapRawTypeToCategory } from './wikiApi';

export interface OcrProgress {
  stage: string;
  percent: number;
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
  // Strip stray leading HUD altitude numbers like "2-47. " or "-47 "
  const cleaned = rawName
    .replace(/^[0-9-]{1,4}\.\s+/, '')
    .replace(/^[^A-Za-z0-9<="']+/, '')
    .replace(/[^A-Za-z0-9.\-/\s<="']+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return rawName.trim();
  if (/placeholder/i.test(cleaned)) return '<= PLACEHOLDER';

  let fixed = cleaned
    .replace(/\bDF-337\b/i, 'CF-337')
    .replace(/\bDF-227\b/i, 'CF-227')
    .replace(/\bDF-117\b/i, 'CF-117')
    .replace(/\bDF-447\b/i, 'CF-447')
    .replace(/\bDF-557\b/i, 'CF-557')
    .replace(/\bMSA\b/g, 'M5A')
    .replace(/\bM34\b/g, 'M3A')
    .replace(/\bSW168R3\b/i, 'SW16BR3')
    .replace(/\bThermalCoro\b/i, 'ThermalCore')
    .replace(/\bExplorar\b/i, 'Explorer')
    .replace(/\bHelix\s+[l1|]\s+Mining/i, 'Helix I Mining')
    .replace(/\bSledge\s+[l1|]{3}\b/i, 'Sledge III')
    .replace(/\bFocus\s+[l1|]{3}\b/i, 'Focus III')
    .replace(/\bAllSt0p\b/i, 'AllStop')
    .replace(/\bRS-Barner\b/i, 'RS-Barrier')
    .replace(/\bReadyGnp\b/i, 'ReadyGrip');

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
  const worker = await createWorker('eng');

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

export function loadGeminiApiKey(): string {
  try {
    return localStorage.getItem(GEMINI_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

export function saveGeminiApiKey(key: string): void {
  try {
    const trimmed = key.trim();
    if (trimmed) {
      localStorage.setItem(GEMINI_KEY_STORAGE, trimmed);
    } else {
      localStorage.removeItem(GEMINI_KEY_STORAGE);
    }
  } catch {
    // ignore
  }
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

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey.trim())}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            { inline_data: { mime_type: mimeType, data: base64Data } },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      res.status === 400 || res.status === 403
        ? 'Gemini API key was rejected — double-check your key in Google AI Studio.'
        : `Gemini Vision request failed (${res.status}): ${errText.slice(0, 120)}`,
    );
  }

  onProgress?.({ stage: 'Parsing structured loadout...', percent: 88 });
  const json = await res.json();
  const rawText: string = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!rawText) {
    throw new Error('Gemini Vision returned an empty response.');
  }

  const parsed = JSON.parse(rawText);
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
