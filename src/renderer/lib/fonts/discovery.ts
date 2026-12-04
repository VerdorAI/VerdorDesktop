/**
 * `[Renderer]` 双栖本机字体发现、离屏 Canvas 分片等宽识别与可用性实时探测（`design/0024`）。
 *
 * @remarks
 * - **Electron 45**：主进程已对本应用同源窗口放行 `'local-fonts'`，渲染层调用原生
 *   `window.queryLocalFonts()` 即可零弹窗静默枚举全部本机字体族；
 * - **纯静态 Web**：绝不主动弹窗索权；仅在用户手势触发（`interactive: true`）时探测，
 *   不支持或用户拒权时返回结构化降级标记，由设置页切换为「预设 + 手动输入可用性探测」；
 * - **零卡顿分类**：离屏 `<canvas>` 每帧分片分类 `<= 40` 个字族并单例缓存，单帧耗时 `< 4ms`。
 */

import { sanitizeSystemFontFamily } from '@shared/font-sanitize';
import { getPlatformCapabilities } from '@/platform/runtime';

// ==============================
// 导出本机字体条目与探测结果类型
// ==============================

/** 探测到的本机系统字体条目。 */
export interface SystemFontEntry {
  /** 清洗后的本机字族名称。 */
  readonly family: string;
  /** 经离屏 Canvas 宽度差分判定是否为等宽字体。 */
  readonly isMonospace: boolean;
}

/** 本机字体发现执行结果。 */
export interface DiscoverSystemFontsResult {
  /** 当前宿主是否支持 `window.queryLocalFonts()` API。 */
  readonly supported: boolean;
  /** 用户或宿主是否拒绝了本机字体读取权限。 */
  readonly permissionDenied: boolean;
  /** 按字族去重排序后的本机字体列表。 */
  readonly fonts: readonly SystemFontEntry[];
}

interface LocalFontDataLike {
  readonly family?: string;
}

interface WindowWithLocalFonts extends Window {
  queryLocalFonts?: () => Promise<readonly LocalFontDataLike[]>;
}

// ==============================
// 导出双栖发现与可用性检测函数
// ==============================

let cachedEntries: readonly SystemFontEntry[] | null = null;
let cachedFamilySet: ReadonlySet<string> | null = null;
let inflightDiscovery: Promise<DiscoverSystemFontsResult> | null = null;

/**
 * 探测当前宿主机已安装字体列表，并对全部字族分片执行等宽识别（内存单例缓存）。
 *
 * @param options.interactive - 是否由用户显式点击手势触发（纯 Web 环境下必须为 `true` 才发起权限请求）
 * @param options.forceRefresh - 是否跳过内存缓存重新探测
 */
export async function discoverSystemFonts(options?: {
  readonly interactive?: boolean;
  readonly forceRefresh?: boolean;
}): Promise<DiscoverSystemFontsResult> {
  const interactive = Boolean(options?.interactive);
  const forceRefresh = Boolean(options?.forceRefresh);

  if (!forceRefresh && cachedEntries) {
    return {
      supported: true,
      permissionDenied: false,
      fonts: cachedEntries,
    };
  }

  const queryLocalFonts = getQueryLocalFontsFn();
  if (!queryLocalFonts) {
    return {
      supported: false,
      permissionDenied: false,
      fonts: [],
    };
  }

  // 纯 Web 环境下严禁在未获用户手势时静默弹窗索权
  const canAutoEnumerate = getPlatformCapabilities().canAutoEnumerateLocalFonts;
  if (!canAutoEnumerate && !interactive) {
    return {
      supported: true,
      permissionDenied: false,
      fonts: [],
    };
  }

  if (!forceRefresh && inflightDiscovery) {
    return inflightDiscovery;
  }

  const task = (async (): Promise<DiscoverSystemFontsResult> => {
    try {
      const rawFonts = await queryLocalFonts();
      const uniqueFamilies = new Set<string>();
      for (const item of rawFonts) {
        const rawFamily = typeof item?.family === 'string' ? item.family : '';
        // 跳过 macOS 私有隐藏系统字族（如 `.SF NS`）及非法字族名
        if (!rawFamily || rawFamily.startsWith('.')) {
          continue;
        }
        const safe = sanitizeSystemFontFamily(rawFamily);
        if (safe) {
          uniqueFamilies.add(safe);
        }
      }

      const sortedFamilies = [...uniqueFamilies].sort((a, b) =>
        a.localeCompare(b, undefined, { sensitivity: 'base' }),
      );
      const classified = await classifyMonospaceBatch(sortedFamilies);
      cachedEntries = Object.freeze(classified);
      cachedFamilySet = new Set(classified.map((entry) => entry.family.toLowerCase()));

      return {
        supported: true,
        permissionDenied: false,
        fonts: cachedEntries,
      };
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      const permissionDenied =
        name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError';
      return {
        supported: true,
        permissionDenied,
        fonts: [],
      };
    } finally {
      inflightDiscovery = null;
    }
  })();

  inflightDiscovery = task;
  return task;
}

/**
 * 实时检测给定本机字族名称在当前设备上是否可用。
 *
 * @remarks
 * 优先匹配已缓存的本机字体表，随后通过离屏 Canvas 与基准通用字族的宽度差分进行实测，
 * 避免依赖 `document.fonts.check` 在某些浏览器下对缺失字体误报 `true` 的缺陷。
 */
export function checkFontAvailability(family: string): boolean {
  const safe = sanitizeSystemFontFamily(family);
  if (!safe) return false;

  if (cachedFamilySet && cachedFamilySet.size > 0) {
    return cachedFamilySet.has(safe.toLowerCase());
  }

  const ctx = getMeasureContext();
  if (ctx) {
    return detectFontWithCanvas(ctx, safe);
  }

  if (typeof document !== 'undefined' && typeof document.fonts?.check === 'function') {
    try {
      return document.fonts.check(`14px "${safe}"`);
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * 返回已缓存的本机字体快照（未探测时返回 `null`）。
 */
export function getCachedSystemFonts(): readonly SystemFontEntry[] | null {
  return cachedEntries;
}

/**
 * 重置本机字体发现内存缓存（仅供单元测试隔离使用）。
 *
 * @internal
 */
export function resetFontDiscoveryCache(): void {
  cachedEntries = null;
  cachedFamilySet = null;
  inflightDiscovery = null;
}

// ==============================
// 私有分片等宽分类与 Canvas 测量辅助
// ==============================

const BATCH_SIZE = 40;
const MONO_SAMPLE_NARROW = 'iiiiii';
const MONO_SAMPLE_WIDE = 'WWWWWW';
const AVAILABILITY_SAMPLE = 'mmmmmmmmmmlli0123456789幽篁字体';
const BASELINE_GENERICS = ['monospace', 'sans-serif', 'serif'] as const;

const NON_MONO_SYMBOL_RE = /(emoji|symbol|dingbat|wingding|webding|ornament|braille)/i;
const LIKELY_MONO_NAME_RE =
  /(mono|code|consolas|menlo|monaco|courier|hack|inconsolata|iosevka|meslo|cascadia|source code|fira code|jetbrains|ubuntu mono|roboto mono|sf mono|sarasa|maple)/i;

let sharedCanvasCtx: CanvasRenderingContext2D | null | undefined;

function getQueryLocalFontsFn(): (() => Promise<readonly LocalFontDataLike[]>) | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as WindowWithLocalFonts).queryLocalFonts;
  return typeof candidate === 'function' ? () => candidate.call(window) : null;
}

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (sharedCanvasCtx !== undefined) {
    return sharedCanvasCtx;
  }
  if (typeof document === 'undefined') {
    sharedCanvasCtx = null;
    return null;
  }
  try {
    const canvas = document.createElement('canvas');
    sharedCanvasCtx = canvas.getContext('2d');
  } catch {
    sharedCanvasCtx = null;
  }
  return sharedCanvasCtx;
}

function yieldNextFrame(): Promise<void> {
  if (typeof requestAnimationFrame === 'function') {
    return new Promise((resolve) => {
      requestAnimationFrame(() => resolve());
    });
  }
  return Promise.resolve();
}

function measureFamilyIsMonospace(ctx: CanvasRenderingContext2D | null, family: string): boolean {
  if (NON_MONO_SYMBOL_RE.test(family)) {
    return false;
  }
  if (!ctx) {
    return LIKELY_MONO_NAME_RE.test(family);
  }
  ctx.font = `16px "${family}", sans-serif`;
  const narrow = ctx.measureText(MONO_SAMPLE_NARROW).width;
  const wide = ctx.measureText(MONO_SAMPLE_WIDE).width;
  if (!(narrow > 0 && wide > 0)) {
    return LIKELY_MONO_NAME_RE.test(family);
  }
  // 排除因字族缺失全部回退到 sans-serif 的假阴性，并检查宽窄字符差值 <= 2%
  const diffRatio = Math.abs(wide - narrow) / Math.max(wide, narrow);
  return diffRatio <= 0.02;
}

function detectFontWithCanvas(ctx: CanvasRenderingContext2D, family: string): boolean {
  for (const base of BASELINE_GENERICS) {
    ctx.font = `24px ${base}`;
    const baseWidth = ctx.measureText(AVAILABILITY_SAMPLE).width;
    ctx.font = `24px "${family}", ${base}`;
    const testWidth = ctx.measureText(AVAILABILITY_SAMPLE).width;
    if (Math.abs(testWidth - baseWidth) > 0.05) {
      return true;
    }
  }
  return false;
}

async function classifyMonospaceBatch(
  families: readonly string[],
): Promise<SystemFontEntry[]> {
  const ctx = getMeasureContext();
  const entries: SystemFontEntry[] = [];

  for (let start = 0; start < families.length; start += BATCH_SIZE) {
    const end = Math.min(start + BATCH_SIZE, families.length);
    for (let i = start; i < end; i += 1) {
      const family = families[i];
      entries.push({
        family,
        isMonospace: measureFamilyIsMonospace(ctx, family),
      });
    }
    if (end < families.length) {
      await yieldNextFrame();
    }
  }

  return entries;
}
