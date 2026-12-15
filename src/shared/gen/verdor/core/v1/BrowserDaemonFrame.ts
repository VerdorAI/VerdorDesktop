// Original file: proto/verdor/core/v1/browser.proto

import type { BrowserCommandRequest as _verdor_core_v1_BrowserCommandRequest, BrowserCommandRequest__Output as _verdor_core_v1_BrowserCommandRequest__Output } from '../../../verdor/core/v1/BrowserCommandRequest';
import type { UpdateBrowserTabControlRequest as _verdor_core_v1_UpdateBrowserTabControlRequest, UpdateBrowserTabControlRequest__Output as _verdor_core_v1_UpdateBrowserTabControlRequest__Output } from '../../../verdor/core/v1/UpdateBrowserTabControlRequest';
import type { CancelBrowserCommand as _verdor_core_v1_CancelBrowserCommand, CancelBrowserCommand__Output as _verdor_core_v1_CancelBrowserCommand__Output } from '../../../verdor/core/v1/CancelBrowserCommand';

export interface BrowserDaemonFrame {
  'commandRequest'?: (_verdor_core_v1_BrowserCommandRequest | null);
  'controlDirective'?: (_verdor_core_v1_UpdateBrowserTabControlRequest | null);
  'cancelCommand'?: (_verdor_core_v1_CancelBrowserCommand | null);
  'payload'?: "commandRequest"|"controlDirective"|"cancelCommand";
}

export interface BrowserDaemonFrame__Output {
  'commandRequest'?: (_verdor_core_v1_BrowserCommandRequest__Output | null);
  'controlDirective'?: (_verdor_core_v1_UpdateBrowserTabControlRequest__Output | null);
  'cancelCommand'?: (_verdor_core_v1_CancelBrowserCommand__Output | null);
  'payload'?: "commandRequest"|"controlDirective"|"cancelCommand";
}
