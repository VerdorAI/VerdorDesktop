import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  findVerdorDaemonBinary,
  resolveBundledDaemonBinary,
} from '../../../src/main/daemon/locator';
import { fetchBatchUpdateCheck } from '../../../src/main/updater/batch-check';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-locator-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  delete process.env.VERDOR_DAEMON_BIN;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Bundled daemon locator & /update/api/v1/check-batch client', () => {
  it('resolves bundled binary in resourcesPath/bin and rejects symlinks', () => {
    const resDir = makeTempDir();
    const binDir = path.join(resDir, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const binName = process.platform === 'win32' ? 'verdor.exe' : 'verdor';
    const realTarget = path.join(resDir, 'actual-binary');
    fs.writeFileSync(realTarget, '#!/bin/sh\necho ok\n', { mode: 0o755 });

    const bundledPath = path.join(binDir, binName);
    fs.symlinkSync(realTarget, bundledPath);
    // 安全红线：resourcesPath/bin 中的符号链接必须被拒绝
    expect(resolveBundledDaemonBinary(resDir)).toBeNull();

    fs.unlinkSync(bundledPath);
    fs.copyFileSync(realTarget, bundledPath);
    fs.chmodSync(bundledPath, 0o755);
    expect(resolveBundledDaemonBinary(resDir)).toBe(bundledPath);

    // 显式环境变量覆盖优先级高于内置路径
    process.env.VERDOR_DAEMON_BIN = realTarget;
    expect(findVerdorDaemonBinary([], { resourcesPath: resDir })).toBe(realTarget);
  });

  it('parses /check-batch desktop + external service updates and degrades silently on failure', async () => {
    const okOutcome = await fetchBatchUpdateCheck({
      desktopVersion: '0.1.0',
      serviceVersion: '0.1.0',
      isExternalService: true,
      coreProtocolVersion: 1,
      updateOrigin: 'https://verdor.dev',
      fetcher: async (input) => {
        const url = String(input);
        expect(url).toContain('/update/api/v1/check-batch');
        expect(url).toContain('apps=desktop%3A0.1.0%2Cdaemon%3A0.1.0');
        return new Response(
          JSON.stringify({
            results: [
              {
                app: 'desktop',
                has_update: true,
                latest_version: '0.2.0',
                mandatory: false,
                html_url: 'https://github.com/VerdorAI/Verdor/releases/tag/v0.2.0',
              },
              {
                app: 'daemon',
                has_update: true,
                latest_version: '0.2.0',
                mandatory: true,
                html_url: 'https://github.com/VerdorAI/Verdor/releases/tag/v0.2.0',
              },
            ],
          }),
          { status: 200 },
        );
      },
    });

    expect(okOutcome.ok).toBe(true);
    expect(okOutcome.desktop.status).toBe('available');
    expect(okOutcome.desktop.latestVersion).toBe('0.2.0');
    expect(okOutcome.service?.hasUpdate).toBe(true);
    expect(okOutcome.service?.isExternalNode).toBe(true);
    expect(okOutcome.service?.mandatory).toBe(true);

    const failOutcome = await fetchBatchUpdateCheck({
      desktopVersion: '0.1.0',
      serviceVersion: '0.1.0',
      isExternalService: false,
      fetcher: async () => {
        throw new Error('simulated timeout');
      },
    });
    expect(failOutcome.ok).toBe(false);
    expect(failOutcome.desktop.status).toBe('error');
    expect(failOutcome.service?.hasUpdate).toBe(false);
  });
});
