/**
 * `[Renderer]` 工作区文件预览类型识别、面包屑路径差异拆分、瞬态局部模糊动效与分片读取 Hook。
 *
 * @remarks
 * 对应设计与规范见 `design/0010`、`design/0059`、`spec/0008`、`spec/0020` 与 `BUG 0175`；
 * 统一服务 `FilePreviewSheet` 与右侧卡片标题栏，隔离工作区文件与外部只读文件拉取通道，并在缓存瞬态淘汰时保留最近有效快照避免滚动重置。
 */

import * as React from 'react';
import { animate } from 'motion/react';
import {
  EASE_OUT_EXPO,
  REDUCED_FADE_MAX_MS,
  cancelElementMotion,
  clampTransientBlurPx,
  clampTransientDurationMs,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import { useUiStore } from '@/stores/ui.store';
import {
  externalFileCacheKey,
  useWorkspaceStore,
  workspaceCacheKey,
} from '@/stores/workspace.store';

// ==============================
// 导出文件预览路径差异与局部模糊原语
// ==============================

/** 面包屑路径差异拆分结果：静态公共前缀保持静止，仅变化后缀段播放局部高斯模糊。 */
export interface FileBreadcrumbDiff {
  /** 与上一路径完全相同的公共前导路径（含尾部连接分隔符）。 */
  readonly unchangedPrefix: string;
  /** 从首个分歧段起发生变化的后缀路径；首次渲染或未变化时为空字符串。 */
  readonly changedSuffix: string;
  /** 是否发生了实际路径变更（仅为 `true` 时应对 `changedSuffix` 施加瞬态模糊）。 */
  readonly hasChanged: boolean;
}

/** 根据文件路径扩展名归类右侧预览渲染形态。 */
export function getFilePreviewKind(path: string): 'markdown' | 'svg' | 'image' | 'source' {
  if (/\.mdx?$/i.test(path)) return 'markdown';
  if (/\.svg$/i.test(path)) return 'svg';
  if (/\.(?:png|jpe?g|gif|webp|ico)$/i.test(path)) return 'image';
  return 'source';
}

/**
 * 计算前后两次展示路径的公共前缀与变化后缀，供面包屑栏仅对变化部分施加局部高斯模糊。
 *
 * @param prevPath - 上一次展示的路径；首次挂载传 `null`，跨根目录切换传空串 `''`
 * @param nextPath - 当前要展示的路径
 * @param isExternal - 是否为仓库外绝对路径（保留原生 `/` 或 `\` 分隔符）
 * @returns 静态前缀与变化后缀拆分结果 {@link FileBreadcrumbDiff}
 */
export function splitFileBreadcrumbDiff(
  prevPath: string | null,
  nextPath: string,
  isExternal = false,
): FileBreadcrumbDiff {
  const formatFull = (raw: string): string =>
    isExternal ? raw : raw.split('/').filter(Boolean).join(' › ');

  const nextFull = formatFull(nextPath);
  if (prevPath === null || prevPath === nextPath) {
    return { unchangedPrefix: nextFull, changedSuffix: '', hasChanged: false };
  }

  if (isExternal) {
    const sep = nextPath.includes('\\') && !nextPath.includes('/') ? '\\' : '/';
    const prevParts = prevPath.split(sep);
    const nextParts = nextPath.split(sep);
    const maxCommon = Math.min(prevParts.length, nextParts.length) - 1;
    let commonLen = 0;
    while (commonLen < maxCommon && prevParts[commonLen] === nextParts[commonLen]) {
      commonLen++;
    }
    if (commonLen <= 0) {
      return { unchangedPrefix: '', changedSuffix: nextPath, hasChanged: true };
    }
    const unchangedPrefix = `${nextParts.slice(0, commonLen).join(sep)}${sep}`;
    const changedSuffix = nextParts.slice(commonLen).join(sep);
    return { unchangedPrefix, changedSuffix, hasChanged: changedSuffix.length > 0 };
  }

  const prevSegs = prevPath.split('/').filter(Boolean);
  const nextSegs = nextPath.split('/').filter(Boolean);
  if (nextSegs.length === 0) {
    return { unchangedPrefix: '', changedSuffix: nextFull, hasChanged: prevPath !== nextPath };
  }

  const maxCommon = Math.min(prevSegs.length, nextSegs.length) - 1;
  let commonLen = 0;
  while (commonLen < maxCommon && prevSegs[commonLen] === nextSegs[commonLen]) {
    commonLen++;
  }
  if (commonLen <= 0) {
    return { unchangedPrefix: '', changedSuffix: nextFull, hasChanged: true };
  }

  return {
    unchangedPrefix: `${nextSegs.slice(0, commonLen).join(' › ')} › `,
    changedSuffix: nextSegs.slice(commonLen).join(' › '),
    hasChanged: true,
  };
}

/**
 * `[Renderer]` 仅在触发键变化时，对单个目标节点施加轻量瞬态高斯模糊并在终态自动清理内联样式。
 *
 * @remarks
 * 严格遵循 `spec/0008` 与 `spec/0020` 动效预算：
 * - 首次挂载绝不触发闪烁；
 * - `'full'` 档施加 `<= 3.5px` / `<= 300ms` 瞬态柔焦（无位移，保持行内截断稳定）；
 * - `'reduced'` 档收敛为 `<= 120ms` 纯淡入；`'off'` 档或窗口不可见时零动效并清理滤镜。
 *
 * @param triggerKey - 变化时触发过渡的稳定键值
 * @param options - 可选启停开关、模糊半径、时长与起始不透明度配置
 * @returns 绑定至目标 DOM 节点的 React Ref
 */
export function useTransientLocalBlur<T extends HTMLElement>(
  triggerKey: string,
  options?: {
    readonly enabled?: boolean;
    readonly radiusPx?: number;
    readonly durationMs?: number;
    readonly fromOpacity?: number;
  },
): React.RefObject<T | null> {
  const elRef = React.useRef<T | null>(null);
  const prevKeyRef = React.useRef<string | null>(null);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  const enabled = options?.enabled ?? true;
  const radiusPx = options?.radiusPx ?? 2.4;
  const durationMs = options?.durationMs ?? 180;
  const fromOpacity = options?.fromOpacity ?? 0.32;

  React.useLayoutEffect(() => {
    const prevKey = prevKeyRef.current;
    prevKeyRef.current = triggerKey;
    const el = elRef.current;
    if (!el) return;

    if (prevKey === null || prevKey === triggerKey || !enabled || effectiveMode === 'off') {
      cancelElementMotion(el);
      return;
    }

    const clampedDurationMs = clampTransientDurationMs(durationMs);
    const actualDurationMs =
      effectiveMode === 'reduced'
        ? Math.min(REDUCED_FADE_MAX_MS, clampedDurationMs)
        : clampedDurationMs;

    cancelElementMotion(el);
    const controls =
      effectiveMode === 'reduced'
        ? animate(
            el,
            { opacity: [0.4, 1] },
            { duration: actualDurationMs / 1000, ease: EASE_OUT_EXPO },
          )
        : animate(
            el,
            {
              opacity: [fromOpacity, 1],
              filter: [`blur(${clampTransientBlurPx(radiusPx)}px)`, 'blur(0px)'],
            },
            { duration: actualDurationMs / 1000, ease: EASE_OUT_EXPO },
          );

    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      clearTimeout(fallbackTimer);
      if (typeof controls.cancel === 'function') {
        controls.cancel();
      } else {
        controls.stop();
      }
      cancelElementMotion(el);
    };

    const fallbackTimer = setTimeout(settle, actualDurationMs + 100);
    void controls.then(settle, settle);

    return () => {
      settle();
    };
  }, [triggerKey, enabled, effectiveMode, radiusPx, durationMs, fromOpacity]);

  return elRef;
}

// ==============================
// 导出工作区文件分片加载 Hook
// ==============================

/**
 * `[Renderer]` 订阅并按需分片加载右侧工作区文件或仓库外外部只读文件预览内容。
 *
 * @param root - 物理工作区根路径；外部临时预览为 `EXTERNAL_WORKSPACE_ROOT`
 * @param path - 待读取文件相对路径或规范化外部路径；为 `null` 时暂停拉取
 * @param allowImage - 是否允许读取图片/SVG 二进制载荷
 * @param isExternal - 是否走仓库外只读读取通道（启用时不触发 `supportsFsRpc` 降级联动）
 */
export function useWorkspaceFile(
  root: string,
  path: string | null,
  allowImage = false,
  isExternal = false,
) {
  const cacheKey = path
    ? isExternal
      ? externalFileCacheKey(path)
      : workspaceCacheKey(root, path)
    : null;
  const storePreview = useWorkspaceStore((state) =>
    cacheKey ? state.filePreviewCache[cacheKey] : undefined,
  );
  const unsupported = useWorkspaceStore((state) => !isExternal && state.supportsFsRpc === false);
  const readWorkspace = useWorkspaceStore((state) => state.readWorkspaceFile);
  const readExternal = useWorkspaceStore((state) => state.readExternalFile);
  const [error, setError] = React.useState<{ message: string; append: boolean } | null>(null);
  const [attemptId, setAttemptId] = React.useState(0);
  const generation = React.useRef(0);
  const [appending, setAppending] = React.useState(false);

  // BUG 0175 组件级防御兜底：为同 cacheKey 保留最近一次有效预览引用，避免缓存瞬态淘汰引发单帧 undefined 卸载与滚动重置；
  // 切换文件（cacheKey 变化）或发生明确非追加错误（如文件已被删除）时立刻释放旧引用。
  const lastValidRef = React.useRef<{ readonly key: string; readonly preview: NonNullable<typeof storePreview> } | null>(null);
  if (cacheKey === null) {
    lastValidRef.current = null;
  } else if (storePreview) {
    lastValidRef.current = { key: cacheKey, preview: storePreview };
  } else if (lastValidRef.current && lastValidRef.current.key !== cacheKey) {
    lastValidRef.current = null;
  } else if (error && !error.append) {
    lastValidRef.current = null;
  }
  const preview =
    storePreview ??
    (error && !error.append
      ? undefined
      : cacheKey && lastValidRef.current?.key === cacheKey
        ? lastValidRef.current.preview
        : undefined);

  React.useEffect(() => {
    generation.current++;
    setAppending(false);
    setError(null);
    if ((!root && !isExternal) || !path || unsupported || (storePreview && (!allowImage || storePreview.requestedImage))) {
      return;
    }
    let disposed = false;
    const loadWithRetry = async (attempt: number) => {
      try {
        const result = isExternal
          ? await readExternal(path, { allowImage })
          : await readWorkspace(root, path, { allowImage });
        if (disposed || result) return;
        // 若在途读取因工作区文件变更代次递增被放弃（而非服务不支持），重试读取最新内容防永久停留加载态
        if (attempt < 2 && (isExternal || useWorkspaceStore.getState().supportsFsRpc !== false)) {
          await loadWithRetry(attempt + 1);
        }
      } catch (err: unknown) {
        if (!disposed) setError({ message: String(err), append: false });
      }
    };
    void loadWithRetry(0);
    return () => { disposed = true; };
  }, [root, path, storePreview, unsupported, readWorkspace, readExternal, allowImage, isExternal, attemptId]);

  const loadNext = async () => {
    if (!path || appending) return;
    const current = generation.current;
    setAppending(true);
    setError(null);
    try {
      if (isExternal) {
        await readExternal(path, { allowImage, append: true });
      } else {
        await readWorkspace(root, path, { allowImage, append: true });
      }
    } catch (err: unknown) {
      if (current === generation.current) setError({ message: String(err), append: true });
    } finally {
      if (current === generation.current) setAppending(false);
    }
  };

  const retry = error?.append ? loadNext : () => setAttemptId((id) => id + 1);
  return { preview, unsupported, error, appending, loadNext, retry };
}
