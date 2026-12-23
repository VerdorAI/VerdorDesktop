import { useEffect, useLayoutEffect, useRef } from 'react';
import { Terminal, type IMarker } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon, type ISearchOptions } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import '@xterm/xterm/css/xterm.css';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useConnectionStore } from '@/stores/connection.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { VERDOR_XTERM_SEARCH, VERDOR_XTERM_THEMES } from './xtermThemes';
import {
  acquireTerminalWebgl,
  clearActiveTerminalWebglAtlas,
  loadTerminalWebgl,
  openTerminalLink,
  safeFit,
} from './xtermViewportActions';

const DEFAULT_XTERM_FONT_FAMILY =
  '"Verdor JetBrains Mono", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

interface KeepAliveOptions {
  taskId: string;
  visible: boolean;
  canAttach: boolean;
  canInput: boolean;
  ownsViewport: boolean;
  paused: boolean;
  theme: 'dark' | 'light';
  fontFamily?: string;
  fontSize?: number;
  fontRevision?: number;
  cols: number;
  rows: number;
  onInputError: (error: string) => void;
}

interface TerminalInstance {
  term: Terminal;
  fit: FitAddon;
  search: SearchAddon;
  clearSearch: () => void;
}

const watchUsers = new Map<string, number>();

/** 槽位在挂载期间持有终端实例和输出流，显示状态仅控制渲染器与尺寸同步。 */
export function useKeepAliveXterm(options: KeepAliveOptions) {
  const { taskId, visible, canAttach, canInput, ownsViewport, paused, theme } = options;
  const effectiveFontFamily = options.fontFamily || DEFAULT_XTERM_FONT_FAMILY;
  const effectiveFontSize = options.fontSize || 12;
  const effectiveFontRevision = options.fontRevision ?? 0;
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<TerminalInstance>(null);
  const current = useRef(options);
  const fontDirtyRef = useRef(false);
  const lastFontRef = useRef({
    fontFamily: effectiveFontFamily,
    fontSize: effectiveFontSize,
    fontRevision: effectiveFontRevision,
  });
  const measureTriggerRef = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    current.current = options;
  });

  useLayoutEffect(() => {
    if (!host.current) return;
    const initial = current.current;
    const initialFontFamily = initial.fontFamily || DEFAULT_XTERM_FONT_FAMILY;
    const initialFontSize = initial.fontSize || 12;
    const initialFontRevision = initial.fontRevision ?? 0;
    lastFontRef.current = {
      fontFamily: initialFontFamily,
      fontSize: initialFontSize,
      fontRevision: initialFontRevision,
    };
    fontDirtyRef.current = false;
    const term = new Terminal({
      cols: initial.cols || 80,
      rows: initial.rows || 24,
      scrollback: 5000,
      fontFamily: initialFontFamily,
      fontSize: initialFontSize,
      lineHeight: 1.15,
      allowProposedApi: true,
      cursorBlink: initial.canInput,
      disableStdin: !initial.canInput,
      scrollOnUserInput: !initial.paused,
      theme: VERDOR_XTERM_THEMES[initial.theme],
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);
    term.loadAddon(new WebLinksAddon((event, url) => {
      event.preventDefault();
      openTerminalLink(taskId, url);
    }));
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = '11';
    term.open(host.current);
    instance.current = {
      term, fit, search,
      clearSearch: () => { search.clearDecorations(); term.clearSelection(); },
    };

    term.attachCustomKeyEventHandler((event) => {
      if (event.key === 'Escape' && !event.metaKey && !event.ctrlKey && !event.altKey
          && useTerminalStore.getState().searchOpenByTaskId[taskId]) {
        if (event.type === 'keydown') {
          event.preventDefault();
          event.stopPropagation();
          useTerminalStore.getState().setSearchOpen(taskId, false);
          instance.current?.clearSearch();
        }
        return false;
      }
      if (!event.metaKey || event.ctrlKey || event.altKey) return true;
      const key = event.key.toLowerCase();
      if (key === 'f') {
        if (event.type === 'keydown') {
          event.preventDefault();
          event.stopPropagation();
          useTerminalStore.getState().setSearchOpen(taskId, true);
          host.current?.parentElement?.querySelector<HTMLInputElement>('[data-terminal-search]')?.focus();
        }
        return false;
      }
      return !['.', 'k', '\\'].includes(key);
    });

    let disposed = false;
    let anchor: IMarker | undefined;
    let writing = 0;
    const unsubscribe = useTerminalStore.getState().subscribeTaskOutput(taskId, (data) => {
      const buffer = term.buffer.active;
      if (current.current.paused && buffer.type === 'normal' && !anchor) {
        anchor = term.registerMarker(buffer.viewportY - buffer.baseY - buffer.cursorY);
      }
      writing++;
      term.write(data, () => {
        if (disposed) return;
        if (anchor && current.current.paused && term.buffer.active.type === 'normal') {
          term.scrollToLine(Math.max(0, anchor.line));
        }
        if (--writing === 0) {
          anchor?.dispose();
          anchor = undefined;
        }
      });
    });
    const input = term.onData((data) => {
      const state = useTerminalStore.getState();
      const clientId = useConnectionStore.getState().connection.clientId;
      const task = state.tasks.find((item) => item.taskId === taskId);
      const owner = state.viewportOwners[taskId] ?? task?.viewportOwnerClientId;
      if (!current.current.canInput || !clientId || owner !== clientId || task?.status !== 'TASK_STATUS_RUNNING'
          || (task.scope === 'TASK_SCOPE_SESSION' && !state.unlockedAgentTaskIds[taskId])) return;
      void state.writeInput(taskId, data).then((response) => {
        if (!response.ok && !disposed) {
          current.current.onInputError(
            response.message ||
              rendererI18n.t('rightSide:terminal.xterm.inputRejected', {
                lng: getActiveRendererLocale(),
              }),
          );
        }
      }).catch((error: unknown) => {
        if (!disposed) {
          current.current.onInputError(
            error instanceof Error
              ? error.message
              : rendererI18n.t('rightSide:terminal.xterm.writeFailed', {
                  lng: getActiveRendererLocale(),
                }),
          );
        }
      });
    });
    return () => {
      disposed = true;
      anchor?.dispose();
      unsubscribe();
      input.dispose();
      term.dispose();
      instance.current = null;
    };
  }, [taskId]);

  useEffect(() => {
    if (!canAttach) return;
    watchUsers.set(taskId, (watchUsers.get(taskId) ?? 0) + 1);
    void useTerminalStore.getState().ensureWatchTask(taskId);
    return () => {
      const users = (watchUsers.get(taskId) ?? 1) - 1;
      if (users > 0) {
        watchUsers.set(taskId, users);
      } else {
        watchUsers.delete(taskId);
        void useTerminalStore.getState().releaseWatchTask(taskId);
      }
    };
  }, [taskId, canAttach]);

  useLayoutEffect(() => {
    const term = instance.current?.term;
    if (!term) return;
    term.options.theme = VERDOR_XTERM_THEMES[theme];
    term.options.disableStdin = !canInput;
    term.options.cursorBlink = canInput;
    term.options.scrollOnUserInput = !paused;
  }, [taskId, theme, canInput, paused]);

  useLayoutEffect(() => {
    const term = instance.current?.term;
    if (!term) return;
    const prev = lastFontRef.current;
    const changed =
      prev.fontFamily !== effectiveFontFamily ||
      prev.fontSize !== effectiveFontSize ||
      prev.fontRevision !== effectiveFontRevision;
    if (!changed) return;

    const onlyRevisionChanged =
      prev.fontFamily === effectiveFontFamily &&
      prev.fontSize === effectiveFontSize &&
      prev.fontRevision !== effectiveFontRevision;

    lastFontRef.current = {
      fontFamily: effectiveFontFamily,
      fontSize: effectiveFontSize,
      fontRevision: effectiveFontRevision,
    };
    if (onlyRevisionChanged) {
      // 内置 .woff2 首帧异步就绪时字族字符串未变；通过一次轻量变更通知 OptionsService 强制触发 CharSizeService 重测字符宽
      term.options.fontFamily = `${effectiveFontFamily} `;
    }
    term.options.fontFamily = effectiveFontFamily;
    term.options.fontSize = effectiveFontSize;
    clearActiveTerminalWebglAtlas(taskId);

    if (!current.current.visible) {
      fontDirtyRef.current = true;
      return;
    }

    const frame = requestAnimationFrame(() => {
      clearActiveTerminalWebglAtlas(taskId);
      measureTriggerRef.current?.();
    });
    return () => cancelAnimationFrame(frame);
  }, [taskId, effectiveFontFamily, effectiveFontSize, effectiveFontRevision]);

  useLayoutEffect(() => {
    const viewport = host.current;
    const terminal = instance.current;
    if (!visible || !viewport || !terminal) {
      measureTriggerRef.current = null;
      return;
    }

    const { term, fit } = terminal;
    let disposed = false;
    let releaseWebgl: (() => void) | undefined;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    let pendingResize = false;
    let lastSent: string | undefined;

    const synchronizeSize = () => {
      const state = useTerminalStore.getState();
      const clientId = useConnectionStore.getState().connection.clientId;
      const task = state.tasks.find((item) => item.taskId === taskId);
      const owner = state.viewportOwners[taskId] ?? task?.viewportOwnerClientId;
      if (disposed || !current.current.canAttach || !current.current.ownsViewport || !clientId || owner !== clientId
          || task?.status !== 'TASK_STATUS_RUNNING') return;
      const { cols, rows } = term;
      const known = state.taskSizes[taskId] ?? task;
      const size = `${cols}x${rows}`;
      if (inFlight) {
        pendingResize = true;
        return;
      }
      if (size === lastSent || (!lastSent && known.cols === cols && known.rows === rows)) return;
      inFlight = true;
      lastSent = size;
      void state.resizeTask(taskId, cols, rows).then((response) => {
        if (!response.ok) lastSent = undefined;
      }).catch(() => { lastSent = undefined; }).finally(() => {
        inFlight = false;
        if (!pendingResize) return;
        pendingResize = false;
        synchronizeSize();
      });
    };

    const measure = () => {
      if (disposed) return;
      if (!safeFit(viewport, fit)) {
        releaseWebgl?.();
        releaseWebgl = undefined;
        return;
      }
      releaseWebgl ??= acquireTerminalWebgl(taskId, () => new WebglAddon(), (addon) => loadTerminalWebgl(term, addon));
      if (fontDirtyRef.current) {
        fontDirtyRef.current = false;
        clearActiveTerminalWebglAtlas(taskId);
      }
      synchronizeSize();
    };
    measureTriggerRef.current = measure;
    const frame = requestAnimationFrame(measure);
    void document.fonts?.ready.then(() => {
      if (disposed) return;
      // 确保字体集解码完毕后重新测量单字符像素宽度，避免首帧沿用回退等宽字体度量
      const activeFamily = current.current.fontFamily || DEFAULT_XTERM_FONT_FAMILY;
      term.options.fontFamily = `${activeFamily} `;
      term.options.fontFamily = activeFamily;
      clearActiveTerminalWebglAtlas(taskId);
      measure();
    });
    const observer = new ResizeObserver(() => {
      clearTimeout(debounce);
      debounce = setTimeout(measure, 80);
    });
    observer.observe(viewport);
    return () => {
      disposed = true;
      measureTriggerRef.current = null;
      cancelAnimationFrame(frame);
      clearTimeout(debounce);
      observer.disconnect();
      releaseWebgl?.();
    };
  }, [taskId, visible, ownsViewport, canAttach]);

  return {
    host,
    focus: () => instance.current?.term.focus(),
    follow: () => instance.current?.term.scrollToBottom(),
    dimensions: () => {
      const proposed = instance.current?.fit.proposeDimensions();
      return proposed && (host.current?.clientWidth ?? 0) >= 40 && (host.current?.clientHeight ?? 0) >= 40
        ? proposed : { cols: instance.current?.term.cols ?? 80, rows: instance.current?.term.rows ?? 24 };
    },
    search: (query: string, direction: 'next' | 'prev', searchOptions: ISearchOptions) => {
      const terminal = instance.current;
      if (!terminal) return false;
      if (!query) {
        terminal.clearSearch();
        return false;
      }
      const search = direction === 'next' ? terminal.search.findNext : terminal.search.findPrevious;
      return search.call(terminal.search, query, {
        ...searchOptions, decorations: VERDOR_XTERM_SEARCH[theme],
      });
    },
    clearSearch: () => instance.current?.clearSearch(),
    clear: () => instance.current?.term.clear(),
    readTailLines: (maxLines = 40): { totalLines: number; text: string } => {
      const term = instance.current?.term;
      if (!term) return { totalLines: 0, text: '' };
      const buffer = term.buffer.active;
      const total = buffer.length;
      const start = Math.max(0, total - maxLines);
      const collected: string[] = [];
      for (let i = start; i < total; i += 1) {
        const line = buffer.getLine(i);
        if (line) {
          collected.push(line.translateToString(true));
        }
      }
      while (collected.length > 0 && collected[collected.length - 1]?.trim() === '') {
        collected.pop();
      }
      return { totalLines: total, text: collected.join('\n').trim() };
    },
  };
}
