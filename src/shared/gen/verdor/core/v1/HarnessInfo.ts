// Original file: proto/verdor/core/v1/common.proto

import type { HarnessKind as _verdor_core_v1_HarnessKind, HarnessKind__Output as _verdor_core_v1_HarnessKind__Output } from '../../../verdor/core/v1/HarnessKind';
import type { HarnessCapabilities as _verdor_core_v1_HarnessCapabilities, HarnessCapabilities__Output as _verdor_core_v1_HarnessCapabilities__Output } from '../../../verdor/core/v1/HarnessCapabilities';
import type { HarnessGroup as _verdor_core_v1_HarnessGroup, HarnessGroup__Output as _verdor_core_v1_HarnessGroup__Output } from '../../../verdor/core/v1/HarnessGroup';
import type { HarnessCatalogTier as _verdor_core_v1_HarnessCatalogTier, HarnessCatalogTier__Output as _verdor_core_v1_HarnessCatalogTier__Output } from '../../../verdor/core/v1/HarnessCatalogTier';
import type { HarnessInstallState as _verdor_core_v1_HarnessInstallState, HarnessInstallState__Output as _verdor_core_v1_HarnessInstallState__Output } from '../../../verdor/core/v1/HarnessInstallState';
import type { HarnessAuthState as _verdor_core_v1_HarnessAuthState, HarnessAuthState__Output as _verdor_core_v1_HarnessAuthState__Output } from '../../../verdor/core/v1/HarnessAuthState';
import type { HarnessAuthMethod as _verdor_core_v1_HarnessAuthMethod, HarnessAuthMethod__Output as _verdor_core_v1_HarnessAuthMethod__Output } from '../../../verdor/core/v1/HarnessAuthMethod';
import type { HarnessMultiAccountSupport as _verdor_core_v1_HarnessMultiAccountSupport, HarnessMultiAccountSupport__Output as _verdor_core_v1_HarnessMultiAccountSupport__Output } from '../../../verdor/core/v1/HarnessMultiAccountSupport';
import type { HarnessAccountSummary as _verdor_core_v1_HarnessAccountSummary, HarnessAccountSummary__Output as _verdor_core_v1_HarnessAccountSummary__Output } from '../../../verdor/core/v1/HarnessAccountSummary';

export interface HarnessInfo {
  'kind'?: (_verdor_core_v1_HarnessKind);
  'id'?: (string);
  'displayName'?: (string);
  'available'?: (boolean);
  'version'?: (string);
  'unavailableReason'?: (string);
  'capabilities'?: (_verdor_core_v1_HarnessCapabilities | null);
  'protocol'?: (string);
  'group'?: (_verdor_core_v1_HarnessGroup);
  'tier'?: (_verdor_core_v1_HarnessCatalogTier);
  'iconKey'?: (string);
  'installState'?: (_verdor_core_v1_HarnessInstallState);
  'authState'?: (_verdor_core_v1_HarnessAuthState);
  'authMethods'?: (_verdor_core_v1_HarnessAuthMethod)[];
  'supportsLogout'?: (boolean);
  'isCustom'?: (boolean);
  'installHint'?: (string);
  'homepageUrl'?: (string);
  'supportsOnDemandLaunch'?: (boolean);
  'onDemandRunner'?: (string);
  'resolvedBinary'?: (string);
  'installedSource'?: (string);
  'supportsManagedInstall'?: (boolean);
  'managedVersion'?: (string);
  'latestRegistryVersion'?: (string);
  'hasSystemBinary'?: (boolean);
  'multiAccountSupport'?: (_verdor_core_v1_HarnessMultiAccountSupport);
  'defaultAccountId'?: (string);
  'accounts'?: (_verdor_core_v1_HarnessAccountSummary)[];
}

export interface HarnessInfo__Output {
  'kind': (_verdor_core_v1_HarnessKind__Output);
  'id': (string);
  'displayName': (string);
  'available': (boolean);
  'version': (string);
  'unavailableReason': (string);
  'capabilities': (_verdor_core_v1_HarnessCapabilities__Output | null);
  'protocol': (string);
  'group': (_verdor_core_v1_HarnessGroup__Output);
  'tier': (_verdor_core_v1_HarnessCatalogTier__Output);
  'iconKey': (string);
  'installState': (_verdor_core_v1_HarnessInstallState__Output);
  'authState': (_verdor_core_v1_HarnessAuthState__Output);
  'authMethods': (_verdor_core_v1_HarnessAuthMethod__Output)[];
  'supportsLogout': (boolean);
  'isCustom': (boolean);
  'installHint': (string);
  'homepageUrl': (string);
  'supportsOnDemandLaunch': (boolean);
  'onDemandRunner': (string);
  'resolvedBinary': (string);
  'installedSource': (string);
  'supportsManagedInstall': (boolean);
  'managedVersion': (string);
  'latestRegistryVersion': (string);
  'hasSystemBinary': (boolean);
  'multiAccountSupport': (_verdor_core_v1_HarnessMultiAccountSupport__Output);
  'defaultAccountId': (string);
  'accounts': (_verdor_core_v1_HarnessAccountSummary__Output)[];
}
