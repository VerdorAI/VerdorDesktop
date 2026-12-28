/**
 * `[Renderer]` 源码 / Diff / 渲染三视图共享悬浮查找与替换状态机 Hook（BUG 0139）。
 *
 * @remarks
 * - 统一管理打开/关闭、替换行折叠、匹配选项、仅在选区中查找、上下跳转、单处/全部替换与残留高亮清理；
 * - 捕获处理 `⌘F`/`Ctrl+F`、`⌥⌘F`（兼容 macOS `code === 'KeyF'`）/`Ctrl+H` 与 `Esc`（优先关闭查找并归还焦点，绝不关闭 Sheet）；
 * - 切换视图或文件时自动清理旧视图高亮并按新内容重算。
 */

import * as React from 'react';
import type { CodeEditorFindHandle } from '@/components/code-editor';
import {
  applyDomFindHighlights,
  clearDomFindHighlights,
  scanDiffDomMatches,
  scanRenderedDomMatches,
  scrollDomFindMatchIntoView,
  type DomFindMatch,
} from './domFindAdapter';
import {
  DEFAULT_FIND_OPTIONS,
  buildReplaceAllChanges,
  computeReplacementText,
  findMatchesInText,
  findNearestMatchIndex,
  stepFindIndex,
  type FindOptions,
  type FindRange,
} from './findEngine';
import type { FloatingFindBarProps } from './FloatingFindBar';

// ==============================
// 导出 Hook 契约与实现
// ==============================

/** 悬浮查找控制器支持的预览/编辑视图模式。 */
export type SheetFindViewMode = 'source' | 'diff' | 'render' | 'none';

/** {@link useSheetFindController} Hook 的输入配置项。 */
export interface UseSheetFindControllerOptions {
  /** 当前所处视图模式。 */
  readonly mode: SheetFindViewMode;
  /** 仅可编辑源码为 `true`；只读源码、Diff 与渲染预览一律为 `false`。 */
  readonly canReplace: boolean;
  /** 内容签名键（文件切换、文本变化或 Diff 变化时触发重新计算与高亮刷新）。 */
  readonly contentVersion: string;
  /** 是否允许监听全局快捷键（例如所在面板可见且无外层弹窗遮挡时）。 */
  readonly shortcutsEnabled: boolean;
  /** 当前 Sheet 外层容器 ref（用于判断快捷键作用域）。 */
  readonly sheetRef: React.RefObject<HTMLElement | null>;
  /** 获取当前视图 DOM 扫描根节点（Diff 或渲染视口）。 */
  readonly getDomRoot: () => HTMLElement | null;
  /** 源码编辑器查找句柄 ref（仅 `mode === 'source'` 使用）。 */
  readonly codeEditorHandleRef?: React.RefObject<CodeEditorFindHandle | null>;
  /** 源码编辑器中是否存在文本选区（决定是否启用「仅在选区中查找」）。 */
  readonly hasEditorSelection?: boolean;
  /** 打开查找前可选勾子（例如 Diff 列表中自动展开已折叠的当前活跃文件）。 */
  readonly onBeforeOpen?: () => void;
}

/** {@link useSheetFindController} Hook 的返回控制句柄与受控属性包。 */
export interface UseSheetFindControllerResult {
  /** 查找条当前是否处于打开状态。 */
  readonly open: boolean;
  /** 编程方式打开查找条（可选直接展开替换行）。 */
  readonly openFind: (opts?: { readonly expandReplace?: boolean }) => void;
  /** 关闭查找条并清理残留高亮。 */
  readonly closeFind: () => void;
  /** 切换查找条显隐状态。 */
  readonly toggleFind: () => void;
  /** 直接透传给 `<FloatingFindBar />` 的完整受控属性。 */
  readonly findBarProps: FloatingFindBarProps;
}

function isEditableOtherElement(target: EventTarget | null, sheetEl: HTMLElement | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (sheetEl && sheetEl.contains(target)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

/**
 * `[Renderer]` 源码、Diff 与渲染预览三视图共用的悬浮查找/替换状态机 Hook。
 *
 * @remarks
 * 自动接管 `Mod+F` / `Mod+Alt+F` / `Escape` 快捷键并在切换内容版本或组件卸载时清理 CSS 高亮。
 */
export function useSheetFindController({
  mode,
  canReplace,
  contentVersion,
  shortcutsEnabled,
  sheetRef,
  getDomRoot,
  codeEditorHandleRef,
  hasEditorSelection = false,
  onBeforeOpen,
}: UseSheetFindControllerOptions): UseSheetFindControllerResult {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [replacement, setReplacement] = React.useState('');
  const [options, setOptions] = React.useState<FindOptions>(DEFAULT_FIND_OPTIONS);
  const [replaceExpanded, setReplaceExpanded] = React.useState(false);
  const [searchInSelection, setSearchInSelection] = React.useState(false);
  const [selectionScope, setSelectionScope] = React.useState<FindRange | null>(null);
  const [currentIndex, setCurrentIndex] = React.useState(-1);
  const [totalMatches, setTotalMatches] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const [focusNonce, setFocusNonce] = React.useState(0);
  const [focusReplaceNonce, setFocusReplaceNonce] = React.useState(0);
  const [recomputeSeq, setRecomputeSeq] = React.useState(0);

  const sourceMatchesRef = React.useRef<readonly FindRange[]>([]);
  const domMatchesRef = React.useRef<readonly DomFindMatch[]>([]);
  const prevActiveDomAnchorRef = React.useRef<HTMLElement | null>(null);
  const pendingCaretTargetRef = React.useRef<number | null>(null);

  const clearAllHighlights = React.useCallback(() => {
    sourceMatchesRef.current = [];
    domMatchesRef.current = [];
    clearDomFindHighlights(prevActiveDomAnchorRef);
    codeEditorHandleRef?.current?.setHighlights([], -1, null);
  }, [codeEditorHandleRef]);

  const restoreFocusToContent = React.useCallback(() => {
    if (mode === 'source' && codeEditorHandleRef?.current) {
      codeEditorHandleRef.current.focus();
      return;
    }
    const domRoot = getDomRoot();
    if (domRoot && typeof domRoot.focus === 'function') {
      domRoot.focus({ preventScroll: true });
    }
  }, [codeEditorHandleRef, getDomRoot, mode]);

  const closeFind = React.useCallback(() => {
    setOpen(false);
    setSearchInSelection(false);
    setSelectionScope(null);
    setCurrentIndex(-1);
    setTotalMatches(0);
    setError(null);
    clearAllHighlights();
    restoreFocusToContent();
  }, [clearAllHighlights, restoreFocusToContent]);

  const openFind = React.useCallback(
    (opts?: { readonly expandReplace?: boolean }) => {
      if (mode === 'none') return;
      onBeforeOpen?.();
      if (mode === 'source' && codeEditorHandleRef?.current) {
        const inlineSel = codeEditorHandleRef.current.getSelectedInlineText();
        if (inlineSel) {
          setQuery(inlineSel);
        }
      }
      setOpen(true);
      if (opts?.expandReplace && canReplace) {
        setReplaceExpanded(true);
        setFocusReplaceNonce((n) => n + 1);
      } else {
        setFocusNonce((n) => n + 1);
      }
    },
    [canReplace, codeEditorHandleRef, mode, onBeforeOpen],
  );

  const toggleFind = React.useCallback(() => {
    if (open) closeFind();
    else openFind();
  }, [closeFind, open, openFind]);

  // 切入不可查找模式（如图片）或不可替换模式时，自动收敛状态与清理残留高亮。
  React.useEffect(() => {
    if (mode === 'none') {
      if (open) {
        setOpen(false);
      }
      clearAllHighlights();
      return;
    }
    if (!canReplace) {
      setReplaceExpanded(false);
    }
    if (mode !== 'source') {
      setSearchInSelection(false);
      setSelectionScope(null);
    }
    // 切换视图时立即清除旧视图高亮，避免残留。
    clearAllHighlights();
  }, [canReplace, clearAllHighlights, mode, open]);

  // 卸载时确保全局 CSS.highlights 与 CM6 高亮彻底清理，不残留到下一个面板。
  React.useEffect(() => clearAllHighlights, [clearAllHighlights]);

  const runCompute = React.useCallback(
    (scrollToTarget: boolean) => {
      if (!open || mode === 'none' || !query) {
        clearAllHighlights();
        setCurrentIndex(-1);
        setTotalMatches(0);
        setError(null);
        return;
      }

      if (mode === 'source') {
        const handle = codeEditorHandleRef?.current;
        if (!handle) {
          setTotalMatches(0);
          setCurrentIndex(-1);
          setError(null);
          return;
        }
        const docText = handle.getDocText();
        const scope = searchInSelection ? selectionScope : null;
        const result = findMatchesInText(docText, query, options, scope);
        sourceMatchesRef.current = result.matches;
        domMatchesRef.current = [];
        setError(result.error);
        setTotalMatches(result.matches.length);

        if (result.error || result.matches.length === 0) {
          setCurrentIndex(-1);
          handle.setHighlights([], -1, scope);
          return;
        }

        const caret = pendingCaretTargetRef.current ?? handle.getCaretOffset();
        pendingCaretTargetRef.current = null;
        const nextIdx = findNearestMatchIndex(result.matches, caret);
        setCurrentIndex(nextIdx);
        handle.setHighlights(result.matches, nextIdx, scope);
        if (scrollToTarget && nextIdx >= 0) {
          handle.scrollToMatch(result.matches[nextIdx]!);
        }
        return;
      }

      // Diff 或渲染视图：零 DOM 破坏扫描当前视图容器并高亮
      const domRoot = getDomRoot();
      const scanResult =
        mode === 'diff'
          ? scanDiffDomMatches(domRoot, query, options)
          : scanRenderedDomMatches(domRoot, query, options);

      sourceMatchesRef.current = [];
      domMatchesRef.current = scanResult.matches;
      setError(scanResult.error);
      setTotalMatches(scanResult.matches.length);

      if (scanResult.error || scanResult.matches.length === 0) {
        setCurrentIndex(-1);
        clearDomFindHighlights(prevActiveDomAnchorRef);
        return;
      }

      const nextIdx = 0;
      setCurrentIndex(nextIdx);
      applyDomFindHighlights(scanResult.matches, nextIdx, prevActiveDomAnchorRef);
      if (scrollToTarget) {
        scrollDomFindMatchIntoView(scanResult.matches[nextIdx]);
      }
    },
    [
      clearAllHighlights,
      codeEditorHandleRef,
      getDomRoot,
      mode,
      open,
      options,
      query,
      searchInSelection,
      selectionScope,
    ],
  );

  // 内容、模式、查询词或选项变更时重算；Diff/Markdown 异步渲染补一次短延迟同步以确保 Shadow DOM 就绪。
  React.useEffect(() => {
    runCompute(true);
    if (!open || !query || mode === 'source' || mode === 'none') return;
    if (typeof window === 'undefined') return;
    const rafId = window.requestAnimationFrame(() => runCompute(false));
    const timerId = window.setTimeout(() => runCompute(false), 180);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
    };
  }, [contentVersion, mode, open, options, query, recomputeSeq, runCompute, searchInSelection, selectionScope]);

  const navigate = React.useCallback(
    (delta: 1 | -1) => {
      if (error || totalMatches <= 0) return;
      if (mode === 'source') {
        const handle = codeEditorHandleRef?.current;
        const matches = sourceMatchesRef.current;
        if (!handle || matches.length === 0) return;
        const nextIdx = stepFindIndex(currentIndex, matches.length, delta);
        setCurrentIndex(nextIdx);
        const scope = searchInSelection ? selectionScope : null;
        handle.setHighlights(matches, nextIdx, scope);
        if (nextIdx >= 0) {
          handle.scrollToMatch(matches[nextIdx]!);
        }
        return;
      }

      const matches = domMatchesRef.current;
      if (matches.length === 0) return;
      const nextIdx = stepFindIndex(currentIndex, matches.length, delta);
      setCurrentIndex(nextIdx);
      applyDomFindHighlights(matches, nextIdx, prevActiveDomAnchorRef);
      scrollDomFindMatchIntoView(matches[nextIdx]);
    },
    [codeEditorHandleRef, currentIndex, error, mode, searchInSelection, selectionScope, totalMatches],
  );

  const handleToggleSearchInSelection = React.useCallback(
    (enabled: boolean) => {
      if (mode !== 'source') return;
      if (!enabled) {
        setSearchInSelection(false);
        setSelectionScope(null);
        return;
      }
      const range = codeEditorHandleRef?.current?.getSelectionRange() ?? null;
      if (!range) return;
      setSelectionScope(range);
      setSearchInSelection(true);
    },
    [codeEditorHandleRef, mode],
  );

  const handleReplaceCurrent = React.useCallback(() => {
    if (!canReplace || mode !== 'source' || error) return;
    const handle = codeEditorHandleRef?.current;
    const matches = sourceMatchesRef.current;
    if (!handle || matches.length === 0) return;
    const idx = currentIndex >= 0 && currentIndex < matches.length ? currentIndex : 0;
    const target = matches[idx]!;
    const docText = handle.getDocText();
    const matchedText = docText.slice(target.from, target.to);
    const nextText = computeReplacementText(matchedText, query, replacement, options);

    if (!handle.replaceRange(target, nextText)) return;
    const deltaLen = nextText.length - (target.to - target.from);
    if (searchInSelection && selectionScope) {
      setSelectionScope({
        from: selectionScope.from,
        to: Math.max(selectionScope.from, selectionScope.to + deltaLen),
      });
    }
    pendingCaretTargetRef.current = target.from + nextText.length;
    setRecomputeSeq((v) => v + 1);
  }, [
    canReplace,
    codeEditorHandleRef,
    currentIndex,
    error,
    mode,
    options,
    query,
    replacement,
    searchInSelection,
    selectionScope,
  ]);

  const handleReplaceAll = React.useCallback(() => {
    if (!canReplace || mode !== 'source' || error) return;
    const handle = codeEditorHandleRef?.current;
    const matches = sourceMatchesRef.current;
    if (!handle || matches.length === 0) return;
    const docText = handle.getDocText();
    const changes = buildReplaceAllChanges(docText, matches, query, replacement, options);
    if (changes.length === 0) return;
    if (!handle.replaceAll(changes)) return;

    if (searchInSelection && selectionScope) {
      const totalDelta = changes.reduce(
        (acc, ch) => acc + (ch.insert.length - (ch.to - ch.from)),
        0,
      );
      setSelectionScope({
        from: selectionScope.from,
        to: Math.max(selectionScope.from, selectionScope.to + totalDelta),
      });
    }
    setRecomputeSeq((v) => v + 1);
  }, [
    canReplace,
    codeEditorHandleRef,
    error,
    mode,
    options,
    query,
    replacement,
    searchInSelection,
    selectionScope,
  ]);

  // 捕获快捷键：⌘F / Ctrl+F 打开查找；⌥⌘F (macOS) / Ctrl+H (Win/Linux) 展开替换；Esc 优先关闭查找不关 Sheet。
  React.useEffect(() => {
    if (!shortcutsEnabled || mode === 'none') return;
    if (typeof window === 'undefined') return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const sheetEl = sheetRef.current;
      if (event.key === 'Escape' && open) {
        event.preventDefault();
        event.stopImmediatePropagation();
        event.stopPropagation();
        closeFind();
        return;
      }

      if (isEditableOtherElement(event.target, sheetEl)) {
        return;
      }

      const keyLower = event.key.toLowerCase();
      const isFindShortcut =
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        (keyLower === 'f' || event.code === 'KeyF');

      const isMacReplaceShortcut =
        event.metaKey &&
        event.altKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        (keyLower === 'f' || event.code === 'KeyF');

      const isWinLinuxReplaceShortcut =
        event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        (keyLower === 'h' || event.code === 'KeyH');

      if (isMacReplaceShortcut || isWinLinuxReplaceShortcut) {
        event.preventDefault();
        event.stopImmediatePropagation();
        event.stopPropagation();
        openFind({ expandReplace: canReplace });
        return;
      }

      if (isFindShortcut) {
        event.preventDefault();
        event.stopImmediatePropagation();
        event.stopPropagation();
        openFind({ expandReplace: false });
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [canReplace, closeFind, mode, open, openFind, sheetRef, shortcutsEnabled]);

  const findBarProps: FloatingFindBarProps = {
    open,
    query,
    replacement,
    options,
    canReplace,
    replaceExpanded: canReplace && replaceExpanded,
    canSearchInSelection: mode === 'source',
    searchInSelection,
    hasSelectionScope: hasEditorSelection,
    currentIndex,
    totalMatches,
    error,
    focusNonce,
    focusReplaceNonce,
    onQueryChange: setQuery,
    onReplacementChange: setReplacement,
    onOptionsChange: setOptions,
    onToggleReplaceExpanded: (expanded) => setReplaceExpanded(canReplace && expanded),
    onToggleSearchInSelection: handleToggleSearchInSelection,
    onNext: () => navigate(1),
    onPrev: () => navigate(-1),
    onReplaceCurrent: handleReplaceCurrent,
    onReplaceAll: handleReplaceAll,
    onClose: closeFind,
  };

  return {
    open,
    openFind,
    closeFind,
    toggleFind,
    findBarProps,
  };
}
