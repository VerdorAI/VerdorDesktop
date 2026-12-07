/**
 * `[Shared]` VerdorHub 一次性配对链接与配对密钥纯解析校验模块。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，严格保持零 Node、零 Electron、零 DOM 依赖，
 * 供 Electron 主进程（`HubRpcService`）、纯 Web 适配器（`WebHubClient`）以及渲染层输入预览共用：
 * - 解析 `https://<hub-host>[:port]/#vhubn_...` 与本机回环 `http://localhost...#vhubn_...`；
 * - 拒绝所有非回环明文 `http://`、非 HTTP(S) 协议、嵌入账号密码的 URL 以及非法配对密钥格式；
 * - 兼容手工模式「单独填写 Hub 地址 + `vhubn_...` 裸密钥」场景；
 * - 异常消息中绝不回显完整 `vhubn_...` 密钥明文，防止日志与界面旁路泄漏。
 */

import { assertSafeHubControlUrl } from './tofu';
import { RelayProtocolError } from './types';

// ==============================
// 导出常量、解析结果接口与解析入口
// ==============================

/** VerdorHub 一次性守护节点临时配对密钥固定明文前缀。 */
export const HUB_PAIRING_CODE_PREFIX = 'vhubn_';

/** 校验通过并归一化后的 VerdorHub 节点配对参数。 */
export interface ParsedHubPairingInput {
  /** 经传输安全校验与归一化后的 VerdorHub 服务地址（不含尾部斜杠与片段）。 */
  readonly hubUrl: string;
  /** 提取出的一次性节点临时配对密钥（以 `vhubn_` 开头）。 */
  readonly pairingCode: string;
}

const PAIRING_CODE_BODY_RE = /^vhubn_[A-Za-z0-9_-]+$/;

/**
 * 解析并校验用户粘贴的 VerdorHub 节点配对链接或裸临时配对密钥。
 *
 * @param raw - 用户粘贴的配对链接（`https://host/#vhubn_...`）或裸配对密钥（`vhubn_...`）
 * @param fallbackHubUrl - 可选的兜底 Hub 服务地址，当 `raw` 为裸配对密钥时使用
 * @returns 归一化后的 `{ hubUrl, pairingCode }`
 * @throws {@link RelayProtocolError} 当输入为空、链接格式非法、缺少 `#vhubn_` 密钥或使用非回环 `http://` 时抛出
 */
export function parseHubPairingInput(
  raw: string,
  fallbackHubUrl?: string,
): ParsedHubPairingInput {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    throw new RelayProtocolError('INVALID_ARGUMENT', '请粘贴 Hub 节点配对链接或配对密钥');
  }

  // 1. 裸配对密钥模式（vhubn_...）配合 fallbackHubUrl 使用
  if (trimmed.startsWith(HUB_PAIRING_CODE_PREFIX)) {
    const pairingCode = validatePairingCode(trimmed);
    const trimmedFallback = String(fallbackHubUrl ?? '').trim();
    if (!trimmedFallback) {
      throw new RelayProtocolError(
        'INVALID_ARGUMENT',
        '仅输入配对密钥时，请同时填写 Hub 服务地址或粘贴完整配对链接',
      );
    }
    const hubUrl = assertSafeControlUrlWithoutUserinfo(trimmedFallback);
    return { hubUrl, pairingCode };
  }

  // 2. 若未包含协议与锚点且传入了 fallbackHubUrl，判定为格式错误的裸密钥
  if (!trimmed.includes('://') && !trimmed.includes('#') && fallbackHubUrl?.trim()) {
    throw new RelayProtocolError(
      'INVALID_ARGUMENT',
      '节点配对密钥格式无效，应以 vhubn_ 开头',
    );
  }

  // 3. 完整配对链接模式（https://host[:port]/#vhubn_...）
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (cause) {
    throw new RelayProtocolError(
      'INVALID_ARGUMENT',
      '配对链接格式无效，请粘贴以 https:// 开头的完整配对链接',
      { cause },
    );
  }

  if (parsed.username || parsed.password) {
    throw new RelayProtocolError(
      'INVALID_ARGUMENT',
      '配对链接中不允许包含内嵌账号或密码',
    );
  }

  const hubUrl = assertSafeHubControlUrl(trimmed);
  const rawFragment = parsed.hash.startsWith('#') ? parsed.hash.slice(1).trim() : '';
  if (!rawFragment) {
    throw new RelayProtocolError(
      'INVALID_ARGUMENT',
      '配对链接缺少配对密钥片段（应包含 #vhubn_...）',
    );
  }

  const pairingCode = validatePairingCode(rawFragment);
  return { hubUrl, pairingCode };
}

// ==============================
// 私有校验辅助
// ==============================

function validatePairingCode(candidate: string): string {
  const code = candidate.trim();
  if (!code.startsWith(HUB_PAIRING_CODE_PREFIX)) {
    throw new RelayProtocolError(
      'INVALID_ARGUMENT',
      '节点配对密钥格式无效，应以 vhubn_ 开头',
    );
  }
  if (code.length <= HUB_PAIRING_CODE_PREFIX.length || !PAIRING_CODE_BODY_RE.test(code)) {
    throw new RelayProtocolError(
      'INVALID_ARGUMENT',
      '配对密钥格式无效，请确认已完整复制密钥内容',
    );
  }
  return code;
}

function assertSafeControlUrlWithoutUserinfo(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch (cause) {
    throw new RelayProtocolError('INVALID_ARGUMENT', `Hub 服务地址格式非法：${rawUrl}`, {
      cause,
    });
  }
  if (parsed.username || parsed.password) {
    throw new RelayProtocolError(
      'INVALID_ARGUMENT',
      'Hub 服务地址中不允许包含内嵌账号或密码',
    );
  }
  return assertSafeHubControlUrl(rawUrl);
}
