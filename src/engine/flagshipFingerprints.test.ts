import test from 'node:test';
import assert from 'node:assert/strict';
import { FLAGSHIP_FINGERPRINT_PRESETS } from '../data/flagshipFingerprints.ts';
import { sanitizeFingerprintPayload, selectMissingFlagshipPresets } from './accountVaultLogic.ts';
import { generateRandomDeviceFingerprint } from './omniLogic.ts';

test('FLAGSHIP_FINGERPRINT_PRESETS contains exactly 100 unique modern flagship devices', () => {
  assert.equal(FLAGSHIP_FINGERPRINT_PRESETS.length, 100);

  const names = new Set<string>();
  const validPlatforms = new Set(['Android', 'iOS', 'Desktop', 'macOS', 'Web']);
  const counts: Record<string, number> = {};

  for (const fp of FLAGSHIP_FINGERPRINT_PRESETS) {
    assert.ok(fp.name.trim().length > 0);
    assert.ok(!names.has(fp.name), `Duplicate fingerprint name: ${fp.name}`);
    names.add(fp.name);

    assert.ok(validPlatforms.has(fp.platform), `Invalid platform: ${fp.platform}`);
    counts[fp.platform] = (counts[fp.platform] ?? 0) + 1;

    // Passes backend sanitizer strictly
    const clean = sanitizeFingerprintPayload(fp);
    assert.equal(clean.platform, fp.platform);
    assert.ok(clean.deviceModel.length > 0);
    assert.ok(clean.systemVersion.length > 0);
    assert.ok(clean.appVersion.length > 0);
    assert.ok(clean.langPack.length > 0);
    assert.ok(clean.timezone.includes('/') || clean.timezone === 'UTC');

    const meta = JSON.parse(clean.paramsJson) as { brand?: string; year?: number; tier?: string; screen?: string };
    assert.equal(meta.tier, 'flagship');
    assert.ok(meta.brand && meta.brand.length > 0);
    assert.ok(typeof meta.year === 'number' && meta.year >= 2022);
    assert.ok(meta.screen && /^\d+x\d+$/.test(meta.screen));
  }

  assert.equal(counts.Android, 45);
  assert.equal(counts.iOS, 25);
  assert.equal(counts.macOS, 12);
  assert.equal(counts.Desktop, 12);
  assert.equal(counts.Web, 6);
});

test('selectMissingFlagshipPresets is idempotent and skips duplicates case-insensitively', () => {
  const firstTwo = FLAGSHIP_FINGERPRINT_PRESETS.slice(0, 2);
  const missing = selectMissingFlagshipPresets([firstTwo[0].name.toLowerCase()], firstTwo);
  assert.equal(missing.length, 1);
  assert.equal(missing[0].name, firstTwo[1].name);
});

test('generateRandomDeviceFingerprint rotates across all 100 flagship presets', () => {
  const seenModels = new Set<string>();
  for (let i = 0; i < 100; i++) {
    const fp = generateRandomDeviceFingerprint(i);
    assert.ok(fp.deviceModel.length > 0);
    seenModels.add(fp.deviceModel);
  }
  assert.ok(seenModels.size >= 85, `Expected broad diversity, got ${seenModels.size}`);
});
