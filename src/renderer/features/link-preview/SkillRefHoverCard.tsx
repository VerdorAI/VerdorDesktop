/**
 * `[Renderer]` 工作流技能行内标签（`skill:<name>`）无头悬浮预览卡片模块（`design/0057` · `design/0095`）。
 *
 * @remarks
 * 从当前工作区技能目录（{@link useWorkspaceStore} `skills`）与活跃会话斜杠技能清单中解析技能简介、
 * 作用域归属与本地 `SKILL.md` 说明路径；当技能具备本地文件时提供一键在右侧文件预览面板查看说明。
 */

import * as React from 'react';
import { BookOpen, Sparkles } from 'lucide-react';
import type { SkillInfo__Output, SlashCommandInfo__Output } from '@shared/types/index';
import { parseSkillRefTargetKey } from '@/features/composer/composerTriggers';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 导出技能预览元数据查询与悬浮卡片契约
// ==============================

/**
 * 供悬浮卡片与点击直开共用的解析后技能元数据。
 */
export interface ResolvedSkillChipInfo {
  /** 纯净展示技能名（不含前导 `/` 或 `skill:` 前缀）。 */
  readonly skillName: string;
  /** 精确调用命令名（如 `git-commit` 或 Pi 原生 `skill:git-commit`）。 */
  readonly invokeCommand: string;
  /** 技能简介说明；暂无说明时为空串。 */
  readonly description: string;
  /** 归属作用域标识（`'project' | 'plugin' | 'global' | 'engine'`）。 */
  readonly scope: 'project' | 'plugin' | 'global' | 'engine';
  /** 本地 `SKILL.md` 文件路径（若由工作区/全局/插件托管则返回，供一键查阅）。 */
  readonly path: string;
  /** 在当前会话中是否启用（未知或引擎直接下发时默认为 `true`）。 */
  readonly enabled: boolean;
}

/**
 * {@link SkillRefHoverCard} 组件属性。
 */
export interface SkillRefHoverCardProps {
  /** 技能芯片目标键（如 `skill:git-commit` 或 `skill:skill:git-commit`）。 */
  readonly targetKey: string;
  /** 可选自定义展示名（兜底用）。 */
  readonly label?: string;
  /** 点击「查看技能说明」时的自定义回调；省略时默认打开右侧文件预览面板。 */
  readonly onOpenSkillDoc?: (skillPath: string) => void;
  /** 追加至卡片根元素的自定义样式类名。 */
  readonly className?: string;
}

/**
 * 在工作区技能目录与斜杠技能清单中按名称查找匹配的技能元信息（忽略大小写与 `skill:` 前缀差异）。
 */
export function resolveSkillChipInfo(
  targetKey: string,
  skills: readonly SkillInfo__Output[],
  slashCommands?: readonly SlashCommandInfo__Output[],
  availableCommands?: readonly SlashCommandInfo__Output[],
): ResolvedSkillChipInfo {
  const parsed = parseSkillRefTargetKey(targetKey);
  const needle = parsed.skillName.toLowerCase();
  const invokeNeedle = parsed.invokeCommand.toLowerCase();

  const matchedSkill = skills.find((item) => {
    const clean = item.name.trim().replace(/^\/+/, '');
    const inner = parseSkillRefTargetKey(clean).skillName.toLowerCase();
    return inner === needle || clean.toLowerCase() === invokeNeedle;
  });

  if (matchedSkill) {
    const rawScope = (matchedSkill.scope || '').trim().toLowerCase();
    const scope: ResolvedSkillChipInfo['scope'] =
      rawScope === 'project' || rawScope === 'workspace'
        ? 'project'
        : rawScope === 'plugin'
          ? 'plugin'
          : 'global';
    return {
      skillName: matchedSkill.name.trim() || parsed.skillName,
      invokeCommand: parsed.invokeCommand || matchedSkill.name.trim(),
      description: (matchedSkill.description || '').trim(),
      scope,
      path: (matchedSkill.path || '').trim(),
      enabled: matchedSkill.enabled !== false,
    };
  }

  const allCommands = [...(availableCommands ?? []), ...(slashCommands ?? [])];
  const matchedSlash = allCommands.find((cmd) => {
    const src = (cmd.source || '').trim().toLowerCase();
    if (src !== 'skill') return false;
    const clean = cmd.name.trim().replace(/^\/+/, '');
    const inner = parseSkillRefTargetKey(clean).skillName.toLowerCase();
    return inner === needle || clean.toLowerCase() === invokeNeedle;
  });

  return {
    skillName: parsed.skillName || targetKey,
    invokeCommand: parsed.invokeCommand || parsed.skillName,
    description: (matchedSlash?.description || '').trim(),
    scope: 'engine',
    path: '',
    enabled: matchedSlash ? matchedSlash.available !== false : true,
  };
}

// ==============================
// 导出技能行内标签悬浮预览卡片组件
// ==============================

/**
 * `[Renderer]` 面向 `skill:<name>` 行内芯片与对话 Label 的无头悬浮预览卡片。
 */
export const SkillRefHoverCard = React.memo(function SkillRefHoverCard({
  targetKey,
  label,
  onOpenSkillDoc,
  className,
}: SkillRefHoverCardProps) {
  const { t } = useAppTranslation('composer');
  const skills = useWorkspaceStore((s) => s.skills);
  const slashCommands = useWorkspaceStore((s) => s.slashCommands);
  const availableCommands = useSessionStore((s) => s.view.availableCommands);

  const info = React.useMemo(
    () => resolveSkillChipInfo(targetKey, skills, slashCommands, availableCommands),
    [availableCommands, slashCommands, skills, targetKey],
  );

  const displayName = label?.trim() || info.skillName;
  const scopeLabel =
    info.scope === 'project'
      ? t('sessionSkills.scopeProject')
      : info.scope === 'plugin'
        ? t('sessionSkills.scopePlugin')
        : info.scope === 'global'
          ? t('sessionSkills.scopeGlobal')
          : t('sessionSkills.scopeEngine');

  const handleOpenDoc = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();
      if (!info.path) return;
      if (onOpenSkillDoc) {
        onOpenSkillDoc(info.path);
        return;
      }
      useWorkspaceStore.getState().openRightSideForFile(info.path);
    },
    [info.path, onOpenSkillDoc],
  );

  return (
    <div
      data-slot="skill-ref-hover-card"
      className={cn(
        'popover-glass w-72 space-y-2 rounded-xl border p-3 text-popover-foreground shadow-lg select-none',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Sparkles
            className="size-3.5 shrink-0 text-[var(--label-skill,var(--emphasis))]"
            strokeWidth={1.85}
            aria-hidden="true"
          />
          <span className="truncate text-[13px] font-medium text-foreground">
            {displayName}
          </span>
        </div>
        <span className="shrink-0 rounded-md bg-muted/80 px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
          {scopeLabel}
        </span>
      </div>

      <p className="line-clamp-3 text-[12px] leading-relaxed text-muted-foreground">
        {info.description || t('sessionSkills.hoverNoDescription')}
      </p>

      {!info.enabled ? (
        <p className="text-[11px] text-amber">
          {t('sessionSkills.hoverDisabledHint')}
        </p>
      ) : null}

      {info.path ? (
        <div className="flex items-center justify-end pt-0.5">
          <button
            type="button"
            data-slot="skill-ref-open-doc"
            onClick={handleOpenDoc}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium text-[var(--label-skill,var(--emphasis))] tx-fast hover:bg-accent/70"
          >
            <BookOpen className="size-3 shrink-0" strokeWidth={1.8} aria-hidden="true" />
            <span>{t('sessionSkills.hoverOpenDoc')}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
});
SkillRefHoverCard.displayName = 'SkillRefHoverCard';
