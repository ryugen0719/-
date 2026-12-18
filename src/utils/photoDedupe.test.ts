import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBufferSha256Hex,
  filterDuplicateHashedFiles,
  formatDuplicateNotice,
} from './photoDedupe';

test('computeBufferSha256Hex returns deterministic 64-char lowercase hex hash', async () => {
  const a = new TextEncoder().encode('machitrace-photo-bytes-1');
  const b = new TextEncoder().encode('machitrace-photo-bytes-1');
  const c = new TextEncoder().encode('machitrace-photo-bytes-2');

  const ha = await computeBufferSha256Hex(a);
  const hb = await computeBufferSha256Hex(b);
  const hc = await computeBufferSha256Hex(c);

  assert.match(ha, /^[a-f0-9]{64}$/);
  assert.equal(ha, hb);
  assert.notEqual(ha, hc);
});

test('filterDuplicateHashedFiles excludes both batch duplicates and existing saved hashes', () => {
  const existing = new Set(['aaaa', 'bbbb']);
  const incoming = [
    { name: 'dup-saved.jpg', hash: 'aaaa' },
    { name: 'fresh-1.jpg', hash: 'cccc' },
    { name: 'fresh-1-copy.jpg', hash: 'cccc' },
    { name: 'fresh-2.jpg', hash: 'dddd' },
    { name: 'dup-saved-2.jpg', hash: 'BBBB' },
  ];

  const res = filterDuplicateHashedFiles(incoming, existing);
  assert.deepEqual(
    res.unique.map((x) => x.name),
    ['fresh-1.jpg', 'fresh-2.jpg'],
  );
  assert.equal(res.duplicateExisting, 2);
  assert.equal(res.duplicateWithinBatch, 1);
  assert.equal(res.totalDuplicates, 3);

  const notice = formatDuplicateNotice(res);
  assert.ok(notice?.includes('3枚'));
  assert.ok(notice?.includes('登録済み・追加済みと一致 2枚'));
  assert.ok(notice?.includes('選択内の重複 1枚'));
});

test('formatDuplicateNotice returns null when no duplicates exist', () => {
  assert.equal(
    formatDuplicateNotice({ duplicateWithinBatch: 0, duplicateExisting: 0, totalDuplicates: 0 }),
    null,
  );
});
