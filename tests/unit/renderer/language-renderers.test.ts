import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LANGUAGE_REGISTRY,
  resolveLanguageProfile,
  type SupportedLanguageId,
} from '@/components/code-editor/languages/registry';

const RENDERERS_DIR = path.resolve(
  __dirname,
  '../../../src/renderer/components/code-editor/renderers',
);

describe('language-renderers · 语言识别、CSS 存在性与零硬编码色值门禁', () => {
  it.each<[string, string | undefined, SupportedLanguageId, string]>([
    ['src/App.tsx', undefined, 'tsx', 'typescript.css'],
    ['src/utils.mts', undefined, 'typescript', 'typescript.css'],
    ['scripts/build.cjs', undefined, 'javascript', 'javascript.css'],
    ['cmd/verdor/main.go', undefined, 'go', 'go.css'],
    ['src/main.rs', undefined, 'rust', 'rust.css'],
    ['scripts/check.py', undefined, 'python', 'python.css'],
    ['Main.java', undefined, 'java', 'java.css'],
    ['App.kt', undefined, 'kotlin', 'java.css'],
    ['Program.cs', undefined, 'csharp', 'java.css'],
    ['View.swift', undefined, 'swift', 'java.css'],
    ['main.dart', undefined, 'dart', 'java.css'],
    ['engine.cpp', undefined, 'cpp', 'cpp.css'],
    ['App.vue', undefined, 'vue', 'html.css'],
    ['Widget.svelte', undefined, 'svelte', 'html.css'],
    ['styles/globals.css', undefined, 'css', 'css.css'],
    ['styles/theme.scss', undefined, 'scss', 'css.css'],
    ['package.json', undefined, 'json', 'json.css'],
    ['tsconfig.jsonc', undefined, 'jsonc', 'json.css'],
    ['.github/workflows/release.yml', undefined, 'yaml', 'yaml.css'],
    ['Cargo.toml', undefined, 'toml', 'toml.css'],
    ['.env.local', undefined, 'ini', 'toml.css'],
    ['README.md', undefined, 'markdown', 'markdown.css'],
    ['schema.sql', undefined, 'sql', 'sql.css'],
    ['Makefile', undefined, 'shell', 'shell.css'],
    ['Dockerfile.prod', undefined, 'dockerfile', 'dockerfile.css'],
    ['proto/verdor/core/v1/node.proto', undefined, 'protobuf', 'protobuf.css'],
    ['bin/tool', '#!/usr/bin/env python3', 'python', 'python.css'],
    ['bin/run', '#!/bin/bash', 'shell', 'shell.css'],
    ['unknown.xyz123', undefined, 'plaintext', 'fallback.css'],
  ])('resolves %s -> %s (%s)', (filePath, firstLine, wantId, wantCss) => {
    const profile = resolveLanguageProfile(filePath, firstLine);
    expect(profile.id).toBe(wantId);
    expect(profile.rendererCssFile).toBe(wantCss);
  });

  it('ensures every registry rendererCssFile exists and all renderers/*.css have zero hardcoded colors', () => {
    const cssFiles = fs
      .readdirSync(RENDERERS_DIR)
      .filter((f) => f.endsWith('.css'))
      .sort();
    expect(cssFiles.length).toBeGreaterThanOrEqual(19); // base.css + 18 家族 CSS

    for (const profile of LANGUAGE_REGISTRY) {
      expect(
        fs.existsSync(path.join(RENDERERS_DIR, profile.rendererCssFile)),
        `missing CSS renderer ${profile.rendererCssFile} for ${profile.id}`,
      ).toBe(true);
    }

    const forbiddenColorRe = /#(?:[0-9a-fA-F]{3,8})\b|\b(?:rgba?|hsla?)\s*\(/gi;
    for (const file of cssFiles) {
      const raw = fs.readFileSync(path.join(RENDERERS_DIR, file), 'utf8');
      const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, '');
      const matches = stripped.match(forbiddenColorRe) ?? [];
      expect(matches, `${file} contains forbidden hardcoded colors`).toEqual([]);
    }
  });
});
