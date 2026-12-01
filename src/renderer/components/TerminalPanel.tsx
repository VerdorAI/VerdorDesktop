import React, { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { Focus, Plus, Terminal as TerminalIcon, Trash2, X } from 'lucide-react';
import type {
  BackgroundTaskSummary__Output,
  SerializedBackgroundFrame,
} from '../../shared/types';

interface TerminalPanelProps {
  workspaceRoot: string;
  localClientId: string;
  tasks: BackgroundTaskSummary__Output[];
  activeTaskId: string | null;
  onSelectTask: (taskId: string) => void;
  onCreateTerminal: (cols: number, rows: number) => Promise<void>;
  onKillTerminal: (taskId: string) => Promise<void>;
  onClosePanel: () => void;
}

interface MountedTerminal {
  term: Terminal;
  fit: FitAddon;
  disposables: Array<() => void>;
}

/**
 * Interactive PTY panel powered by @xterm/xterm + @xterm/addon-fit.
 *
 * STRICT viewport ownership rule (design/0001):
 * - NEVER sends `ClaimViewportAction` or `ResizePtyAction` unless this terminal panel
 *   is actively focused (`isFocusedRef.current === true`) or explicitly claimed by user click.
 * - Background window resizes while unfocused never steal PTY dimensions from CLI/other clients.
 */
export const TerminalPanel: React.FC<TerminalPanelProps> = ({
  workspaceRoot,
  localClientId,
  tasks,
  activeTaskId,
  onSelectTask,
  onCreateTerminal,
  onKillTerminal,
  onClosePanel,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mountedMapRef = useRef<Map<string, MountedTerminal>>(new Map());
  const isFocusedRef = useRef(false);
  const activeTaskIdRef = useRef<string | null>(activeTaskId);
  const lastSentSizeRef = useRef<Map<string, { cols: number; rows: number }>>(new Map());

  const [isFocused, setIsFocused] = useState(false);
  const [ownerMap, setOwnerMap] = useState<Record<string, string>>({});
  const [creating, setCreating] = useState(false);

  activeTaskIdRef.current = activeTaskId;

  // Initialize owner map from task summaries
  useEffect(() => {
    setOwnerMap((prev) => {
      const next = { ...prev };
      for (const task of tasks) {
        if (task.viewportOwnerClientId) {
          next[task.taskId] = task.viewportOwnerClientId;
        }
      }
      return next;
    });
  }, [tasks]);

  // Subscribe to Main -> Renderer BackgroundServerFrame stream for PTY output & viewport events
  useEffect(() => {
    const unsubscribe = window.zephyr.onBackgroundFrame((frame: SerializedBackgroundFrame) => {
      if (frame.event === 'ptyOutput' && frame.ptyOutput?.data) {
        const entry = mountedMapRef.current.get(frame.taskId);
        if (entry) {
          entry.term.write(frame.ptyOutput.data);
        }
      } else if (frame.event === 'viewportOwnerChanged' && frame.viewportOwnerChanged) {
        setOwnerMap((prev) => ({
          ...prev,
          [frame.taskId]: frame.viewportOwnerChanged?.ownerClientId ?? '',
        }));
      } else if (frame.event === 'taskStateChanged' && frame.taskStateChanged) {
        const entry = mountedMapRef.current.get(frame.taskId);
        if (entry && frame.taskStateChanged.status !== 'TASK_STATUS_RUNNING') {
          entry.term.write(
            `\r\n\x1b[33m[PTY ${frame.taskStateChanged.status} exit=${frame.taskStateChanged.exitCode}]\x1b[0m\r\n`,
          );
        }
      }
    });
    return unsubscribe;
  }, []);

  // Helper: fit active terminal and send ClaimViewport/ResizePty ONLY when focused!
  const syncFocusedViewport = (taskId: string, claim: boolean) => {
    if (!isFocusedRef.current) {
      return;
    }
    const entry = mountedMapRef.current.get(taskId);
    if (!entry) return;
    try {
      entry.fit.fit();
    } catch {
      return;
    }
    const cols = Math.max(20, entry.term.cols);
    const rows = Math.max(6, entry.term.rows);

    if (claim) {
      lastSentSizeRef.current.set(taskId, { cols, rows });
      void window.zephyr.claimViewport(taskId, cols, rows).catch(() => {});
      return;
    }

    const prev = lastSentSizeRef.current.get(taskId);
    if (!prev || prev.cols !== cols || prev.rows !== rows) {
      lastSentSizeRef.current.set(taskId, { cols, rows });
      void window.zephyr.resizePty(taskId, cols, rows).catch(() => {});
    }
  };

  // Mount or attach xterm instance for activeTaskId
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !activeTaskId) {
      return;
    }

    container.innerHTML = '';

    let entry = mountedMapRef.current.get(activeTaskId);
    if (!entry) {
      const term = new Terminal({
        cursorBlink: true,
        fontFamily: "'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace",
        fontSize: 12.5,
        lineHeight: 1.28,
        theme: {
          background: '#070b0b',
          foreground: '#d9eae5',
          cursor: '#3fb984',
          selectionBackground: 'rgba(63, 185, 132, 0.3)',
          black: '#0e1616',
          red: '#e26165',
          green: '#3fb984',
          yellow: '#e6ab42',
          blue: '#5eb3e4',
          magenta: '#c58af9',
          cyan: '#4fd1c5',
          white: '#d9eae5',
        },
      });
      const fit = new FitAddon();
      term.loadAddon(fit);

      const taskIdForClosure = activeTaskId;
      const dataSub = term.onData((data) => {
        void window.zephyr.writePtyInput(taskIdForClosure, data).catch(() => {});
      });

      entry = {
        term,
        fit,
        disposables: [() => dataSub.dispose()],
      };
      mountedMapRef.current.set(activeTaskId, entry);
      term.open(container);
      // Watch this background PTY stream from offset 0
      void window.zephyr.watchBackground(activeTaskId, 0).catch(() => {});
    } else if (entry.term.element) {
      container.appendChild(entry.term.element);
    } else {
      entry.term.open(container);
    }

    // Fit locally for display only — do NOT send ResizePty unless focused!
    try {
      entry.fit.fit();
    } catch {
      // ignore initial layout race
    }
    if (isFocusedRef.current) {
      syncFocusedViewport(activeTaskId, true);
    }
  }, [activeTaskId]);

  // ResizeObserver: only emits ResizePtyAction when terminal panel is actively focused
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const observer = new ResizeObserver(() => {
      const tid = activeTaskIdRef.current;
      if (!tid) return;
      const entry = mountedMapRef.current.get(tid);
      if (!entry) return;
      try {
        entry.fit.fit();
      } catch {
        return;
      }
      // Strictly gate remote ResizePtyAction behind focus ownership!
      if (isFocusedRef.current) {
        syncFocusedViewport(tid, false);
      }
    });

    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  // Dispose terminals removed from task list
  useEffect(() => {
    const validIds = new Set(tasks.map((t) => t.taskId));
    for (const [id, entry] of mountedMapRef.current) {
      if (!validIds.has(id)) {
        for (const dispose of entry.disposables) dispose();
        entry.term.dispose();
        mountedMapRef.current.delete(id);
        lastSentSizeRef.current.delete(id);
      }
    }
  }, [tasks]);

  // Cleanup all terminals on unmount
  useEffect(() => {
    return () => {
      for (const [, entry] of mountedMapRef.current) {
        for (const dispose of entry.disposables) dispose();
        entry.term.dispose();
      }
      mountedMapRef.current.clear();
    };
  }, []);

  const handleFocus = () => {
    isFocusedRef.current = true;
    setIsFocused(true);
    if (activeTaskId) {
      mountedMapRef.current.get(activeTaskId)?.term.focus();
      syncFocusedViewport(activeTaskId, true);
    }
  };

  const handleBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      isFocusedRef.current = false;
      setIsFocused(false);
    }
  };

  const handleCreate = async () => {
    setCreating(true);
    try {
      await onCreateTerminal(100, 28);
    } finally {
      setCreating(false);
    }
  };

  const activeOwner = activeTaskId ? ownerMap[activeTaskId] || '' : '';
  const isLocalOwner = Boolean(activeOwner) && activeOwner === localClientId;

  return (
    <section className="terminal-dock">
      <div className="terminal-header">
        <div className="terminal-tabs">
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 11.5,
              fontWeight: 600,
              color: 'var(--text-secondary)',
              marginRight: 6,
            }}
          >
            <TerminalIcon size={13} color="#3fb984" />
            工作区终端 (User PTY)
          </span>

          {tasks.map((task) => (
            <div
              key={task.taskId}
              className={`terminal-tab ${task.taskId === activeTaskId ? 'active' : ''}`}
              onClick={() => onSelectTask(task.taskId)}
            >
              <span>{task.title || task.command || task.taskId.slice(0, 8)}</span>
              <Trash2
                size={11}
                style={{ opacity: 0.7 }}
                onClick={(e) => {
                  e.stopPropagation();
                  void onKillTerminal(task.taskId);
                }}
              />
            </div>
          ))}

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={creating || !workspaceRoot}
            onClick={() => void handleCreate()}
          >
            <Plus size={12} />
            {creating ? '启动中...' : '新建终端'}
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {activeTaskId && (
            <button
              type="button"
              className={`badge ${isFocused || isLocalOwner ? 'ok' : 'warn'}`}
              style={{ cursor: 'pointer' }}
              title="仅聚焦或主动接管视口时才发送 ClaimViewport 与 ResizePty"
              onClick={handleFocus}
            >
              <Focus size={11} />
              {isFocused
                ? '已聚焦 · 本端控制尺寸'
                : isLocalOwner
                  ? '本端持有视口（未聚焦）'
                  : activeOwner
                    ? `远端视口: ${activeOwner.slice(0, 10)}`
                    : '点击聚焦接管视口'}
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            title="折叠终端面板"
            onClick={onClosePanel}
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {!activeTaskId ? (
        <div className="empty-state" style={{ padding: 14 }}>
          <div>当前工作区尚无打开的交互终端，点击「新建终端」启动独立 User Interactive PTY。</div>
        </div>
      ) : (
        <div
          ref={containerRef}
          tabIndex={0}
          className={`terminal-body ${isFocused ? 'focused' : ''}`}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onMouseDown={() => {
            if (!isFocusedRef.current) {
              handleFocus();
            }
          }}
        />
      )}
    </section>
  );
};
