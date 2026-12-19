export interface ExtractedExifMetadata {
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  capturedAtIso?: string;
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  const end = Math.min(view.byteLength, offset + length);
  for (let i = offset; i < end; i++) {
    const code = view.getUint8(i);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

function readRational(view: DataView, offset: number, littleEndian: boolean): number | null {
  if (offset < 0 || offset + 8 > view.byteLength) return null;
  const num = view.getUint32(offset, littleEndian);
  const den = view.getUint32(offset + 4, littleEndian);
  if (den === 0) return null;
  return num / den;
}

function parseExifDateTime(raw: string): string | undefined {
  // Standard EXIF format: "YYYY:MM:DD HH:MM:SS"
  const match = raw.trim().match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/);
  if (!match) return undefined;
  const [, year, month, day, hour, minute, second] = match;
  const date = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  );
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString();
}

function readIfdEntries(
  view: DataView,
  tiffStart: number,
  ifdOffset: number,
  littleEndian: boolean,
): Map<number, { type: number; count: number; valueOffset: number; rawValueOffsetField: number }> {
  const map = new Map<
    number,
    { type: number; count: number; valueOffset: number; rawValueOffsetField: number }
  >();
  const start = tiffStart + ifdOffset;
  if (start < 0 || start + 2 > view.byteLength) return map;
  const count = view.getUint16(start, littleEndian);
  for (let i = 0; i < count; i++) {
    const entryOffset = start + 2 + i * 12;
    if (entryOffset + 12 > view.byteLength) break;
    const tag = view.getUint16(entryOffset, littleEndian);
    const type = view.getUint16(entryOffset + 2, littleEndian);
    const valCount = view.getUint32(entryOffset + 4, littleEndian);
    const rawValueOffsetField = entryOffset + 8;
    const valueOffset = tiffStart + view.getUint32(rawValueOffsetField, littleEndian);
    map.set(tag, { type, count: valCount, valueOffset, rawValueOffsetField });
  }
  return map;
}

function dmsToDecimal(
  degrees: number,
  minutes: number,
  seconds: number,
  ref: string,
): number | undefined {
  if (!Number.isFinite(degrees) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return undefined;
  }
  const absVal = degrees + minutes / 60 + seconds / 3600;
  const sign = ref === 'S' || ref === 'W' ? -1 : 1;
  const result = Number((absVal * sign).toFixed(6));
  if (!Number.isFinite(result)) return undefined;
  return result;
}

/**
 * Extracts GPS coordinates and original capture timestamp from a JPEG ArrayBuffer
 * before Canvas re-encoding strips EXIF metadata for privacy.
 * Never throws; returns null when EXIF/GPS is absent or file is not a JPEG.
 */
export function extractExifFromJpegBuffer(buffer: ArrayBuffer): ExtractedExifMetadata | null {
  try {
    if (buffer.byteLength < 12) return null;
    const view = new DataView(buffer);
    // Check JPEG SOI marker 0xFFD8
    if (view.getUint16(0, false) !== 0xffd8) return null;

    let offset = 2;
    while (offset + 4 <= view.byteLength) {
      if (view.getUint8(offset) !== 0xff) break;
      const marker = view.getUint8(offset + 1);
      // SOS (Start of Scan) or EOI -> stop scanning headers
      if (marker === 0xda || marker === 0xd9) break;
      const segmentLength = view.getUint16(offset + 2, false);
      if (segmentLength < 2 || offset + 2 + segmentLength > view.byteLength) break;

      // APP1 marker (0xE1) with "Exif\0\0"
      if (marker === 0xe1 && segmentLength >= 16) {
        const header = readAscii(view, offset + 4, 6);
        if (header === 'Exif') {
          const tiffStart = offset + 10;
          if (tiffStart + 8 > view.byteLength) return null;
          const byteOrder = readAscii(view, tiffStart, 2);
          if (byteOrder !== 'II' && byteOrder !== 'MM') return null;
          const littleEndian = byteOrder === 'II';
          if (view.getUint16(tiffStart + 2, littleEndian) !== 42) return null;

          const firstIfdOffset = view.getUint32(tiffStart + 4, littleEndian);
          const ifd0 = readIfdEntries(view, tiffStart, firstIfdOffset, littleEndian);

          const result: ExtractedExifMetadata = {};

          // Check Exif sub-IFD (tag 0x8769) for DateTimeOriginal (0x9003)
          const exifPointer = ifd0.get(0x8769);
          if (exifPointer) {
            const subIfdOffset = view.getUint32(exifPointer.rawValueOffsetField, littleEndian);
            const exifIfd = readIfdEntries(view, tiffStart, subIfdOffset, littleEndian);
            const dtEntry = exifIfd.get(0x9003) ?? exifIfd.get(0x9004);
            if (dtEntry && dtEntry.count >= 19) {
              const dtStr = readAscii(view, dtEntry.valueOffset, dtEntry.count);
              const parsedIso = parseExifDateTime(dtStr);
              if (parsedIso) result.capturedAtIso = parsedIso;
            }
          }

          // Fallback to IFD0 DateTime (0x0132)
          if (!result.capturedAtIso) {
            const dt0 = ifd0.get(0x0132);
            if (dt0 && dt0.count >= 19) {
              const parsedIso = parseExifDateTime(readAscii(view, dt0.valueOffset, dt0.count));
              if (parsedIso) result.capturedAtIso = parsedIso;
            }
          }

          // Check GPS sub-IFD (tag 0x8825)
          const gpsPointer = ifd0.get(0x8825);
          if (gpsPointer) {
            const gpsOffset = view.getUint32(gpsPointer.rawValueOffsetField, littleEndian);
            const gpsIfd = readIfdEntries(view, tiffStart, gpsOffset, littleEndian);

            const latRefEntry = gpsIfd.get(0x0001);
            const latEntry = gpsIfd.get(0x0002);
            const lngRefEntry = gpsIfd.get(0x0003);
            const lngEntry = gpsIfd.get(0x0004);

            if (latRefEntry && latEntry && lngRefEntry && lngEntry) {
              const latRef = readAscii(view, latRefEntry.rawValueOffsetField, 2).toUpperCase();
              const lngRef = readAscii(view, lngRefEntry.rawValueOffsetField, 2).toUpperCase();

              const latD = readRational(view, latEntry.valueOffset, littleEndian);
              const latM = readRational(view, latEntry.valueOffset + 8, littleEndian);
              const latS = readRational(view, latEntry.valueOffset + 16, littleEndian);

              const lngD = readRational(view, lngEntry.valueOffset, littleEndian);
              const lngM = readRational(view, lngEntry.valueOffset + 8, littleEndian);
              const lngS = readRational(view, lngEntry.valueOffset + 16, littleEndian);

              if (
                latD !== null &&
                latM !== null &&
                latS !== null &&
                lngD !== null &&
                lngM !== null &&
                lngS !== null
              ) {
                const lat = dmsToDecimal(latD, latM, latS, latRef);
                const lng = dmsToDecimal(lngD, lngM, lngS, lngRef);
                if (
                  lat !== undefined &&
                  lng !== undefined &&
                  lat >= -90 &&
                  lat <= 90 &&
                  lng >= -180 &&
                  lng <= 180 &&
                  !(lat === 0 && lng === 0)
                ) {
                  result.latitude = lat;
                  result.longitude = lng;

                  // Optional EXIF GPSHPositioningError (tag 0x001F, rational meters — written by iOS/Android)
                  const hErrEntry = gpsIfd.get(0x001f);
                  if (hErrEntry) {
                    const hErr = readRational(view, hErrEntry.valueOffset, littleEndian);
                    if (hErr !== null && Number.isFinite(hErr) && hErr > 0 && hErr <= 5000) {
                      result.accuracyMeters = Math.round(hErr * 10) / 10;
                    }
                  }
                }
              }
            }
          }

          if (
            result.latitude !== undefined ||
            result.longitude !== undefined ||
            result.capturedAtIso !== undefined
          ) {
            return result;
          }
          return null;
        }
      }

      offset += 2 + segmentLength;
    }

    return null;
  } catch {
    return null;
  }
}
