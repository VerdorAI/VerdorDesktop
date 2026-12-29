// Original file: proto/verdor/core/v1/session.proto

import type { ContextCategory as _verdor_core_v1_ContextCategory, ContextCategory__Output as _verdor_core_v1_ContextCategory__Output } from '../../../verdor/core/v1/ContextCategory';
import type { ToolSchemaLoadMode as _verdor_core_v1_ToolSchemaLoadMode, ToolSchemaLoadMode__Output as _verdor_core_v1_ToolSchemaLoadMode__Output } from '../../../verdor/core/v1/ToolSchemaLoadMode';
import type { ContextBreakdownSubItem as _verdor_core_v1_ContextBreakdownSubItem, ContextBreakdownSubItem__Output as _verdor_core_v1_ContextBreakdownSubItem__Output } from '../../../verdor/core/v1/ContextBreakdownSubItem';
import type { Long } from '@grpc/proto-loader';

export interface ContextCategoryBreakdown {
  'category'?: (_verdor_core_v1_ContextCategory);
  'tokens'?: (number | string | Long);
  'estimated'?: (boolean);
  'toolLoadMode'?: (_verdor_core_v1_ToolSchemaLoadMode);
  'itemCount'?: (number);
  'activeCount'?: (number);
  'subItems'?: (_verdor_core_v1_ContextBreakdownSubItem)[];
}

export interface ContextCategoryBreakdown__Output {
  'category': (_verdor_core_v1_ContextCategory__Output);
  'tokens': (string);
  'estimated': (boolean);
  'toolLoadMode': (_verdor_core_v1_ToolSchemaLoadMode__Output);
  'itemCount': (number);
  'activeCount': (number);
  'subItems': (_verdor_core_v1_ContextBreakdownSubItem__Output)[];
}
