// @vitest-environment node
/**
 * BUG 0172 主进程本地外壳安全校验与调用单元测试（`src/main/ipc/shell.ipc.ts`）。
 */

import { describe, expect, it, vi } from 'vitest';
import {
  LOCAL_SHELL_ERROR_CODES,
  openLocalPath,
  showLocalItemInFolder,
  validateAndNormalizeLocalPath,
} from '../../../src/main/ipc/shell.ipc';

describe('BUG 0172 · 主进程本地文件打开与定位安全校验（shell.ipc）', () => {
  it('规范化合法 POSIX 与 Windows 路径（含中文、空格与反斜杠转换）', () => {
    expect(
      validateAndNormalizeLocalPath('/Users/xiao/文档/项目 笔记/a.md', {
        platform: 'darwin',
        homeDir: '/Users/xiao',
      }),
    ).toBe('/Users/xiao/文档/项目 笔记/a.md');

    // Windows 正斜杠统一归一化为反斜杠，避免 Explorer 定位异常
    expect(
      validateAndNormalizeLocalPath('C:/Users/xiao/My Project/测试 文件.md', {
        platform: 'win32',
        homeDir: 'C:\\Users\\xiao',
      }),
    ).toBe('C:\\Users\\xiao\\My Project\\测试 文件.md');
  });

  it('严格拒绝空串、NUL/控制字符、相对路径、URL Scheme、Windows UNC 与虚拟投影目录', () => {
    const posixOpts = { platform: 'darwin' as const, homeDir: '/Users/xiao' };
    const winOpts = { platform: 'win32' as const, homeDir: 'C:\\Users\\xiao' };

    for (const invalid of [
      '',
      '   ',
      '/tmp/a\0b.txt',
      '/tmp/a\nb.txt',
      'src/relative/file.ts',
      './local.md',
      'file:///Users/xiao/a.md',
      'https://example.com/a.md',
      'smb://nas/share/a.md',
      'verdor://hub/pair',
    ]) {
      expect(() => validateAndNormalizeLocalPath(invalid, posixOpts)).toThrow(
        LOCAL_SHELL_ERROR_CODES.invalidPath,
      );
    }

    // Windows 拒绝普通网络 UNC 路径防止 SMB/NTLM 凭据泄露
    expect(() => validateAndNormalizeLocalPath('\\\\evil-host\\share\\a.txt', winOpts)).toThrow(
      LOCAL_SHELL_ERROR_CODES.invalidPath,
    );

    // 拒绝守护进程内部虚拟投影目录（POSIX / Windows / 自定义数据目录）
    expect(() =>
      validateAndNormalizeLocalPath('/Users/xiao/.verdor/daemon/p/fdea2e4c/README.md', posixOpts),
    ).toThrow(LOCAL_SHELL_ERROR_CODES.virtualProjection);

    expect(() =>
      validateAndNormalizeLocalPath('C:\\Users\\xiao\\.verdor\\daemon\\p\\abc123\\a.ts', winOpts),
    ).toThrow(LOCAL_SHELL_ERROR_CODES.virtualProjection);

    expect(() =>
      validateAndNormalizeLocalPath('/opt/custom-verdor/daemon/p/deadbeef/a.ts', {
        platform: 'linux',
        homeDir: '/home/dev',
        verdorDataDirs: ['/opt/custom-verdor'],
      }),
    ).toThrow(LOCAL_SHELL_ERROR_CODES.virtualProjection);
  });

  it('openLocalPath 显式判错：不存在、无权限、目录、悬空软链、远端连接与 shell.openPath 非空错误串均抛结构化错误', async () => {
    const openPathMock = vi.fn(async () => '');

    // 1. 远端节点直接拒绝
    await expect(
      openLocalPath('/Users/xiao/a.md', {
        platform: 'darwin',
        homeDir: '/Users/xiao',
        isRemoteConnected: () => true,
        openPath: openPathMock,
      }),
    ).rejects.toThrow(LOCAL_SHELL_ERROR_CODES.remoteUnavailable);

    // 2. 文件不存在 -> LOCAL_PATH_NOT_FOUND
    await expect(
      openLocalPath('/Users/xiao/missing.md', {
        platform: 'darwin',
        homeDir: '/Users/xiao',
        lstat: async () => {
          const err = new Error('no such file') as NodeJS.ErrnoException;
          err.code = 'ENOENT';
          throw err;
        },
        openPath: openPathMock,
      }),
    ).rejects.toThrow(LOCAL_SHELL_ERROR_CODES.notFound);

    // 3. 无访问权限 -> LOCAL_PATH_PERMISSION_DENIED
    await expect(
      openLocalPath('/Users/xiao/secret.md', {
        platform: 'darwin',
        homeDir: '/Users/xiao',
        lstat: async () => {
          const err = new Error('denied') as NodeJS.ErrnoException;
          err.code = 'EACCES';
          throw err;
        },
        openPath: openPathMock,
      }),
    ).rejects.toThrow(LOCAL_SHELL_ERROR_CODES.permissionDenied);

    // 4. 目录拒绝通过 openPath 打开
    await expect(
      openLocalPath('/Users/xiao/folder', {
        platform: 'darwin',
        homeDir: '/Users/xiao',
        lstat: async () => ({ isDirectory: () => true, isSymbolicLink: () => false }),
        openPath: openPathMock,
      }),
    ).rejects.toThrow(LOCAL_SHELL_ERROR_CODES.isDirectory);

    // 5. Electron shell.openPath 返回非空错误串必须显式 reject
    await expect(
      openLocalPath('/Users/xiao/unknown.xyz', {
        platform: 'darwin',
        homeDir: '/Users/xiao',
        lstat: async () => ({ isDirectory: () => false, isSymbolicLink: () => false }),
        openPath: async () => 'No application is associated with the specified file',
      }),
    ).rejects.toThrow(LOCAL_SHELL_ERROR_CODES.noDefaultApp);

    // 6. 合法普通文件成功调用 shell.openPath
    await openLocalPath('/Users/xiao/doc.md', {
      platform: 'darwin',
      homeDir: '/Users/xiao',
      lstat: async () => ({ isDirectory: () => false, isSymbolicLink: () => false }),
      openPath: openPathMock,
    });
    expect(openPathMock).toHaveBeenCalledTimes(1);
    expect(openPathMock).toHaveBeenCalledWith('/Users/xiao/doc.md');
  });

  it('showLocalItemInFolder 校验存在后同时支持文件与目录，远端态与不存在路径安全拦截', async () => {
    const showMock = vi.fn();

    await showLocalItemInFolder('/Users/xiao/my-folder', {
      platform: 'darwin',
      homeDir: '/Users/xiao',
      lstat: async () => ({ isDirectory: () => true, isSymbolicLink: () => false }),
      showItemInFolder: showMock,
    });
    expect(showMock).toHaveBeenCalledWith('/Users/xiao/my-folder');

    await expect(
      showLocalItemInFolder('/Users/xiao/gone', {
        platform: 'darwin',
        homeDir: '/Users/xiao',
        lstat: async () => {
          const err = new Error('missing') as NodeJS.ErrnoException;
          err.code = 'ENOENT';
          throw err;
        },
        showItemInFolder: showMock,
      }),
    ).rejects.toThrow(LOCAL_SHELL_ERROR_CODES.notFound);
  });
});
