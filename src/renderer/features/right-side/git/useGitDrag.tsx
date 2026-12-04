import * as React from 'react';
import { createPortal } from 'react-dom';
import { useWorkspaceStore } from '@/stores/workspace.store';

const GIT_FILES_TYPE = 'application/x-verdor-git-files';

export function useGitDrag(root: string) {
  const dragging = React.useRef<readonly string[] | null>(null);
  const last = React.useRef({ x: 0, time: 0 });
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [position, setPosition] = React.useState<{ x: number; y: number; angle: number; still: boolean }>();
  const [label, setLabel] = React.useState('');

  const finish = React.useCallback(() => {
    dragging.current = null;
    clearTimeout(timer.current);
    setPosition(undefined);
  }, []);

  React.useEffect(() => {
    const over = (event: DragEvent) => {
      if (!dragging.current || !event.clientX && !event.clientY) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[data-slot="composer-bar"]')) event.preventDefault();
      const time = performance.now();
      const angle = Math.max(-9, Math.min(9, (event.clientX - last.current.x) * 6 / Math.max(1, time - last.current.time)));
      last.current = { x: event.clientX, time };
      setPosition({ x: event.clientX, y: event.clientY, angle, still: false });
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setPosition((prev) => prev && { ...prev, angle: 0, still: true }), 150);
    };
    const drop = (event: DragEvent) => {
      if (!dragging.current || !(event.target instanceof Element) || !event.target.closest('[data-slot="composer-bar"]')) return;
      event.preventDefault();
      for (const path of dragging.current) useWorkspaceStore.getState().enqueueComposerQuote({ filePath: path, label: `@${path}`, kind: 'file' });
      finish();
    };
    document.addEventListener('dragover', over);
    document.addEventListener('drop', drop, true);
    return () => {
      clearTimeout(timer.current);
      document.removeEventListener('dragover', over);
      document.removeEventListener('drop', drop, true);
    };
  }, [finish]);

  return {
    start(event: React.DragEvent, paths: readonly string[]) {
      dragging.current = paths;
      last.current = { x: event.clientX, time: performance.now() };
      setLabel(paths.length === 1 ? paths[0].split('/').at(-1) ?? paths[0] : `${paths.length} 个文件`);
      event.dataTransfer.effectAllowed = 'copyMove';
      event.dataTransfer.setData(GIT_FILES_TYPE, root);
      event.dataTransfer.setData('text/plain', paths.map((path) => `@${path}`).join(' '));
      const transparent = document.createElement('canvas');
      transparent.width = transparent.height = 1;
      event.dataTransfer.setDragImage(transparent, 0, 0);
    },
    over(event: React.DragEvent) {
      if (dragging.current && event.dataTransfer.types.includes(GIT_FILES_TYPE)) event.preventDefault();
    },
    drop(event: React.DragEvent) {
      if (!dragging.current || event.dataTransfer.getData(GIT_FILES_TYPE) !== root) return [];
      event.preventDefault();
      const paths = dragging.current;
      finish();
      return paths;
    },
    finish,
    ghost: position && createPortal(
      <div className="pointer-events-none fixed z-[var(--z-toast)] rounded-lg border border-border bg-card px-3 py-1.5 text-xs shadow-md"
        style={{ left: position.x + 10, top: position.y + 12, transform: `rotate(${position.angle}deg)` }}>
        <span className={position.still ? 'inline-block motion-safe:animate-[verdor-file-sway_1.8s_ease-in-out_infinite]' : undefined}>{label}</span>
        <style>{'@keyframes verdor-file-sway{0%,100%{transform:rotate(-2deg)}50%{transform:rotate(2deg)}}'}</style>
      </div>, document.body),
  };
}
