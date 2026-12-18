import test from 'node:test';
import assert from 'node:assert/strict';
import { extractExifFromJpegBuffer } from './exifReader';

function buildMinimalExifJpeg(options: {
  littleEndian: boolean;
  lat?: [number, number, number, 'N' | 'S'];
  lng?: [number, number, number, 'E' | 'W'];
  dateTime?: string;
}): ArrayBuffer {
  const le = options.littleEndian;
  const buf = new ArrayBuffer(512);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  const writeStr = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      bytes[offset + i] = text.charCodeAt(i);
    }
  };

  // JPEG SOI + APP1
  view.setUint16(0, 0xffd8, false);
  view.setUint16(2, 0xffe1, false);
  view.setUint16(4, 480, false);
  writeStr(6, 'Exif');
  bytes[10] = 0;
  bytes[11] = 0;

  const tiff = 12;
  writeStr(tiff, le ? 'II' : 'MM');
  view.setUint16(tiff + 2, 42, le);
  view.setUint32(tiff + 4, 8, le); // IFD0 starts at tiff + 8

  // IFD0: 2 entries -> Exif IFD (0x8769) at offset 80, GPS IFD (0x8825) at offset 160
  const ifd0 = tiff + 8;
  view.setUint16(ifd0, 2, le);
  // Entry 0: Exif pointer
  view.setUint16(ifd0 + 2, 0x8769, le);
  view.setUint16(ifd0 + 4, 4, le);
  view.setUint32(ifd0 + 6, 1, le);
  view.setUint32(ifd0 + 10, 80, le);
  // Entry 1: GPS pointer
  view.setUint16(ifd0 + 14, 0x8825, le);
  view.setUint16(ifd0 + 16, 4, le);
  view.setUint32(ifd0 + 18, 1, le);
  view.setUint32(ifd0 + 22, 160, le);

  // Exif IFD at tiff + 80
  const exifIfd = tiff + 80;
  if (options.dateTime) {
    view.setUint16(exifIfd, 1, le);
    view.setUint16(exifIfd + 2, 0x9003, le);
    view.setUint16(exifIfd + 4, 2, le);
    view.setUint32(exifIfd + 6, 20, le);
    view.setUint32(exifIfd + 10, 120, le);
    writeStr(tiff + 120, options.dateTime);
  } else {
    view.setUint16(exifIfd, 0, le);
  }

  // GPS IFD at tiff + 160
  const gpsIfd = tiff + 160;
  if (options.lat && options.lng) {
    view.setUint16(gpsIfd, 4, le);
    // Tag 1: LatRef
    view.setUint16(gpsIfd + 2, 0x0001, le);
    view.setUint16(gpsIfd + 4, 2, le);
    view.setUint32(gpsIfd + 6, 2, le);
    writeStr(gpsIfd + 10, options.lat[3]);
    // Tag 2: Lat (3 rationals at offset 260)
    view.setUint16(gpsIfd + 14, 0x0002, le);
    view.setUint16(gpsIfd + 16, 5, le);
    view.setUint32(gpsIfd + 18, 3, le);
    view.setUint32(gpsIfd + 22, 260, le);
    // Tag 3: LngRef
    view.setUint16(gpsIfd + 26, 0x0003, le);
    view.setUint16(gpsIfd + 28, 2, le);
    view.setUint32(gpsIfd + 30, 2, le);
    writeStr(gpsIfd + 34, options.lng[3]);
    // Tag 4: Lng (3 rationals at offset 290)
    view.setUint16(gpsIfd + 38, 0x0004, le);
    view.setUint16(gpsIfd + 40, 5, le);
    view.setUint32(gpsIfd + 42, 3, le);
    view.setUint32(gpsIfd + 46, 290, le);

    const writeRationals = (off: number, d: number, m: number, s: number) => {
      view.setUint32(off, d, le);
      view.setUint32(off + 4, 1, le);
      view.setUint32(off + 8, m, le);
      view.setUint32(off + 12, 1, le);
      view.setUint32(off + 16, Math.round(s * 100), le);
      view.setUint32(off + 20, 100, le);
    };
    writeRationals(tiff + 260, options.lat[0], options.lat[1], options.lat[2]);
    writeRationals(tiff + 290, options.lng[0], options.lng[1], options.lng[2]);
  } else {
    view.setUint16(gpsIfd, 0, le);
  }

  return buf;
}

test('extractExifFromJpegBuffer extracts GPS and DateTimeOriginal (Little Endian)', () => {
  const buf = buildMinimalExifJpeg({
    littleEndian: true,
    lat: [35, 41, 22.2, 'N'],
    lng: [139, 41, 30.12, 'E'],
    dateTime: '2026:05:12 09:30:15',
  });
  const res = extractExifFromJpegBuffer(buf);
  assert.ok(res);
  assert.ok(Math.abs((res.latitude ?? 0) - 35.6895) < 0.0005);
  assert.ok(Math.abs((res.longitude ?? 0) - 139.6917) < 0.0005);
  assert.ok(res.capturedAtIso);
  assert.equal(new Date(res.capturedAtIso).getFullYear(), 2026);
});

test('extractExifFromJpegBuffer supports Big Endian and South/West hemispheres', () => {
  const buf = buildMinimalExifJpeg({
    littleEndian: false,
    lat: [33, 52, 7.68, 'S'],
    lng: [151, 12, 33.48, 'W'],
  });
  const res = extractExifFromJpegBuffer(buf);
  assert.ok(res);
  assert.ok((res.latitude ?? 0) < -33.8);
  assert.ok((res.longitude ?? 0) < -151.2);
});

test('extractExifFromJpegBuffer returns null safely on non-JPEG data', () => {
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(extractExifFromJpegBuffer(pngBytes.buffer), null);
  assert.equal(extractExifFromJpegBuffer(new ArrayBuffer(0)), null);
});
