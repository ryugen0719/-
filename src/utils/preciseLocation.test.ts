import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyLocationPrecision,
  formatLocationAccuracyLabel,
  selectBestGpsEstimate,
  type GpsSample,
} from './preciseLocation';

test('selectBestGpsEstimate discards coarse cold-start cell-tower fix in favor of sharp GPS lock', () => {
  const samples: GpsSample[] = [
    // Cold-start Wi-Fi/cell fix 180m off with ±240m accuracy
    { lat: 35.6155, lng: 139.6285, accuracyMeters: 240, timestampMs: 1000 },
    // Converging fix ±32m
    { lat: 35.6139, lng: 139.6286, accuracyMeters: 32, timestampMs: 2200 },
    // Sharp GPS lock ±6m
    { lat: 35.6138, lng: 139.6285, accuracyMeters: 6, timestampMs: 3400 },
    // Second sharp GPS lock ±8m very close
    { lat: 35.61382, lng: 139.62852, accuracyMeters: 8, timestampMs: 4200 },
  ];

  const est = selectBestGpsEstimate(samples);
  assert.ok(est);
  assert.equal(est.accuracyMeters, 6);
  assert.equal(est.quality, 'high');
  assert.equal(est.sampleCount, 4);
  // Weighted centroid should stay tightly near 35.613807, 139.628507 (ignoring the 240m outlier)
  assert.ok(Math.abs(est.lat - 35.613807) < 0.00002);
  assert.ok(Math.abs(est.lng - 139.628507) < 0.00002);
});

test('selectBestGpsEstimate rejects null-island (0,0) and non-finite readings', () => {
  const est = selectBestGpsEstimate([
    { lat: 0, lng: 0, accuracyMeters: 5, timestampMs: 1000 },
    { lat: Number.NaN, lng: 139.6, accuracyMeters: 5, timestampMs: 1200 },
  ]);
  assert.equal(est, null);
});

test('classifyLocationPrecision and formatLocationAccuracyLabel communicate clarity', () => {
  assert.equal(classifyLocationPrecision(7), 'high');
  assert.equal(classifyLocationPrecision(25), 'medium');
  assert.equal(classifyLocationPrecision(75), 'low');

  assert.match(formatLocationAccuracyLabel(7, 'gps'), /高精度GPS.*±7m/);
  assert.match(formatLocationAccuracyLabel(75, 'gps'), /誤差大きめ.*±75m/);
  assert.match(formatLocationAccuracyLabel(5, 'exif'), /写真の撮影位置.*±5m/);
  assert.match(formatLocationAccuracyLabel(null, 'manual'), /地図で位置を指定済/);
  assert.match(formatLocationAccuracyLabel(null, 'default'), /仮の基準位置/);
});
