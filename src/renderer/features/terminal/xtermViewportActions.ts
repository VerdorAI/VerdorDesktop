/**
 * `[Renderer]` 终端视口尺寸安全适配、单槽位 WebGL 上下文互斥回收与终端超链接路由辅助模块。
 *
 * @remarks
 * 承接 `design/0012` 与 `research/0007`（防止多保活终端耗尽 Chromium WebGL 上下文配额并支持代码字体热切换时清理图集）。
 */

import type { WebglAddon } from '@xterm/addon-webgl';
import type { Terminal } from '@xterm/xterm';
import { useBrowserStore } from '@/stores/browser.store';
import { useTerminalStore } from '@/stores/terminal.store';

/** 隐藏或过小的视口不具备可用字体测量空间。 */
export function safeFit(element: Pick<HTMLElement, 'getBoundingClientRect'>, fit: { fit(): void }): boolean {
  const { width, height } = element.getBoundingClientRect();
  if (!(width >= 40 && height >= 40)) return false;
  fit.fit();
  return true;
}

// ==============================
// 私有单槽位 WebGL 协调状态
// ==============================

type WebglSlotAddon = Pick<WebglAddon, 'dispose' | 'onContextLoss'> & {
  clearTextureAtlas?: () => void;
};

let webglSlot:
  | { taskId: string; release: () => void; clearAtlas: () => void; onPreempted?: () => void }
  | undefined;

// ==============================
// 导出视口适配、WebGL 调度与链接动作
// ==============================

/** 清理当前活跃终端槽位的 WebGL 纹理图集，避免代码字体/字号热切换后残留旧字形缓存。 */
export function clearActiveTerminalWebglAtlas(taskId: string): boolean {
  if (!webglSlot || webglSlot.taskId !== taskId) return false;
  webglSlot.clearAtlas();
  return true;
}

/** 先释放上一槽位才创建下一上下文。返回仅释放本次申请的函数。 */
export function acquireTerminalWebgl<T extends WebglSlotAddon>(
  taskId: string,
  create: () => T,
  load: (addon: T) => void | (() => void),
  onPreempted?: () => void,
): () => void {
  const prevSlot = webglSlot;
  if (prevSlot) {
    prevSlot.release();
    prevSlot.onPreempted?.();
  }
  let addon: T | undefined;
  let releaseContext: void | (() => void);
  let contextLoss: ReturnType<WebglSlotAddon['onContextLoss']> | undefined;
  const clearAtlas = () => {
    try {
      addon?.clearTextureAtlas?.();
    } catch {
      // 上下文丢失或尚未完成初始化时静默忽略图集清理异常。
    }
  };
  const slot = { taskId, release, clearAtlas, onPreempted };
  function release() {
    if (webglSlot !== slot) return;
    webglSlot = undefined;
    contextLoss?.dispose();
    try {
      addon?.dispose();
    } catch {
      // 加载失败时插件可能还未建立自己的渲染器。
    } finally {
      releaseContext?.();
    }
  }
  webglSlot = slot;
  try {
    addon = create();
    contextLoss = addon.onContextLoss(release);
    releaseContext = load(addon);
  } catch {
    release();
  }
  return release;
}

/**
 * 记录本次官方插件新建的 WebGL 画布。插件 dispose 会摘除画布，
 * 这里再主动归还 GPU 上下文，使新槽位不依赖 GC 回收旧画布。
 */
export function loadTerminalWebgl(term: Terminal, addon: WebglAddon): () => void {
  const screen = term.element?.querySelector('.xterm-screen');
  const previousCanvases = new Set(screen?.querySelectorAll('canvas'));
  term.loadAddon(addon);
  // xterm v6 的链接层已有 2D 上下文，getContext('webgl2') 对它返回 null。
  const contexts = [...(screen?.querySelectorAll('canvas') ?? [])]
    .filter((canvas) => !previousCanvases.has(canvas))
    .flatMap((canvas) => canvas.getContext('webgl2') ?? []);
  return () => {
    for (const context of contexts) {
      if (!context.isContextLost()) context.getExtension('WEBGL_lose_context')?.loseContext();
    }
  };
}

/** 本地开发 URL 在右侧预览，其余 HTTP(S) 链接走受限的外部打开。 */
export function classifyTerminalLink(url: string): 'local' | 'external' | 'unsupported' {
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return 'unsupported';
    if (['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)) return 'local';
    return 'external';
  } catch {
    return 'unsupported';
  }
}

/**
 * 按 {@link classifyTerminalLink} 的路由分类打开终端内点击的链接。
 *
 * @remarks
 * - `local`（`localhost` / `127.0.0.1` / `[::1]`）：登记到当前任务的本地端口记录并在右侧内置浏览器打开；
 * - `external`：通过 `noopener,noreferrer` 在新窗口安全打开；
 * - `unsupported`（非 HTTP(S) 或含凭据的 URL）：静默忽略。
 */
export function openTerminalLink(taskId: string, url: string): void {
  const route = classifyTerminalLink(url);
  if (route === 'local') {
    useTerminalStore.getState().recordLocalUrl(taskId, url);
    useBrowserStore.getState().openUrlInRightBrowser(url);
  } else if (route === 'external') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}
