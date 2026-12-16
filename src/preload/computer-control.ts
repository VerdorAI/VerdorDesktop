/**
 * `[Preload]` 独立非激活电脑控制浮窗的极简受限 Preload 桥接脚本。
 *
 * @remarks
 * 本预加载脚本专供 `src/main/computer/control-window.ts` 挂载，仅通过 `contextBridge` 暴露
 * 受限的 `window.verdorComputerControl = { onState, sendIntent, respondConfirmation }`；
 * 绝不暴露 `window.verdor` 主桥接能力，绝不透传裸 `ipcRenderer` 或 `IpcRendererEvent`。
 */

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC_COMPUTER_CONTROL } from '../shared/contracts/channels';
import type {
  ComputerConfirmDecision,
  ComputerControlIntent,
  ComputerControlPreloadApi,
  ComputerControlWindowState,
} from '../shared/types/computer';

// ==============================
// 控制浮窗受限桥接与输入白名单校验
// ==============================

const ALLOWED_INTENTS: ReadonlySet<ComputerControlIntent> = new Set([
  'takeover',
  'handback',
  'stop',
]);

const ALLOWED_CONFIRM_DECISIONS: ReadonlySet<ComputerConfirmDecision> = new Set([
  'allow_once',
  'deny',
]);

const computerControlApi: ComputerControlPreloadApi = {
  onState: (listener) => {
    if (typeof listener !== 'function') {
      return () => undefined;
    }
    const handler = (_event: IpcRendererEvent, state: ComputerControlWindowState) => {
      listener(state);
    };
    ipcRenderer.on(IPC_COMPUTER_CONTROL.state, handler);
    let disposed = false;
    return () => {
      if (disposed) return;
      disposed = true;
      ipcRenderer.removeListener(IPC_COMPUTER_CONTROL.state, handler);
    };
  },

  sendIntent: (intent) => {
    if (!ALLOWED_INTENTS.has(intent)) return;
    ipcRenderer.send(IPC_COMPUTER_CONTROL.intent, { intent });
  },

  respondConfirmation: (confirmId, decision) => {
    if (typeof confirmId !== 'string' || !confirmId.trim()) return;
    if (!ALLOWED_CONFIRM_DECISIONS.has(decision)) return;
    ipcRenderer.send(IPC_COMPUTER_CONTROL.confirmDecision, {
      confirmId: confirmId.trim(),
      decision,
    });
  },
};

contextBridge.exposeInMainWorld('verdorComputerControl', computerControlApi);
