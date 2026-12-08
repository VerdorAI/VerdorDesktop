import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

interface DeprecatedSidecarModule {
  DEFAULT_ED25519_PUBKEY_B64: string;
  DEPRECATION_NOTICE: string;
  prepareDaemonSidecar: (options?: {
    logger?: Pick<Console, 'warn' | 'log'>;
  }) => Promise<{ deprecated: boolean; notice: string }>;
}

const SCRIPT_URL = pathToFileURL(
  path.resolve(process.cwd(), 'scripts', 'prepare-daemon-sidecar.mjs'),
).href;

describe('sidecar decoupling & deprecated prepare-daemon-sidecar script', () => {
  it('removes resources/bin from electron-builder.yml and decouples package.json & release.yml', () => {
    const ebYml = fs.readFileSync(path.resolve(process.cwd(), 'electron-builder.yml'), 'utf8');
    expect(ebYml).not.toContain('resources/bin');

    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'),
    ) as { scripts?: Record<string, string>; verdor?: Record<string, unknown> };
    expect(pkg.scripts?.['pack:dir']).toBe('pnpm run build && electron-builder --dir');
    expect(pkg.scripts?.['prepare:daemon']).toBeUndefined();
    expect(pkg.verdor?.daemonVersion).toBeUndefined();

    const releaseYml = fs.readFileSync(
      path.resolve(process.cwd(), '.github/workflows/release.yml'),
      'utf8',
    );
    expect(releaseYml).not.toContain('prepare:daemon');
    expect(releaseYml).not.toContain('resources/bin');
    expect(releaseYml).not.toContain('VerdorDaemon');
  });

  it('keeps prepare-daemon-sidecar.mjs as a harmless deprecation notice without writing resources/bin', async () => {
    const mod = (await import(SCRIPT_URL)) as DeprecatedSidecarModule;
    expect(mod.DEFAULT_ED25519_PUBKEY_B64).toBe('kgKB2NJ0Ue+V+4LeuSY1qygPvE0Us91iQGr3jLF8KUI=');

    const warnings: string[] = [];
    const result = await mod.prepareDaemonSidecar({
      logger: {
        warn: (msg: string) => warnings.push(msg),
        log: (msg: string) => warnings.push(msg),
      },
    });
    expect(result.deprecated).toBe(true);
    expect(result.notice).toContain('~/.verdor/bin/');
    expect(warnings.length).toBe(1);
  });
});
