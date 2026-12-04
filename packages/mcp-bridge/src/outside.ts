#!/usr/bin/env node
/**
 * AppuBot's MCP mode: a stdio MCP server an MCP client on this computer starts (Settings › API gives the config: the
 * app's own binary run as Node, `ELECTRON_RUN_AS_NODE=1`). Env:
 *   APPUBOT_MCP_ACCESS  the app's `mcp-access.json` (where its API is, and the key), there while MCP is on
 * The file is read again for every call, so a restarted app (a new port) or a switch turned on later just works.
 */
import { readFileSync } from 'node:fs';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createOutsideServer, type OutsideAccess } from './outsideServer';

const file = process.env.APPUBOT_MCP_ACCESS ?? '';
const log = (...a: unknown[]) => process.stderr.write(`[appubot-mcp] ${a.map(String).join(' ')}\n`);

function access(): OutsideAccess {
  let raw: Partial<OutsideAccess>;
  try { raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<OutsideAccess>; }
  catch { throw new Error('MCP is off in AppuBot. Turn it on in AppuBot › Settings › API.'); }
  if (typeof raw.url !== 'string' || typeof raw.key !== 'string') throw new Error('MCP is off in AppuBot. Turn it on in AppuBot › Settings › API.');
  return { url: raw.url, key: raw.key };
}

async function main(): Promise<void> {
  if (!file) log('APPUBOT_MCP_ACCESS is not set: copy the config from AppuBot › Settings › API');
  const server = createOutsideServer(access);
  await server.connect(new StdioServerTransport());
  log('ready');
  const bye = () => process.exit(0);
  process.on('SIGINT', bye); process.on('SIGTERM', bye);
  process.stdin.on('end', bye);
}
main().catch((e) => { log('fatal', e); process.exit(1); });
