/**
 * `[Renderer]` 幽篁桌面端高保真输入舱、光标处行内富文本编辑、三路触发器（`@`/`#`/`/`）、
 * 具名 Provider 选择器、三段式模型配置面板与会话上下文底座带模块。
 *
 * @remarks
 * 本模块运行于渲染进程（`[Renderer]`），落实 `design/0019`、`design/0030` 与 `spec/0008` 输入舱与选择器设计：
 * - 独立浮起的纯净圆角输入卡片（内部严禁 `<hr>` 与横向分割线）+ 正下方轻盈会话上下文底座带；
 * - 基于 `contentEditable` + `selectionchange` 实时 `Range` 记忆 + 中文 IME 保护的
 *   {@link InlineRichEditor}，支持 `@`（Daemon 内置文件/图片/历史对话）、`#`（插件开放扩展
 *   Plugin Mention API）与 `/`（内部指令 & Skill 兼容层），行内芯片无内部 `×` 按钮且随
 *   `Backspace` / `Delete` 原子整块删除；
 * - 具名 {@link ProviderSelectorPopover} 彻底过滤隐藏裸 `ACP` 条目并三段分组排序；
 * - 三段式 {@link ModelConfigPopover} 严格遵守 `incidents/0008` 单项局部更新与切会话脏回包守卫。
 *
 * @packageDocumentation
 */

export {
  ComposerBar,
  type ComposerBarProps,
  type ComposerSubmitOutcome,
  type LocalQueueEnqueuePayload,
  type RunningSubmitMode,
} from './ComposerBar';

export {
  ComposerDockedRim,
  DOCKED_RIM_PRIORITY,
  MAX_FLOATING_RIM_OVERHANG_PX,
  MAX_VISIBLE_DOCKED_RIM_LAYERS,
  isFloatingRimGlassSurfaceActive,
  measureFloatingRimOverhangPx,
  resolveDockedRimLayers,
  type ComposerDockedRimConfig,
  type ComposerDockedRimInput,
  type ComposerDockedRimPresentation,
  type ComposerDockedRimProps,
  type ComposerDockedRimTone,
} from './ComposerDockedRim';

export {
  applyDraftSkillSelection,
  isAuthRequiredError,
  useComposerSubmit,
  type UseComposerSubmitOptions,
  type UseComposerSubmitResult,
} from './useComposerSubmit';

export {
  InlineRichEditor,
  createInlineChipElement,
  deleteAdjacentChipAtCaret,
  insertChipIntoMarkupAtOffset,
  isImeComposingKeyEvent,
  isInlineChipNode,
  renderMarkupIntoEditor,
  serializeEditorToMarkup,
  type InlineCaretTrigger,
  type InlineChipInsertPayload,
  type InlineRichEditorHandle,
  type InlineRichEditorProps,
} from './InlineRichEditor';

export {
  ComposerAttachments,
  formatAttachmentBytes,
  type ComposerAttachmentsProps,
  type ExternalAttachmentItem,
} from './ComposerAttachments';

export {
  buildFileInlineChipPayload,
  insertFileReferenceIntoActiveComposer,
  type ComposerFileChipInput,
} from './composerFileRef';

export {
  ProviderBrandBadge,
  ProviderSelectorPopover,
  type ProviderSelectorPopoverProps,
} from './ProviderSelectorPopover';

export {
  ModelConfigPopover,
  type ContinuationTargetSelection,
  type ModelConfigPopoverProps,
} from './ModelConfigPopover';

export {
  ModelSwitchRimContent,
  type ModelSwitchRimContentProps,
  type ModelSwitchRimKind,
  type ModelSwitchRimPhase,
  type ModelSwitchRimState,
} from './ModelSwitchRimContent';

export {
  ContinuationConfirmDock,
  type ContinuationConfirmDockHandle,
  type ContinuationConfirmDockProps,
  type ContinuationDockAttachmentCandidate,
  type ContinuationDockBudget,
  type ContinuationDockExclusionSummary,
  type ContinuationDockModeChoice,
  type ContinuationDockPhase,
  type ContinuationDockPreviewRecord,
  type ContinuationDockReason,
  type ContinuationDockRecipient,
  type ContinuationDockSummaryProgress,
  type ContinuationDockTechnicalDetail,
} from './ContinuationConfirmDock';

export {
  PermissionModePopover,
  type PermissionModePopoverProps,
} from './PermissionModePopover';

export {
  useAsyncOptionSwitch,
  type UseAsyncOptionSwitchOptions,
  type UseAsyncOptionSwitchResult,
} from './useAsyncOptionSwitch';

export {
  formatGhostSuggestionPreview,
  resolveEffectivePromptSuggestion,
  type ActivePromptSuggestion,
  type PromptSuggestionSource,
  type ResolvePromptSuggestionInput,
} from './promptSuggestion';

export {
  SessionContextStrip,
  formatCompactTokenCount,
  type ContextWindowUsageInfo,
  type SessionContextStripProps,
} from './SessionContextStrip';

export {
  MentionPopover,
  type DaemonMentionItem,
  type MentionPopoverHandle,
  type MentionPopoverProps,
} from './MentionPopover';

export {
  HashMentionPopover,
  type HashMentionPopoverHandle,
  type HashMentionPopoverProps,
} from './HashMentionPopover';

export {
  SlashCommandPopover,
  buildMergedSlashCommands,
  mergeRemoteSlashCommands,
  resolveSlashCommandRoute,
  type SlashCommandDispatchKind,
  type SlashCommandEntry,
  type SlashCommandPopoverHandle,
  type SlashCommandPopoverProps,
} from './SlashCommandPopover';

export {
  ComputerHandbackBanner,
  type ComputerHandbackBannerProps,
} from './ComputerHandbackBanner';

export {
  applyPartialConfigOptionChange,
  bindSessionModelToConfigOptions,
  buildBambooConfigOptionsFromSummary,
  buildProviderCatalog,
  classifyPermissionTone,
  describePermissionMode,
  extractDraftCreateOptions,
  filterVisibleProviders,
  formatModelTriggerSummary,
  isBareAcpHarness,
  loadCachedProviderConfigOptions,
  mergeBambooChatConfigOptions,
  mergeWarmedConfigOptions,
  partitionProvidersByReadiness,
  protoConfigOptionsToSessionConfigOptions,
  resolveKnownProviderAuthMode,
  resolvePermissionModeOption,
  saveCachedProviderConfigOptions,
  splitCompositeModelValue,
  stripDuplicateModelProviderPrefix,
  type ModelTriggerSummary,
  type NamedProviderEntry,
  type PartialSessionConfigPatch,
  type PartitionedProviders,
  type PermissionModeTone,
  type SessionConfigCategory,
  type SessionConfigChoice,
  type SessionConfigOption,
} from './providerCatalog';

export {
  INLINE_REF_TOKEN_REGEX,
  bindPlainAtMentionsToMarkup,
  buildInlineRefToken,
  buildPromptWithQuotes,
  clearPluginMentionProvidersForTests,
  detectTrigger,
  extractMentionsFromMarkup,
  extractMentionsFromPrompt,
  getRegisteredPluginMentionProviders,
  isLikelyFileMentionPath,
  markupToPlainPrompt,
  parseMarkupSegments,
  parseSlashCommandInput,
  queryPluginMentionItems,
  registerPluginMentionProvider,
  resolveAtMentionTarget,
  resolveInlineChipPresentation,
  toHarnessIconKind,
  type ActiveTrigger,
  type ParseSlashCommandOptions,
  type ParsedMarkupSegment,
  type PluginMentionItem,
  type PluginMentionProvider,
  type TriggerSymbol,
} from './composerTriggers';
