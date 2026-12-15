// Original file: proto/verdor/core/v1/browser.proto

import type { BrowserClientHello as _verdor_core_v1_BrowserClientHello, BrowserClientHello__Output as _verdor_core_v1_BrowserClientHello__Output } from '../../../verdor/core/v1/BrowserClientHello';
import type { BrowserClientHeartbeat as _verdor_core_v1_BrowserClientHeartbeat, BrowserClientHeartbeat__Output as _verdor_core_v1_BrowserClientHeartbeat__Output } from '../../../verdor/core/v1/BrowserClientHeartbeat';
import type { BrowserCommandResponse as _verdor_core_v1_BrowserCommandResponse, BrowserCommandResponse__Output as _verdor_core_v1_BrowserCommandResponse__Output } from '../../../verdor/core/v1/BrowserCommandResponse';
import type { BrowserTabBinding as _verdor_core_v1_BrowserTabBinding, BrowserTabBinding__Output as _verdor_core_v1_BrowserTabBinding__Output } from '../../../verdor/core/v1/BrowserTabBinding';

export interface BrowserClientFrame {
  'hello'?: (_verdor_core_v1_BrowserClientHello | null);
  'heartbeat'?: (_verdor_core_v1_BrowserClientHeartbeat | null);
  'commandResponse'?: (_verdor_core_v1_BrowserCommandResponse | null);
  'tabStateChanged'?: (_verdor_core_v1_BrowserTabBinding | null);
  'payload'?: "hello"|"heartbeat"|"commandResponse"|"tabStateChanged";
}

export interface BrowserClientFrame__Output {
  'hello'?: (_verdor_core_v1_BrowserClientHello__Output | null);
  'heartbeat'?: (_verdor_core_v1_BrowserClientHeartbeat__Output | null);
  'commandResponse'?: (_verdor_core_v1_BrowserCommandResponse__Output | null);
  'tabStateChanged'?: (_verdor_core_v1_BrowserTabBinding__Output | null);
  'payload'?: "hello"|"heartbeat"|"commandResponse"|"tabStateChanged";
}
