/**
 * `[Renderer]` VerdorHub 浏览器端 WebAuthn 通行密钥（Passkey）辅助与通用展示工具。
 *
 * @remarks
 * 本模块仅封装极薄的浏览器 `navigator.credentials` 调用与 Base64URL 编解码转换，
 * 绝不引入第三方 WebAuthn 依赖，且在非浏览器/非安全上下文（如 Electron 本地渲染页、
 * 非 HTTPS 局域网地址或 Node 单元测试环境）下安全降级返回 `false` 或结构化中文提示。
 */

// ==============================
// 导出 WebAuthn 能力检测与编解码辅助
// ==============================

/**
 * 判断当前运行环境是否具备浏览器原生 WebAuthn 生物识别通行密钥能力。
 *
 * @remarks
 * 同时满足以下条件才返回 `true`：
 * 1. 存在浏览器 `window` 且处于安全上下文（`window.isSecureContext === true`）；
 * 2. 宿主暴露 `PublicKeyCredential` 构造函数与 `navigator.credentials` 接口。
 *
 * @returns 支持原生 WebAuthn 通行密钥交互时返回 `true`
 */
export function isBrowserPasskeySupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  if (!window.isSecureContext) {
    return false;
  }
  return (
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator.credentials !== 'undefined' &&
    typeof navigator.credentials.create === 'function' &&
    typeof navigator.credentials.get === 'function'
  );
}

/**
 * 在浏览器中执行 WebAuthn 通行密钥注册流程，并返回符合 W3C 标准的 Attestation JSON 字符串。
 *
 * @param optionsJson - 服务端 `BeginPasskeyRegister` 返回的 CreationOptions JSON 字符串
 * @returns 可直接提交至 `FinishPasskeyRegister` 的标准 JSON 凭据字符串
 * @throws 当环境不支持、JSON 格式异常或用户取消生物识别验证时抛出带中文说明的错误
 */
export async function createPasskeyCredentialJson(optionsJson: string): Promise<string> {
  if (!isBrowserPasskeySupported()) {
    throw new Error('当前环境不支持浏览器生物识别通行密钥，请改用验证器应用。');
  }

  const parsed = parseRawOptionsJson(optionsJson);
  const rawPublicKey = extractPublicKeySection(parsed);
  const publicKeyOptions = decodeCreationOptions(rawPublicKey);

  let credential: Credential | null;
  try {
    credential = await navigator.credentials.create({ publicKey: publicKeyOptions });
  } catch (err) {
    throw new Error(mapWebAuthnDomError(err, '注册通行密钥'));
  }

  if (!credential || credential.type !== 'public-key') {
    throw new Error('未能获取通行密钥凭据，请重试。');
  }

  return serializeAttestationCredential(credential as PublicKeyCredential);
}

/**
 * 在浏览器中执行 WebAuthn 通行密钥断言登录流程，并返回符合 W3C 标准的 Assertion JSON 字符串。
 *
 * @param optionsJson - 服务端 `BeginPasskeyLogin` 返回的 RequestOptions JSON 字符串
 * @returns 可直接提交至 `FinishPasskeyLogin` 的标准 JSON 断言字符串
 * @throws 当环境不支持、JSON 格式异常或用户取消生物识别验证时抛出带中文说明的错误
 */
export async function getPasskeyAssertionJson(optionsJson: string): Promise<string> {
  if (!isBrowserPasskeySupported()) {
    throw new Error('当前环境不支持浏览器生物识别通行密钥，请改用验证器应用或恢复码。');
  }

  const parsed = parseRawOptionsJson(optionsJson);
  const rawPublicKey = extractPublicKeySection(parsed);
  const publicKeyOptions = decodeRequestOptions(rawPublicKey);

  let credential: Credential | null;
  try {
    credential = await navigator.credentials.get({ publicKey: publicKeyOptions });
  } catch (err) {
    throw new Error(mapWebAuthnDomError(err, '验证通行密钥'));
  }

  if (!credential || credential.type !== 'public-key') {
    throw new Error('未能完成通行密钥验证，请重试。');
  }

  return serializeAssertionCredential(credential as PublicKeyCredential);
}

// ==============================
// 导出时间、错误与剪贴板/导出展示辅助
// ==============================

/**
 * 将 Unix 毫秒时间戳格式化为面向中文用户的自然相对时间或精确日期时间。
 *
 * @param unixMs - Unix 毫秒时间戳（`0` 或负数表示暂无记录）
 * @param emptyLabel - 无记录时的占位文案，默认 `'从未'`
 * @returns 格式化后的中文时间描述
 */
export function formatHubTimestamp(unixMs: number, emptyLabel = '从未'): string {
  if (!Number.isFinite(unixMs) || unixMs <= 0) {
    return emptyLabel;
  }
  const diffMs = Date.now() - unixMs;
  if (diffMs >= 0 && diffMs < 60_000) {
    return '刚刚';
  }
  if (diffMs >= 60_000 && diffMs < 3_600_000) {
    return `${Math.floor(diffMs / 60_000)} 分钟前`;
  }
  if (diffMs >= 3_600_000 && diffMs < 86_400_000) {
    return `${Math.floor(diffMs / 3_600_000)} 小时前`;
  }
  const date = new Date(unixMs);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');
  return `${year}/${month}/${day} ${hour}:${minute}`;
}

/**
 * 将未知错误对象提取为简洁自然的中文错误提示。
 *
 * @param err - 捕获到的异常对象或错误文本
 * @param fallback - 异常缺少可读信息时的兜底提示
 * @returns 适合直接展示给用户的错误说明
 */
export function formatHubErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const cleaned = raw.replace(/^\[[a-z_]+\]\s*/i, '').trim();
  if (!cleaned) {
    return fallback;
  }
  if (/failed to fetch|networkerror|load failed|econnrefused/i.test(cleaned)) {
    return '无法连接到中继服务，请检查服务地址和网络连接后重试。';
  }
  if (/permission_denied|unauthenticated/i.test(cleaned)) {
    return '登录状态已失效或权限不足，请重新验证身份。';
  }
  return cleaned;
}

/**
 * 生成写入目标电脑配置文件的 VerdorHub 接入配置示例片段。
 *
 * @param hubUrl - 已归一化的 VerdorHub 服务地址
 * @param plaintextToken - 仅展示一次的完整 `vhub_` 接入令牌
 * @returns JSON 格式的配置片段文本
 */
export function buildDaemonHubConfigSnippet(hubUrl: string, plaintextToken: string): string {
  const normalizedUrl = hubUrl.trim() || 'https://hub.example.com';
  return JSON.stringify(
    {
      hub: {
        enabled: true,
        endpoint: normalizedUrl,
        relay_token: plaintextToken,
      },
    },
    null,
    2,
  );
}

/**
 * 将文本复制到系统剪贴板，返回是否复制成功。
 *
 * @param text - 待复制的文本内容
 * @returns 复制成功返回 `true`，环境不可用或被拒绝时返回 `false`
 */
export async function copyHubText(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * 在浏览器中将 10 组一次性恢复码导出为纯文本文件并触发下载。
 *
 * @param codes - 一次性恢复码数组
 * @param username - 可选账号名，用于生成易辨识文件名与文件头说明
 */
export function downloadRecoveryCodesText(codes: readonly string[], username?: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || codes.length === 0) {
    return;
  }
  const safeUser = (username || 'account').replace(/[^a-zA-Z0-9._-]/g, '_');
  const lines = [
    'VerdorHub 账号一次性恢复码',
    username ? `账号：${username}` : '',
    `导出时间：${new Date().toLocaleString()}`,
    '说明：每组恢复码仅可使用一次，请妥善保存在离线安全位置。',
    '',
    ...codes.map((code, idx) => `${String(idx + 1).padStart(2, '0')}. ${code}`),
    '',
  ].filter((line, idx) => idx > 2 || line !== '');

  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = `verdorhub-recovery-codes-${safeUser}.txt`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(objectUrl);
}

// ==============================
// 私有 WebAuthn JSON ↔ Buffer 转换实现
// ==============================

type JsonRecord = Record<string, unknown>;

interface PublicKeyCredentialWithJsonHelpers {
  parseCreationOptionsFromJSON?: (options: JsonRecord) => PublicKeyCredentialCreationOptions;
  parseRequestOptionsFromJSON?: (options: JsonRecord) => PublicKeyCredentialRequestOptions;
}

function parseRawOptionsJson(optionsJson: string): JsonRecord {
  try {
    const parsed = JSON.parse(optionsJson) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('invalid');
    }
    return parsed as JsonRecord;
  } catch {
    throw new Error('服务端返回的通行密钥验证参数无效，请刷新重试。');
  }
}

function extractPublicKeySection(parsed: JsonRecord): JsonRecord {
  const nested = parsed.publicKey;
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    return nested as JsonRecord;
  }
  return parsed;
}

function decodeBase64UrlToArrayBuffer(value: string): ArrayBuffer {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const base64 = padded + '='.repeat(padLen);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function encodeArrayBufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeDescriptorList(rawList: unknown): PublicKeyCredentialDescriptor[] | undefined {
  if (!Array.isArray(rawList)) return undefined;
  return rawList
    .filter((item): item is JsonRecord => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      type: (typeof item.type === 'string' ? item.type : 'public-key') as PublicKeyCredentialType,
      id: decodeBase64UrlToArrayBuffer(String(item.id ?? '')),
      ...(Array.isArray(item.transports)
        ? { transports: item.transports.map((t) => String(t) as AuthenticatorTransport) }
        : {}),
    }));
}

function decodeCreationOptions(raw: JsonRecord): PublicKeyCredentialCreationOptions {
  const pkc = window.PublicKeyCredential as unknown as PublicKeyCredentialWithJsonHelpers;
  if (typeof pkc?.parseCreationOptionsFromJSON === 'function') {
    return pkc.parseCreationOptionsFromJSON(raw);
  }
  const user = (raw.user ?? {}) as JsonRecord;
  return {
    ...(raw as unknown as PublicKeyCredentialCreationOptions),
    challenge: decodeBase64UrlToArrayBuffer(String(raw.challenge ?? '')),
    user: {
      ...(user as unknown as PublicKeyCredentialUserEntity),
      id: decodeBase64UrlToArrayBuffer(String(user.id ?? '')),
    },
    excludeCredentials: decodeDescriptorList(raw.excludeCredentials),
  };
}

function decodeRequestOptions(raw: JsonRecord): PublicKeyCredentialRequestOptions {
  const pkc = window.PublicKeyCredential as unknown as PublicKeyCredentialWithJsonHelpers;
  if (typeof pkc?.parseRequestOptionsFromJSON === 'function') {
    return pkc.parseRequestOptionsFromJSON(raw);
  }
  return {
    ...(raw as unknown as PublicKeyCredentialRequestOptions),
    challenge: decodeBase64UrlToArrayBuffer(String(raw.challenge ?? '')),
    allowCredentials: decodeDescriptorList(raw.allowCredentials),
  };
}

function serializeAttestationCredential(credential: PublicKeyCredential): string {
  const withToJson = credential as PublicKeyCredential & { toJSON?: () => unknown };
  if (typeof withToJson.toJSON === 'function') {
    return JSON.stringify(withToJson.toJSON());
  }
  const response = credential.response as AuthenticatorAttestationResponse;
  const transports =
    typeof response.getTransports === 'function' ? response.getTransports() : undefined;
  return JSON.stringify({
    id: credential.id,
    rawId: encodeArrayBufferToBase64Url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment ?? undefined,
    clientExtensionResults: credential.getClientExtensionResults(),
    response: {
      clientDataJSON: encodeArrayBufferToBase64Url(response.clientDataJSON),
      attestationObject: encodeArrayBufferToBase64Url(response.attestationObject),
      ...(transports ? { transports } : {}),
    },
  });
}

function serializeAssertionCredential(credential: PublicKeyCredential): string {
  const withToJson = credential as PublicKeyCredential & { toJSON?: () => unknown };
  if (typeof withToJson.toJSON === 'function') {
    return JSON.stringify(withToJson.toJSON());
  }
  const response = credential.response as AuthenticatorAssertionResponse;
  return JSON.stringify({
    id: credential.id,
    rawId: encodeArrayBufferToBase64Url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment ?? undefined,
    clientExtensionResults: credential.getClientExtensionResults(),
    response: {
      clientDataJSON: encodeArrayBufferToBase64Url(response.clientDataJSON),
      authenticatorData: encodeArrayBufferToBase64Url(response.authenticatorData),
      signature: encodeArrayBufferToBase64Url(response.signature),
      ...(response.userHandle
        ? { userHandle: encodeArrayBufferToBase64Url(response.userHandle) }
        : {}),
    },
  });
}

function mapWebAuthnDomError(err: unknown, actionLabel: string): string {
  if (err && typeof err === 'object' && 'name' in err) {
    const name = String((err as { name?: unknown }).name ?? '');
    if (name === 'NotAllowedError') {
      return `已取消${actionLabel}或验证超时，请重新尝试。`;
    }
    if (name === 'InvalidStateError') {
      return '该生物识别设备此前已绑定至当前账号，无需重复添加。';
    }
    if (name === 'SecurityError') {
      return '当前访问域名未获服务端授权使用通行密钥，请改用验证器应用。';
    }
  }
  return formatHubErrorMessage(err, `${actionLabel}失败，请重试。`);
}
