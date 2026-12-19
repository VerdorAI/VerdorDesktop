#!/usr/bin/env node
/**
 * `[Test]` macOS 灵动岛辅助程序 NDJSON-RPC 2.0 轻量测试替身。
 *
 * 支持环境变量控制：
 * - `FAKE_NOTCH_HAS_PHYSICAL=0`：模拟无刘海外接屏（`virtual_top_notch`）
 * - `FAKE_NOTCH_CRASH_ON_TOAST=1`：收到 `present_toast` 后异常退出，验证主进程退避重启与自动降级
 * - `FAKE_NOTCH_AUTO_ACTION=approve_once|deny|open`：收到 `present_toast` 后自动发回一次 `notch_action` 事件
 */
import readline from 'node:readline';

const hasPhysicalNotch = process.env.FAKE_NOTCH_HAS_PHYSICAL !== '0';
const crashOnToast = process.env.FAKE_NOTCH_CRASH_ON_TOAST === '1';
const autoAction = (process.env.FAKE_NOTCH_AUTO_ACTION || '').trim();

function emit(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on('line', (raw) => {
  const line = raw.trim();
  if (!line) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params = {} } = req;
  if (method === 'handshake') {
    emit({
      id,
      result: {
        ok: true,
        helper_version: '0.1.0-fake',
        macos_version: '26.0.0',
        has_physical_notch: hasPhysicalNotch,
        notch_width_pt: hasPhysicalNotch ? 220 : 220,
        notch_height_pt: hasPhysicalNotch ? 38 : 0,
        menu_bar_height_pt: hasPhysicalNotch ? 38 : 28,
        display_mode: hasPhysicalNotch ? 'physical_notch' : 'virtual_top_notch',
      },
    });
    return;
  }
  if (method === 'present_toast') {
    if (crashOnToast) {
      process.exit(42);
    }
    emit({ id, result: { ok: true } });
    if (autoAction) {
      setTimeout(() => {
        emit({
          event: 'notch_action',
          params: {
            toast_id: params.toast_id,
            notification_key: params.notification_key,
            action_id: autoAction,
            session_id: params.session_id,
            approval_id: params.approval_id,
          },
        });
      }, 15);
    }
    return;
  }
  if (method === 'shutdown') {
    emit({ id, result: { ok: true } });
    process.exit(0);
  }
  emit({ id, result: { ok: true } });
});

rl.on('close', () => {
  process.exit(0);
});
