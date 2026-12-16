import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function collectCssFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const abs = join(dir, entry);
    const stat = statSync(abs);
    if (stat.isDirectory()) {
      results.push(...collectCssFiles(abs));
    } else if (entry.endsWith('.css')) {
      results.push(abs);
    }
  }
  return results;
}

describe('BUG 0151 · 全仓 CSS 严禁将 -webkit-backdrop-filter / -webkit-background-clip 置于标准属性之后', () => {
  it('所有渲染层 CSS 声明块中标准 backdrop-filter 与 background-clip 均位于 -webkit- 前缀之后（防止 LightningCSS 抹除）', () => {
    const cssFiles = collectCssFiles(resolve(process.cwd(), 'src/renderer'));
    const offenders: string[] = [];

    for (const absPath of cssFiles) {
      const content = readFileSync(absPath, 'utf8');
      const blocks = content.match(/\{[^{}]*\}/g) ?? [];
      for (const block of blocks) {
        for (const prop of ['backdrop-filter', 'background-clip'] as const) {
          const prefixedRe = new RegExp(`-webkit-${prop}\\s*:`, 'g');
          const stdRe = new RegExp(`(?<!-webkit-)(?<![a-zA-Z0-9-])${prop}\\s*:`, 'g');
          let lastPrefixed = -1;
          let m: RegExpExecArray | null;
          while ((m = prefixedRe.exec(block)) !== null) {
            lastPrefixed = m.index;
          }
          let firstStd = -1;
          while ((m = stdRe.exec(block)) !== null) {
            if (firstStd === -1) firstStd = m.index;
          }
          if (lastPrefixed !== -1 && firstStd !== -1 && lastPrefixed > firstStd) {
            offenders.push(`${absPath}: -webkit-${prop} 出现在标准 ${prop} 之后`);
          }
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});
