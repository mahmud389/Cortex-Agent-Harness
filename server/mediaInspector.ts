import path from 'node:path';

export interface BuiltinMediaMetadata {
  inspector: 'builtin_node_header_parser';
  container: string;
  width?: number;
  height?: number;
  bitDepth?: number;
  colorType?: number;
  channels?: number;
  sampleRate?: number;
  durationSeconds?: number;
  bitrateKbps?: number;
  majorBrand?: string;
  pageCount?: number;
  entrySignature?: string;
  streams: Array<Record<string, unknown>>;
  format: Record<string, unknown>;
}

export interface TextFileStats {
  inspector: 'node' | 'python';
  lines: number;
  chars: number;
  words: number;
  json_valid?: boolean;
  json_type?: string;
  json_keys?: string[] | number;
  json_error?: string;
  csv_columns?: number;
  csv_rows?: number;
  csv_header?: string[];
}

function parsePng(buf: Buffer): BuiltinMediaMetadata | null {
  if (buf.length < 24) return null;
  const sig = buf.subarray(0, 8);
  if (
    sig[0] !== 0x89 ||
    sig[1] !== 0x50 ||
    sig[2] !== 0x4e ||
    sig[3] !== 0x47 ||
    sig[4] !== 0x0d ||
    sig[5] !== 0x0a ||
    sig[6] !== 0x1a ||
    sig[7] !== 0x0a
  ) {
    return null;
  }
  const chunkType = buf.subarray(12, 16).toString('ascii');
  if (chunkType !== 'IHDR') return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24];
  const colorType = buf[25];
  return {
    inspector: 'builtin_node_header_parser',
    container: 'png',
    width,
    height,
    bitDepth,
    colorType,
    streams: [
      {
        codec_type: 'video',
        codec_name: 'png',
        width,
        height,
        bit_depth: bitDepth,
        color_type: colorType,
      },
    ],
    format: { format_name: 'png', size: String(buf.length) },
  };
}

function parseGif(buf: Buffer): BuiltinMediaMetadata | null {
  if (buf.length < 10) return null;
  const hdr = buf.subarray(0, 6).toString('ascii');
  if (hdr !== 'GIF87a' && hdr !== 'GIF89a') return null;
  const width = buf.readUInt16LE(6);
  const height = buf.readUInt16LE(8);
  return {
    inspector: 'builtin_node_header_parser',
    container: hdr.toLowerCase(),
    width,
    height,
    streams: [{ codec_type: 'video', codec_name: 'gif', width, height }],
    format: { format_name: hdr.toLowerCase(), size: String(buf.length) },
  };
}

function parseBmp(buf: Buffer): BuiltinMediaMetadata | null {
  if (buf.length < 26 || buf[0] !== 0x42 || buf[1] !== 0x4d) return null;
  const width = Math.abs(buf.readInt32LE(18));
  const height = Math.abs(buf.readInt32LE(22));
  const bitDepth = buf.length >= 30 ? buf.readUInt16LE(28) : undefined;
  return {
    inspector: 'builtin_node_header_parser',
    container: 'bmp',
    width,
    height,
    ...(bitDepth ? { bitDepth } : {}),
    streams: [{ codec_type: 'video', codec_name: 'bmp', width, height, ...(bitDepth ? { bit_depth: bitDepth } : {}) }],
    format: { format_name: 'bmp', size: String(buf.length) },
  };
}

function parseJpeg(buf: Buffer): BuiltinMediaMetadata | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1];
    offset += 2;
    if (marker === 0xd8 || marker === 0xd9) continue;
    if (marker >= 0xd0 && marker <= 0xd7) continue;
    if (offset + 2 > buf.length) break;
    const len = buf.readUInt16BE(offset);
    if (len < 2 || offset + len > buf.length) break;
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && offset + 8 <= buf.length) {
      const bitDepth = buf[offset + 2];
      const height = buf.readUInt16BE(offset + 3);
      const width = buf.readUInt16BE(offset + 5);
      const channels = buf[offset + 7];
      return {
        inspector: 'builtin_node_header_parser',
        container: 'jpeg',
        width,
        height,
        bitDepth,
        channels,
        streams: [{ codec_type: 'video', codec_name: 'mjpeg', width, height, bit_depth: bitDepth, channels }],
        format: { format_name: 'jpeg', size: String(buf.length) },
      };
    }
    offset += len;
  }
  return {
    inspector: 'builtin_node_header_parser',
    container: 'jpeg',
    streams: [{ codec_type: 'video', codec_name: 'mjpeg' }],
    format: { format_name: 'jpeg', size: String(buf.length) },
  };
}

function parseWebp(buf: Buffer): BuiltinMediaMetadata | null {
  if (buf.length < 30) return null;
  if (buf.subarray(0, 4).toString('ascii') !== 'RIFF' || buf.subarray(8, 12).toString('ascii') !== 'WEBP') {
    return null;
  }
  const chunk = buf.subarray(12, 16).toString('ascii');
  let width: number | undefined;
  let height: number | undefined;
  if (chunk === 'VP8X' && buf.length >= 30) {
    width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
  } else if (chunk === 'VP8 ' && buf.length >= 30) {
    if (buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      width = buf.readUInt16LE(26) & 0x3fff;
      height = buf.readUInt16LE(28) & 0x3fff;
    }
  } else if (chunk === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) {
    const bits = buf.readUInt32LE(21);
    width = (bits & 0x3fff) + 1;
    height = ((bits >> 14) & 0x3fff) + 1;
  }
  return {
    inspector: 'builtin_node_header_parser',
    container: 'webp',
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    streams: [{ codec_type: 'video', codec_name: 'webp', ...(width !== undefined ? { width, height } : {}) }],
    format: { format_name: 'webp', size: String(buf.length) },
  };
}

function parseSvg(buf: Buffer): BuiltinMediaMetadata | null {
  const head = buf.subarray(0, Math.min(buf.length, 4096)).toString('utf8');
  if (!/<svg\b/i.test(head)) return null;
  const vb = head.match(/viewBox\s*=\s*["']\s*[-.\d]+\s+[-.\d]+\s+([.\d]+)\s+([.\d]+)\s*["']/i);
  const wAttr = head.match(/\bwidth\s*=\s*["']([.\d]+)(?:px)?["']/i);
  const hAttr = head.match(/\bheight\s*=\s*["']([.\d]+)(?:px)?["']/i);
  const width = wAttr ? Number(wAttr[1]) : vb ? Number(vb[1]) : undefined;
  const height = hAttr ? Number(hAttr[1]) : vb ? Number(vb[2]) : undefined;
  return {
    inspector: 'builtin_node_header_parser',
    container: 'svg',
    ...(Number.isFinite(width) ? { width } : {}),
    ...(Number.isFinite(height) ? { height } : {}),
    streams: [{ codec_type: 'video', codec_name: 'svg', ...(Number.isFinite(width) ? { width, height } : {}) }],
    format: { format_name: 'svg', size: String(buf.length) },
  };
}

function parseWav(buf: Buffer): BuiltinMediaMetadata | null {
  if (buf.length < 44) return null;
  if (buf.subarray(0, 4).toString('ascii') !== 'RIFF' || buf.subarray(8, 12).toString('ascii') !== 'WAVE') {
    return null;
  }
  let offset = 12;
  let channels: number | undefined;
  let sampleRate: number | undefined;
  let bitDepth: number | undefined;
  let byteRate: number | undefined;
  let dataSize: number | undefined;
  while (offset + 8 <= buf.length) {
    const id = buf.subarray(offset, offset + 4).toString('ascii');
    const size = buf.readUInt32LE(offset + 4);
    if (id === 'fmt ' && offset + 24 <= buf.length) {
      channels = buf.readUInt16LE(offset + 10);
      sampleRate = buf.readUInt32LE(offset + 12);
      byteRate = buf.readUInt32LE(offset + 16);
      bitDepth = buf.readUInt16LE(offset + 22);
    } else if (id === 'data') {
      dataSize = size;
      break;
    }
    offset += 8 + size + (size % 2);
  }
  const durationSeconds =
    dataSize !== undefined && byteRate && byteRate > 0 ? Number((dataSize / byteRate).toFixed(3)) : undefined;
  return {
    inspector: 'builtin_node_header_parser',
    container: 'wav',
    ...(channels !== undefined ? { channels } : {}),
    ...(sampleRate !== undefined ? { sampleRate } : {}),
    ...(bitDepth !== undefined ? { bitDepth } : {}),
    ...(durationSeconds !== undefined ? { durationSeconds } : {}),
    streams: [
      {
        codec_type: 'audio',
        codec_name: 'pcm',
        ...(channels !== undefined ? { channels } : {}),
        ...(sampleRate !== undefined ? { sample_rate: sampleRate } : {}),
        ...(bitDepth !== undefined ? { bit_depth: bitDepth } : {}),
      },
    ],
    format: {
      format_name: 'wav',
      size: String(buf.length),
      ...(durationSeconds !== undefined ? { duration: String(durationSeconds) } : {}),
    },
  };
}

function parseFlac(buf: Buffer): BuiltinMediaMetadata | null {
  if (buf.length < 42 || buf.subarray(0, 4).toString('ascii') !== 'fLaC') return null;
  const blockType = buf[4] & 0x7f;
  if (blockType !== 0) return null; // STREAMINFO must be first
  const sampleRate = (buf[18] << 12) | (buf[19] << 4) | (buf[20] >> 4);
  const channels = ((buf[20] >> 1) & 0x07) + 1;
  const bitDepth = (((buf[20] & 0x01) << 4) | (buf[21] >> 4)) + 1;
  const totalSamples = (buf[21] & 0x0f) * 0x100000000 + buf.readUInt32BE(22);
  const durationSeconds =
    sampleRate > 0 && totalSamples > 0 ? Number((totalSamples / sampleRate).toFixed(3)) : undefined;
  return {
    inspector: 'builtin_node_header_parser',
    container: 'flac',
    channels,
    sampleRate,
    bitDepth,
    ...(durationSeconds !== undefined ? { durationSeconds } : {}),
    streams: [
      { codec_type: 'audio', codec_name: 'flac', channels, sample_rate: sampleRate, bit_depth: bitDepth },
    ],
    format: {
      format_name: 'flac',
      size: String(buf.length),
      ...(durationSeconds !== undefined ? { duration: String(durationSeconds) } : {}),
    },
  };
}

function parseMp3(buf: Buffer): BuiltinMediaMetadata | null {
  if (buf.length < 10) return null;
  let offset = 0;
  const hasId3 = buf.subarray(0, 3).toString('ascii') === 'ID3';
  if (hasId3) {
    const tagSize =
      ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
    offset = 10 + tagSize;
  }
  const bitratesV1L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
  const sampleRatesV1 = [44100, 48000, 32000, 0];
  for (let i = offset; i < Math.min(buf.length - 4, offset + 4096); i++) {
    if (buf[i] === 0xff && (buf[i + 1] & 0xe0) === 0xe0) {
      const ver = (buf[i + 1] >> 3) & 0x03;
      const layer = (buf[i + 1] >> 1) & 0x03;
      if (ver === 3 && layer === 1) {
        const brIdx = (buf[i + 2] >> 4) & 0x0f;
        const srIdx = (buf[i + 2] >> 2) & 0x03;
        const mode = (buf[i + 3] >> 6) & 0x03;
        const bitrateKbps = bitratesV1L3[brIdx] || undefined;
        const sampleRate = sampleRatesV1[srIdx] || undefined;
        const channels = mode === 3 ? 1 : 2;
        const durationSeconds =
          bitrateKbps && bitrateKbps > 0
            ? Number((((buf.length - offset) * 8) / (bitrateKbps * 1000)).toFixed(2))
            : undefined;
        return {
          inspector: 'builtin_node_header_parser',
          container: 'mp3',
          channels,
          ...(sampleRate ? { sampleRate } : {}),
          ...(bitrateKbps ? { bitrateKbps } : {}),
          ...(durationSeconds ? { durationSeconds } : {}),
          streams: [
            {
              codec_type: 'audio',
              codec_name: 'mp3',
              channels,
              ...(sampleRate ? { sample_rate: sampleRate } : {}),
              ...(bitrateKbps ? { bit_rate: String(bitrateKbps * 1000) } : {}),
            },
          ],
          format: {
            format_name: 'mp3',
            size: String(buf.length),
            ...(durationSeconds ? { duration: String(durationSeconds) } : {}),
            id3_header: hasId3,
          },
        };
      }
    }
  }
  return hasId3
    ? {
        inspector: 'builtin_node_header_parser',
        container: 'mp3',
        streams: [{ codec_type: 'audio', codec_name: 'mp3' }],
        format: { format_name: 'mp3', size: String(buf.length), id3_header: true },
      }
    : null;
}

function parseIsoBmff(buf: Buffer): BuiltinMediaMetadata | null {
  if (buf.length < 16 || buf.subarray(4, 8).toString('ascii') !== 'ftyp') return null;
  const majorBrand = buf.subarray(8, 12).toString('ascii').trim();
  let durationSeconds: number | undefined;
  let width: number | undefined;
  let height: number | undefined;

  const scanBoxes = (start: number, end: number, depth = 0) => {
    if (depth > 4) return;
    let offset = start;
    while (offset + 8 <= end) {
      let size = buf.readUInt32BE(offset);
      const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
      let headerLen = 8;
      if (size === 1 && offset + 16 <= end) {
        size = Number(buf.readBigUInt64BE(offset + 8));
        headerLen = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < headerLen || offset + size > end) break;
      const bodyStart = offset + headerLen;
      if (type === 'moov' || type === 'trak') {
        scanBoxes(bodyStart, offset + size, depth + 1);
      } else if (type === 'mvhd' && bodyStart + 24 <= end) {
        const version = buf[bodyStart];
        if (version === 0 && bodyStart + 20 <= end) {
          const timescale = buf.readUInt32BE(bodyStart + 12);
          const duration = buf.readUInt32BE(bodyStart + 16);
          if (timescale > 0) durationSeconds = Number((duration / timescale).toFixed(3));
        } else if (version === 1 && bodyStart + 32 <= end) {
          const timescale = buf.readUInt32BE(bodyStart + 20);
          const duration = Number(buf.readBigUInt64BE(bodyStart + 24));
          if (timescale > 0) durationSeconds = Number((duration / timescale).toFixed(3));
        }
      } else if (type === 'tkhd' && bodyStart + 84 <= end) {
        const version = buf[bodyStart];
        const wOff = version === 1 ? bodyStart + 88 : bodyStart + 76;
        if (wOff + 8 <= offset + size) {
          const w = buf.readUInt32BE(wOff) >> 16;
          const h = buf.readUInt32BE(wOff + 4) >> 16;
          if (w > 0 && h > 0) {
            width = w;
            height = h;
          }
        }
      }
      offset += size;
    }
  };
  scanBoxes(0, buf.length);

  const isAudioOnly = majorBrand.toLowerCase().startsWith('m4a') || (!width && !height);
  return {
    inspector: 'builtin_node_header_parser',
    container: majorBrand.toLowerCase() === 'qt' ? 'mov' : 'mp4/isobmff',
    majorBrand,
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
    ...(durationSeconds !== undefined ? { durationSeconds } : {}),
    streams: [
      {
        codec_type: isAudioOnly ? 'audio' : 'video',
        brand: majorBrand,
        ...(width ? { width, height } : {}),
      },
    ],
    format: {
      format_name: majorBrand,
      size: String(buf.length),
      ...(durationSeconds !== undefined ? { duration: String(durationSeconds) } : {}),
    },
  };
}

function parseWebmOrMkv(buf: Buffer): BuiltinMediaMetadata | null {
  if (buf.length < 4) return null;
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    const headStr = buf.subarray(0, Math.min(buf.length, 64)).toString('latin1').toLowerCase();
    const container = headStr.includes('webm') ? 'webm' : 'mkv/ebml';
    return {
      inspector: 'builtin_node_header_parser',
      container,
      entrySignature: 'ebml:1a45dfa3',
      streams: [{ codec_type: 'video', container }],
      format: { format_name: container, size: String(buf.length) },
    };
  }
  return null;
}

function parsePdfOrZip(buf: Buffer): BuiltinMediaMetadata | null {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') {
    const str = buf.toString('latin1');
    const pages = str.match(/\/Type\s*\/Page\b/g)?.length;
    return {
      inspector: 'builtin_node_header_parser',
      container: 'pdf',
      ...(pages ? { pageCount: pages } : {}),
      streams: [],
      format: { format_name: 'pdf', size: String(buf.length), ...(pages ? { page_count: pages } : {}) },
    };
  }
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    return {
      inspector: 'builtin_node_header_parser',
      container: 'zip',
      entrySignature: 'pkzip:504b0304',
      streams: [],
      format: { format_name: 'zip', size: String(buf.length) },
    };
  }
  return null;
}

export function inspectMediaBuffer(buf: Buffer, filePath: string): BuiltinMediaMetadata | null {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.svg') return parseSvg(buf);
  return (
    parsePng(buf) ||
    parseJpeg(buf) ||
    parseGif(buf) ||
    parseWebp(buf) ||
    parseBmp(buf) ||
    parseSvg(buf) ||
    parseWav(buf) ||
    parseFlac(buf) ||
    parseMp3(buf) ||
    parseIsoBmff(buf) ||
    parseWebmOrMkv(buf) ||
    parsePdfOrZip(buf)
  );
}

export function computeNodeTextStats(content: string, filePath: string): TextFileStats {
  const lines = content.length === 0 ? 0 : content.split(/\r?\n/).length;
  const words = content.trim() ? content.trim().split(/\s+/).length : 0;
  const stats: TextFileStats = {
    inspector: 'node',
    lines,
    chars: content.length,
    words,
  };
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.json')) {
    try {
      const parsed = JSON.parse(content) as unknown;
      stats.json_valid = true;
      stats.json_type = Array.isArray(parsed) ? 'array' : parsed === null ? 'null' : typeof parsed;
      stats.json_keys =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? Object.keys(parsed as Record<string, unknown>).slice(0, 30)
          : Array.isArray(parsed)
            ? parsed.length
            : undefined;
    } catch (err) {
      stats.json_valid = false;
      stats.json_error = err instanceof Error ? err.message : 'Invalid JSON';
    }
  } else if (lower.endsWith('.csv')) {
    const rows = content.split(/\r?\n/).filter((r) => r.trim().length > 0);
    if (rows.length > 0) {
      const header = rows[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
      stats.csv_columns = header.length;
      stats.csv_rows = Math.max(0, rows.length - 1);
      stats.csv_header = header.slice(0, 25);
    }
  }
  return stats;
}

export const BUILTIN_INSPECTOR_FORMATS = [
  'png',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'svg',
  'wav',
  'flac',
  'mp3',
  'mp4',
  'mov',
  'webm',
  'mkv',
  'pdf',
  'zip',
  'json',
  'csv',
  'text',
];
