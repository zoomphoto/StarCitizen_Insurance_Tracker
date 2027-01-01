import type { BlueprintDefinition, OwnedBlueprintEntry } from '../types';
import { escapeCsvCell } from './security';

export type BlueprintLogChannel = 'LIVE' | 'PTU' | 'EPTU' | 'HOTFIX' | 'OTHER';
export type BlueprintParseSource = 'log' | 'txt' | 'json';
export type BlueprintMatchMethod =
  | 'exact'
  | 'normalized'
  | 'suffix-stripped'
  | 'prefix-fallback';

export interface ScannableLogFile {
  file: File;
  relativePath: string;
}

export interface BlueprintLogOccurrence {
  rawName: string;
  timestamp?: string;
  sourceFile: string;
  sourcePath: string;
  channel: BlueprintLogChannel;
  parseSource: BlueprintParseSource;
  lineNumber?: number;
  rawLine?: string;
  playerHandle?: string;
  accountId?: string;
}

export interface BlueprintDetectedHandleSummary {
  handle: string;
  matchCount: number;
  occurrenceCount: number;
  logFileCount: number;
}

export interface BlueprintLogMatch {
  blueprint: BlueprintDefinition;
  rawName: string;
  firstSeenAt?: string;
  sourceFile: string;
  sourcePath: string;
  channel: BlueprintLogChannel;
  parseSource: BlueprintParseSource;
  matchMethod: BlueprintMatchMethod;
  lineNumber?: number;
  rawLine?: string;
  /** Distinct Star Citizen player handles observed unlocking this blueprint across scanned logs */
  handles: string[];
  primaryHandle?: string;
  occurrences: BlueprintLogOccurrence[];
  ambiguousCandidates?: string[];
}

export interface BlueprintUnmatchedEntry {
  rawName: string;
  occurrences: BlueprintLogOccurrence[];
}

export interface BlueprintLogScanResult {
  filesScanned: number;
  logFilesFound: number;
  skippedFiles: number;
  channelsDetected: BlueprintLogChannel[];
  /** Star Citizen player handles detected in logs that yielded blueprint matches */
  detectedHandles: BlueprintDetectedHandleSummary[];
  /** Number of matched blueprints with no detected player handle on any occurrence */
  unknownHandleMatchCount: number;
  matches: BlueprintLogMatch[];
  unmatchedNames: string[];
  unmatchedEntries: BlueprintUnmatchedEntry[];
  scannedAt: string;
}

export interface BlueprintScanProgress {
  scanned: number;
  total: number;
  matchesFound: number;
  currentFile?: string;
}

export interface BlueprintScanOptions {
  /**
   * When `'directory'`, only `.log` files are scanned (ignoring Star Citizen metadata `.txt`/`.json`
   * files like `.LooseFiles.txt`, `launcherData.json`, `ShaderList.txt`, etc.).
   * When `'files'` (explicit file pick / drag-and-drop), `.log`, `.txt`, and `.json` files are accepted.
   */
  mode?: 'directory' | 'files';
}

const IGNORED_SYSTEM_FILE_NAMES = new Set([
  '.loosefiles.txt',
  'launcherdata.json',
  'logindata.json',
  'settings.json',
  'datapipelineconfiguration.json',
  'debuggui_modules.json',
  'userconfig.json',
  'shaderlist.txt',
  'consolehistory.txt',
  'licenses.txt',
  'apache-2.0.txt',
  'mit.txt',
  'amd.txt',
  'intel.txt',
  'nvidia.txt',
  'vera_copyright.txt',
  'vera_releasenotes.txt',
  'psocachegen.log',
]);

const IGNORED_DIRECTORY_SEGMENTS = new Set([
  'engine',
  'easyanticheat',
  'bin64',
  'data',
  'mods',
  'tools',
  'user',
  'screenshots',
  'screenshots_ptu_backup',
  'shader',
  'shaders',
]);

export function normalizeBlueprintName(raw: string): string {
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
export function stripLogComponentPrefix(raw: string): string {
  return raw.replace(/^[A-Za-z]{2,5}\/\d+\/[A-D]\s+/i, '').trim();
}

export function detectLogChannel(sourcePath: string): BlueprintLogChannel {
  const segments = sourcePath
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  if (segments.includes('eptu')) return 'EPTU';
  if (segments.includes('ptu')) return 'PTU';
  if (segments.includes('hotfix')) return 'HOTFIX';
  if (segments.includes('live')) return 'LIVE';
  return 'OTHER';
}

export function isIgnoredSystemFile(fileName: string, relativePath = ''): boolean {
  const lowerName = fileName.trim().toLowerCase();
  if (!lowerName) return true;
  if (lowerName.startsWith('.')) return true;
  if (IGNORED_SYSTEM_FILE_NAMES.has(lowerName)) return true;

  if (relativePath) {
    const dirSegments = relativePath
      .replace(/\\/g, '/')
      .split('/')
      .slice(0, -1)
      .map((s) => s.trim().toLowerCase());
    if (dirSegments.some((seg) => IGNORED_DIRECTORY_SEGMENTS.has(seg))) {
      return true;
    }
  }
  return false;
}

function isScannableFile(
  fileName: string,
  relativePath: string,
  mode: 'directory' | 'files',
): boolean {
  if (isIgnoredSystemFile(fileName, relativePath)) return false;
  const low = fileName.toLowerCase();
  if (mode === 'directory') {
    return low.endsWith('.log');
  }
  return low.endsWith('.log') || low.endsWith('.txt') || low.endsWith('.json');
}

export interface ParsedBlueprintLine {
  name: string;
  timestamp?: string;
  parseSource: BlueprintParseSource;
  lineNumber?: number;
  rawLine?: string;
  playerHandle?: string;
  accountId?: string;
}

export interface LogSessionHandle {
  handle: string;
  accountId?: string;
  lineNumber: number;
}

const TIMESTAMP_PREFIX_RE = /^<(\d{4}-\d{2}-\d{2}T[\d:.]+Z?)>/;

// Authoritative SC 3.23–4.x character login status line:
// <2026-...> [Notice] <AccountLoginCharacterStatus_Character> Character: ... - accountId 5192586 - name jdellio - state STATE_CURRENT
const CHAR_STATUS_WITH_ACCOUNT_RE =
  /<AccountLoginCharacterStatus_Character>[^\r\n]*?\baccountId\s+(\d+)\s*-\s*name\s+([A-Za-z0-9_-]{2,48})(?=\s+-|\s|$)/i;
const CHAR_STATUS_NAME_ONLY_RE =
  /<AccountLoginCharacterStatus_Character>[^\r\n]*?\bname\s+([A-Za-z0-9_-]{2,48})(?=\s+-|\s|$)/i;

// Modern & legacy CIG auth login handle lines:
// [CompleteAuthentication] {success} Fully authenticated : handle[jdellio]
// [CIG-net] User Login Success - Handle[jdellio]
const AUTH_HANDLE_BRACKET_RE =
  /(?:Fully authenticated|User Login Success|CompleteAuthentication|CLoginSession|Login\s+Success)[^\r\n]*?\bhandle\[([A-Za-z0-9_-]{2,48})\]/i;

// Fallback nickname/handle pattern if primary login headers were truncated
const FALLBACK_NICKNAME_RE = /\bnickname=["']([A-Za-z0-9_-]{2,48})["']/i;

/**
 * Extracts Star Citizen login session handles (with line numbers) from a Game.log text.
 * Supports SC 4.x `<AccountLoginCharacterStatus_Character>`, `[CompleteAuthentication] handle[...]`,
 * legacy `User Login Success - Handle[...]`, and `nickname="..."` fallbacks.
 */
export function extractLogSessionHandles(lines: string[]): LogSessionHandle[] {
  const primary: LogSessionHandle[] = [];
  const fallback: LogSessionHandle[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;

    if (line.includes('AccountLoginCharacterStatus_Character')) {
      const mWithAcc = CHAR_STATUS_WITH_ACCOUNT_RE.exec(line);
      if (mWithAcc) {
        primary.push({
          handle: mWithAcc[2].trim(),
          accountId: mWithAcc[1].trim(),
          lineNumber: i + 1,
        });
        continue;
      }
      const mName = CHAR_STATUS_NAME_ONLY_RE.exec(line);
      if (mName) {
        primary.push({ handle: mName[1].trim(), lineNumber: i + 1 });
        continue;
      }
    }

    if (line.includes('handle[') || line.includes('Handle[')) {
      const mAuth = AUTH_HANDLE_BRACKET_RE.exec(line);
      if (mAuth) {
        primary.push({ handle: mAuth[1].trim(), lineNumber: i + 1 });
        continue;
      }
    }

    if (primary.length === 0 && line.includes('nickname=')) {
      const mNick = FALLBACK_NICKNAME_RE.exec(line);
      if (mNick) {
        fallback.push({ handle: mNick[1].trim(), lineNumber: i + 1 });
      }
    }
  }

  return primary.length > 0 ? primary : fallback;
}

function resolveSessionHandleAtLine(
  sessions: LogSessionHandle[],
  lineNumber: number,
): LogSessionHandle | undefined {
  if (sessions.length === 0) return undefined;
  let active: LogSessionHandle | undefined;
  for (const s of sessions) {
    if (s.lineNumber <= lineNumber) {
      active = s;
    } else {
      break;
    }
  }
  // If login header appeared after (rare log format), fall back to the first session in the file
  return active ?? sessions[0];
}

/**
 * Matches Star Citizen's `Received Blueprint: ...` notification format while preserving embedded
 * double quotes inside item names (e.g. `Verdict "Rancor" LMG`, `Arclight "Herrero" Pistol`).
 *
 * Examples handled:
 * - `<2026-12-31T05:07:31.963Z> [Notice] <SHUDEvent_OnNotification> Added notification "Received Blueprint: Verdict "Rancor" LMG: " [60] to queue.`
 * - `<2026-03-26T19:04:08.056Z> [Notice] <SHUDEvent_OnNotification> Added notification "Received Blueprint: Antium Helmet Moss Camo : " [33] ...`
 * - `<2026-12-31T05:07:31.963Z>    "Received Blueprint: Verdict "Rancor" LMG: " [60]`
 * - `Received Blueprint: Antium Helmet Moss Camo`
 */
const RECEIVED_BLUEPRINT_LINE_RE =
  /Received Blueprint:\s*(.+?)(?:\s*:\s*"(?=\s*(?:\[\d+\]|to queue|,|$))|\s*"(?=\s*(?:\[\d+\]|to queue|,|$))|\s*:\s*$|$)/i;

/**
 * Extracts unlocked blueprint names (with audit metadata: line number, raw line, timestamp)
 * from a Star Citizen log file (`Game.log`, `logbackups/*.log`) or a plain text / JSON
 * blueprint list exported by community tools.
 */
export function parseBlueprintNamesFromText(
  text: string,
  fileName: string,
): ParsedBlueprintLine[] {
  const results = new Map<string, ParsedBlueprintLine>();
  const lowerFile = fileName.toLowerCase();

  // Support plain JSON array of strings or { blueprints: [...] } / { owned: [...] }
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
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        const name =
          typeof item === 'string'
            ? item.trim()
            : typeof item?.name === 'string'
              ? item.name.trim()
              : '';
        if (!name) continue;
        const key = name.toLowerCase();
        if (!results.has(key)) {
          results.set(key, {
            name,
            parseSource: 'json',
            rawLine: typeof item === 'string' ? item : JSON.stringify(item).slice(0, 320),
          });
        }
      }
      if (results.size > 0) return Array.from(results.values());
    } catch {
      // fall through to line parsing
    }
  }

  const lines = text.split(/\r?\n/);
  const sessions = lowerFile.endsWith('.log') ? extractLogSessionHandles(lines) : [];
  let foundLogStyle = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !line.toLowerCase().includes('received blueprint:')) continue;

    const match = RECEIVED_BLUEPRINT_LINE_RE.exec(line);
    if (!match) continue;
    foundLogStyle = true;

    const rawName = match[1].replace(/\s*:\s*$/, '').trim();
    if (!rawName) continue;

    const tsMatch = TIMESTAMP_PREFIX_RE.exec(line.trimStart());
    const timestamp = tsMatch?.[1] || undefined;
    const trimmedLine = line.trim().slice(0, 320);
    const session = resolveSessionHandleAtLine(sessions, i + 1);
    const playerHandle = session?.handle;
    const accountId = session?.accountId;

    // Deduplicate per (rawName, playerHandle) so concatenated logs with multiple alts preserve both
    const key = `${rawName.toLowerCase()}::${(playerHandle || '').toLowerCase()}`;
    const prev = results.get(key);
    const isNotificationAdd = line.includes('SHUDEvent_OnNotification');
    const prevIsNotificationAdd = Boolean(prev?.rawLine?.includes('SHUDEvent_OnNotification'));

    if (
      !prev ||
      (isNotificationAdd && !prevIsNotificationAdd) ||
      (timestamp && (!prev.timestamp || timestamp < prev.timestamp))
    ) {
      results.set(key, {
        name: rawName,
        timestamp: timestamp || prev?.timestamp,
        parseSource: 'log',
        lineNumber: i + 1,
        rawLine: trimmedLine,
        ...(playerHandle ? { playerHandle } : {}),
        ...(accountId ? { accountId } : {}),
      });
    }
  }

  // If it's an explicitly picked .txt file (not a Game.log) and no "Received Blueprint:" lines were found,
  // treat each non-empty line as a blueprint name (compatible with blueprints.txt exports).
  if (!foundLogStyle && lowerFile.endsWith('.txt')) {
    for (let i = 0; i < lines.length; i++) {
      const rawLine = lines[i];
      const cleaned = rawLine
        .replace(/^[-*•]\s*/, '')
        .replace(/^Received Blueprint:\s*/i, '')
        .replace(/\s*:\s*$/, '')
        .trim();
      if (!cleaned || cleaned.startsWith('#') || cleaned.length > 120) continue;
      const key = cleaned.toLowerCase();
      if (!results.has(key)) {
        results.set(key, {
          name: cleaned,
          parseSource: 'txt',
          lineNumber: i + 1,
          rawLine: rawLine.trim().slice(0, 320),
        });
      }
    }
  }

  return Array.from(results.values());
}

/**
 * Matches parsed blueprint occurrences against the extracted catalog while preserving
 * full provenance (source file, relative path, channel, line number, raw log line, match method).
 */
export function matchBlueprintNamesToCatalog(
  occurrences: BlueprintLogOccurrence[],
  catalog: BlueprintDefinition[],
): {
  matches: BlueprintLogMatch[];
  unmatchedNames: string[];
  unmatchedEntries: BlueprintUnmatchedEntry[];
} {
  const exactMap = new Map<string, BlueprintDefinition>();
  const normMap = new Map<string, BlueprintDefinition>();

  for (const bp of catalog) {
    exactMap.set(bp.name.trim().toLowerCase(), bp);
    const norm = normalizeBlueprintName(bp.name);
    if (norm && !normMap.has(norm)) normMap.set(norm, bp);
  }

  const matchedById = new Map<string, BlueprintLogMatch>();
  const unmatchedByKey = new Map<string, BlueprintUnmatchedEntry>();

  const methodRank: Record<BlueprintMatchMethod, number> = {
    exact: 0,
    normalized: 1,
    'suffix-stripped': 2,
    'prefix-fallback': 3,
  };

  const channelRank: Record<BlueprintLogChannel, number> = {
    LIVE: 0,
    HOTFIX: 1,
    OTHER: 2,
    PTU: 3,
    EPTU: 4,
  };

  for (const occ of occurrences) {
    const clean = occ.rawName.trim();
    const stripped = stripLogComponentPrefix(clean);
    const low = stripped.toLowerCase();
    const norm = normalizeBlueprintName(stripped);

    let bp: BlueprintDefinition | undefined = exactMap.get(low);
    let matchMethod: BlueprintMatchMethod = 'exact';
    let ambiguousCandidates: string[] | undefined;

    if (!bp) {
      bp = normMap.get(norm);
      if (bp) matchMethod = 'normalized';
    }

    // Fallback 1: strip trailing "Blueprint"
    if (!bp && norm.endsWith(' blueprint')) {
      bp = normMap.get(norm.slice(0, -' blueprint'.length).trim());
      if (bp) matchMethod = 'suffix-stripped';
    }

    // Fallback 2: short base weapon/component name used in older SC logs or plain-text exports
    // e.g. "CF-337 Panther" -> "CF-337 Panther Repeater"
    if (!bp && norm.length >= 3) {
      const prefixHits = catalog.filter((cand) => {
        const cn = normalizeBlueprintName(cand.name);
        if (!cn.startsWith(`${norm} `)) return false;
        const rest = cn.slice(norm.length + 1);
        if (
          /\b(?:magazine|battery|clip|ammo|shell|camo|edition|red|blue|green|gold|black|white|desert|arctic|midnight|executive)\b/i.test(
            rest,
          )
        ) {
          return false;
        }
        return true;
      });
      if (prefixHits.length > 0) {
        prefixHits.sort((a, b) => a.name.length - b.name.length);
        bp = prefixHits[0];
        matchMethod = 'prefix-fallback';
        if (prefixHits.length > 1) {
          ambiguousCandidates = prefixHits.slice(0, 6).map((c) => c.name);
        }
      }
    }

    if (bp) {
      const existing = matchedById.get(bp.id);
      if (!existing) {
        matchedById.set(bp.id, {
          blueprint: bp,
          rawName: clean,
          firstSeenAt: occ.timestamp,
          sourceFile: occ.sourceFile,
          sourcePath: occ.sourcePath,
          channel: occ.channel,
          parseSource: occ.parseSource,
          matchMethod,
          lineNumber: occ.lineNumber,
          rawLine: occ.rawLine,
          handles: occ.playerHandle ? [occ.playerHandle] : [],
          ...(occ.playerHandle ? { primaryHandle: occ.playerHandle } : {}),
          occurrences: [occ],
          ...(ambiguousCandidates ? { ambiguousCandidates } : {}),
        });
      } else {
        existing.occurrences.push(occ);
        if (
          occ.playerHandle &&
          !existing.handles.some((h) => h.toLowerCase() === occ.playerHandle!.toLowerCase())
        ) {
          existing.handles.push(occ.playerHandle);
        }

        // Prefer LIVE over PTU/EPTU, better match method, then earliest timestamp for the primary display record
        const isBetterChannel = channelRank[occ.channel] < channelRank[existing.channel];
        const isSameChannel = occ.channel === existing.channel;
        const isBetterMethod = methodRank[matchMethod] < methodRank[existing.matchMethod];
        const isEarlierTimestamp = Boolean(
          occ.timestamp && (!existing.firstSeenAt || occ.timestamp < existing.firstSeenAt),
        );

        if (
          isBetterChannel ||
          (isSameChannel && (isBetterMethod || (matchMethod === existing.matchMethod && isEarlierTimestamp)))
        ) {
          existing.rawName = clean;
          existing.sourceFile = occ.sourceFile;
          existing.sourcePath = occ.sourcePath;
          existing.channel = occ.channel;
          existing.parseSource = occ.parseSource;
          existing.matchMethod = matchMethod;
          existing.lineNumber = occ.lineNumber;
          existing.rawLine = occ.rawLine;
          if (occ.playerHandle) {
            existing.primaryHandle = occ.playerHandle;
          }
          if (ambiguousCandidates) {
            existing.ambiguousCandidates = ambiguousCandidates;
          } else if (matchMethod !== 'prefix-fallback') {
            delete existing.ambiguousCandidates;
          }
        }
        if (isEarlierTimestamp) {
          existing.firstSeenAt = occ.timestamp;
        }
      }
    } else {
      const key = clean.toLowerCase();
      const prevUnmatched = unmatchedByKey.get(key);
      if (prevUnmatched) {
        prevUnmatched.occurrences.push(occ);
      } else {
        unmatchedByKey.set(key, { rawName: clean, occurrences: [occ] });
      }
    }
  }

  // Sort each match's occurrences chronologically (oldest first) and sort handles alphabetically
  for (const m of matchedById.values()) {
    m.handles.sort((a, b) => a.localeCompare(b));
    m.occurrences.sort((a, b) => {
      if (a.timestamp && b.timestamp) return a.timestamp.localeCompare(b.timestamp);
      if (a.timestamp) return -1;
      if (b.timestamp) return 1;
      return a.sourcePath.localeCompare(b.sourcePath);
    });
  }

  const unmatchedEntries = Array.from(unmatchedByKey.values()).sort((a, b) =>
    a.rawName.localeCompare(b.rawName),
  );

  return {
    matches: Array.from(matchedById.values()).sort((a, b) =>
      a.blueprint.name.localeCompare(b.blueprint.name),
    ),
    unmatchedNames: unmatchedEntries.map((u) => u.rawName),
    unmatchedEntries,
  };
}

function normalizeInputFiles(files: Array<File | ScannableLogFile>): ScannableLogFile[] {
  return files.map((item) => {
    if ('file' in item && item.file instanceof File) {
      return item;
    }
    const f = item as File;
    const rel =
      (f as File & { webkitRelativePath?: string }).webkitRelativePath?.trim() || f.name;
    return { file: f, relativePath: rel };
  });
}

/**
 * Scans an array of browser File objects (from `<input webkitdirectory>`, File System Access API,
 * drag-and-drop, or file picker) in parallel batches so scanning 1,800+ Star Citizen logbackups
 * stays responsive while collecting full audit provenance for every match.
 */
export async function scanBlueprintFiles(
  files: Array<File | ScannableLogFile>,
  catalog: BlueprintDefinition[],
  onProgress?: (progress: BlueprintScanProgress) => void,
  options: BlueprintScanOptions = {},
): Promise<BlueprintLogScanResult> {
  const mode = options.mode ?? 'files';
  const normalized = normalizeInputFiles(files);
  const scannable = normalized.filter((item) =>
    isScannableFile(item.file.name, item.relativePath, mode),
  );
  const skippedFiles = normalized.length - scannable.length;

  const allOccurrences: BlueprintLogOccurrence[] = [];
  const uniqueRawKeys = new Set<string>();
  const channelsSet = new Set<BlueprintLogChannel>();

  const BATCH_SIZE = 24;
  let scanned = 0;

  for (let i = 0; i < scannable.length; i += BATCH_SIZE) {
    const batch = scannable.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async ({ file, relativePath }) => {
        try {
          const channel = detectLogChannel(relativePath);
          channelsSet.add(channel);

          const text = await file.text();
          // Quick fast-path check for .log files before splitting lines
          if (file.name.toLowerCase().endsWith('.log') && !text.includes('Received Blueprint')) {
            return;
          }
          const parsed = parseBlueprintNamesFromText(text, file.name);
          for (const item of parsed) {
            uniqueRawKeys.add(item.name.toLowerCase());
            allOccurrences.push({
              rawName: item.name,
              timestamp: item.timestamp,
              sourceFile: file.name,
              sourcePath: relativePath,
              channel,
              parseSource: item.parseSource,
              lineNumber: item.lineNumber,
              rawLine: item.rawLine,
              ...(item.playerHandle ? { playerHandle: item.playerHandle } : {}),
              ...(item.accountId ? { accountId: item.accountId } : {}),
            });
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
      matchesFound: uniqueRawKeys.size,
      currentFile: batch[batch.length - 1]?.file.name,
    });
  }

  const { matches, unmatchedNames, unmatchedEntries } = matchBlueprintNamesToCatalog(
    allOccurrences,
    catalog,
  );

  // Build per-handle summary stats from matched blueprints
  const handleStats = new Map<
    string,
    { handle: string; matchIds: Set<string>; occurrenceCount: number; logFiles: Set<string> }
  >();
  let unknownHandleMatchCount = 0;

  for (const m of matches) {
    if (m.handles.length === 0) {
      unknownHandleMatchCount++;
    }
    for (const occ of m.occurrences) {
      if (!occ.playerHandle) continue;
      const key = occ.playerHandle.toLowerCase();
      let entry = handleStats.get(key);
      if (!entry) {
        entry = {
          handle: occ.playerHandle,
          matchIds: new Set(),
          occurrenceCount: 0,
          logFiles: new Set(),
        };
        handleStats.set(key, entry);
      }
      entry.matchIds.add(m.blueprint.id);
      entry.occurrenceCount++;
      entry.logFiles.add(occ.sourcePath);
    }
  }

  const detectedHandles: BlueprintDetectedHandleSummary[] = Array.from(handleStats.values())
    .map((s) => ({
      handle: s.handle,
      matchCount: s.matchIds.size,
      occurrenceCount: s.occurrenceCount,
      logFileCount: s.logFiles.size,
    }))
    .sort((a, b) => b.matchCount - a.matchCount || a.handle.localeCompare(b.handle));

  const channelOrder: BlueprintLogChannel[] = ['LIVE', 'HOTFIX', 'PTU', 'EPTU', 'OTHER'];
  const channelsDetected = channelOrder.filter((ch) => channelsSet.has(ch));

  return {
    filesScanned: scanned,
    logFilesFound: scannable.length,
    skippedFiles,
    channelsDetected,
    detectedHandles,
    unknownHandleMatchCount,
    matches,
    unmatchedNames,
    unmatchedEntries,
    scannedAt: new Date().toISOString(),
  };
}

/**
 * Recursively collects scannable `.log` files from a File System Access API directory handle
 * (e.g. when the user selects `C:\Program Files\Roberts Space Industries\StarCitizen\LIVE`).
 * Preserves relative paths (including the selected root directory name) so channel detection
 * and audit provenance remain accurate.
 */
export async function collectLogFilesFromDirectoryHandle(
  dirHandle: FileSystemDirectoryHandle,
  depth = 0,
  pathPrefix?: string,
): Promise<ScannableLogFile[]> {
  const out: ScannableLogFile[] = [];
  const currentPrefix = pathPrefix ?? dirHandle.name;
  const entries = (
    dirHandle as unknown as {
      values: () => AsyncIterable<FileSystemHandle>;
    }
  ).values();

  for await (const handle of entries) {
    const relPath = currentPrefix ? `${currentPrefix}/${handle.name}` : handle.name;
    if (handle.kind === 'file') {
      if (isScannableFile(handle.name, relPath, 'directory')) {
        try {
          const file = await (handle as FileSystemFileHandle).getFile();
          out.push({ file, relativePath: relPath });
        } catch {
          // ignore
        }
      }
    } else if (handle.kind === 'directory' && depth < 2) {
      const nameLow = handle.name.toLowerCase();
      if (IGNORED_DIRECTORY_SEGMENTS.has(nameLow)) continue;
      // Enter logbackups, LIVE, PTU, HOTFIX, EPTU, or shallow custom log folders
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
          relPath,
        );
        out.push(...nested);
      }
    }
  }
  return out;
}

/**
 * Formats a complete scan audit report as JSON or CSV for offline inspection/debugging.
 */
export function formatBlueprintScanAuditReport(
  result: BlueprintLogScanResult,
  ownedBlueprints: Record<string, OwnedBlueprintEntry>,
  format: 'json' | 'csv',
): string {
  if (format === 'json') {
    return JSON.stringify(
      {
        scannedAt: result.scannedAt,
        filesScanned: result.filesScanned,
        skippedFiles: result.skippedFiles,
        channelsDetected: result.channelsDetected,
        detectedHandles: result.detectedHandles,
        unknownHandleMatchCount: result.unknownHandleMatchCount,
        matchedCount: result.matches.length,
        unmatchedCount: result.unmatchedEntries.length,
        matches: result.matches.map((m) => ({
          blueprintId: m.blueprint.id,
          blueprintName: m.blueprint.name,
          category: m.blueprint.category,
          subType: m.blueprint.subType,
          alreadyOwned: Boolean(ownedBlueprints[m.blueprint.id]),
          matchMethod: m.matchMethod,
          channel: m.channel,
          parseSource: m.parseSource,
          playerHandles: m.handles,
          rawName: m.rawName,
          firstSeenAt: m.firstSeenAt ?? null,
          sourcePath: m.sourcePath,
          lineNumber: m.lineNumber ?? null,
          rawLine: m.rawLine ?? null,
          ambiguousCandidates: m.ambiguousCandidates ?? [],
          occurrences: m.occurrences,
        })),
        unmatched: result.unmatchedEntries,
      },
      null,
      2,
    );
  }

  const header = [
    'Status',
    'Blueprint Name',
    'Blueprint ID',
    'Category',
    'Already Owned',
    'Player Handles',
    'Match Method',
    'Channel',
    'Parse Source',
    'Raw Extracted Name',
    'First Seen At',
    'Occurrences',
    'Source Path',
    'Line Number',
    'Raw Log Line',
  ];

  const rows: string[][] = [header];

  for (const m of result.matches) {
    rows.push([
      'MATCHED',
      m.blueprint.name,
      m.blueprint.id,
      `${m.blueprint.category} / ${m.blueprint.subType}`,
      ownedBlueprints[m.blueprint.id] ? 'Yes' : 'No',
      m.handles.join('; '),
      m.matchMethod,
      m.channel,
      m.parseSource,
      m.rawName,
      m.firstSeenAt ?? '',
      String(m.occurrences.length),
      m.sourcePath,
      m.lineNumber != null ? String(m.lineNumber) : '',
      m.rawLine ?? '',
    ]);
  }

  for (const u of result.unmatchedEntries) {
    const first = u.occurrences[0];
    const uHandles = Array.from(
      new Set(u.occurrences.map((o) => o.playerHandle).filter((h): h is string => Boolean(h))),
    );
    rows.push([
      'UNMATCHED',
      '',
      '',
      '',
      '',
      uHandles.join('; '),
      'unmatched',
      first?.channel ?? '',
      first?.parseSource ?? '',
      u.rawName,
      first?.timestamp ?? '',
      String(u.occurrences.length),
      first?.sourcePath ?? '',
      first?.lineNumber != null ? String(first.lineNumber) : '',
      first?.rawLine ?? '',
    ]);
  }

  return rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}
