/**
 * `[Shared]` 零外部依赖标准 PKZIP（RFC 1951）压缩包构建器（零 Node/Electron/DOM 依赖）。
 *
 * @remarks
 * 对应 `spec/0009` / `spec/0011` 与 `design/0077` §五：
 * - 支持 Electron 主进程注入 `zlib.deflateRawSync` 或纯 Web SPA 注入浏览器原生
 *   `CompressionStream('deflate-raw')` 执行 DEFLATE（method=8）压缩，未注入或压缩后更大时自动使用 STORE（method=0）；
 * - 统一设置 UTF-8 文件名位（`0x0800`）、IEEE 802.3 CRC-32 与标准 DOS 时间戳，兼容 macOS 归档实用工具、
 *   Windows 资源管理器、Linux `unzip` 及 Python `zipfile`；
 * - 严格校验并拒绝绝对路径、`..` 穿越段、反斜杠与 NUL 控制字符，杜绝 Zip Slip。
 */

// ==============================
// 导出输入类型与 ZIP 封包函数
// ==============================

/** 待打包的单条归档文件项。 */
export interface ZipEntryInput {
  /** 归档内相对 POSIX 路径（如 `manifest.json`、`daemon/daemon.log`）。 */
  readonly name: string;
  /** 文件内容（字符串按 UTF-8 编码或原始字节数组）。 */
  readonly data: string | Uint8Array;
  /** 可选修改时间（毫秒时间戳或 Date，默认当前时间）。 */
  readonly mtime?: number | Date;
}

/** 可选原始 DEFLATE（RFC 1951 raw deflate，无 zlib/gzip 头）压缩钩子。 */
export type RawDeflateFn = (data: Uint8Array) => Uint8Array | Promise<Uint8Array>;

/** {@link buildZipArchive} 可选配置。 */
export interface BuildZipArchiveOptions {
  /** 可选原始 DEFLATE 压缩器；未提供时回落为无损 STORE（method=0）。 */
  readonly deflateRaw?: RawDeflateFn;
}

/**
 * 校验并规范化 ZIP 归档内部相对路径（拒绝绝对路径、`..`、反斜杠、控制字符与重复路径）。
 */
export function normalizeZipEntryName(rawName: string): string {
  const trimmed = rawName.trim();
  if (!trimmed || trimmed.includes('\0') || trimmed.includes('\\') || trimmed.startsWith('/')) {
    throw new Error(`Invalid ZIP entry path: ${JSON.stringify(rawName)}`);
  }
  const segments = trimmed.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      throw new Error(`Unsafe ZIP entry path segment in: ${JSON.stringify(rawName)}`);
    }
  }
  return segments.join('/');
}

/**
 * 计算字节数组的 IEEE 802.3 CRC-32 校验和（无符号 32 位整数）。
 */
export function computeCrc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * 将多个内存文件打包为标准 PKZIP 二进制字节流（支持可选异步/同步 DEFLATE 压缩）。
 */
export async function buildZipArchive(
  entries: readonly ZipEntryInput[],
  options: BuildZipArchiveOptions = {},
): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const seenNames = new Set<string>();
  const prepared: PreparedZipEntry[] = [];

  for (const entry of entries) {
    const safeName = normalizeZipEntryName(entry.name);
    if (seenNames.has(safeName)) {
      throw new Error(`Duplicate ZIP entry path: ${safeName}`);
    }
    seenNames.add(safeName);

    const nameBytes = encoder.encode(safeName);
    const rawBytes = typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data;
    const crc = computeCrc32(rawBytes);

    let method = 0;
    let payload = rawBytes;
    if (options.deflateRaw && rawBytes.byteLength >= 32) {
      try {
        const compressed = await options.deflateRaw(rawBytes);
        if (compressed.byteLength < rawBytes.byteLength) {
          method = 8;
          payload = compressed;
        }
      } catch {
        // 压缩钩子失败时优雅降级为 STORE，绝不中断归档生成
      }
    }

    const { dosTime, dosDate } = encodeDosDateTime(entry.mtime);
    prepared.push({
      nameBytes,
      rawSize: rawBytes.byteLength,
      payload,
      crc,
      method,
      dosTime,
      dosDate,
      localHeaderOffset: 0,
    });
  }

  let localDataLength = 0;
  let centralDirLength = 0;
  for (const item of prepared) {
    item.localHeaderOffset = localDataLength;
    localDataLength += 30 + item.nameBytes.byteLength + item.payload.byteLength;
    centralDirLength += 46 + item.nameBytes.byteLength;
  }

  const totalSize = localDataLength + centralDirLength + 22;
  const output = new Uint8Array(totalSize);
  const view = new DataView(output.buffer, output.byteOffset, output.byteLength);

  // 1. 写入全部 Local File Header + 文件载荷。
  let offset = 0;
  for (const item of prepared) {
    view.setUint32(offset, 0x04034b50, true); // Local file header signature
    view.setUint16(offset + 4, 20, true); // Version needed to extract (2.0)
    view.setUint16(offset + 6, 0x0800, true); // General purpose bit flag (UTF-8)
    view.setUint16(offset + 8, item.method, true); // Compression method (0=STORE, 8=DEFLATE)
    view.setUint16(offset + 10, item.dosTime, true);
    view.setUint16(offset + 12, item.dosDate, true);
    view.setUint32(offset + 14, item.crc, true);
    view.setUint32(offset + 18, item.payload.byteLength, true);
    view.setUint32(offset + 22, item.rawSize, true);
    view.setUint16(offset + 26, item.nameBytes.byteLength, true);
    view.setUint16(offset + 28, 0, true); // Extra field length
    offset += 30;
    output.set(item.nameBytes, offset);
    offset += item.nameBytes.byteLength;
    output.set(item.payload, offset);
    offset += item.payload.byteLength;
  }

  // 2. 写入 Central Directory File Headers。
  const centralDirOffset = offset;
  for (const item of prepared) {
    view.setUint32(offset, 0x02014b50, true); // Central file header signature
    view.setUint16(offset + 4, 0x0314, true); // Version made by (Unix, 2.0)
    view.setUint16(offset + 6, 20, true); // Version needed
    view.setUint16(offset + 8, 0x0800, true); // UTF-8 flag
    view.setUint16(offset + 10, item.method, true);
    view.setUint16(offset + 12, item.dosTime, true);
    view.setUint16(offset + 14, item.dosDate, true);
    view.setUint32(offset + 16, item.crc, true);
    view.setUint32(offset + 20, item.payload.byteLength, true);
    view.setUint32(offset + 24, item.rawSize, true);
    view.setUint16(offset + 28, item.nameBytes.byteLength, true);
    view.setUint16(offset + 30, 0, true); // Extra length
    view.setUint16(offset + 32, 0, true); // Comment length
    view.setUint16(offset + 34, 0, true); // Disk number start
    view.setUint16(offset + 36, 0, true); // Internal file attributes
    view.setUint32(offset + 38, 0o100644 << 16, true); // External file attributes (-rw-r--r--)
    view.setUint32(offset + 42, item.localHeaderOffset, true);
    offset += 46;
    output.set(item.nameBytes, offset);
    offset += item.nameBytes.byteLength;
  }

  // 3. 写入 End of Central Directory Record (EOCD)。
  view.setUint32(offset, 0x06054b50, true);
  view.setUint16(offset + 4, 0, true); // Disk number
  view.setUint16(offset + 6, 0, true); // Disk with central dir
  view.setUint16(offset + 8, prepared.length, true);
  view.setUint16(offset + 10, prepared.length, true);
  view.setUint32(offset + 12, centralDirLength, true);
  view.setUint32(offset + 16, centralDirOffset, true);
  view.setUint16(offset + 20, 0, true); // Comment length

  return output;
}

// ==============================
// 私有内部结构体、CRC 表与 DOS 时间编码
// ==============================

interface PreparedZipEntry {
  readonly nameBytes: Uint8Array;
  readonly rawSize: number;
  readonly payload: Uint8Array;
  readonly crc: number;
  readonly method: number;
  readonly dosTime: number;
  readonly dosDate: number;
  localHeaderOffset: number;
}

const CRC32_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function encodeDosDateTime(input?: number | Date): { dosTime: number; dosDate: number } {
  const d =
    input instanceof Date
      ? input
      : typeof input === 'number' && Number.isFinite(input) && input > 0
        ? new Date(input)
        : new Date();
  const year = Math.min(2107, Math.max(1980, d.getFullYear()));
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hours = d.getHours();
  const minutes = d.getMinutes();
  const seconds = Math.floor(d.getSeconds() / 2);
  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}
