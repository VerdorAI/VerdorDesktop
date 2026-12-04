/**
 * `[Renderer]` 设置页「字体设置」分组卡片（三域字体 + 代码字号 + 代码连字 + 实时预览，对应 `design/0024`）。
 */

import * as React from 'react';
import { RotateCcw } from 'lucide-react';
import { isDefaultFontPreferences } from '@/lib/fonts';
import { cn } from '@/lib/utils';
import { useUiStore, type CodeFontScale } from '@/stores/ui.store';
import { FontFamilyCombobox } from './FontFamilyCombobox';

// ==============================
// 导出字体设置分组卡片组件
// ==============================

const CODE_SCALE_OPTIONS: ReadonlyArray<{ readonly value: CodeFontScale; readonly label: string }> = [
  { value: 'sm', label: '紧凑' },
  { value: 'md', label: '标准' },
  { value: 'lg', label: '舒展' },
];

export function FontSettingsSection() {
  const fontPreferences = useUiStore((s) => s.fontPreferences);
  const setFontPreference = useUiStore((s) => s.setFontPreference);
  const setCodeFontScale = useUiStore((s) => s.setCodeFontScale);
  const setCodeLigatures = useUiStore((s) => s.setCodeLigatures);
  const resetFontPreferences = useUiStore((s) => s.resetFontPreferences);

  const isAllDefault = isDefaultFontPreferences(fontPreferences);

  return (
    <section
      aria-label="字体设置"
      data-slot="settings-fonts-section"
      className="divide-y divide-border rounded-xl border border-border bg-card"
    >
      {/* 卡片标题栏与一键恢复默认 */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
        <div className="min-w-0 flex-1">
          <div className="text-[14.5px] font-medium text-foreground">字体设置</div>
          <div className="text-[12.5px] text-muted-foreground">
            分别为软件界面、对话内容与代码区域定制字形，修改后立即生效
          </div>
        </div>
        {!isAllDefault ? (
          <button
            type="button"
            data-slot="settings-font-reset"
            onClick={() => resetFontPreferences()}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <RotateCcw className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>恢复默认</span>
          </button>
        ) : null}
      </div>

      {/* 1. 软件界面字体 */}
      <div
        data-slot="settings-font-ui"
        className="flex flex-wrap items-center justify-between gap-3 p-4"
      >
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-medium text-foreground">软件界面字体</div>
          <div className="text-[12.5px] text-muted-foreground">
            应用于侧栏、标题栏、按钮、菜单与设置界面
          </div>
        </div>
        <FontFamilyCombobox
          domain="ui"
          value={fontPreferences.ui}
          onChange={(next) => setFontPreference('ui', next)}
          ariaLabel="选择软件界面字体"
          dataSlot="settings-font-ui"
        />
      </div>

      {/* 2. 对话输出内容字体 */}
      <div
        data-slot="settings-font-prose"
        className="flex flex-wrap items-center justify-between gap-3 p-4"
      >
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-medium text-foreground">对话输出内容字体</div>
          <div className="text-[12.5px] text-muted-foreground">
            应用于助手回复正文、思考过程、输入框与文档阅读内容
          </div>
        </div>
        <FontFamilyCombobox
          domain="prose"
          value={fontPreferences.prose}
          onChange={(next) => setFontPreference('prose', next)}
          ariaLabel="选择对话输出内容字体"
          dataSlot="settings-font-prose"
        />
      </div>

      {/* 3. 代码字体 */}
      <div
        data-slot="settings-font-code"
        className="flex flex-wrap items-center justify-between gap-3 p-4"
      >
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-medium text-foreground">代码字体</div>
          <div className="text-[12.5px] text-muted-foreground">
            应用于代码块、差异对比、终端，以及右侧 Git 与文件系统中的名称和路径
          </div>
        </div>
        <FontFamilyCombobox
          domain="code"
          value={fontPreferences.code}
          onChange={(next) => setFontPreference('code', next)}
          ariaLabel="选择代码字体"
          dataSlot="settings-font-code"
        />
      </div>

      {/* 4. 代码字号 */}
      <div
        data-slot="settings-font-code-scale"
        className="flex flex-wrap items-center justify-between gap-3 p-4"
      >
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-medium text-foreground">代码字号</div>
          <div className="text-[12.5px] text-muted-foreground">
            同步调整代码块、差异对比、终端及右侧文件列表字号
          </div>
        </div>
        <div className="inline-flex shrink-0 rounded-lg bg-muted p-0.5">
          {CODE_SCALE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              data-slot={`settings-font-code-scale-${opt.value}`}
              aria-pressed={fontPreferences.codeScale === opt.value}
              onClick={() => setCodeFontScale(opt.value)}
              className={cn(
                'rounded-md px-2.5 py-1 text-[12.5px] tx-fast cursor-pointer',
                fontPreferences.codeScale === opt.value
                  ? 'bg-card font-medium text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* 5. 代码连字 */}
      <div
        data-slot="settings-font-code-ligatures"
        className="flex flex-wrap items-center justify-between gap-3 p-4"
      >
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-medium text-foreground">代码连字</div>
          <div className="text-[12.5px] text-muted-foreground">
            将 {'=>'}、{'!=='} 等编程运算符组合为更易辨识的连字符号（需所选字体支持）
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={fontPreferences.codeLigatures}
          aria-label="代码连字"
          data-slot="settings-font-code-ligatures-switch"
          onClick={() => setCodeLigatures(!fontPreferences.codeLigatures)}
          className={cn(
            'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border p-0.5 tx-fast cursor-pointer',
            fontPreferences.codeLigatures ? 'border-primary bg-primary' : 'border-input bg-muted',
          )}
        >
          <span
            className={cn(
              'block size-4.5 rounded-full bg-card shadow-xs transition-transform duration-150',
              fontPreferences.codeLigatures ? 'translate-x-5' : 'translate-x-0',
            )}
          />
        </button>
      </div>

      {/* 6. 三合一双主题实时预览条 */}
      <div data-slot="settings-font-preview" className="bg-background/60 p-4">
        <div className="mb-2 text-[11.5px] font-medium text-muted-foreground">效果预览</div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {/* 左栏：界面标签 + 对话输出与输入预览 */}
          <div className="flex flex-col justify-between gap-2.5 rounded-lg border border-border bg-card p-3">
            <div
              className="flex items-center justify-between gap-2 border-b border-border/70 pb-2 text-[12px]"
              style={{ fontFamily: 'var(--font-ui)' }}
            >
              <span className="font-medium text-foreground">工作台 · 界面示例</span>
              <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                对话进行中
              </span>
            </div>
            <div
              className="space-y-1 text-[13.5px] leading-[1.68] text-foreground"
              style={{ fontFamily: 'var(--font-prose)' }}
            >
              <p>幽篁清影映窗纸，中英文混排示例 Reading & Writing 2026。</p>
              <p className="text-[12.5px] text-muted-foreground">
                对话正文与输入框保持一致字形，长文阅读从容舒展。
              </p>
            </div>
          </div>

          {/* 右栏：模拟文件树路径 + 代码字号与连字预览 */}
          <div className="flex flex-col justify-start gap-2.5 rounded-lg border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-2 border-b border-border/70 pb-2">
              <span className="truncate font-mono text-[length:var(--code-font-size)] text-muted-foreground">
                src/utils/format.ts
              </span>
              <span className="shrink-0 font-mono text-[length:var(--code-font-size)] text-primary">
                M
              </span>
            </div>
            <pre className="m-0 overflow-x-auto verdor-code-surface text-foreground">
              <code>{`const ok = (n: number) => n !== 0;
// 0O1lI · a === 1 -> >= <= !=`}</code>
            </pre>
          </div>
        </div>
      </div>
    </section>
  );
}
