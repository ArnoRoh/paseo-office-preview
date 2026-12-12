import type { PluginServerContribution } from '@getpaseo/plugin/server';
import type { PluginClientContext } from '@getpaseo/plugin/client';
import server from '../../index.server';
import client from '../../index.client';

const setup: PluginServerContribution = server;
const register: (client: PluginClientContext) => () => void = client;
