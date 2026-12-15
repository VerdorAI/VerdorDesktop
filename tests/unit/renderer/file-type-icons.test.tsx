import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CssFileIcon,
  FileTypeColorIcon,
  FolderTypeColorIcon,
  GoFileIcon,
  JsonFileIcon,
  MarkdownFileIcon,
  ProtoFileIcon,
  RustFileIcon,
  ShellFileIcon,
  TsxFileIcon,
  TypeScriptFileIcon,
  getSyncFileSymbol,
  getSyncFolderSymbol,
  loadTier2FileSymbol,
  loadTier2FolderSymbol,
  resetFileTypeIconRegistryForTests,
  resolveFileTypeKind,
  resolveFileTypeSymbolKey,
  resolveFolderSymbolKey,
} from '@/components/icons';
import { ComposerAttachments } from '@/features/composer/ComposerAttachments';
import { FileTreeEntryLeading } from '@/components/ui/file-tree';
import { GitChangeRow } from '@/features/right-side/git/GitChangeRow';

afterEach(() => {
  resetFileTypeIconRegistryForTests();
});

describe('fileTypeIconResolver · 文件与语义目录 O(1) 解析', () => {
  it('精准命中特殊文件名、AI/工程文档、包管理与容器配置', () => {
    expect(resolveFileTypeSymbolKey('Dockerfile')).toBe('docker');
    expect(resolveFileTypeSymbolKey('deploy/Dockerfile.prod')).toBe('docker');
    expect(resolveFileTypeSymbolKey('docker-compose.yml')).toBe('docker');
    expect(resolveFileTypeSymbolKey('go.mod')).toBe('go-mod');
    expect(resolveFileTypeSymbolKey('go.sum')).toBe('go-mod');
    expect(resolveFileTypeSymbolKey('Cargo.toml')).toBe('rust');
    expect(resolveFileTypeSymbolKey('Cargo.lock')).toBe('lock');
    expect(resolveFileTypeSymbolKey('package.json')).toBe('node');
    expect(resolveFileTypeSymbolKey('pnpm-lock.yaml')).toBe('pnpm');
    expect(resolveFileTypeSymbolKey('yarn.lock')).toBe('yarn');
    expect(resolveFileTypeSymbolKey('bun.lock')).toBe('bun');
    expect(resolveFileTypeSymbolKey('AGENTS.md')).toBe('markdown');
    expect(resolveFileTypeSymbolKey('CLAUDE.md')).toBe('claude');
    expect(resolveFileTypeSymbolKey('README.md')).toBe('markdown');
    expect(resolveFileTypeSymbolKey('.env')).toBe('env');
    expect(resolveFileTypeSymbolKey('.env.production.local')).toBe('env');
    expect(resolveFileTypeSymbolKey('.gitignore')).toBe('git');
    expect(resolveFileTypeSymbolKey('Makefile')).toBe('shell');
    expect(resolveFileTypeSymbolKey('tsconfig.app.json')).toBe('tsconfig');
    expect(resolveFileTypeSymbolKey('vite.config.mts')).toBe('vite');
  });

  it('精准命中复合后缀且不被单后缀吞掉', () => {
    expect(resolveFileTypeSymbolKey('types/global.d.ts')).toBe('ts-def');
    expect(resolveFileTypeSymbolKey('types/env.d.mts')).toBe('ts-def');
    expect(resolveFileTypeSymbolKey('tests/foo.test.ts')).toBe('ts-test');
    expect(resolveFileTypeSymbolKey('tests/bar.spec.tsx')).toBe('react-test');
    expect(resolveFileTypeSymbolKey('tests/legacy.spec.js')).toBe('js-test');
    expect(resolveFileTypeSymbolKey('internal/daemon/server_test.go')).toBe('test');
    expect(resolveFileTypeSymbolKey('releases/verdor-v1.tar.gz')).toBe('archive');
  });

  it('覆盖主流语言/媒体/文档/归档扩展名并兼容 Windows 路径与大小写混写', () => {
    expect(resolveFileTypeSymbolKey('C:\\Repo\\src\\App.TSX')).toBe('react-ts');
    expect(resolveFileTypeSymbolKey('C:\\Repo\\DOCKERFILE')).toBe('docker');
    expect(resolveFileTypeSymbolKey('cmd/verdor/main.go')).toBe('go');
    expect(resolveFileTypeSymbolKey('src/main.rs')).toBe('rust');
    expect(resolveFileTypeSymbolKey('scripts/train.py')).toBe('python');
    expect(resolveFileTypeSymbolKey('src/Main.java')).toBe('java');
    expect(resolveFileTypeSymbolKey('src/App.vue')).toBe('vue');
    expect(resolveFileTypeSymbolKey('proto/verdor/core/v1/session.proto')).toBe('proto');
    expect(resolveFileTypeSymbolKey('docs/spec.pdf')).toBe('pdf');
    expect(resolveFileTypeSymbolKey('assets/cover.webp')).toBe('image');
    expect(resolveFileTypeSymbolKey('assets/logo.svg')).toBe('svg');
    expect(resolveFileTypeSymbolKey('data/verdor.sqlite3')).toBe('database');
    expect(resolveFileTypeSymbolKey('fonts/inter.woff2')).toBe('font');
    expect(resolveFileTypeSymbolKey('unknown.xyz123')).toBe('generic');
    expect(resolveFileTypeSymbolKey('')).toBe('generic');
  });

  it('语义目录区分工程语义名与普通目录展开/收起态', () => {
    expect(resolveFolderSymbolKey('src')).toBe('folder-src');
    expect(resolveFolderSymbolKey('src/renderer/components', false)).toBe('folder-components');
    expect(resolveFolderSymbolKey('src/renderer/hooks', true)).toBe('folder-hooks');
    expect(resolveFolderSymbolKey('src/renderer/stores')).toBe('folder-stores');
    expect(resolveFolderSymbolKey('src/renderer/features')).toBe('folder-features');
    expect(resolveFolderSymbolKey('tests/unit')).toBe('folder-default');
    expect(resolveFolderSymbolKey('tests/unit', true)).toBe('folder-open');
    expect(resolveFolderSymbolKey('tests')).toBe('folder-tests');
    expect(resolveFolderSymbolKey('proto/')).toBe('folder-proto');
    expect(resolveFolderSymbolKey('.github')).toBe('folder-github');
    expect(resolveFolderSymbolKey('node_modules')).toBe('folder-node-modules');
    expect(resolveFolderSymbolKey('C:\\Repo\\docs\\')).toBe('folder-docs');
    expect(resolveFolderSymbolKey('custom-dir', false)).toBe('folder-default');
    expect(resolveFolderSymbolKey('custom-dir', true)).toBe('folder-open');
  });
});

describe('FileTypeColorIcon & FolderTypeColorIcon · 分层渲染与向后兼容', () => {
  it('Tier 1 高频文件与核心目录 0ms 同步渲染并输出规范 data-* 属性', () => {
    const goHtml = renderToStaticMarkup(<FileTypeColorIcon filePath="cmd/verdor/main.go" size={14} />);
    expect(goHtml).toContain('<svg');
    expect(goHtml).toContain('data-slot="file-type-icon"');
    expect(goHtml).toContain('data-icon-key="go"');
    expect(goHtml).toContain('data-icon-tier="tier1"');
    expect(goHtml).toContain('width="14"');

    const srcDirHtml = renderToStaticMarkup(
      <FolderTypeColorIcon folderPath="src" open={false} size={14} />,
    );
    expect(srcDirHtml).toContain('<svg');
    expect(srcDirHtml).toContain('data-slot="folder-type-icon"');
    expect(srcDirHtml).toContain('data-icon-key="folder-src"');
    expect(srcDirHtml).toContain('data-icon-tier="tier1"');
    expect(srcDirHtml).toContain('data-folder-open="false"');

    const openPlainDirHtml = renderToStaticMarkup(
      <FolderTypeColorIcon folderPath="misc-workspace" open size={14} />,
    );
    expect(openPlainDirHtml).toContain('data-icon-key="folder-open"');
    expect(openPlainDirHtml).toContain('data-icon-tier="tier1"');
    expect(openPlainDirHtml).toContain('data-folder-open="true"');
  });

  it('Tier 2 长尾文件与目录未加载前呈现柔和兜底，异步加载后写入缓存同步切换 tier2', async () => {
    expect(getSyncFileSymbol('java')).toBeNull();
    const fallbackHtml = renderToStaticMarkup(<FileTypeColorIcon filePath="src/Main.java" size={16} />);
    expect(fallbackHtml).toContain('data-icon-key="java"');
    expect(fallbackHtml).toContain('data-icon-tier="fallback"');

    const loadedFile = await loadTier2FileSymbol('java');
    expect(loadedFile).not.toBeNull();
    expect(loadedFile?.tier).toBe('tier2');

    const readyFileHtml = renderToStaticMarkup(<FileTypeColorIcon filePath="src/Main.java" size={16} />);
    expect(readyFileHtml).toContain('data-icon-key="java"');
    expect(readyFileHtml).toContain('data-icon-tier="tier2"');

    expect(getSyncFolderSymbol('folder-stores')).toBeNull();
    const folderFallbackHtml = renderToStaticMarkup(
      <FolderTypeColorIcon folderPath="src/renderer/stores" size={14} />,
    );
    expect(folderFallbackHtml).toContain('data-icon-key="folder-stores"');
    expect(folderFallbackHtml).toContain('data-icon-tier="fallback"');

    const loadedFolder = await loadTier2FolderSymbol('folder-stores');
    expect(loadedFolder).not.toBeNull();
    expect(loadedFolder?.tier).toBe('tier2');

    const readyFolderHtml = renderToStaticMarkup(
      <FolderTypeColorIcon folderPath="src/renderer/stores" size={14} />,
    );
    expect(readyFolderHtml).toContain('data-icon-key="folder-stores"');
    expect(readyFolderHtml).toContain('data-icon-tier="tier2"');
  });

  it('未知扩展名回退柔和圆角通用占位，浅色白名单附带对比度微调类', () => {
    const unknownHtml = renderToStaticMarkup(<FileTypeColorIcon filePath="mystery.neverknown" />);
    expect(unknownHtml).toContain('data-icon-key="generic"');
    expect(unknownHtml).toContain('data-icon-tier="fallback"');

    const jsonHtml = renderToStaticMarkup(<FileTypeColorIcon filePath="package.json" />);
    expect(jsonHtml).toContain('data-icon-key="node"');
    expect(jsonHtml).toContain('dark:drop-shadow-none');
  });

  it('100% 向后兼容 resolveFileTypeKind、旧版 kind 枚举与 9 个快捷别名组件', () => {
    expect(resolveFileTypeKind('src/App.tsx')).toBe('tsx');
    expect(resolveFileTypeKind('src/index.ts')).toBe('ts');
    expect(resolveFileTypeKind('main.go')).toBe('go');
    expect(resolveFileTypeKind('lib.rs')).toBe('rust');
    expect(resolveFileTypeKind('config.jsonc')).toBe('json');
    expect(resolveFileTypeKind('README.md')).toBe('markdown');
    expect(resolveFileTypeKind('theme.scss')).toBe('css');
    expect(resolveFileTypeKind('Makefile')).toBe('shell');
    expect(resolveFileTypeKind('core.proto')).toBe('proto');
    expect(resolveFileTypeKind('archive.zip')).toBe('generic');

    const aliases: Array<[React.ReactElement, string]> = [
      [<TypeScriptFileIcon key="ts" />, 'ts'],
      [<TsxFileIcon key="tsx" />, 'react-ts'],
      [<GoFileIcon key="go" />, 'go'],
      [<RustFileIcon key="rust" />, 'rust'],
      [<JsonFileIcon key="json" />, 'json'],
      [<MarkdownFileIcon key="md" />, 'markdown'],
      [<CssFileIcon key="css" />, 'css'],
      [<ShellFileIcon key="sh" />, 'shell'],
      [<ProtoFileIcon key="proto" />, 'proto'],
    ];

    for (const [element, expectedKey] of aliases) {
      const html = renderToStaticMarkup(element);
      expect(html).toContain('data-slot="file-type-icon"');
      expect(html).toContain(`data-icon-key="${expectedKey}"`);
      expect(html).toContain('data-icon-tier="tier1"');
    }
  });

  it('0069 · 右侧附件栈最多展示三张缩略图，数量保留全部，清空后不占位', () => {
    const files = Array.from({ length: 5 }, (_, i) => ({
      id: String(i), kind: 'image' as const, name: `image-${i}.png`, sizeLabel: '2 KB', previewUrl: `blob:test-${i}`,
    }));
    const render = (count: number) => renderToStaticMarkup(<ComposerAttachments externalFiles={files.slice(0, count)} />);
    expect(render(0)).toBe('');
    expect(render(1)).toContain('查看 1 个附件');
    const stack = render(5);
    expect(stack).toContain('data-slot="composer-attachment-stack"');
    expect(stack).toContain('查看 5 个附件');
    expect(stack.match(/<img /g)).toHaveLength(3);
    expect(stack).not.toContain('composer-attachments-tray');
  });

  it('业务消费面：GitChangeRow 保留 grayscale 灰化，ComposerAttachments 渲染文件类型彩标', () => {
    const gitRowHtml = renderToStaticMarkup(
      <GitChangeRow
        file={{
          path: 'src/renderer/app/App.tsx',
          status: 'M',
          staged: false,
          added: 3,
          removed: 1,
        }}
        active={false}
        onSelect={() => {}}
      />,
    );
    expect(gitRowHtml).toContain('data-slot="file-type-icon"');
    expect(gitRowHtml).toContain('data-icon-key="react-ts"');
    expect(gitRowHtml).toContain('grayscale');

    const attachmentsHtml = renderToStaticMarkup(
      <ComposerAttachments
        externalFiles={[
          { id: 'f1', kind: 'file', name: 'architecture.pdf', sizeLabel: '214 KB' },
          { id: 'f2', kind: 'file', name: 'bundle.zip', sizeLabel: '1.2 MB' },
        ]}
      />,
    );
    expect(attachmentsHtml).toContain('data-icon-key="pdf"');
    expect(attachmentsHtml).toContain('data-icon-key="archive"');
  });

  it('FileTree 目录节点渲染 data-slot="folder-type-icon" 且保留 Chevron 折叠控制', () => {
    const collapsedDirHtml = renderToStaticMarkup(
      <FileTreeEntryLeading isFolder expanded={false} path="src" />,
    );
    expect(collapsedDirHtml).toContain('data-slot="folder-type-icon"');
    expect(collapsedDirHtml).toContain('data-icon-key="folder-src"');
    expect(collapsedDirHtml).toContain('data-folder-open="false"');
    expect(collapsedDirHtml).toContain('lucide-chevron-right');

    const expandedPlainDirHtml = renderToStaticMarkup(
      <FileTreeEntryLeading isFolder expanded path="scratch-notes" />,
    );
    expect(expandedPlainDirHtml).toContain('data-slot="folder-type-icon"');
    expect(expandedPlainDirHtml).toContain('data-icon-key="folder-open"');
    expect(expandedPlainDirHtml).toContain('data-folder-open="true"');
    expect(expandedPlainDirHtml).toContain('lucide-chevron-right');
    expect(expandedPlainDirHtml).toContain('rotate-90');

    const fileHtml = renderToStaticMarkup(
      <FileTreeEntryLeading isFolder={false} expanded={false} path="proto/verdor/core/v1/session.proto" />,
    );
    expect(fileHtml).toContain('data-slot="file-type-icon"');
    expect(fileHtml).toContain('data-icon-key="proto"');
    expect(fileHtml).not.toContain('lucide-chevron');
  });

  it('Tier 2 并发加载共享同一在途解析结果且不抛错', async () => {
    const [a, b, unknown] = await Promise.all([
      loadTier2FileSymbol('kotlin'),
      loadTier2FileSymbol('kotlin'),
      loadTier2FileSymbol('definitely-not-a-tier2-key'),
    ]);
    expect(a).not.toBeNull();
    expect(b).toBe(a);
    expect(a?.tier).toBe('tier2');
    expect(unknown).toBeNull();
  });
});
