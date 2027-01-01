/**
 * Automated Security & Privacy Unit Tests for FleetDock.
 *
 * Run with:
 *   npm run test:security
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

// Import TypeScript modules directly under Node 23+ (`--experimental-strip-types`)
const security = await import('../src/services/security.ts');

describe('security.ts helpers', () => {
  it('enforces strict raster-only image MIME allowlist (blocks SVG)', () => {
    assert.equal(security.isAllowedImageMimeType('image/png'), true);
    assert.equal(security.isAllowedImageMimeType('image/jpeg'), true);
    assert.equal(security.isAllowedImageMimeType('image/webp'), true);
    assert.equal(security.isAllowedImageMimeType('IMAGE/PNG'), true);

    assert.equal(security.isAllowedImageMimeType('image/svg+xml'), false);
    assert.equal(security.isAllowedImageMimeType('text/html'), false);
    assert.equal(security.isAllowedImageMimeType('image/gif'), false);
    assert.equal(security.isAllowedImageMimeType(''), false);
    assert.equal(security.isAllowedImageMimeType(null), false);
  });

  it('validates screenshotStoragePath ownership and blocks cross-account/traversal paths', () => {
    assert.equal(
      security.isValidUserScreenshotPath('uid123', 'users/uid123/screenshots/ship_1.jpg'),
      true,
    );
    assert.equal(
      security.isValidUserScreenshotPath('uid123', 'users/uid123/screenshots/ship-2.webp'),
      true,
    );
    assert.equal(
      security.isValidUserScreenshotPath('uid123', 'users/uid123/screenshots/ship3.png'),
      true,
    );

    // Cross-account confused deputy attack
    assert.equal(
      security.isValidUserScreenshotPath('uid123', 'users/victim999/screenshots/ship_1.jpg'),
      false,
    );
    // Traversal / backslash / nested path / SVG
    assert.equal(
      security.isValidUserScreenshotPath('uid123', 'users/uid123/screenshots/../victim/a.jpg'),
      false,
    );
    assert.equal(
      security.isValidUserScreenshotPath('uid123', 'users/uid123/screenshots/sub/a.jpg'),
      false,
    );
    assert.equal(
      security.isValidUserScreenshotPath('uid123', 'users/uid123/screenshots/xss.svg'),
      false,
    );
  });

  it('sanitizes external, screenshot, avatar, and wiki URLs', () => {
    assert.equal(
      security.sanitizeScreenshotUrl(
        'https://firebasestorage.googleapis.com/v0/b/proj/o/users%2F1%2Fscreenshots%2Fs.jpg?alt=media',
      ) !== undefined,
      true,
    );
    assert.equal(security.sanitizeScreenshotUrl('javascript:alert(1)'), undefined);
    assert.equal(security.sanitizeScreenshotUrl('https://evil.example.com/phish.jpg'), undefined);
    assert.equal(security.sanitizeScreenshotUrl('data:image/svg+xml;base64,PHN2Zz4=', true), undefined);
    assert.equal(
      security.sanitizeScreenshotUrl('data:image/png;base64,iVBORw0KGgo=', true),
      'data:image/png;base64,iVBORw0KGgo=',
    );
    assert.equal(
      security.sanitizeScreenshotUrl('data:image/png;base64,iVBORw0KGgo=', false),
      undefined,
    );

    assert.equal(
      security.sanitizeAvatarUrl('https://lh3.googleusercontent.com/a/avatar123') !== undefined,
      true,
    );
    assert.equal(security.sanitizeAvatarUrl('https://tracker.evil.com/pixel.png'), undefined);

    assert.equal(
      security.sanitizeWikiUrl('https://star-citizen.wiki/FR-66') !== undefined,
      true,
    );
    assert.equal(security.sanitizeWikiUrl('http://star-citizen.wiki/FR-66'), undefined);
    assert.equal(security.sanitizeWikiUrl('https://evil.com/FR-66'), undefined);
  });

  it('neutralizes CSV formula injection prefixes', () => {
    assert.equal(security.escapeCsvCell('=CMD|"/C calc"!A0'), `"'=CMD|""/C calc""!A0"`);
    assert.equal(security.escapeCsvCell('+1+1'), `'+1+1`);
    assert.equal(security.escapeCsvCell('-2+3'), `'-2+3`);
    assert.equal(security.escapeCsvCell('@SUM(A1:A2)'), `'@SUM(A1:A2)`);
    assert.equal(security.escapeCsvCell('  =HYPERLINK("http://evil")'), `"'  =HYPERLINK(""http://evil"")"`);
    assert.equal(security.escapeCsvCell('Aegis Reclaimer'), 'Aegis Reclaimer');
    assert.equal(security.escapeCsvCell('Ship, "Quoted"'), '"Ship, ""Quoted"""');
  });
});

describe('Static security posture checks', () => {
  it('enforces CSP, framing protection, and security headers in firebase.json', () => {
    const config = JSON.parse(readFileSync(join(ROOT, 'firebase.json'), 'utf8'));
    const globalBlock = config.hosting.headers.find((h) => h.source === '**');
    assert.ok(globalBlock, 'firebase.json must define a global ** headers block');

    const map = Object.fromEntries(globalBlock.headers.map((h) => [h.key, h.value]));
    assert.equal(map['X-Frame-Options'], 'DENY');
    assert.equal(map['X-Content-Type-Options'], 'nosniff');
    assert.equal(map['Referrer-Policy'], 'strict-origin-when-cross-origin');
    assert.ok(map['Permissions-Policy'], 'Permissions-Policy must be set');

    const csp = map['Content-Security-Policy'] || '';
    assert.ok(csp.includes("frame-ancestors 'none'"), 'CSP must include frame-ancestors none');
    assert.ok(csp.includes("object-src 'none'"), 'CSP must include object-src none');
    assert.ok(!csp.includes('cdn.jsdelivr.net'), 'CSP should not allow cdn.jsdelivr.net after self-hosting Tesseract');
    assert.ok(!csp.includes("script-src 'self' 'unsafe-inline'"), 'script-src must not allow unsafe-inline');
  });

  it('has no inline <script> tags in index.html', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    const inlineScripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/gi)];
    assert.equal(inlineScripts.length, 0, 'index.html must not contain inline <script> blocks');
    assert.ok(existsSync(join(ROOT, 'public', 'bootstrap.js')), 'public/bootstrap.js must exist');
  });

  it('restricts extension/manifest.json to exact origins (no wildcards)', () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, 'extension', 'manifest.json'), 'utf8'));
    const matches = manifest.content_scripts.flatMap((cs) => cs.matches || []);
    for (const pattern of matches) {
      assert.ok(
        !/\*\.(github\.io|web\.app|firebaseapp\.com)/i.test(pattern),
        `Wildcard host pattern not allowed in extension manifest: ${pattern}`,
      );
    }
    assert.ok(matches.includes('https://fleetdock.space/*'));
  });

  it('has no wildcard user subcollection rule in firebase/firestore.rules and blocks SVG in storage.rules', () => {
    const fsRules = readFileSync(join(ROOT, 'firebase', 'firestore.rules'), 'utf8');
    assert.ok(
      !fsRules.includes('match /users/{userId}/{document=**}'),
      'firestore.rules must not contain wildcard /users/{userId}/{document=**}',
    );
    assert.ok(
      !fsRules.includes('match /users/{userId}/pilots/{document=**}'),
      'firestore.rules must not contain wildcard /users/{userId}/pilots/{document=**}',
    );
    assert.ok(fsRules.includes('match /users/{userId}/ships/{shipId}'));
    assert.ok(fsRules.includes('match /users/{userId}/meta/{metaId}'));
    assert.ok(fsRules.includes('match /users/{userId}/pilots/{pilotId}/ships/{shipId}'));
    assert.ok(fsRules.includes('match /users/{userId}/pilots/{pilotId}/meta/{metaId}'));

    const stRules = readFileSync(join(ROOT, 'firebase', 'storage.rules'), 'utf8');
    assert.ok(!stRules.includes("matches('image/.*')"), 'storage.rules must not match image/.* (allows SVG)');
    assert.ok(stRules.includes("'image/png', 'image/jpeg', 'image/webp'"));
  });

  it('does not reference VITE_ADMIN_EMAILS anywhere in src/ or workflows', () => {
    const firebaseTs = readFileSync(join(ROOT, 'src', 'services', 'firebase.ts'), 'utf8');
    const deployYml = readFileSync(join(ROOT, '.github', 'workflows', 'deploy.yml'), 'utf8');
    assert.ok(!firebaseTs.includes('VITE_ADMIN_EMAILS'));
    assert.ok(!deployYml.includes('VITE_ADMIN_EMAILS'));
  });

  it('self-hosts Tesseract assets and passes Gemini API key via x-goog-api-key header', () => {
    const ocrTs = readFileSync(join(ROOT, 'src', 'services', 'ocrParser.ts'), 'utf8');
    assert.ok(ocrTs.includes("'x-goog-api-key'"), 'Gemini calls must use x-goog-api-key header');
    assert.ok(!ocrTs.includes('?key='), 'Gemini calls must not pass API key in query string');
    assert.ok(ocrTs.includes('workerBlobURL: false'), 'Tesseract worker should avoid blob: URLs');
    assert.ok(
      existsSync(join(ROOT, 'public', 'tesseract', 'lang', 'eng.traineddata.gz')),
      'Self-hosted eng.traineddata.gz must exist',
    );
  });

  it('handles malformed URI encoding safely in router.ts', () => {
    const routerTs = readFileSync(join(ROOT, 'src', 'services', 'router.ts'), 'utf8');
    assert.ok(routerTs.includes('function safeDecodeURIComponent'));
    // Ensure raw decodeURIComponent is only called inside safeDecodeURIComponent
    const matches = [...routerTs.matchAll(/\bdecodeURIComponent\(/g)];
    assert.equal(matches.length, 1, 'decodeURIComponent should only be called inside safeDecodeURIComponent');
  });
});
