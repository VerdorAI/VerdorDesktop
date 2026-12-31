/**
 * `[Renderer]` 差异视图右侧概览标尺（Overview Ruler，对应 `design/0103`）。
 *
 * @remarks
 * 在统一逻辑滚动坐标系 `[0, totalScrollRows]` 下绘制全文件变更色块（左轨删/改、右轨增/改）
 * 与当前视口窗口滑块，点击或拖拽即可将双栏平滑跳转至对应位置。
 */

import * as React from 'react';
import { hunkScrollSpan } from './engine/knotMap';
import type { DiffComputedModel } from './types';

// ==============================
// 导出概览标尺组件属性与实现
// ==============================

/** {@link OverviewRuler} 组件属性。 */
export interface OverviewRulerProps {
  readonly model: DiffComputedModel;
  /** 当前统一滚动位置（逻辑行单位）。 */
  readonly scrollPos: number;
  /** 当前视口可见行数。 */
  readonly visibleRows: number;
  /** 用户点击或拖拽标尺后请求跳转的目标逻辑行位置。 */
  readonly onSeek: (targetPos: number) => void;
}

/**
 * `[Renderer]` 差异视图右侧全局缩略变更轨道。
 */
export const OverviewRuler = React.memo(function OverviewRuler({
  model,
  scrollPos,
  visibleRows,
  onSeek,
}: OverviewRulerProps) {
  const trackRef = React.useRef<HTMLDivElement | null>(null);
  const draggingRef = React.useRef(false);
  const total = Math.max(1, model.totalScrollRows);

  const seekAtClientY = React.useCallback(
    (clientY: number) => {
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.height <= 0) return;
      const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
      const hit = model.hunks.find(h => {
        const range = h.kind === 'deleted' ? h.old : h.new;
        const line = ratio * Math.max(model.oldLines.length, model.newLines.length, 1);
        return line >= range.start && line <= range.end;
      });
      const targetCenter = hit ? hunkScrollSpan(model, hit.index).startPos : ratio * total;
      onSeek(Math.max(0, Math.min(Math.max(0, total - visibleRows), targetCenter - visibleRows * 0.5)));
    },
    [model, onSeek, total, visibleRows],
  );

  React.useEffect(() => {
    const onMove = (ev: MouseEvent) => {
      if (!draggingRef.current) return;
      seekAtClientY(ev.clientY);
    };
    const onUp = () => {
      draggingRef.current = false;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [seekAtClientY]);

  const marks = React.useMemo(() => {
    return model.hunks.map((hunk) => {
      const sourceLines = Math.max(model.oldLines.length, model.newLines.length, 1);
      const range = hunk.kind === 'deleted' ? hunk.old : hunk.new;
      const topPct = range.start / sourceLines * 100;
      const heightPct = Math.max(1, range.end - range.start) / sourceLines * 100;
      return {
        index: hunk.index,
        kind: hunk.kind,
        topPct,
        heightPct,
        hasLeft: hunk.old.end > hunk.old.start,
        hasRight: hunk.new.end > hunk.new.start,
      };
    });
  }, [model]);

  const viewportTopPct = Math.max(0, Math.min(100, (scrollPos / total) * 100));
  const viewportHeightPct = Math.max(4, Math.min(100 - viewportTopPct, (visibleRows / total) * 100));

  return (
    <div
      ref={trackRef}
      data-slot="diff-overview-ruler"
      role="presentation"
      className="verdor-diff-overview-ruler"
      onMouseDown={(ev) => {
        if (ev.button !== 0) return;
        draggingRef.current = true;
        seekAtClientY(ev.clientY);
      }}
    >
      {marks.map((m) => {
        const leftColor =
          m.kind === 'deleted' ? 'var(--diff-del-fg)' : 'var(--diff-mod-fg)';
        const rightColor =
          m.kind === 'added' ? 'var(--diff-add-fg)' : 'var(--diff-mod-fg)';
        return (
          <React.Fragment key={m.index}>
            {m.hasLeft ? (
              <span
                style={{
                  position: 'absolute',
                  left: 1,
                  minHeight: 3,
                  width: 4,
                  top: `min(${m.topPct}%, 100% - 3px)`,
                  height: `${m.heightPct}%`,
                  borderRadius: 2,
                  backgroundColor: leftColor,
                  opacity: 0.58,
                  pointerEvents: 'none',
                }}
              />
            ) : null}
            {m.hasRight ? (
              <span
                style={{
                  position: 'absolute',
                  right: 1,
                  minHeight: 3,
                  width: 4,
                  top: `min(${m.topPct}%, 100% - 3px)`,
                  height: `${m.heightPct}%`,
                  borderRadius: 2,
                  backgroundColor: rightColor,
                  opacity: 0.58,
                  pointerEvents: 'none',
                }}
              />
            ) : null}
          </React.Fragment>
        );
      })}

      {visibleRows < total && <div
        className="verdor-diff-overview-viewport"
        style={{
          top: `${viewportTopPct}%`,
          height: `${viewportHeightPct}%`,
        }}
      />}
    </div>
  );
});
