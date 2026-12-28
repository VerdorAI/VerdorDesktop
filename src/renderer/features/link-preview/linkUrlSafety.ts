/**
 * `[Renderer]` 链接预览前端 SSRF 快速预拦截（过滤 IP 字面量、内网后缀、非默认端口与凭据）及宿主名提取模块（对应 `design/0015`）。
 */

import { LINK_CARD_LIMITS } from '@shared/types/index';

// ==============================
// 私有保留域名后缀与 IP 字面量检测
// ==============================

const RESERVED_LOCAL_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.lan',
  '.home.arpa',
  '.intranet',
  '.corp',
  '.home',
  '.localdomain',
  '.invalid',
  '.test',
  '.example',
] as const;

function isIpLiteralHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (!host) return true;
  // IPv6 方括号包裹或包含冒号的字面量形式
  if (host.startsWith('[') || host.endsWith(']') || host.includes(':')) {
    return true;
  }
  // 标准点分十进制 IPv4，或缩写/八进制/十六进制/纯整数形式的 IPv4（如 127.0.0.1、0x7f000001、2130706433）
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return true;
  }
  const labels = host.split('.');
  if (labels.length <= 4 && labels.every((part) => /^(?:\d+|0x[0-9a-f]+)$/i.test(part))) {
    return true;
  }
  return false;
}

// ==============================
// 导出 SSRF 预过滤与域名展示提取
// ==============================

/**
 * `[Renderer]` 前端 SSRF 快速预拦截校验，与后端 Daemon `isPreviewableWebUrl` 规则对齐。
 *
 * @remarks
 * 在向后端发起 `PreviewLink` RPC 前先于渲染层阻断明显非公网或高危地址，仅当同时满足以下条件时返回 `true`：
 * - 长度不超过 {@link LINK_CARD_LIMITS.urlMaxLen}，且为合法 URL；
 * - 协议仅限 `http:` 或 `https:`；
 * - 不包含 `username` / `password` 用户认证信息；
 * - 端口仅允许省略，或分别为默认端口 `http:80` / `https:443`；
 * - 拒绝所有 IPv4/IPv6 字面量、数值编码 IP、`localhost`、`.local`/`.internal` 等保留内网后缀与单标签主机名；
 * - 顶级域名必须符合公网域名规则（至少 2 个字母或 Punycode `xn--` 标签），且所有标签满足 LDH 主机名格式。
 *
 * @param rawUrl - 待检测的原始 URL 字符串
 * @returns 是否允许发起公网网页 Open Graph 卡片预取
 */
export function isPreviewablePublicWebUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > LINK_CARD_LIMITS.urlMaxLen) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== 'http:' && protocol !== 'https:') {
    return false;
  }

  if (parsed.username || parsed.password) {
    return false;
  }

  if (parsed.port !== '') {
    const isDefaultPort =
      (protocol === 'http:' && parsed.port === '80') ||
      (protocol === 'https:' && parsed.port === '443');
    if (!isDefaultPort) {
      return false;
    }
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname || hostname === 'localhost') {
    return false;
  }

  if (isIpLiteralHostname(hostname)) {
    return false;
  }

  for (const suffix of RESERVED_LOCAL_SUFFIXES) {
    if (hostname.endsWith(suffix)) {
      return false;
    }
  }

  const labels = hostname.split('.');
  if (labels.length < 2) {
    return false;
  }

  const tld = labels[labels.length - 1];
  const validTld = /^[a-z]{2,63}$/.test(tld) || /^xn--[a-z0-9-]{2,59}$/.test(tld);
  if (!validTld) {
    return false;
  }

  return labels.every(
    (label) =>
      label.length > 0 &&
      label.length <= 63 &&
      /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label),
  );
}

/**
 * 从链接地址中提取用于展示的宿主名称（`host` 或无宿主协议名）。
 *
 * @param href - 原始链接或协议字符串
 * @returns 提取到的 `host`（含非默认端口）；无 `host` 时返回去除冒号的协议名；解析失败时回退为裁剪后的原串
 */
export function extractDisplayHost(href: string): string {
  const trimmed = href.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.host) {
      return parsed.host;
    }
    return parsed.protocol.replace(/:$/, '');
  } catch {
    return trimmed;
  }
}
