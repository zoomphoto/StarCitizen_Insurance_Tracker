import type { BlueprintDefinition } from '../types';

export interface BlueprintLogMatch {
  blueprint: BlueprintDefinition;
  rawName: string;
  firstSeenAt?: string;
  sourceFile: string;
}

export interface BlueprintLogScanResult {
  filesScanned: number;
  logFilesFound: number;
  matches: BlueprintLogMatch[];
  unmatchedNames: string[];
  scannedAt: string;
}

export interface BlueprintScanProgress {
  scanned: number;
  total: number;
  matchesFound: number;
  currentFile?: string;
}

function normalizeBlueprintName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/['"`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Strips Star Citizen log prefixes like "Civ/3/C 5CA 'Akura'" or "Sth/1/C SonicLite"
 * (Class/Size/Grade prefix) so the underlying item name matches our catalog.
 */
function stripLogComponentPrefix(raw: string): string {
  return raw.replace(/^[A-Za-z]{2,5}\/\d+\/[A-D]\s+/i, '').trim();
}

/**
 * Extracts unlocked blueprint names from a Star Citizen log file (`Game.log`, `logbackups/*.log`)
 * or a plain text / JSON blueprint list exported by community tools.
 */
export function parseBlueprintNamesFromText(
  text: string,
  fileName: string,
): Array<{ name: string; timestamp?: string }> {
  const results = new Map<string, { name: string; timestamp?: string }>();
  const lowerFile = fileName.toLowerCase();

  // Support plain JSON array of strings or { blueprints: [...] }
  if (lowerFile.endsWith('.json')) {
    try {
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.blueprints)
          ? parsed.blueprints
          : Array.isArray(parsed?.owned)
            ? parsed.owned
            : [];
      for (const item of list) {
        const name = typeof item === 'string' ? item.trim() : typeof item?.name === 'string' ? item.name.trim() : '';
        if (name) results.set(name.toLowerCase(), { name });
      }
      if (results.size > 0) return Array.from(results.values());
    } catch {
      // fall through to line parsing
    }
  }

  // Primary Star Citizen Game.log pattern:
  // <2026-03-26T19:04:08.056Z> [Notice] <SHUDEvent_OnNotification> Added notification "Received Blueprint: Antium Helmet Moss Camo : " [33] ...
  const logRe =
    /(?:<(\d{4}-\d{2}-\d{2}T[\d:.]+Z?)>[^\n]*)?Received Blueprint:\s*([^"\r\n]+?)(?:\s*:\s*(?="|$)|\s*")/gi;

  let m: RegExpExecArray | null;
  let foundLogStyle = false;
  while ((m = logRe.exec(text)) !== null) {
    foundLogStyle = true;
    const timestamp = m[1] || undefined;
    const rawName = m[2].replace(/\s*:\s*$/, '').trim();
    if (!rawName) continue;
    const key = rawName.toLowerCase();
    const prev = results.get(key);
    if (!prev || (timestamp && (!prev.timestamp || timestamp < prev.timestamp))) {
      results.set(key, { name: rawName, timestamp });
    }
  }

  // If it's a plain .txt file (not a Game.log) and no "Received Blueprint:" lines were found,
  // treat each non-empty line as a blueprint name (compatible with blueprints.txt exports).
  if (!foundLogStyle && lowerFile.endsWith('.txt')) {
    for (const rawLine of text.split(/\r?\n/)) {
      const cleaned = rawLine
        .replace(/^[-*•]\s*/, '')
        .replace(/^Received Blueprint:\s*/i, '')
        .replace(/\s*:\s*$/, '')
        .trim();
      if (!cleaned || cleaned.startsWith('#') || cleaned.length > 120) continue;
      results.set(cleaned.toLowerCase(), { name: cleaned });
    }
  }

  return Array.from(results.values());
}

/**
 * Matches parsed blueprint names against the extracted catalog.
 */
export function matchBlueprintNamesToCatalog(
  entries: Array<{ name: string; timestamp?: string; sourceFile: string }>,
  catalog: BlueprintDefinition[],
): { matches: BlueprintLogMatch[]; unmatchedNames: string[] } {
  const exactMap = new Map<string, BlueprintDefinition>();
  const normMap = new Map<string, BlueprintDefinition>();

  for (const bp of catalog) {
    exactMap.set(bp.name.trim().toLowerCase(), bp);
    const norm = normalizeBlueprintName(bp.name);
    if (norm && !normMap.has(norm)) normMap.set(norm, bp);
  }

  const matchedById = new Map<string, BlueprintLogMatch>();
  const unmatchedSet = new Set<string>();

  for (const entry of entries) {
    const clean = entry.name.trim();
    const stripped = stripLogComponentPrefix(clean);
    const low = stripped.toLowerCase();
    const norm = normalizeBlueprintName(stripped);
    let bp = exactMap.get(low) || normMap.get(norm);

    // Fallback 1: strip trailing "Blueprint"
    if (!bp && norm.endsWith(' blueprint')) {
      bp = normMap.get(norm.slice(0, -' blueprint'.length).trim());
    }

    // Fallback 2: short base weapon/component name used in SC logs
    // e.g. "CF-337 Panther" -> "CF-337 Panther Repeater", "Arclight" -> "Arclight Pistol"
    if (!bp && norm.length >= 3) {
      const prefixHits = catalog.filter((cand) => {
        const cn = normalizeBlueprintName(cand.name);
        if (!cn.startsWith(`${norm} `)) return false;
        // Avoid matching ammo/magazines/batteries/paint variants when log gave base weapon name
        const rest = cn.slice(norm.length + 1);
        if (/\b(?:magazine|battery|clip|ammo|shell|camo|edition|red|blue|green|gold|black|white|desert|arctic|midnight|executive)\b/i.test(rest)) {
          return false;
        }
        return true;
      });
      if (prefixHits.length > 0) {
        // Prefer weapon/gun/ship-part base item with shortest name
        prefixHits.sort((a, b) => a.name.length - b.name.length);
        bp = prefixHits[0];
      }
    }

    if (bp) {
      const prev = matchedById.get(bp.id);
      if (
        !prev ||
        (entry.timestamp && (!prev.firstSeenAt || entry.timestamp < prev.firstSeenAt))
      ) {
        matchedById.set(bp.id, {
          blueprint: bp,
          rawName: clean,
          firstSeenAt: entry.timestamp,
          sourceFile: entry.sourceFile,
        });
      }
    } else {
      unmatchedSet.add(clean);
    }
  }

  return {
    matches: Array.from(matchedById.values()).sort((a, b) =>
      a.blueprint.name.localeCompare(b.blueprint.name),
    ),
    unmatchedNames: Array.from(unmatchedSet).sort((a, b) => a.localeCompare(b)),
  };
}

function isScannableFile(fileName: string): boolean {
  const low = fileName.toLowerCase();
  return low.endsWith('.log') || low.endsWith('.txt') || low.endsWith('.json');
}

/**
 * Scans an array of browser File objects (from `<input webkitdirectory>`, drag-and-drop,
 * or file picker) in parallel batches so scanning 1,800+ Star Citizen logbackups stays responsive.
 */
export async function scanBlueprintFiles(
  files: File[],
  catalog: BlueprintDefinition[],
  onProgress?: (progress: BlueprintScanProgress) => void,
): Promise<BlueprintLogScanResult> {
  const scannable = files.filter((f) => isScannableFile(f.name));
  const collected = new Map<string, { name: string; timestamp?: string; sourceFile: string }>();

  const BATCH_SIZE = 24;
  let scanned = 0;

  for (let i = 0; i < scannable.length; i += BATCH_SIZE) {
    const batch = scannable.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (file) => {
        try {
          const text = await file.text();
          // Quick fast-path check for .log files before running regex
          if (file.name.toLowerCase().endsWith('.log') && !text.includes('Received Blueprint')) {
            return;
          }
          const parsed = parseBlueprintNamesFromText(text, file.name);
          for (const item of parsed) {
            const key = item.name.toLowerCase();
            const prev = collected.get(key);
            if (!prev || (item.timestamp && (!prev.timestamp || item.timestamp < prev.timestamp))) {
              collected.set(key, {
                name: item.name,
                timestamp: item.timestamp,
                sourceFile: file.name,
              });
            }
          }
        } catch {
          // ignore unreadable file
        }
      }),
    );

    scanned += batch.length;
    onProgress?.({
      scanned,
      total: scannable.length,
      matchesFound: collected.size,
      currentFile: batch[batch.length - 1]?.name,
    });
  }

  const { matches, unmatchedNames } = matchBlueprintNamesToCatalog(
    Array.from(collected.values()),
    catalog,
  );

  return {
    filesScanned: scanned,
    logFilesFound: scannable.length,
    matches,
    unmatchedNames,
    scannedAt: new Date().toISOString(),
  };
}

/**
 * Recursively collects scannable `.log` / `.txt` / `.json` files from a File System Access API
 * directory handle (e.g. when the user selects `C:\Program Files\Roberts Space Industries\StarCitizen\LIVE`).
 * Only descends into `logbackups` (or top-level) when scanning the LIVE root so we never waste time
 * walking gigabytes of shader/data directories.
 */
export async function collectLogFilesFromDirectoryHandle(
  dirHandle: FileSystemDirectoryHandle,
  depth = 0,
): Promise<File[]> {
  const out: File[] = [];
  const entries = (
    dirHandle as unknown as {
      values: () => AsyncIterable<FileSystemHandle>;
    }
  ).values();

  for await (const handle of entries) {
    if (handle.kind === 'file') {
      if (isScannableFile(handle.name)) {
        try {
          const file = await (handle as FileSystemFileHandle).getFile();
          out.push(file);
        } catch {
          // ignore
        }
      }
    } else if (handle.kind === 'directory' && depth < 2) {
      const nameLow = handle.name.toLowerCase();
      // Always enter logbackups, LIVE, PTU, HOTFIX, EPTU, or shallow custom log folders
      if (
        nameLow === 'logbackups' ||
        nameLow === 'live' ||
        nameLow === 'ptu' ||
        nameLow === 'eptu' ||
        nameLow === 'hotfix' ||
        nameLow.includes('log')
      ) {
        const nested = await collectLogFilesFromDirectoryHandle(
          handle as FileSystemDirectoryHandle,
          depth + 1,
        );
        out.push(...nested);
      }
    }
  }
  return out;
}
