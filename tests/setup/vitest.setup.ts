/**
 * `[Tests]` Vitest 全局确定性语言基线初始化（`design/0080 §7.1` · `plan/0080` P1-2）。
 *
 * @remarks
 * 显式将默认系统语言与渲染/主进程 i18n 运行时固定为 `'zh-CN'`，确保全仓 294+ 既有中文断言
 * 用例在 `jsdom` 或英文 CI Runner 上 100% 确定性通过，不受宿主机 `LANG` / `navigator.language` 干扰；
 * 专项双语测试可通过 `setTestSystemLocaleOverride` / `changeRendererLanguage('en-US')` 覆盖并在 `afterEach` 恢复。
 */

import { initRendererI18n, setTestSystemLocaleOverride } from '@/i18n';
import { setMainLocale } from '../../src/main/i18n';

setTestSystemLocaleOverride('zh-CN');
setMainLocale('zh-CN');
await initRendererI18n({ preference: 'zh-CN', systemLocale: 'zh-CN' });
