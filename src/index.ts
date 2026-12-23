#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { ImpiClient } from './impi/client.js';
import { createServer } from './server.js';

const client = new ImpiClient();
serveStdio(() => createServer(client));
console.error('marcanet-mcp running on stdio');
