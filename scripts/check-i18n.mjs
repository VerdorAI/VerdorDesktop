/**
 * `[i18n-Gate]` VerdorDesktop 全栈双语词典齐备度、占位符一致性与 ErrorReason 对账门禁。
 *
 * @remarks
 * 零外部依赖 ESM 脚本，依据 `design/0080 §7.1`、`plan/0080 Stage 5.1` 与 `design/0079 §7.1` 校验：
 * 1. `zh-CN` 与 `en-US` 全部 11 个命名空间 JSON 叶子键集合 100% 对称；
 * 2. 所有叶子翻译非空字符串；
 * 3. 双语同一键下的 `{{param}}` 插值变量集合 100% 一致；
 * 4. `src/shared/types/error-reasons.ts` 中全部 `ERROR_REASONS` 与双语 `errors.json` `reasons.*` 100% 对齐；
 * 5. 当同级目录存在 `../VerdorDaemon/internal/contracts/error_reasons.go` 时，额外执行跨仓 Daemon ↔ Desktop `ErrorReason` 全量对账。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const LOCALES_DIR = path.join(ROOT_DIR, 'src/shared/i18n/locales');
const ERROR_REASONS_TS = path.join(ROOT_DIR, 'src/shared/types/error-reasons.ts');
const DAEMON_ERROR_REASONS_GO = path.resolve(ROOT_DIR, '../VerdorDaemon/internal/contracts/error_reasons.go');

const REQUIRED_LOCALES = ['zh-CN', 'en-US'];
const REQUIRED_NAMESPACES = [
  'common',
  'nav',
  'chat',
  'composer',
  'rightSide',
  'projects',
  'settings',
  'diagnostics',
  'market',
  'notifications',
  'errors',
];

const PLACEHOLDER_REGEX = /\{\{\s*-?\s*([a-zA-Z0-9_.-]+)(?:\s*,[^}]*)?\s*\}\}/g;

function flattenLeaves(node, prefix = '', out = new Map()) {
  if (node === null || node === undefined) {
    out.set(prefix, '');
    return out;
  }
  if (typeof node === 'string') {
    out.set(prefix, node);
    return out;
  }
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      flattenLeaves(node[i], prefix ? `${prefix}[${i}]` : `[${i}]`, out);
    }
    return out;
  }
  if (typeof node === 'object') {
    for (const [key, val] of Object.entries(node)) {
      const next = prefix ? `${prefix}.${key}` : key;
      flattenLeaves(val, next, out);
    }
    return out;
  }
  out.set(prefix, String(node));
  return out;
}

function extractPlaceholders(text) {
  const names = new Set();
  for (const match of text.matchAll(PLACEHOLDER_REGEX)) {
    names.add(match[1]);
  }
  return [...names].sort();
}

function extractDesktopErrorReasons(source) {
  const set = new Set();
  const blockMatch = source.match(/ERROR_REASONS\s*=\s*\{([\s\S]*?)\}\s*as const/);
  const body = blockMatch ? blockMatch[1] : source;
  for (const match of body.matchAll(/:\s*['"]([A-Z][A-Z0-9_]{2,63})['"]/g)) {
    set.add(match[1]);
  }
  return set;
}

function extractDaemonErrorReasons(source) {
  const set = new Set();
  for (const match of source.matchAll(/Reason[A-Za-z0-9_]+\s+ErrorReason\s*=\s*"([A-Z][A-Z0-9_]{2,63})"/g)) {
    set.add(match[1]);
  }
  return set;
}

const errors = [];
let totalKeys = 0;

const parsedByLocale = new Map();

for (const locale of REQUIRED_LOCALES) {
  const nsMap = new Map();
  parsedByLocale.set(locale, nsMap);
  for (const ns of REQUIRED_NAMESPACES) {
    const filePath = path.join(LOCALES_DIR, locale, `${ns}.json`);
    if (!fs.existsSync(filePath)) {
      errors.push(`缺失词典文件: ${path.relative(ROOT_DIR, filePath)}`);
      continue;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      nsMap.set(ns, flattenLeaves(parsed));
    } catch (err) {
      errors.push(`JSON 解析失败 ${path.relative(ROOT_DIR, filePath)}: ${err.message}`);
    }
  }
}

const zhMap = parsedByLocale.get('zh-CN');
const enMap = parsedByLocale.get('en-US');

for (const ns of REQUIRED_NAMESPACES) {
  const zhLeaves = zhMap?.get(ns);
  const enLeaves = enMap?.get(ns);
  if (!zhLeaves || !enLeaves) continue;

  totalKeys += zhLeaves.size;

  for (const [key, zhVal] of zhLeaves.entries()) {
    if (zhVal.trim().length === 0) {
      errors.push(`[zh-CN/${ns}.json] 存在空翻译值: ${key}`);
    }
    if (!enLeaves.has(key)) {
      errors.push(`[en-US/${ns}.json] 缺失键: ${key}`);
      continue;
    }
    const enVal = enLeaves.get(key);
    if (enVal.trim().length === 0) {
      errors.push(`[en-US/${ns}.json] 存在空翻译值: ${key}`);
    }
    const zhPh = extractPlaceholders(zhVal).join(',');
    const enPh = extractPlaceholders(enVal).join(',');
    if (zhPh !== enPh) {
      errors.push(`[${ns}.json] 占位符不一致 ${key}: zh=[${zhPh}] vs en=[${enPh}]`);
    }
  }

  for (const key of enLeaves.keys()) {
    if (!zhLeaves.has(key)) {
      errors.push(`[zh-CN/${ns}.json] 缺失键（en-US 存在）: ${key}`);
    }
  }
}

// 校验 Desktop ERROR_REASONS 与 errors.json reasons.* 100% 对齐
const desktopReasons = extractDesktopErrorReasons(fs.readFileSync(ERROR_REASONS_TS, 'utf8'));
const zhErrors = zhMap?.get('errors');
const enErrors = enMap?.get('errors');
if (zhErrors && enErrors) {
  const zhReasonKeys = new Set(
    [...zhErrors.keys()].filter((k) => k.startsWith('reasons.')).map((k) => k.slice('reasons.'.length)),
  );
  const enReasonKeys = new Set(
    [...enErrors.keys()].filter((k) => k.startsWith('reasons.')).map((k) => k.slice('reasons.'.length)),
  );
  for (const reason of desktopReasons) {
    if (!zhReasonKeys.has(reason)) {
      errors.push(`[zh-CN/errors.json] 缺失 ErrorReason: ${reason}`);
    }
    if (!enReasonKeys.has(reason)) {
      errors.push(`[en-US/errors.json] 缺失 ErrorReason: ${reason}`);
    }
  }
  for (const reason of zhReasonKeys) {
    if (!desktopReasons.has(reason)) {
      errors.push(`[error-reasons.ts] 未登记但存在于 errors.json 的 Reason: ${reason}`);
    }
  }
}

// 若同级存在 VerdorDaemon 源码仓，额外执行跨仓 Daemon ↔ Desktop ErrorReason 对账
let crossRepoChecked = false;
if (fs.existsSync(DAEMON_ERROR_REASONS_GO)) {
  crossRepoChecked = true;
  const daemonReasons = extractDaemonErrorReasons(fs.readFileSync(DAEMON_ERROR_REASONS_GO, 'utf8'));
  for (const reason of daemonReasons) {
    if (!desktopReasons.has(reason)) {
      errors.push(`[跨仓对账] Daemon 已登记但 Desktop 缺失 ErrorReason: ${reason}`);
    }
  }
  for (const reason of desktopReasons) {
    if (!daemonReasons.has(reason)) {
      errors.push(`[跨仓对账] Desktop 已登记但 Daemon 缺失 ErrorReason: ${reason}`);
    }
  }
}

if (errors.length > 0) {
  console.error(`i18n 门禁检查失败，共发现 ${errors.length} 处问题：`);
  for (const err of errors.slice(0, 50)) {
    console.error(`  - ${err}`);
  }
  if (errors.length > 50) {
    console.error(`  ... 其余 ${errors.length - 50} 处已省略`);
  }
  process.exit(1);
}

console.log(
  `i18n 门禁检查通过：${REQUIRED_NAMESPACES.length} 命名空间 / ${totalKeys} 对双语键 100% 对称，${desktopReasons.size} 个 ErrorReason 全对齐${crossRepoChecked ? '（含 Daemon 跨仓对账）' : ''}。`,
);
