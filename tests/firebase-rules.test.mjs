/**
 * Automated Firestore & Storage Security Rules Tests for FleetDock.
 *
 * Zero-dependency test suite using Node's built-in `node:test` and `fetch` against
 * the local Firebase Firestore (127.0.0.1:8080) and Storage (127.0.0.1:9199) Emulators,
 * using the tracked template rules (`firebase/firestore.rules` & `firebase/storage.rules`
 * where admin email is `you@example.com`).
 *
 * Run with:
 *   npm run test:rules
 * (Requires Java 21+ for the Firebase Emulators)
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

const PROJECT_ID = 'fleetdock-rules-test';
const BUCKET = `${PROJECT_ID}.appspot.com`;
const ADMIN_EMAIL = 'you@example.com';

const FS_BASE = `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const FS_EMULATOR = `http://127.0.0.1:8080/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const ST_BASE = `http://127.0.0.1:9199/v0/b/${BUCKET}/o`;

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj)).toString('base64url');
}

function makeEmulatorJwt({ uid, email, email_verified = true }) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'none', typ: 'JWT' };
  const payload = {
    iss: `https://securetoken.google.com/${PROJECT_ID}`,
    aud: PROJECT_ID,
    auth_time: now,
    user_id: uid,
    sub: uid,
    iat: now,
    exp: now + 3600,
    email,
    email_verified,
    firebase: { sign_in_provider: 'google.com' },
  };
  return `${b64url(header)}.${b64url(payload)}.`;
}

function authHeaders(token) {
  if (!token) return {};
  return { Authorization: `Bearer ${token}` };
}

function toFsValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') return { integerValue: String(Math.trunc(val)) };
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(toFsValue) } };
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) fields[k] = toFsValue(v);
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFsDoc(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) fields[k] = toFsValue(v);
  return { fields };
}

async function fsGet(path, token) {
  return fetch(`${FS_BASE}/${path}`, { headers: authHeaders(token) });
}

async function fsSet(path, data, token) {
  return fetch(`${FS_BASE}/${path}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(toFsDoc(data)),
  });
}

async function fsDelete(path, token) {
  return fetch(`${FS_BASE}/${path}`, {
    method: 'DELETE',
    headers: authHeaders(token),
  });
}

async function fsRunQuery(structuredQuery, token) {
  return fetch(`${FS_BASE}:runQuery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({ structuredQuery }),
  });
}

async function stUpload(objectPath, bytes, contentType, token) {
  const url = `${ST_BASE}?uploadType=media&name=${encodeURIComponent(objectPath)}`;
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': contentType, ...authHeaders(token) },
    body: bytes,
  });
}

async function stGet(objectPath, token) {
  const url = `${ST_BASE}/${encodeURIComponent(objectPath)}?alt=media`;
  return fetch(url, { headers: authHeaders(token) });
}

async function stDelete(objectPath, token) {
  const url = `${ST_BASE}/${encodeURIComponent(objectPath)}`;
  return fetch(url, { method: 'DELETE', headers: authHeaders(token) });
}

const ALICE = makeEmulatorJwt({ uid: 'userA', email: 'alice@example.com', email_verified: true });
const BLOCKED = makeEmulatorJwt({
  uid: 'userBlocked',
  email: 'blocked@example.com',
  email_verified: true,
});
const ADMIN_VERIFIED = makeEmulatorJwt({
  uid: 'adminReal',
  email: ADMIN_EMAIL,
  email_verified: true,
});
const ADMIN_UNVERIFIED = makeEmulatorJwt({
  uid: 'adminFake',
  email: ADMIN_EMAIL,
  email_verified: false,
});

beforeEach(async () => {
  // Wipe Firestore emulator
  const clearRes = await fetch(FS_EMULATOR, { method: 'DELETE' });
  assert.equal(clearRes.ok, true, 'Firestore emulator must be running on 127.0.0.1:8080');

  // Seed baseline docs using Emulator admin bypass (`Authorization: Bearer owner`)
  const OWNER = 'owner';
  await fsSet(
    'appConfig/wikiData',
    { pinnedVersion: null, cacheEpoch: 1, lastSyncedAt: '2026-12-31T00:00:00.000Z' },
    OWNER,
  );
  await fsSet('admin/access', { ok: true }, OWNER);
  await fsSet('admin/wikiDataAudit', { lastSyncedBy: ADMIN_EMAIL, notes: 'internal' }, OWNER);
  await fsSet(
    'admin/moderation/users/userA',
    { uid: 'userA', adminNotes: 'private admin note' },
    OWNER,
  );
  await fsSet(
    'users/userA',
    { uid: 'userA', email: 'alice@example.com', shipCount: 1, blocked: false },
    OWNER,
  );
  await fsSet(
    'users/userA/ships/ship1',
    { id: 'ship1', name: 'Aegis Reclaimer', screenshotStoragePath: 'users/userA/screenshots/ship1.jpg' },
    OWNER,
  );
  await fsSet('users/userA/meta/state', { shoppingList: [] }, OWNER);
  await fsSet(
    'users/userB',
    { uid: 'userB', email: 'bob@example.com', shipCount: 1, blocked: false },
    OWNER,
  );
  await fsSet(
    'users/userB/ships/shipB1',
    { id: 'shipB1', name: 'Drake Corsair', screenshotStoragePath: 'users/userB/screenshots/shipB1.png' },
    OWNER,
  );
  await fsSet(
    'users/userBlocked',
    { uid: 'userBlocked', email: 'blocked@example.com', blocked: true, blockedReason: 'Spam' },
    OWNER,
  );
  await fsSet('users/userBlocked/ships/shipC1', { id: 'shipC1', name: 'Aurora MR' }, OWNER);

  // Seed User B's screenshot in Storage emulator
  await stUpload(
    'users/userB/screenshots/shipB1.png',
    new Uint8Array([137, 80, 78, 71]),
    'image/png',
    OWNER,
  );
});

describe('Firestore Security Rules', () => {
  it('allows anonymous read of appConfig/wikiData but denies private/admin docs', async () => {
    assert.equal((await fsGet('appConfig/wikiData')).status, 200);
    assert.equal((await fsSet('appConfig/wikiData', { cacheEpoch: 99 })).status, 403);
    assert.equal((await fsGet('users/userA')).status, 403);
    assert.equal((await fsGet('users')).status, 403);
    assert.equal((await fsGet('users/userA/ships/ship1')).status, 403);
    assert.equal((await fsGet('users/userA/meta/state')).status, 403);
    assert.equal((await fsGet('admin/access')).status, 403);
    assert.equal((await fsGet('admin/wikiDataAudit')).status, 403);
    assert.equal((await fsGet('admin/moderation/users/userA')).status, 403);
  });

  it('enforces cross-account isolation between User A and User B', async () => {
    // Own reads & writes succeed
    assert.equal((await fsGet('users/userA', ALICE)).status, 200);
    assert.equal((await fsGet('users/userA/ships/ship1', ALICE)).status, 200);
    assert.equal((await fsGet('users/userA/meta/state', ALICE)).status, 200);
    assert.equal((await fsSet('users/userA/meta/stockCache', { profiles: {} }, ALICE)).status, 200);

    // Cross-account reads, queries, collection-group queries, writes, deletes denied
    assert.equal((await fsGet('users/userB', ALICE)).status, 403);
    assert.equal((await fsGet('users', ALICE)).status, 403);
    assert.equal((await fsGet('users/userB/ships/shipB1', ALICE)).status, 403);
    assert.equal((await fsGet('users/userB/ships', ALICE)).status, 403);
    assert.equal(
      (await fsRunQuery({ from: [{ collectionId: 'ships', allDescendants: true }] }, ALICE)).status,
      403,
    );
    assert.equal((await fsSet('users/userB/ships/injected', { name: 'X' }, ALICE)).status, 403);
    assert.equal((await fsDelete('users/userB/ships/shipB1', ALICE)).status, 403);

    // Admin docs denied
    assert.equal((await fsGet('admin/access', ALICE)).status, 403);
    assert.equal((await fsGet('admin/wikiDataAudit', ALICE)).status, 403);
    assert.equal((await fsGet('admin/moderation/users/userA', ALICE)).status, 403);
  });

  it('blocks arbitrary subcollections, invalid meta IDs, admin-field tampering, and spoofing', async () => {
    assert.equal((await fsSet('users/userA/evilCol/doc1', { x: 1 }, ALICE)).status, 403);
    assert.equal((await fsSet('users/userA/meta/arbitrary', { x: 1 }, ALICE)).status, 403);

    assert.equal(
      (await fsSet('users/userA', { uid: 'userA', email: 'alice@example.com', role: 'admin' }, ALICE))
        .status,
      403,
    );
    assert.equal(
      (await fsSet('users/userA', { uid: 'userA', email: 'alice@example.com', blocked: true }, ALICE))
        .status,
      403,
    );
    assert.equal(
      (await fsSet('users/userA', { uid: 'userB', email: 'alice@example.com' }, ALICE)).status,
      403,
    );
    assert.equal(
      (await fsSet('users/userA', { uid: 'userA', email: 'victim@example.com' }, ALICE)).status,
      403,
    );

    assert.equal(
      (await fsSet('users/userA', { uid: 'userA', email: 'alice@example.com', shipCount: 2 }, ALICE))
        .status,
      200,
    );
  });

  it('prevents confused-deputy screenshotStoragePath injection on ship writes', async () => {
    assert.equal(
      (
        await fsSet(
          'users/userA/ships/ship2',
          { id: 'ship2', name: 'Gladius', screenshotStoragePath: 'users/userB/screenshots/shipB1.png' },
          ALICE,
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await fsSet(
          'users/userA/ships/ship2',
          {
            id: 'ship2',
            name: 'Gladius',
            screenshotStoragePath: 'users/userA/screenshots/../../userB/screenshots/shipB1.png',
          },
          ALICE,
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await fsSet(
          'users/userA/ships/ship2',
          { id: 'ship2', name: 'Gladius', screenshotStoragePath: 'users/userA/screenshots/xss.svg' },
          ALICE,
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await fsSet(
          'users/userA/ships/ship2',
          { id: 'ship2', name: 'Gladius', screenshotStoragePath: 'users/userA/screenshots/ship2.webp' },
          ALICE,
        )
      ).status,
      200,
    );
  });

  it('enforces multi-pilot roster & alt subcollection isolation and validation', async () => {
    // Owner can write valid pilot roster at users/userA/meta/pilots
    assert.equal(
      (
        await fsSet(
          'users/userA/meta/pilots',
          {
            pilots: [
              { id: 'primary', handle: 'jdellio', accent: 'vermilion', isPrimary: true },
              { id: 'photonglitch', handle: 'photonglitch', accent: 'sky', isPrimary: false },
            ],
            activePilotId: 'primary',
            updatedAt: '2027-01-01T00:00:00.000Z',
          },
          ALICE,
        )
      ).status,
      200,
    );

    // Owner can write alt pilot ship (with valid storage path) and alt meta/state
    assert.equal(
      (
        await fsSet(
          'users/userA/pilots/photonglitch/ships/altShip1',
          {
            id: 'altShip1',
            name: 'Drake Vulture',
            screenshotStoragePath: 'users/userA/screenshots/p_photonglitch_altShip1.jpg',
          },
          ALICE,
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await fsSet(
          'users/userA/pilots/photonglitch/meta/state',
          { shoppingList: [], progression: { ownedBlueprints: {} } },
          ALICE,
        )
      ).status,
      200,
    );

    // Invalid alt metaId (only 'state' allowed) and invalid pilotId (uppercase/bad chars) denied
    assert.equal(
      (await fsSet('users/userA/pilots/photonglitch/meta/arbitrary', { bad: true }, ALICE)).status,
      403,
    );
    assert.equal(
      (await fsSet('users/userA/pilots/INVALID_UPPER/meta/state', { bad: true }, ALICE)).status,
      403,
    );

    // Confused-deputy screenshotStoragePath inside alt pilot ship denied
    assert.equal(
      (
        await fsSet(
          'users/userA/pilots/photonglitch/ships/altShip2',
          {
            id: 'altShip2',
            name: 'Cutlass Black',
            screenshotStoragePath: 'users/userB/screenshots/shipB1.png',
          },
          ALICE,
        )
      ).status,
      403,
    );

    // Cross-account access to another user's alt pilot denied
    assert.equal((await fsGet('users/userB/pilots/alt1/ships/s1', ALICE)).status, 403);
    assert.equal(
      (await fsSet('users/userB/pilots/alt1/meta/state', { shoppingList: [] }, ALICE)).status,
      403,
    );

    // Blocked user denied access to their own alt pilot subcollections and pilot roster
    assert.equal(
      (
        await fsSet(
          'users/userBlocked/meta/pilots',
          { pilots: [{ id: 'primary', handle: 'x' }], activePilotId: 'primary' },
          BLOCKED,
        )
      ).status,
      403,
    );
    assert.equal(
      (await fsSet('users/userBlocked/pilots/alt1/meta/state', { shoppingList: [] }, BLOCKED))
        .status,
      403,
    );
  });

  it('locks out blocked users while keeping verified admin access working', async () => {
    assert.equal((await fsGet('users/userBlocked', BLOCKED)).status, 200);
    assert.equal(
      (await fsSet('users/userBlocked', { uid: 'userBlocked', shipCount: 0 }, BLOCKED)).status,
      403,
    );
    assert.equal((await fsGet('users/userBlocked/ships/shipC1', BLOCKED)).status, 403);
    assert.equal((await fsSet('users/userBlocked/meta/state', {}, BLOCKED)).status, 403);

    // Unverified admin denied
    assert.equal((await fsGet('admin/access', ADMIN_UNVERIFIED)).status, 403);
    assert.equal((await fsSet('appConfig/wikiData', { cacheEpoch: 2 }, ADMIN_UNVERIFIED)).status, 403);

    // Verified admin allowed
    assert.equal((await fsGet('admin/access', ADMIN_VERIFIED)).status, 200);
    assert.equal((await fsGet('admin/wikiDataAudit', ADMIN_VERIFIED)).status, 200);
    assert.equal((await fsGet('admin/moderation/users/userA', ADMIN_VERIFIED)).status, 200);
    assert.equal(
      (await fsRunQuery({ from: [{ collectionId: 'ships', allDescendants: true }] }, ADMIN_VERIFIED))
        .status,
      200,
    );
    assert.equal((await fsSet('appConfig/wikiData', { cacheEpoch: 2 }, ADMIN_VERIFIED)).status, 200);
  });
});

describe('Firebase Storage Security Rules', () => {
  it('allows owner raster uploads and blocks SVG, cross-account, blocked, and anonymous access', async () => {
    const tinyPng = new Uint8Array([137, 80, 78, 71]);
    const tinySvg = new TextEncoder().encode('<svg onload="alert(1)"></svg>');

    assert.equal((await stGet('users/userB/screenshots/shipB1.png')).status, 403);
    assert.equal(
      (await stUpload('users/userA/screenshots/anon.png', tinyPng, 'image/png')).status,
      403,
    );

    assert.equal(
      (await stUpload('users/userA/screenshots/ok.png', tinyPng, 'image/png', ALICE)).status,
      200,
    );
    assert.equal(
      (await stUpload('users/userA/screenshots/xss.svg', tinySvg, 'image/svg+xml', ALICE)).status,
      403,
    );
    assert.equal((await stUpload('public/hack.png', tinyPng, 'image/png', ALICE)).status, 403);

    assert.equal((await stGet('users/userB/screenshots/shipB1.png', ALICE)).status, 403);
    assert.equal((await stDelete('users/userB/screenshots/shipB1.png', ALICE)).status, 403);

    assert.equal(
      (await stUpload('users/userBlocked/screenshots/c.png', tinyPng, 'image/png', BLOCKED)).status,
      403,
    );

    assert.equal((await stGet('users/userB/screenshots/shipB1.png', ADMIN_VERIFIED)).status, 200);
    assert.equal((await stDelete('users/userB/screenshots/shipB1.png', ADMIN_VERIFIED)).status, 204);
  });
});
