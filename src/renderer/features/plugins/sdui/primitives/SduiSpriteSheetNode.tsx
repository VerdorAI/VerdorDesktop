/**
 * `[Renderer]` `ui.sdui@v1` 领域中立 2D 网格序列帧渲染原语（`kind: "sprite_sheet"`）。
 *
 * @remarks
 * 承接 `design/0091` §工作方式.3.1 与 `spec/0005`：
 * - **100% 轻量与零重型依赖**：仅依赖 `React`、`cn` 与安全状态路径解析器，可被主工作台
 *   `SduiRenderer` 与独立窗口轻壳 `plugin-window.html` 共同直接复用，零 `@codemirror/*`/
 *   `echarts`/`@pierre/diffs`/`@xterm/xterm` 混入；
 * - **声明式驱动能力**：支持 `(columns, rows, cellWidth, cellHeight)` 网格裁切、命名轨道帧表、
 *   `$host.activityState`（或任意状态键）的 `trackBinding` 自动切轨、`maxCycles` 自动沉降
 *   `fallbackTrack` × `durationScale`、水平拖拽 `dragOverrideTracks` 切轨、16 方向极角扇区
 *   `pointerAngleTrack` 定位以及 `reducedMotion` 首帧定格（零定时器）；
 * - **透明穿透位图上报**：在 `overlay` 宿主提供 `onHitBitmap` 时，经离屏 `<canvas>` 采样当前帧
 *   Alpha 通道并编码为 `<= 64×64`（`<= 512 B`）紧凑位图上报主进程。
 */

import * as React from 'react';
import type {
  PluginWindowDragStatePayload,
  PluginWindowHitBitmapPayload,
  PluginWindowPointerVectorPayload,
  PluginViewNodeDto,
  ReadPluginAssetChunkInput,
  ReadPluginAssetChunkResult,
} from '@shared/types/plugin';
import { cn } from '@/lib/utils';
import { resolveSafeStatePath } from '../safeExpr';
import { parseSduiProps, type SduiActionContext } from '../sduiStyles';

// ==============================
// 导出声明式属性模型与运行期上下文契约
// ==============================

/** 单条命名序列帧轨道配置。 */
export interface SpriteSheetTrackConfig {
  /** 该轨道所在的 0-based 行索引。 */
  readonly row: number;
  /** 帧数（从第 0 列起连续取帧）或显式列索引数组（缺省取整行 `columns`）。 */
  readonly frames?: number | readonly number[];
  /** 单帧固定时长（毫秒）或逐帧毫秒时长数组（默认 `120`）。 */
  readonly durationsMs?: number | readonly number[];
  /** 连续循环该轮数后自动沉降到 `fallbackTrack`（`<= 0` 或省略表示无限循环）。 */
  readonly maxCycles?: number;
  /** 沉降后的目标轨道名（默认 `'idle'`）。 */
  readonly fallbackTrack?: string;
  /** 沉降进入 `fallbackTrack` 后的帧时长倍率（默认 `1`，例如 `6` 表示慢速静息）。 */
  readonly durationScale?: number;
}

/** 将 `$host.activityState` 或局部状态键映射到命名轨道的声明式绑定。 */
export interface SpriteSheetTrackBinding {
  /** 读取的状态路径，默认 `'$host.activityState'`。 */
  readonly stateKey?: string;
  /** 状态值 -> 目标轨道名映射表。 */
  readonly trackMap?: Readonly<Record<string, string>>;
  /** 状态值未命中映射表时的默认轨道名。 */
  readonly defaultTrack?: string;
}

/** 窗口拖拽时按水平位移自动切轨的配置。 */
export interface SpriteSheetDragOverrideTracks {
  /** 向左拖拽时切入的轨道名（如 `'running-left'`）。 */
  readonly left?: string;
  /** 向右拖拽时切入的轨道名（如 `'running-right'`）。 */
  readonly right?: string;
  /** 触发拖拽切轨的最小水平位移像素阈值（默认 `4`）。 */
  readonly thresholdPx?: number;
}

/** 基于相对光标极角（`[0, 360)`，12 点钟为 `0°` 顺时针）定位扇区轨道/帧的配置。 */
export interface SpriteSheetPointerAngleTrack {
  /** 可选显式开关（缺省视为启用）。 */
  readonly enabled?: boolean;
  /** 扇区总数量（默认 `16`，每扇区 `22.5°`）。 */
  readonly sectorCount?: number;
  /** 可选按扇区索引直查的轨道名数组。 */
  readonly tracks?: readonly string[];
  /** 可选按 `${trackPrefix}${sectorIndex}` 拼接的轨道名前缀。 */
  readonly trackPrefix?: string;
  /** 可选显式 `(row, col)` 扇区表（兼容 Codex v2 9/10 行 16 方向查表）。 */
  readonly sectors?: ReadonlyArray<{
    readonly index?: number;
    readonly row: number;
    readonly col: number;
  }>;
  /** 可选单行多扇区模式：直接以 `row` 行的第 `sectorIndex` 列作为对应方向帧。 */
  readonly row?: number;
  /** 极角基准偏移（度），默认 `0`（12 点钟正上方为 `0°`）。 */
  readonly angleOffsetDeg?: number;
  /** 位于中心死区时回退的轨道名（缺省回退常规绑定轨道）。 */
  readonly deadzoneTrack?: string;
}

/** `SduiSpriteSheetNode` 消费的可选运行期宿主注入上下文（拖拽、极角、资源读取与透明位图上报）。 */
export interface SpriteSheetRuntimeContextValue {
  /** 当前拖拽位移与速度状态（来自主进程 `onDragState` 或 Web 浮动层）。 */
  readonly dragState?: PluginWindowDragStatePayload | null;
  /** 当前脱敏相对光标极角（来自主进程 `onPointerVector`）。 */
  readonly pointerVector?: PluginWindowPointerVectorPayload | null;
  /** 宿主层强制降级减弱动效标志（与 `$host.reducedMotion` 取并集）。 */
  readonly reducedMotion?: boolean;
  /** 当前插件 `verdor-plugin://<26-hex-originHash>/` 基础源地址（Electron 下用于零往返拼接相对路径）。 */
  readonly assetBaseUrl?: string;
  /** 当前插件 ID（用于分片读取资产兜底）。 */
  readonly pluginId?: string;
  /** 当前工作区根目录（用于分片读取资产兜底）。 */
  readonly workspaceRoot?: string;
  /** 可选分片读取回调（用于 Web SPA 或无直接协议源时经 `readPluginAssetChunk` 拉取 Blob）。 */
  readonly readAssetChunk?: (
    req: ReadPluginAssetChunkInput,
  ) => Promise<ReadPluginAssetChunkResult>;
  /** 可选向 `overlay` 宿主上报当前帧透明点击穿透位图（`<= 64×64`）的回调。 */
  readonly onHitBitmap?: (bitmap: PluginWindowHitBitmapPayload) => void;
}

/** 供独立窗口壳与 Web 浮动层向下注入拖拽、极角与资产读取器的轻量 Context。 */
export const SpriteSheetRuntimeContext =
  React.createContext<SpriteSheetRuntimeContextValue>({});

/** {@link SduiSpriteSheetNode} 组件属性。 */
export interface SduiSpriteSheetNodeProps {
  /** SDUI 节点定义（`kind === 'sprite_sheet'`）。 */
  readonly node: PluginViewNodeDto;
  /** 当前视图状态字典（含只读 `$host` 命名空间）。 */
  readonly state: Record<string, unknown>;
  /** 节点点击交互动作回调。 */
  readonly onAction?: (action: SduiActionContext) => void;
  /** 可选直接覆盖的运行期上下文（便捷单测注入）。 */
  readonly runtimeOverride?: SpriteSheetRuntimeContextValue;
}

// ==============================
// 导出纯算法函数（轨道解析、极角扇区与透明位图编码）
// ==============================

const MAX_HIT_BITMAP_DIM = 64;
const MAX_CHUNK_BYTES = 1024 * 1024;
const MAX_TOTAL_ASSET_BYTES = 64 * 1024 * 1024;

/**
 * 将相对极角 `angleDeg ∈ [0, 360)` 映射为 `[0, sectorCount - 1]` 扇区索引（默认 16 方向、每区 `22.5°`，12 点钟为 `0°` 居中）。
 */
export function computePolarSectorIndex(
  angleDeg: number,
  sectorCount = 16,
  angleOffsetDeg = 0,
): number {
  const safeSectors = Math.max(1, Math.min(64, Math.floor(sectorCount || 16)));
  const step = 360 / safeSectors;
  const shifted = (((angleDeg - angleOffsetDeg + step / 2) % 360) + 360) % 360;
  return Math.floor(shifted / step) % safeSectors;
}

/**
 * 从 RGBA 像素数组编码紧凑网格透明穿透位图（`<= 64×64` = `<= 512 B` Base64，Alpha `>= alphaThreshold` 置 `1`）。
 */
export function encodeAlphaHitBitmap(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  alphaThreshold = 24,
): PluginWindowHitBitmapPayload {
  const cols = Math.max(1, Math.min(MAX_HIT_BITMAP_DIM, Math.floor(width)));
  const rows = Math.max(1, Math.min(MAX_HIT_BITMAP_DIM, Math.floor(height)));
  const totalBits = cols * rows;
  const bytes = new Uint8Array(Math.ceil(totalBits / 8));

  for (let r = 0; r < rows; r += 1) {
    const srcY = Math.min(height - 1, Math.floor(((r + 0.5) * height) / rows));
    for (let c = 0; c < cols; c += 1) {
      const srcX = Math.min(width - 1, Math.floor(((c + 0.5) * width) / cols));
      const alpha = rgba[(srcY * width + srcX) * 4 + 3] ?? 0;
      if (alpha >= alphaThreshold) {
        const bitIndex = r * cols + c;
        bytes[bitIndex >> 3] |= 1 << (bitIndex & 7);
      }
    }
  }

  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const bitmaskBase64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return { cols, rows, bitmaskBase64 };
}

/** 轨道解析结果（当前渲染行、帧列列表、帧时长表与沉降参数）。 */
export interface ResolvedSpriteTrackResult {
  readonly trackName: string;
  readonly row: number;
  readonly frameCols: readonly number[];
  readonly durationsMs: readonly number[];
  readonly maxCycles: number;
  readonly fallbackTrack: string;
  readonly durationScale: number;
  readonly lockSingleFrame: boolean;
}

/**
 * 纯函数：综合 `trackBinding`、拖拽切轨 `dragOverrideTracks` 与极角扇区 `pointerAngleTrack`
 * 解析当前应当播放的轨道与帧定义。
 */
export function resolveSpriteSheetTrack(params: {
  readonly tracks: Readonly<Record<string, SpriteSheetTrackConfig>>;
  readonly columns: number;
  readonly defaultTrack?: string;
  readonly trackBinding?: SpriteSheetTrackBinding;
  readonly dragOverrideTracks?: SpriteSheetDragOverrideTracks;
  readonly pointerAngleTrack?: SpriteSheetPointerAngleTrack;
  readonly state: Record<string, unknown>;
  readonly dragState?: PluginWindowDragStatePayload | null;
  readonly pointerVector?: PluginWindowPointerVectorPayload | null;
}): ResolvedSpriteTrackResult {
  const {
    tracks,
    columns,
    defaultTrack,
    trackBinding,
    dragOverrideTracks,
    pointerAngleTrack,
    state,
    dragState,
    pointerVector,
  } = params;
  const safeCols = Math.max(1, Math.floor(columns || 1));

  // 1. 解析基础绑定轨道（优先读取 trackBinding.stateKey，默认 '$host.activityState'）
  let baseTrackName = defaultTrack || 'idle';
  if (trackBinding) {
    const keyPath = (trackBinding.stateKey || '$host.activityState').trim();
    const rawVal = resolveSafeStatePath(keyPath, state);
    const strVal = rawVal !== undefined && rawVal !== null ? String(rawVal) : '';
    const mapped = strVal && trackBinding.trackMap ? trackBinding.trackMap[strVal] : undefined;
    baseTrackName = mapped || trackBinding.defaultTrack || baseTrackName;
  }

  // 2. 水平拖拽优先覆盖轨道（phase === 'move' 且 |dx| >= thresholdPx）
  if (dragOverrideTracks && dragState && dragState.phase === 'move') {
    const threshold =
      typeof dragOverrideTracks.thresholdPx === 'number' && dragOverrideTracks.thresholdPx >= 0
        ? dragOverrideTracks.thresholdPx
        : 4;
    if (Math.abs(dragState.dx) >= threshold) {
      const candidate =
        dragState.dx < 0 ? dragOverrideTracks.left : dragOverrideTracks.right;
      if (candidate && tracks[candidate]) {
        return materializeTrack(candidate, tracks[candidate], safeCols, false);
      }
    }
  }

  // 3. 相对光标极角扇区定位（仅在静息基础轨道、未启用禁用标志且光标处于近身非死区时生效，绝不劫持忙碌/告警状态）
  const isIdleBaseTrack = baseTrackName === 'idle' || baseTrackName === 'idle-slow';
  if (pointerAngleTrack && pointerAngleTrack.enabled !== false && pointerVector && isIdleBaseTrack) {
    if (pointerVector.inDeadzone || pointerVector.normalizedDistance >= 1) {
      if (pointerAngleTrack.deadzoneTrack && tracks[pointerAngleTrack.deadzoneTrack]) {
        return materializeTrack(
          pointerAngleTrack.deadzoneTrack,
          tracks[pointerAngleTrack.deadzoneTrack],
          safeCols,
          false,
        );
      }
    } else {
      const sectorCount = pointerAngleTrack.sectorCount ?? 16;
      const sectorIdx = computePolarSectorIndex(
        pointerVector.angleDeg,
        sectorCount,
        pointerAngleTrack.angleOffsetDeg ?? 0,
      );
      if (Array.isArray(pointerAngleTrack.sectors) && pointerAngleTrack.sectors[sectorIdx]) {
        const sec = pointerAngleTrack.sectors[sectorIdx];
        if (
          sec &&
          typeof sec.row === 'number' &&
          Number.isFinite(sec.row) &&
          typeof sec.col === 'number' &&
          Number.isFinite(sec.col)
        ) {
          return {
            trackName: `pointer-sector-${sectorIdx}`,
            row: Math.max(0, Math.floor(sec.row)),
            frameCols: [Math.max(0, Math.min(safeCols - 1, Math.floor(sec.col)))],
            durationsMs: [120],
            maxCycles: 0,
            fallbackTrack: baseTrackName,
            durationScale: 1,
            lockSingleFrame: true,
          };
        }
      }
      if (Array.isArray(pointerAngleTrack.tracks) && pointerAngleTrack.tracks[sectorIdx]) {
        const named = pointerAngleTrack.tracks[sectorIdx];
        if (named && tracks[named]) {
          return materializeTrack(named, tracks[named], safeCols, false);
        }
      }
      if (pointerAngleTrack.trackPrefix) {
        const candidates = [
          `${pointerAngleTrack.trackPrefix}${sectorIdx}`,
          `${pointerAngleTrack.trackPrefix}${String(sectorIdx).padStart(2, '0')}`,
          `${pointerAngleTrack.trackPrefix}${String(Math.round((sectorIdx * 360) / sectorCount)).padStart(3, '0')}`,
        ];
        for (const cand of candidates) {
          if (tracks[cand]) {
            return materializeTrack(cand, tracks[cand], safeCols, false);
          }
        }
      }
      if (typeof pointerAngleTrack.row === 'number' && Number.isFinite(pointerAngleTrack.row)) {
        const col = sectorIdx % safeCols;
        const rowOffset = Math.floor(sectorIdx / safeCols);
        return {
          trackName: `pointer-sector-${sectorIdx}`,
          row: Math.max(0, Math.floor(pointerAngleTrack.row) + rowOffset),
          frameCols: [col],
          durationsMs: [120],
          maxCycles: 0,
          fallbackTrack: baseTrackName,
          durationScale: 1,
          lockSingleFrame: true,
        };
      }
    }
  }

  // 4. 命中基础轨道或首个已声明轨道
  const fallbackKey =
    (tracks[baseTrackName] ? baseTrackName : undefined) ??
    (defaultTrack && tracks[defaultTrack] ? defaultTrack : undefined) ??
    Object.keys(tracks)[0] ??
    'idle';
  const def = tracks[fallbackKey] ?? { row: 0, frames: safeCols, durationsMs: 120 };
  return materializeTrack(fallbackKey, def, safeCols, false);
}

// ==============================
// 私有轨道规整与资源分片加载辅助
// ==============================

function materializeTrack(
  trackName: string,
  def: SpriteSheetTrackConfig,
  columns: number,
  lockSingleFrame: boolean,
): ResolvedSpriteTrackResult {
  const row = Math.max(0, Math.floor(def.row ?? 0));
  let frameCols: number[];
  if (Array.isArray(def.frames) && def.frames.length > 0) {
    frameCols = def.frames
      .map((n) => Math.max(0, Math.floor(Number(n) || 0)))
      .filter((n) => n < columns);
    if (frameCols.length === 0) frameCols = [0];
  } else {
    const count =
      typeof def.frames === 'number' && Number.isFinite(def.frames) && def.frames > 0
        ? Math.min(columns, Math.floor(def.frames))
        : columns;
    frameCols = Array.from({ length: Math.max(1, count) }, (_, i) => i);
  }

  let durationsMs: number[];
  if (Array.isArray(def.durationsMs) && def.durationsMs.length > 0) {
    durationsMs = frameCols.map((_, idx) => {
      const raw = Number(def.durationsMs && (def.durationsMs as readonly number[])[idx % (def.durationsMs as readonly number[]).length]);
      return Number.isFinite(raw) && raw >= 16 ? Math.round(raw) : 120;
    });
  } else {
    const fixed =
      typeof def.durationsMs === 'number' && Number.isFinite(def.durationsMs) && def.durationsMs >= 16
        ? Math.round(def.durationsMs)
        : 120;
    durationsMs = frameCols.map(() => fixed);
  }

  const maxCycles =
    typeof def.maxCycles === 'number' && Number.isFinite(def.maxCycles) && def.maxCycles > 0
      ? Math.floor(def.maxCycles)
      : 0;
  const durationScale =
    typeof def.durationScale === 'number' && Number.isFinite(def.durationScale) && def.durationScale > 0
      ? def.durationScale
      : 1;

  return {
    trackName,
    row,
    frameCols,
    durationsMs,
    maxCycles,
    fallbackTrack: (def.fallbackTrack || 'idle').trim() || 'idle',
    durationScale,
    lockSingleFrame,
  };
}

function normalizeTracksMap(raw: unknown): Record<string, SpriteSheetTrackConfig> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { idle: { row: 0 } };
  }
  const out: Record<string, SpriteSheetTrackConfig> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key.trim() || !value || typeof value !== 'object' || Array.isArray(value)) continue;
    const item = value as Record<string, unknown>;
    out[key.trim()] = {
      row: typeof item.row === 'number' ? item.row : 0,
      frames:
        Array.isArray(item.frames) || typeof item.frames === 'number'
          ? (item.frames as number | readonly number[])
          : undefined,
      durationsMs:
        Array.isArray(item.durationsMs) || typeof item.durationsMs === 'number'
          ? (item.durationsMs as number | readonly number[])
          : Array.isArray(item.frameDurationsMs) || typeof item.frameDurationsMs === 'number'
            ? (item.frameDurationsMs as number | readonly number[])
            : undefined,
      maxCycles: typeof item.maxCycles === 'number' ? item.maxCycles : undefined,
      fallbackTrack: typeof item.fallbackTrack === 'string' ? item.fallbackTrack : undefined,
      durationScale: typeof item.durationScale === 'number' ? item.durationScale : undefined,
    };
  }
  return Object.keys(out).length > 0 ? out : { idle: { row: 0 } };
}

function isDirectImageUrl(value: string): boolean {
  return /^(?:verdor-plugin:|data:image\/|blob:|https?:\/\/|\/)/i.test(value);
}

function sanitizeRelativeAssetPath(raw: string): string {
  return raw.replace(/^\.?\//, '').replace(/^ui\//, '');
}

async function fetchAssetBlobUrlViaChunks(
  reader: (req: ReadPluginAssetChunkInput) => Promise<ReadPluginAssetChunkResult>,
  pluginId: string,
  assetPath: string,
  workspaceRoot: string,
): Promise<string | null> {
  const chunks: Uint8Array[] = [];
  let offset = 0;
  let contentType = 'image/webp';
  let totalRead = 0;

  while (totalRead <= MAX_TOTAL_ASSET_BYTES) {
    const res = await reader({
      pluginId,
      workspaceRoot,
      assetPath,
      offset,
      maxBytes: MAX_CHUNK_BYTES,
    });
    if (res.contentType) {
      contentType = res.contentType;
    }
    if (res.chunk && res.chunk.byteLength > 0) {
      chunks.push(res.chunk);
      offset += res.chunk.byteLength;
      totalRead += res.chunk.byteLength;
    }
    if (res.eof || !res.chunk || res.chunk.byteLength === 0) {
      break;
    }
  }
  if (chunks.length === 0 || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return null;
  }
  const merged = new Uint8Array(totalRead);
  let cursor = 0;
  for (const part of chunks) {
    merged.set(part, cursor);
    cursor += part.byteLength;
  }
  const blob = new Blob([merged], { type: contentType });
  return URL.createObjectURL(blob);
}

// ==============================
// 导出声明式 2D 序列帧原语组件
// ==============================

/**
 * `[Renderer]` 渲染 `ui.sdui@v1` 声明式 `sprite_sheet` 2D 网格序列帧节点。
 */
export const SduiSpriteSheetNode: React.FC<SduiSpriteSheetNodeProps> = ({
  node,
  state,
  onAction,
  runtimeOverride,
}) => {
  const inheritedRuntime = React.useContext(SpriteSheetRuntimeContext);
  const runtime = runtimeOverride ?? inheritedRuntime;

  const props = React.useMemo(() => parseSduiProps(node.propsJson), [node.propsJson]);
  const columns = Math.max(1, Math.floor(Number(props.columns ?? 8) || 8));
  const rows = Math.max(1, Math.floor(Number(props.rows ?? 1) || 1));
  const cellWidth = Math.max(1, Math.floor(Number(props.cellWidth ?? 192) || 192));
  const cellHeight = Math.max(1, Math.floor(Number(props.cellHeight ?? 208) || 208));
  const displayWidth = Math.max(
    16,
    Math.floor(Number(props.displayWidth ?? props.width ?? cellWidth) || cellWidth),
  );
  const displayHeight = Math.max(
    16,
    Math.floor(Number(props.displayHeight ?? props.height ?? cellHeight) || cellHeight),
  );
  const pixelated = Boolean(props.pixelated);
  const rawAsset = String(props.src ?? props.assetPath ?? '').trim();
  const defaultTrack = typeof props.defaultTrack === 'string' ? props.defaultTrack : undefined;

  const tracks = React.useMemo(() => normalizeTracksMap(props.tracks), [props.tracks]);
  const trackBinding = React.useMemo<SpriteSheetTrackBinding | undefined>(() => {
    const raw = props.trackBinding;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    return raw as SpriteSheetTrackBinding;
  }, [props.trackBinding]);
  const dragOverrideTracks = React.useMemo<SpriteSheetDragOverrideTracks | undefined>(() => {
    const raw = props.dragOverrideTracks;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    return raw as SpriteSheetDragOverrideTracks;
  }, [props.dragOverrideTracks]);
  const pointerAngleTrack = React.useMemo<SpriteSheetPointerAngleTrack | undefined>(() => {
    const raw = props.pointerAngleTrack;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    return raw as SpriteSheetPointerAngleTrack;
  }, [props.pointerAngleTrack]);

  const hostReducedMotion = Boolean(resolveSafeStatePath('$host.reducedMotion', state));
  const reducedMotion = Boolean(runtime.reducedMotion || hostReducedMotion);

  // 解析基础轨道（含 $host.activityState、拖拽切轨与 16 方向极角扇区）
  const activeResolved = React.useMemo(
    () =>
      resolveSpriteSheetTrack({
        tracks,
        columns,
        defaultTrack,
        trackBinding,
        dragOverrideTracks,
        pointerAngleTrack,
        state,
        dragState: runtime.dragState,
        pointerVector: runtime.pointerVector,
      }),
    [
      columns,
      defaultTrack,
      dragOverrideTracks,
      pointerAngleTrack,
      runtime.dragState,
      runtime.pointerVector,
      state,
      trackBinding,
      tracks,
    ],
  );

  // 沉降态：同一轨道完整播完 maxCycles 轮后自动回落 fallbackTrack 并应用 durationScale
  const [settledState, setSettledState] = React.useState<{
    readonly sourceTrack: string;
    readonly fallbackTrack: string;
    readonly durationScale: number;
  } | null>(null);
  const [frameIdx, setFrameIdx] = React.useState(0);
  const cycleCountRef = React.useRef(0);

  // 轨道或极角目标变化时重置帧索引与循环计数
  const activeTrackSignature = `${activeResolved.trackName}:${activeResolved.row}:${activeResolved.frameCols.join(',')}`;
  React.useEffect(() => {
    setSettledState(null);
    setFrameIdx(0);
    cycleCountRef.current = 0;
  }, [activeTrackSignature]);

  const isSettledActive = Boolean(
    settledState &&
      settledState.sourceTrack === activeResolved.trackName &&
      tracks[settledState.fallbackTrack],
  );

  const effectiveTrack = React.useMemo<ResolvedSpriteTrackResult>(() => {
    if (isSettledActive && settledState && tracks[settledState.fallbackTrack]) {
      const fb = materializeTrack(
        settledState.fallbackTrack,
        tracks[settledState.fallbackTrack],
        columns,
        false,
      );
      return {
        ...fb,
        durationsMs: fb.durationsMs.map((ms) =>
          Math.max(16, Math.round(ms * settledState.durationScale)),
        ),
        durationScale: settledState.durationScale,
      };
    }
    return activeResolved;
  }, [activeResolved, columns, isSettledActive, settledState, tracks]);

  // 帧定时器：reducedMotion 开启时严格定格第 0 帧且零定时器
  React.useEffect(() => {
    if (reducedMotion || effectiveTrack.lockSingleFrame || effectiveTrack.frameCols.length <= 1) {
      setFrameIdx(0);
      return undefined;
    }

    const safeIdx = frameIdx % effectiveTrack.frameCols.length;
    const delayMs = effectiveTrack.durationsMs[safeIdx] ?? 120;
    const timer = window.setTimeout(() => {
      const nextIdx = (safeIdx + 1) % effectiveTrack.frameCols.length;
      if (nextIdx === 0) {
        cycleCountRef.current += 1;
        if (
          !settledState &&
          activeResolved.maxCycles > 0 &&
          cycleCountRef.current >= activeResolved.maxCycles &&
          tracks[activeResolved.fallbackTrack]
        ) {
          setSettledState({
            sourceTrack: activeResolved.trackName,
            fallbackTrack: activeResolved.fallbackTrack,
            durationScale: activeResolved.durationScale,
          });
          setFrameIdx(0);
          return;
        }
      }
      setFrameIdx(nextIdx);
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    activeResolved.durationScale,
    activeResolved.fallbackTrack,
    activeResolved.maxCycles,
    activeResolved.trackName,
    effectiveTrack.durationsMs,
    effectiveTrack.frameCols.length,
    effectiveTrack.lockSingleFrame,
    frameIdx,
    reducedMotion,
    settledState,
    tracks,
  ]);

  // 资源 URL 解析：支持直链、verdor-plugin://<hash>/ 拼装及 Web 分片拉取 Blob URL
  const [resolvedUrl, setResolvedUrl] = React.useState<string>(() => {
    if (!rawAsset) return '';
    if (isDirectImageUrl(rawAsset)) return rawAsset;
    if (runtime.assetBaseUrl) {
      const base = runtime.assetBaseUrl.replace(/\/+$/, '');
      return `${base}/${sanitizeRelativeAssetPath(rawAsset)}`;
    }
    return rawAsset;
  });

  React.useEffect(() => {
    if (!rawAsset) {
      setResolvedUrl('');
      return undefined;
    }
    if (isDirectImageUrl(rawAsset)) {
      setResolvedUrl(rawAsset);
      return undefined;
    }
    if (runtime.assetBaseUrl) {
      const base = runtime.assetBaseUrl.replace(/\/+$/, '');
      setResolvedUrl(`${base}/${sanitizeRelativeAssetPath(rawAsset)}`);
      return undefined;
    }
    if (!runtime.readAssetChunk || !runtime.pluginId) {
      setResolvedUrl(rawAsset);
      return undefined;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    void fetchAssetBlobUrlViaChunks(
      runtime.readAssetChunk,
      runtime.pluginId,
      sanitizeRelativeAssetPath(rawAsset),
      runtime.workspaceRoot ?? '',
    )
      .then((url) => {
        if (cancelled) {
          if (url) URL.revokeObjectURL(url);
          return;
        }
        if (url) {
          objectUrl = url;
          setResolvedUrl(url);
        }
      })
      .catch(() => {
        // 加载失败时静默回退
      });
    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [rawAsset, runtime.assetBaseUrl, runtime.pluginId, runtime.readAssetChunk, runtime.workspaceRoot]);

  const currentCol =
    effectiveTrack.frameCols[reducedMotion ? 0 : frameIdx % effectiveTrack.frameCols.length] ?? 0;
  const currentRow = Math.min(rows - 1, Math.max(0, effectiveTrack.row));

  // 离屏 Canvas 采样当前单元格 Alpha 通道并上报 HitBitmap（仅在提供 onHitBitmap 时运行）
  const imageRef = React.useRef<HTMLImageElement | null>(null);
  const lastSampleKeyRef = React.useRef('');
  const [imageLoadedSeq, setImageLoadedSeq] = React.useState(0);

  React.useEffect(() => {
    if (!runtime.onHitBitmap || !resolvedUrl || typeof Image === 'undefined') {
      imageRef.current = null;
      return undefined;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      imageRef.current = img;
      setImageLoadedSeq((n) => n + 1);
    };
    img.onerror = () => {
      if (!cancelled) {
        imageRef.current = null;
      }
    };
    img.src = resolvedUrl;
    return () => {
      cancelled = true;
    };
  }, [resolvedUrl, runtime.onHitBitmap]);

  React.useEffect(() => {
    if (!runtime.onHitBitmap || !imageRef.current || typeof document === 'undefined') return;
    const sampleKey = `${resolvedUrl}:${currentRow}:${currentCol}`;
    if (lastSampleKeyRef.current === sampleKey) return;
    lastSampleKeyRef.current = sampleKey;

    try {
      const sampleCols = Math.min(MAX_HIT_BITMAP_DIM, Math.max(8, Math.round(displayWidth / 4)));
      const sampleRows = Math.min(MAX_HIT_BITMAP_DIM, Math.max(8, Math.round(displayHeight / 4)));
      const canvas = document.createElement('canvas');
      canvas.width = sampleCols;
      canvas.height = sampleRows;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, sampleCols, sampleRows);
      ctx.drawImage(
        imageRef.current,
        currentCol * cellWidth,
        currentRow * cellHeight,
        cellWidth,
        cellHeight,
        0,
        0,
        sampleCols,
        sampleRows,
      );
      const imageData = ctx.getImageData(0, 0, sampleCols, sampleRows);
      runtime.onHitBitmap(encodeAlphaHitBitmap(imageData.data, sampleCols, sampleRows));
    } catch {
      // 跨域污染或测试无 Canvas 2D 上下文时静默跳过
    }
  }, [
    cellHeight,
    cellWidth,
    currentCol,
    currentRow,
    displayHeight,
    displayWidth,
    imageLoadedSeq,
    resolvedUrl,
    runtime,
  ]);

  const bgPosX = -(currentCol * displayWidth);
  const bgPosY = -(currentRow * displayHeight);

  const spriteStyle: React.CSSProperties = {
    width: `${displayWidth}px`,
    height: `${displayHeight}px`,
    backgroundImage: resolvedUrl ? `url("${resolvedUrl}")` : undefined,
    backgroundRepeat: 'no-repeat',
    backgroundSize: `${columns * displayWidth}px ${rows * displayHeight}px`,
    backgroundPosition: `${bgPosX}px ${bgPosY}px`,
    imageRendering: pixelated ? 'pixelated' : 'auto',
  };

  const handleClick = node.actionId && onAction
    ? () => {
        onAction({
          actionId: node.actionId!,
          actionKind: node.actionKind || 'call_plugin_action',
          payloadJson: node.actionPayloadJson || '{}',
        });
      }
    : undefined;

  return (
    <div
      data-sdui-node={node.id}
      data-sdui-kind="sprite_sheet"
      data-sprite-track={effectiveTrack.trackName}
      data-sprite-settled={isSettledActive ? 'true' : 'false'}
      data-sprite-row={currentRow}
      data-sprite-col={currentCol}
      data-sprite-frame={reducedMotion ? 0 : frameIdx % effectiveTrack.frameCols.length}
      data-sprite-reduced-motion={reducedMotion ? 'true' : 'false'}
      role={handleClick ? 'button' : 'img'}
      tabIndex={handleClick ? 0 : undefined}
      aria-label={node.label || node.text || effectiveTrack.trackName}
      onClick={handleClick}
      onKeyDown={
        handleClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleClick();
              }
            }
          : undefined
      }
      style={spriteStyle}
      className={cn(
        'relative shrink-0 select-none overflow-hidden bg-transparent',
        handleClick && 'cursor-pointer focus-visible:outline-none',
      )}
    />
  );
};
SduiSpriteSheetNode.displayName = 'SduiSpriteSheetNode';
