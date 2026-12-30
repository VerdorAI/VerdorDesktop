/**
 * `[Main]` 插件独立窗口跨显示器几何记位、防抖持久化与多屏重投影钳位模块（`design/0091`）。
 *
 * @remarks
 * 本模块仅运行于 Electron `main` 主进程：
 * - 按跨链路稳定的复合键 `${daemonId}::${pluginId}::${windowKey}` 将归一化位置与逻辑尺寸落盘至
 *   `DesktopPreferences.pluginWindows.placements`（`250ms` 防抖写盘 + 退出前同步刷盘）；
 * - 按 `(daemonId, pluginId)` 维护一键自动弹窗抑制名单 `suppressedAutoPopupPlugins` 与全局悬浮显隐态 `overlaysHidden`；
 * - 提供纯函数 {@link resolveInitialPluginWindowBounds} 与 {@link clampBoundsToDisplays}，在外接屏拔插
 *   （`display-removed` / `display-metrics-changed`）与多机同名 `overlay` 首次同屏时自动完成安全重投影与 `+28px` 级联偏移。
 *
 * @packageDocumentation
 */

import type {
  PluginWindowBlueprintDto,
  PluginWindowDesktopPreferences,
  PluginWindowPlacementDto,
  PluginWindowPresetDto,
} from '../../shared/types/plugin';
import { sanitizePluginWindowPreferences } from '../../shared/types/plugin';
import type { DesktopStore } from '../storage/desktop-store';

// ==============================
// 导出常量、显示器几何类型与纯计算函数
// ==============================

/** `panel` 独立面板最小逻辑宽度（CSS px，`design/0091 §2.2`）。 */
export const PANEL_MIN_WIDTH_PX = 280;
/** `panel` 独立面板最小逻辑高度（CSS px，`design/0091 §2.2`）。 */
export const PANEL_MIN_HEIGHT_PX = 240;
/** `panel` 独立面板默认逻辑宽度（CSS px，`design/0091 §2.2`）。 */
export const PANEL_DEFAULT_WIDTH_PX = 520;
/** `panel` 独立面板默认逻辑高度（CSS px，`design/0091 §2.2`）。 */
export const PANEL_DEFAULT_HEIGHT_PX = 640;
/** `panel` 独立面板占所属显示器工作区的最大宽高比例上限（`design/0091 §2.2`）。 */
export const PANEL_MAX_WORKAREA_RATIO = 0.85;

/** 原生任务管理器独立面板默认逻辑宽度（CSS px，`design/0101`）。 */
export const NATIVE_TASK_MANAGER_DEFAULT_WIDTH_PX = 1080;
/** 原生任务管理器独立面板默认逻辑高度（CSS px，`design/0101`）。 */
export const NATIVE_TASK_MANAGER_DEFAULT_HEIGHT_PX = 720;
/** 原生任务管理器独立面板最小逻辑宽度（CSS px，`design/0101`）。 */
export const NATIVE_TASK_MANAGER_MIN_WIDTH_PX = 720;
/** 原生任务管理器独立面板最小逻辑高度（CSS px，`design/0101`）。 */
export const NATIVE_TASK_MANAGER_MIN_HEIGHT_PX = 480;

/** `overlay` 透明悬浮挂件最小单边尺寸（CSS px，`design/0091 §2.2`）。 */
export const OVERLAY_MIN_EDGE_PX = 48;
/** `overlay` 透明悬浮挂件最大单边尺寸（CSS px，`design/0091 §2.2`）。 */
export const OVERLAY_MAX_EDGE_PX = 420;
/** `overlay` 透明悬浮挂件默认逻辑宽度（CSS px，`design/0091 §2.2`）。 */
export const OVERLAY_DEFAULT_WIDTH_PX = 120;
/** `overlay` 透明悬浮挂件默认逻辑高度（CSS px，`design/0091 §2.2`）。 */
export const OVERLAY_DEFAULT_HEIGHT_PX = 130;

/** 多设备同名 `overlay` 首次同屏级联偏移步长（CSS px，`design/0091 §4.1`）。 */
export const OVERLAY_MULTI_DEVICE_CASCADE_STEP_PX = 28;

/** 默认防抖落盘间隔（毫秒）。 */
export const DEFAULT_PLACEMENT_DEBOUNCE_MS = 250;

/** 最小可测试矩形结构。 */
export interface WindowRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** 最小可测试显示器描述（兼容 Electron `Display`）。 */
export interface DisplayLike {
  readonly id: number | string;
  readonly workArea: WindowRect;
  readonly scaleFactor?: number;
}

/** 计算初始窗口边界所需参数。 */
export interface ResolveInitialBoundsParams {
  readonly preset: PluginWindowPresetDto;
  readonly blueprint?: PluginWindowBlueprintDto;
  readonly preferredWidth?: number;
  readonly preferredHeight?: number;
  readonly savedPlacement?: PluginWindowPlacementDto | null;
  readonly displays: readonly DisplayLike[];
  readonly primaryDisplay?: DisplayLike | null;
  /** 多机同名 `overlay` 尚无独立坐标时的级联序号（`0` 表示首个）。 */
  readonly cascadeIndex?: number;
}

/** 构造持久化几何记忆复合键 `${daemonId}::${pluginId}::${windowKey}`。 */
export function buildPlacementKey(
  daemonId: string,
  pluginId: string,
  windowKey: string,
): string {
  return `${(daemonId || 'local').trim()}::${pluginId.trim()}::${windowKey.trim()}`;
}

/** 构造自动弹窗抑制复合键 `${daemonId}::${pluginId}`。 */
export function buildAutoPopupSuppressionKey(daemonId: string, pluginId: string): string {
  return `${(daemonId || 'local').trim()}::${pluginId.trim()}`;
}

/**
 * 依据预设形态、蓝图限幅与目标显示器 `workArea` 钳位逻辑宽高。
 */
export function clampPluginWindowSize(
  preset: PluginWindowPresetDto,
  width: number,
  height: number,
  workArea: WindowRect,
  blueprint?: PluginWindowBlueprintDto,
): { readonly width: number; readonly height: number } {
  if (preset === 'overlay') {
    const minW = Math.max(OVERLAY_MIN_EDGE_PX, blueprint?.minWidth || OVERLAY_MIN_EDGE_PX);
    const minH = Math.max(OVERLAY_MIN_EDGE_PX, blueprint?.minHeight || OVERLAY_MIN_EDGE_PX);
    const maxW = Math.min(
      OVERLAY_MAX_EDGE_PX,
      blueprint?.maxWidth && blueprint.maxWidth > 0 ? blueprint.maxWidth : OVERLAY_MAX_EDGE_PX,
      Math.max(OVERLAY_MIN_EDGE_PX, Math.floor(workArea.width)),
    );
    const maxH = Math.min(
      OVERLAY_MAX_EDGE_PX,
      blueprint?.maxHeight && blueprint.maxHeight > 0 ? blueprint.maxHeight : OVERLAY_MAX_EDGE_PX,
      Math.max(OVERLAY_MIN_EDGE_PX, Math.floor(workArea.height)),
    );
    const safeMinW = Math.min(minW, maxW);
    const safeMinH = Math.min(minH, maxH);
    const rawW = Number.isFinite(width) && width > 0 ? width : blueprint?.defaultWidth || OVERLAY_DEFAULT_WIDTH_PX;
    const rawH = Number.isFinite(height) && height > 0 ? height : blueprint?.defaultHeight || OVERLAY_DEFAULT_HEIGHT_PX;
    return {
      width: clampInt(rawW, safeMinW, maxW),
      height: clampInt(rawH, safeMinH, maxH),
    };
  }

  const maxWorkW = Math.max(PANEL_MIN_WIDTH_PX, Math.floor(workArea.width * PANEL_MAX_WORKAREA_RATIO));
  const maxWorkH = Math.max(PANEL_MIN_HEIGHT_PX, Math.floor(workArea.height * PANEL_MAX_WORKAREA_RATIO));
  const maxW =
    blueprint?.maxWidth && blueprint.maxWidth > 0
      ? Math.min(maxWorkW, blueprint.maxWidth)
      : maxWorkW;
  const maxH =
    blueprint?.maxHeight && blueprint.maxHeight > 0
      ? Math.min(maxWorkH, blueprint.maxHeight)
      : maxWorkH;
  const minW = Math.min(maxW, Math.max(PANEL_MIN_WIDTH_PX, blueprint?.minWidth || PANEL_MIN_WIDTH_PX));
  const minH = Math.min(maxH, Math.max(PANEL_MIN_HEIGHT_PX, blueprint?.minHeight || PANEL_MIN_HEIGHT_PX));
  const rawW = Number.isFinite(width) && width > 0 ? width : blueprint?.defaultWidth || PANEL_DEFAULT_WIDTH_PX;
  const rawH = Number.isFinite(height) && height > 0 ? height : blueprint?.defaultHeight || PANEL_DEFAULT_HEIGHT_PX;
  return {
    width: clampInt(rawW, minW, maxW),
    height: clampInt(rawH, minH, maxH),
  };
}

/**
 * 解析新建插件独立窗口的初始屏幕矩形（优先还原持久化坐标，缺失屏时重投影回主屏，多机同名 `overlay` 自动 `+28px` 级联）。
 */
export function resolveInitialPluginWindowBounds(params: ResolveInitialBoundsParams): WindowRect {
  const displays = params.displays.length > 0 ? params.displays : [FALLBACK_DISPLAY];
  const fallbackPrimary = params.primaryDisplay ?? displays[0]!;
  const saved = params.savedPlacement ?? null;

  let targetDisplay = fallbackPrimary;
  if (saved?.displayId) {
    const matched = displays.find((d) => String(d.id) === String(saved.displayId));
    if (matched) {
      targetDisplay = matched;
    }
  }

  const work = targetDisplay.workArea;
  const requestedW = params.preferredWidth || saved?.width || params.blueprint?.defaultWidth || 0;
  const requestedH = params.preferredHeight || saved?.height || params.blueprint?.defaultHeight || 0;
  const { width, height } = clampPluginWindowSize(
    params.preset,
    requestedW,
    requestedH,
    work,
    params.blueprint,
  );

  if (saved) {
    const maxOffsetX = Math.max(0, work.width - width);
    const maxOffsetY = Math.max(0, work.height - height);
    const x = work.x + Math.round(clampUnit(saved.normX) * maxOffsetX);
    const y = work.y + Math.round(clampUnit(saved.normY) * maxOffsetY);
    return clampBoundsToSingleWorkArea({ x, y, width, height }, work, params.preset);
  }

  if (params.preset === 'overlay') {
    const margin = 24;
    const cascadeStep = Math.max(0, Math.trunc(params.cascadeIndex ?? 0)) * OVERLAY_MULTI_DEVICE_CASCADE_STEP_PX;
    const baseX = work.x + work.width - width - margin - cascadeStep;
    const baseY = work.y + work.height - height - margin - cascadeStep;
    return clampBoundsToSingleWorkArea({ x: baseX, y: baseY, width, height }, work, 'overlay');
  }

  const centeredX = work.x + Math.round((work.width - width) / 2);
  const centeredY = work.y + Math.round((work.height - height) / 2);
  return clampBoundsToSingleWorkArea({ x: centeredX, y: centeredY, width, height }, work, 'panel');
}

/**
 * 将当前窗口矩形校验并重投影至活跃显示器集合内（用于 `display-removed` / `display-metrics-changed`）。
 *
 * @remarks
 * - `panel` 至少确保 `64×48` 顶栏/握把区域位于有效工作区内且尺寸不超过目标屏 `85% workArea`；
 * - `overlay` 严格完整落于目标屏 `workArea` 内部。
 */
export function clampBoundsToDisplays(
  bounds: WindowRect,
  displays: readonly DisplayLike[],
  preset: PluginWindowPresetDto,
  primaryDisplay?: DisplayLike | null,
  blueprint?: PluginWindowBlueprintDto,
): WindowRect {
  const list = displays.length > 0 ? displays : [FALLBACK_DISPLAY];
  const target = pickBestDisplayForRect(bounds, list, primaryDisplay ?? list[0]!);
  const work = target.workArea;
  const { width, height } = clampPluginWindowSize(
    preset,
    bounds.width,
    bounds.height,
    work,
    blueprint,
  );
  return clampBoundsToSingleWorkArea(
    { x: bounds.x, y: bounds.y, width, height },
    work,
    preset,
  );
}

/**
 * 将屏幕绝对矩形转换为相对归属显示器 `workArea` 的归一化持久化位置记录。
 */
export function computeNormalizedPlacement(
  bounds: WindowRect,
  display: DisplayLike,
  extra: { readonly alwaysOnTop?: boolean; readonly dockedEdge?: 'left' | 'right' | null } = {},
): PluginWindowPlacementDto {
  const work = display.workArea;
  const maxOffsetX = Math.max(1, work.width - bounds.width);
  const maxOffsetY = Math.max(1, work.height - bounds.height);
  const normX = clampUnit((bounds.x - work.x) / maxOffsetX);
  const normY = clampUnit((bounds.y - work.y) / maxOffsetY);
  return {
    displayId: String(display.id),
    normX,
    normY,
    width: Math.round(bounds.width),
    height: Math.round(bounds.height),
    ...(typeof extra.alwaysOnTop === 'boolean' ? { alwaysOnTop: extra.alwaysOnTop } : {}),
    ...(extra.dockedEdge !== undefined ? { dockedEdge: extra.dockedEdge } : {}),
    updatedUnixMs: Date.now(),
  };
}

/** 选择与窗口矩形相交面积最大（或中心距离最近）的显示器。 */
export function pickBestDisplayForRect(
  bounds: WindowRect,
  displays: readonly DisplayLike[],
  fallback: DisplayLike,
): DisplayLike {
  if (displays.length === 0) return fallback;
  let best = fallback;
  let bestArea = -1;
  for (const d of displays) {
    const area = intersectionArea(bounds, d.workArea);
    if (area > bestArea) {
      bestArea = area;
      best = d;
    }
  }
  if (bestArea > 0) return best;

  // 若原显示器已拔出导致无交集，按中心点最近回退至主屏/最近屏
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  let nearest = fallback;
  let minDist = Number.POSITIVE_INFINITY;
  for (const d of displays) {
    const dcx = d.workArea.x + d.workArea.width / 2;
    const dcy = d.workArea.y + d.workArea.height / 2;
    const dist = Math.hypot(cx - dcx, cy - dcy);
    if (dist < minDist) {
      minDist = dist;
      nearest = d;
    }
  }
  return nearest;
}

// ==============================
// 导出独立窗口位置与偏好防抖存储类
// ==============================

/**
 * `[Main]` 托管 `DesktopPreferences.pluginWindows` 的防抖读写、自动弹窗抑制与全局悬浮显隐开关。
 */
export class PluginWindowPlacementStore {
  private readonly store: DesktopStore;
  private readonly debounceMs: number;
  private pendingPlacements = new Map<string, PluginWindowPlacementDto>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(store: DesktopStore, debounceMs: number = DEFAULT_PLACEMENT_DEBOUNCE_MS) {
    this.store = store;
    this.debounceMs = Math.max(0, Math.floor(debounceMs));
  }

  /** 读取当前完整清洗后的 `pluginWindows` 偏好快照。 */
  public getSnapshot(): PluginWindowDesktopPreferences {
    const prefs = this.store.loadPreferences();
    const base = sanitizePluginWindowPreferences(prefs.pluginWindows);
    if (this.pendingPlacements.size === 0) {
      return base;
    }
    return sanitizePluginWindowPreferences({
      ...base,
      placements: {
        ...(base.placements ?? {}),
        ...Object.fromEntries(this.pendingPlacements.entries()),
      },
    });
  }

  /** 读取指定 `(daemonId, pluginId, windowKey)` 的持久化几何记忆。 */
  public getPlacement(
    daemonId: string,
    pluginId: string,
    windowKey: string,
  ): PluginWindowPlacementDto | null {
    return this.getPlacementByRawKey(buildPlacementKey(daemonId, pluginId, windowKey));
  }

  /**
   * 按原始持久化键（如原生窗口键 `'native::task-manager'`）读取几何记忆，无需伪造三段式插件键（`design/0101`）。
   */
  public getPlacementByRawKey(rawKey: string): PluginWindowPlacementDto | null {
    const key = rawKey.trim();
    if (!key) return null;
    const pending = this.pendingPlacements.get(key);
    if (pending) return pending;
    const snap = this.getSnapshot();
    return snap.placements?.[key] ?? null;
  }

  /** 防抖安排保存单个窗口几何位置（默认 `250ms`）。 */
  public scheduleSavePlacement(
    daemonId: string,
    pluginId: string,
    windowKey: string,
    placement: PluginWindowPlacementDto,
  ): void {
    this.scheduleSavePlacementByRawKey(
      buildPlacementKey(daemonId, pluginId, windowKey),
      placement,
    );
  }

  /**
   * 按原始持久化键（如 `'native::task-manager'`）防抖安排保存窗口几何位置，复用同一落盘与 `flushSync()` 管线（`design/0101`）。
   */
  public scheduleSavePlacementByRawKey(
    rawKey: string,
    placement: PluginWindowPlacementDto,
  ): void {
    const key = rawKey.trim();
    if (!key) return;
    this.pendingPlacements.set(key, placement);
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
    }
    if (this.debounceMs === 0) {
      this.flushPendingSaves();
      return;
    }
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flushPendingSaves();
    }, this.debounceMs);
  }

  /** {@link flushPendingSaves} 的同步刷盘语义别名。 */
  public flushSync(): void {
    this.flushPendingSaves();
  }

  /** 立即将全部挂起的防抖几何快照同步刷盘（窗口关闭或应用退出前调用）。 */
  public flushPendingSaves(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.pendingPlacements.size === 0) {
      return;
    }
    const entries = Array.from(this.pendingPlacements.entries());
    this.pendingPlacements.clear();
    try {
      const current = sanitizePluginWindowPreferences(this.store.loadPreferences().pluginWindows);
      const nextPlacements = {
        ...(current.placements ?? {}),
        ...Object.fromEntries(entries),
      };
      this.store.updatePreferences({
        pluginWindows: {
          ...current,
          placements: nextPlacements,
        },
      });
    } catch {
      // 忽略退出阶段磁盘异常
    }
  }

  /** 查询某插件是否已被用户一键抑制后台自动弹出窗口。 */
  public isAutoPopupSuppressed(daemonId: string, pluginId: string): boolean {
    const list = this.getSnapshot().suppressedAutoPopupPlugins ?? [];
    const scopedKey = buildAutoPopupSuppressionKey(daemonId, pluginId);
    const cleanPlugin = pluginId.trim();
    return list.includes(scopedKey) || list.includes(cleanPlugin);
  }

  /** 设置或取消指定插件的后台自动弹窗抑制状态并立即持久化。 */
  public setAutoPopupSuppressed(
    daemonId: string,
    pluginId: string,
    suppressed: boolean,
  ): readonly string[] {
    this.flushPendingSaves();
    const current = this.getSnapshot();
    const set = new Set(current.suppressedAutoPopupPlugins ?? []);
    const scopedKey = buildAutoPopupSuppressionKey(daemonId, pluginId);
    const cleanPlugin = pluginId.trim();
    if (suppressed) {
      if (scopedKey) set.add(scopedKey);
    } else {
      set.delete(scopedKey);
      set.delete(cleanPlugin);
    }
    const nextList = Array.from(set);
    const updated = this.store.updatePreferences({
      pluginWindows: {
        ...current,
        suppressedAutoPopupPlugins: nextList,
      },
    });
    return updated.pluginWindows?.suppressedAutoPopupPlugins ?? nextList;
  }

  /** 读取全局悬浮扩展隐藏状态。 */
  public isOverlaysHidden(): boolean {
    return Boolean(this.getSnapshot().overlaysHidden);
  }

  /** 持久化全局悬浮扩展隐藏状态。 */
  public setOverlaysHidden(hidden: boolean): boolean {
    this.flushPendingSaves();
    const current = this.getSnapshot();
    const updated = this.store.updatePreferences({
      pluginWindows: {
        ...current,
        overlaysHidden: Boolean(hidden),
      },
    });
    return Boolean(updated.pluginWindows?.overlaysHidden);
  }

  /** 释放挂起定时器并立即刷盘。 */
  public dispose(): void {
    this.flushPendingSaves();
  }
}

// ==============================
// 私有几何计算辅助
// ==============================

const FALLBACK_DISPLAY: DisplayLike = {
  id: 'primary',
  workArea: { x: 0, y: 0, width: 1440, height: 900 },
  scaleFactor: 1,
};

function clampBoundsToSingleWorkArea(
  bounds: WindowRect,
  work: WindowRect,
  preset: PluginWindowPresetDto,
): WindowRect {
  const width = Math.round(bounds.width);
  const height = Math.round(bounds.height);
  if (preset === 'overlay') {
    const minX = work.x;
    const maxX = Math.max(work.x, work.x + work.width - width);
    const minY = work.y;
    const maxY = Math.max(work.y, work.y + work.height - height);
    return {
      x: clampInt(bounds.x, minX, maxX),
      y: clampInt(bounds.y, minY, maxY),
      width,
      height,
    };
  }

  // panel 允许轻度越出左右/底部边界，但始终保证至少 64×48 顶栏握把在工作区内可见
  const minVisibleX = Math.min(64, width);
  const minVisibleY = Math.min(48, height);
  const minX = work.x - width + minVisibleX;
  const maxX = work.x + work.width - minVisibleX;
  const minY = work.y;
  const maxY = Math.max(work.y, work.y + work.height - minVisibleY);
  return {
    x: clampInt(bounds.x, minX, maxX),
    y: clampInt(bounds.y, minY, maxY),
    width,
    height,
  };
}

function intersectionArea(a: WindowRect, b: WindowRect): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return 0;
  return (x2 - x1) * (y2 - y1);
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return Math.round(value * 10000) / 10000;
}

function clampInt(value: number, min: number, max: number): number {
  const rounded = Math.round(value);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}
