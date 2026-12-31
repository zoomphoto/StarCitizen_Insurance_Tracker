#!/usr/bin/env node
/**
 * Audits Star Citizen log files (`Game.log`, `logbackups/*.log`) against `public/data/blueprints.json`
 * using the exact same matching rules as `src/services/blueprintLogScanner.ts`.
 *
 * Usage:
 *   npm run audit:blueprints-log
 *   npm run audit:blueprints-log -- --all-channels
 *   npm run audit:blueprints-log -- --dir "C:\Program Files\Roberts Space Industries\StarCitizen\LIVE"
 *   npm run audit:blueprints-log -- --search waveshift
 *   npm run audit:blueprints-log -- --non-exact
 *   npm run audit:blueprints-log -- --out audit-report.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_SC_ROOT = 'C:\\Program Files\\Roberts Space Industries\\StarCitizen';
const DEFAULT_LIVE_DIR = path.join(DEFAULT_SC_ROOT, 'LIVE');
const CATALOG_PATH = path.join(REPO_ROOT, 'public', 'data', 'blueprints.json');

const IGNORED_FILE_NAMES = new Set([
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

const IGNORED_DIRS = new Set([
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

const TIMESTAMP_PREFIX_RE = /^<(\d{4}-\d{2}-\d{2}T[\d:.]+Z?)>/;
const RECEIVED_BLUEPRINT_LINE_RE =
  /Received Blueprint:\s*(.+?)(?:\s*:\s*"(?=\s*(?:\[\d+\]|to queue|,|$))|\s*"(?=\s*(?:\[\d+\]|to queue|,|$))|\s*:\s*$|$)/i;

function normalizeBlueprintName(raw) {
  return raw
    .toLowerCase()
    .replace(/['"`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function stripLogComponentPrefix(raw) {
  return raw.replace(/^[A-Za-z]{2,5}\/\d+\/[A-D]\s+/i, '').trim();
}

function detectChannel(relPath) {
  const segs = relPath
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (segs.includes('eptu')) return 'EPTU';
  if (segs.includes('ptu')) return 'PTU';
  if (segs.includes('hotfix')) return 'HOTFIX';
  if (segs.includes('live')) return 'LIVE';
  return 'OTHER';
}

function collectLogFiles(dir, depth = 0, prefix = path.basename(dir)) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    const low = ent.name.toLowerCase();
    if (ent.isFile()) {
      if (!low.startsWith('.') && !IGNORED_FILE_NAMES.has(low) && low.endsWith('.log')) {
        out.push({ fullPath: full, relativePath: rel, fileName: ent.name });
      }
    } else if (ent.isDirectory() && depth < 2) {
      if (IGNORED_DIRS.has(low)) continue;
      if (
        low === 'logbackups' ||
        low === 'live' ||
        low === 'ptu' ||
        low === 'eptu' ||
        low === 'hotfix' ||
        low.includes('log')
      ) {
        out.push(...collectLogFiles(full, depth + 1, rel));
      }
    }
  }
  return out;
}

function parseLogFile(text) {
  const found = new Map();
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !line.toLowerCase().includes('received blueprint:')) continue;
    const m = RECEIVED_BLUEPRINT_LINE_RE.exec(line);
    if (!m) continue;
    const rawName = m[1].replace(/\s*:\s*$/, '').trim();
    if (!rawName) continue;
    const ts = TIMESTAMP_PREFIX_RE.exec(line.trimStart())?.[1] || undefined;
    const trimmed = line.trim().slice(0, 320);
    const key = rawName.toLowerCase();
    const prev = found.get(key);
    const isAdd = line.includes('SHUDEvent_OnNotification');
    const prevIsAdd = Boolean(prev?.rawLine?.includes('SHUDEvent_OnNotification'));
    if (
      !prev ||
      (isAdd && !prevIsAdd) ||
      (ts && (!prev.timestamp || ts < prev.timestamp))
    ) {
      found.set(key, {
        name: rawName,
        timestamp: ts || prev?.timestamp,
        lineNumber: i + 1,
        rawLine: trimmed,
      });
    }
  }
  return Array.from(found.values());
}

function parseArgs(argv) {
  const args = {
    dir: null,
    allChannels: false,
    search: '',
    nonExact: false,
    out: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === '--all-channels') args.allChannels = true;
    else if (tok === '--non-exact') args.nonExact = true;
    else if (tok === '--dir' && argv[i + 1]) args.dir = argv[++i];
    else if (tok === '--search' && argv[i + 1]) args.search = argv[++i];
    else if (tok === '--out' && argv[i + 1]) args.out = argv[++i];
  }
  if (!args.dir) {
    args.dir = args.allChannels ? DEFAULT_SC_ROOT : DEFAULT_LIVE_DIR;
  }
  return args;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(opts.dir)) {
    console.error(`Directory not found: ${opts.dir}`);
    process.exit(1);
  }
  if (!fs.existsSync(CATALOG_PATH)) {
    console.error(`Blueprint catalog not found: ${CATALOG_PATH}`);
    process.exit(1);
  }

  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
  const exactMap = new Map();
  const normMap = new Map();
  for (const bp of catalog) {
    exactMap.set(bp.name.trim().toLowerCase(), bp);
    const norm = normalizeBlueprintName(bp.name);
    if (norm && !normMap.has(norm)) normMap.set(norm, bp);
  }

  const files = collectLogFiles(opts.dir);
  const occurrences = [];
  for (const item of files) {
    const text = fs.readFileSync(item.fullPath, 'utf8');
    if (!text.includes('Received Blueprint')) continue;
    const channel = detectChannel(item.relativePath);
    for (const parsed of parseLogFile(text)) {
      occurrences.push({
        rawName: parsed.name,
        timestamp: parsed.timestamp,
        sourceFile: item.fileName,
        sourcePath: item.relativePath,
        channel,
        lineNumber: parsed.lineNumber,
        rawLine: parsed.rawLine,
      });
    }
  }

  const methodRank = { exact: 0, normalized: 1, 'suffix-stripped': 2, 'prefix-fallback': 3 };
  const channelRank = { LIVE: 0, HOTFIX: 1, OTHER: 2, PTU: 3, EPTU: 4 };
  const matchedById = new Map();
  const unmatchedByKey = new Map();

  for (const occ of occurrences) {
    const clean = occ.rawName.trim();
    const stripped = stripLogComponentPrefix(clean);
    const low = stripped.toLowerCase();
    const norm = normalizeBlueprintName(stripped);

    let bp = exactMap.get(low);
    let matchMethod = 'exact';
    let ambiguousCandidates;

    if (!bp) {
      bp = normMap.get(norm);
      if (bp) matchMethod = 'normalized';
    }
    if (!bp && norm.endsWith(' blueprint')) {
      bp = normMap.get(norm.slice(0, -' blueprint'.length).trim());
      if (bp) matchMethod = 'suffix-stripped';
    }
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
          blueprintId: bp.id,
          blueprintName: bp.name,
          category: bp.category,
          subType: bp.subType,
          rawName: clean,
          firstSeenAt: occ.timestamp,
          sourcePath: occ.sourcePath,
          channel: occ.channel,
          matchMethod,
          lineNumber: occ.lineNumber,
          rawLine: occ.rawLine,
          occurrences: [occ],
          ...(ambiguousCandidates ? { ambiguousCandidates } : {}),
        });
      } else {
        existing.occurrences.push(occ);
        const betterChannel = channelRank[occ.channel] < channelRank[existing.channel];
        const sameChannel = occ.channel === existing.channel;
        const betterMethod = methodRank[matchMethod] < methodRank[existing.matchMethod];
        const earlierTs = Boolean(
          occ.timestamp && (!existing.firstSeenAt || occ.timestamp < existing.firstSeenAt),
        );
        if (
          betterChannel ||
          (sameChannel && (betterMethod || (matchMethod === existing.matchMethod && earlierTs)))
        ) {
          existing.rawName = clean;
          existing.sourcePath = occ.sourcePath;
          existing.channel = occ.channel;
          existing.matchMethod = matchMethod;
          existing.lineNumber = occ.lineNumber;
          existing.rawLine = occ.rawLine;
          if (ambiguousCandidates) existing.ambiguousCandidates = ambiguousCandidates;
          else if (matchMethod !== 'prefix-fallback') delete existing.ambiguousCandidates;
        }
        if (earlierTs) existing.firstSeenAt = occ.timestamp;
      }
    } else {
      const key = clean.toLowerCase();
      const prev = unmatchedByKey.get(key);
      if (prev) prev.occurrences.push(occ);
      else unmatchedByKey.set(key, { rawName: clean, occurrences: [occ] });
    }
  }

  const matches = Array.from(matchedById.values()).sort((a, b) =>
    a.blueprintName.localeCompare(b.blueprintName),
  );
  const unmatched = Array.from(unmatchedByKey.values()).sort((a, b) =>
    a.rawName.localeCompare(b.rawName),
  );

  const methodCounts = {};
  const channelCounts = {};
  for (const m of matches) {
    methodCounts[m.matchMethod] = (methodCounts[m.matchMethod] || 0) + 1;
    channelCounts[m.channel] = (channelCounts[m.channel] || 0) + 1;
  }

  console.log(`Scanned directory : ${opts.dir}`);
  console.log(`Log files scanned : ${files.length}`);
  console.log(`Matched blueprints: ${matches.length}`);
  console.log(`By match method   : ${JSON.stringify(methodCounts)}`);
  console.log(`By channel        : ${JSON.stringify(channelCounts)}`);
  console.log(`Unmatched names   : ${unmatched.length}`);

  const q = opts.search.trim().toLowerCase();
  const filteredMatches = matches.filter((m) => {
    if (opts.nonExact && m.matchMethod === 'exact') return false;
    if (!q) return true;
    return (
      m.blueprintName.toLowerCase().includes(q) ||
      m.rawName.toLowerCase().includes(q) ||
      m.sourcePath.toLowerCase().includes(q) ||
      (m.rawLine?.toLowerCase().includes(q) ?? false)
    );
  });

  const filteredUnmatched = unmatched.filter((u) => {
    if (!q) return true;
    return (
      u.rawName.toLowerCase().includes(q) ||
      u.occurrences.some((o) => o.sourcePath.toLowerCase().includes(q))
    );
  });

  if (q || opts.nonExact) {
    console.log(`\n--- Filtered Matches (${filteredMatches.length}) ---`);
    for (const m of filteredMatches) {
      console.log(
        `  [${m.channel} | ${m.matchMethod}] ${m.blueprintName} (raw: "${m.rawName}") @ ${m.sourcePath}:${m.lineNumber ?? '?'}`,
      );
      if (m.rawLine) console.log(`    ${m.rawLine}`);
    }
  }

  if (filteredUnmatched.length > 0) {
    console.log(`\n--- Unmatched Blueprint Names (${filteredUnmatched.length}) ---`);
    for (const u of filteredUnmatched) {
      const first = u.occurrences[0];
      console.log(
        `  "${u.rawName}" @ [${first.channel}] ${first.sourcePath}:${first.lineNumber ?? '?'} (${u.occurrences.length} file hit(s))`,
      );
    }
  }

  if (opts.out) {
    const outPath = path.resolve(opts.out);
    if (outPath.toLowerCase().endsWith('.csv')) {
      const esc = (v) => {
        const s = v == null ? '' : String(v);
        return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const rows = [
        [
          'Status',
          'Blueprint Name',
          'Blueprint ID',
          'Match Method',
          'Channel',
          'Raw Name',
          'First Seen At',
          'Occurrences',
          'Source Path',
          'Line Number',
          'Raw Line',
        ],
      ];
      for (const m of matches) {
        rows.push([
          'MATCHED',
          m.blueprintName,
          m.blueprintId,
          m.matchMethod,
          m.channel,
          m.rawName,
          m.firstSeenAt ?? '',
          String(m.occurrences.length),
          m.sourcePath,
          m.lineNumber ?? '',
          m.rawLine ?? '',
        ]);
      }
      for (const u of unmatched) {
        const first = u.occurrences[0];
        rows.push([
          'UNMATCHED',
          '',
          '',
          'unmatched',
          first?.channel ?? '',
          u.rawName,
          first?.timestamp ?? '',
          String(u.occurrences.length),
          first?.sourcePath ?? '',
          first?.lineNumber ?? '',
          first?.rawLine ?? '',
        ]);
      }
      fs.writeFileSync(outPath, rows.map((r) => r.map(esc).join(',')).join('\r\n'), 'utf8');
    } else {
      fs.writeFileSync(
        outPath,
        JSON.stringify(
          {
            scannedAt: new Date().toISOString(),
            scannedDirectory: opts.dir,
            filesScanned: files.length,
            matchedCount: matches.length,
            unmatchedCount: unmatched.length,
            methodCounts,
            channelCounts,
            matches,
            unmatched,
          },
          null,
          2,
        ),
        'utf8',
      );
    }
    console.log(`\nWrote audit report to ${outPath}`);
  }
}

main();
