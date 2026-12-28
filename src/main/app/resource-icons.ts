/**
 * `[Main]` 打包态与开发态统一应用图标资源路径解析辅助模块。
 *
 * @remarks
 * 仅供 Electron 主进程窗口、托盘与通知图标加载复用，按打包 `resources/icons`、
 * 构建产物相对路径与源码调试路径顺序探测首个真实存在的文件。
 */

import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

// ==============================
// 导出主进程图标资源路径解析辅助函数
// ==============================

/**
 * `[Main]` 按打包态、构建产物态与源码调试态优先级解析 `resources/icons/<fileName>` 路径。
 *
 * @param fileName - `resources/icons/` 目录下的图标文件名（如 `'icon.png'`、`'trayTemplate.png'`）
 * @returns 首个真实存在的本地图标文件绝对路径；若均不存在则返回 `null`
 */
export function resolveAppResourceIconPath(fileName: string): string | null {
  const candidates: string[] = [];

  if (typeof process.resourcesPath === 'string' && process.resourcesPath.length > 0) {
    candidates.push(path.join(process.resourcesPath, 'icons', fileName));
  }

  // dist/main/index.cjs -> ../../resources/icons/
  candidates.push(path.resolve(__dirname, '../../resources/icons', fileName));
  // src/main/app/*.ts (Vitest / tsx) -> ../../../resources/icons/
  candidates.push(path.resolve(__dirname, '../../../resources/icons', fileName));

  if (typeof app?.getAppPath === 'function') {
    try {
      const appPath = app.getAppPath();
      if (appPath) {
        candidates.push(path.join(appPath, 'resources/icons', fileName));
      }
    } catch {
      // 忽略单元测试或未就绪阶段 getAppPath() 不可用的情况
    }
  }

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // 忽略单路径权限或 stat 异常
    }
  }

  return null;
}
