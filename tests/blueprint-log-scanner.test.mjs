/**
 * Unit tests for handle-aware Star Citizen Game.log blueprint scanning.
 *
 * Run with:
 *   node --experimental-strip-types --test tests/blueprint-log-scanner.test.mjs
 */
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';

// Allow extensionless relative `.ts` imports inside `src/services/*` when running directly in Node
register(
  `data:text/javascript,${encodeURIComponent(`
    export async function resolve(specifier, context, nextResolve) {
      try {
        return await nextResolve(specifier, context);
      } catch (err) {
        if (specifier.startsWith('.') && !specifier.endsWith('.ts') && !specifier.endsWith('.js')) {
          return await nextResolve(specifier + '.ts', context);
        }
        throw err;
      }
    }
  `)}`,
  import.meta.url,
);

const scanner = await import('../src/services/blueprintLogScanner.ts');

const SAMPLE_CATALOG = [
  {
    id: 'bp-verdict-rancor',
    slug: 'verdict-rancor-lmg',
    recordName: 'bp_verdict_rancor',
    name: 'Verdict "Rancor" LMG',
    category: 'Weapons',
    subType: 'LMG',
    craftTimeSeconds: 60,
    recipe: [],
    missionSources: [],
  },
  {
    id: 'bp-antium-helmet',
    slug: 'antium-helmet-moss-camo',
    recordName: 'bp_antium_helmet',
    name: 'Antium Helmet Moss Camo',
    category: 'Armour',
    subType: 'Helmet',
    craftTimeSeconds: 60,
    recipe: [],
    missionSources: [],
  },
  {
    id: 'bp-fr66',
    slug: 'fr-66',
    recordName: 'bp_fr66',
    name: 'FR-66',
    category: 'Ship Parts',
    subType: 'Shield Generator',
    craftTimeSeconds: 120,
    recipe: [],
    missionSources: [],
  },
];

describe('blueprintLogScanner.ts handle detection', () => {
  it('extracts Star Citizen handles from AccountLoginCharacterStatus_Character, CompleteAuthentication, legacy Handle[], and nickname fallback', () => {
    const lines = [
      '<2026-12-30T18:00:01.000Z> [Notice] <AccountLoginCharacterStatus_Character> Character: createdAt 1716694320330 - updatedAt 1716694321006 - geid 4037018331516 - accountId 5192586 - name jdellio - state STATE_CURRENT [Team_GameServices][Login]',
      '<2026-12-30T19:00:01.000Z> [CompleteAuthentication] {success} Fully authenticated : handle[photonglitch]',
      '<2026-12-30T20:00:01.000Z> [CIG-net] User Login Success - Handle[AltPilot_3]',
    ];
    const sessions = scanner.extractLogSessionHandles(lines);
    assert.equal(sessions.length, 3);
    assert.equal(sessions[0].handle, 'jdellio');
    assert.equal(sessions[0].accountId, '5192586');
    assert.equal(sessions[0].lineNumber, 1);
    assert.equal(sessions[1].handle, 'photonglitch');
    assert.equal(sessions[1].lineNumber, 2);
    assert.equal(sessions[2].handle, 'AltPilot_3');
    assert.equal(sessions[2].lineNumber, 3);

    const fallbackOnly = scanner.extractLogSessionHandles([
      '<2026-12-30T20:00:01.000Z> [Notice] player session nickname="photonglitch" connected',
    ]);
    assert.equal(fallbackOnly.length, 1);
    assert.equal(fallbackOnly[0].handle, 'photonglitch');
  });

  it('attributes blueprints to separate accounts across mixed LIVE logbackups and preserves dual-owned blueprints', async () => {
    const jdellioLog = [
      '<2026-12-30T18:00:01.000Z> [Notice] <AccountLoginCharacterStatus_Character> Character: createdAt 1 - updatedAt 2 - geid 3 - accountId 1001 - name jdellio - state STATE_CURRENT',
      '<2026-12-30T18:15:00.000Z> [Notice] <SHUDEvent_OnNotification> Added notification "Received Blueprint: Verdict "Rancor" LMG: " [60] to queue.',
      '<2026-12-30T18:20:00.000Z> [Notice] <SHUDEvent_OnNotification> Added notification "Received Blueprint: FR-66: " [61] to queue.',
    ].join('\n');

    const photonLog = [
      '<2026-12-31T02:00:01.000Z> [CompleteAuthentication] {success} Fully authenticated : handle[photonglitch]',
      '<2026-12-31T02:10:00.000Z> [Notice] <SHUDEvent_OnNotification> Added notification "Received Blueprint: Antium Helmet Moss Camo : " [33] to queue.',
      '<2026-12-31T02:12:00.000Z> [Notice] <SHUDEvent_OnNotification> Added notification "Received Blueprint: FR-66: " [34] to queue.',
    ].join('\n');

    const f1 = new File([jdellioLog], 'Game Build(1).log', { type: 'text/plain' });
    const f2 = new File([photonLog], 'Game Build(2).log', { type: 'text/plain' });

    const res = await scanner.scanBlueprintFiles(
      [
        { file: f1, relativePath: 'LIVE/logbackups/Game Build(1).log' },
        { file: f2, relativePath: 'LIVE/logbackups/Game Build(2).log' },
      ],
      SAMPLE_CATALOG,
      undefined,
      { mode: 'directory' },
    );

    assert.equal(res.matches.length, 3);
    assert.equal(res.unknownHandleMatchCount, 0);
    assert.equal(res.detectedHandles.length, 2);

    const byId = new Map(res.matches.map((m) => [m.blueprint.id, m]));
    assert.deepEqual(byId.get('bp-verdict-rancor')?.handles, ['jdellio']);
    assert.deepEqual(byId.get('bp-antium-helmet')?.handles, ['photonglitch']);
    assert.deepEqual(byId.get('bp-fr66')?.handles, ['jdellio', 'photonglitch']);

    const csv = scanner.formatBlueprintScanAuditReport(res, {}, 'csv');
    assert.ok(csv.includes('Player Handles'), 'CSV report header should include Player Handles');
    assert.ok(csv.includes('jdellio; photonglitch'), 'CSV report should list both handles for shared blueprint');
  });

  it('tracks unknown-handle blueprints from plain text exports cleanly', async () => {
    const txt = new File(['Antium Helmet Moss Camo\n'], 'blueprints.txt', { type: 'text/plain' });
    const res = await scanner.scanBlueprintFiles(
      [{ file: txt, relativePath: 'blueprints.txt' }],
      SAMPLE_CATALOG,
      undefined,
      { mode: 'files' },
    );

    assert.equal(res.matches.length, 1);
    assert.deepEqual(res.matches[0].handles, []);
    assert.equal(res.unknownHandleMatchCount, 1);
    assert.equal(res.detectedHandles.length, 0);
  });
});
