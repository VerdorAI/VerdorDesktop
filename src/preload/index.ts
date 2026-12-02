import { contextBridge } from 'electron';
import type { ZephyrDesktopApi } from '../shared/contracts/desktop-api';
import { backgroundApi } from './namespaces/background.api';
import { configApi } from './namespaces/config.api';
import { connectionApi } from './namespaces/connection.api';
import { hubApi } from './namespaces/hub.api';
import { pluginApi } from './namespaces/plugin.api';
import { sessionApi } from './namespaces/session.api';
import { workspaceApi } from './namespaces/workspace.api';

const zephyrApi: ZephyrDesktopApi = {
  ...connectionApi,
  ...sessionApi,
  ...backgroundApi,
  ...workspaceApi,
  ...configApi,
  ...hubApi,
  ...pluginApi,
};

contextBridge.exposeInMainWorld('zephyr', zephyrApi);
