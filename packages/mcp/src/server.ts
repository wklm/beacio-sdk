import { createRequire } from 'node:module';
import { z } from 'zod';
import { CallToolRequestSchema, ListToolsRequestSchema, ToolSchema } from '@modelcontextprotocol/sdk/types.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { failureInfo, failureSchema } from './errors.js';
import type { Problem } from './errors.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ToolInputError } from './tools/_common.js';
import { ALL_TOOLS, filterTools } from './tool-registry.js';
import type { ToolEntry } from './tool-registry.js';
import { registerResources } from './resources/index.js';
import type { ParsedFlags } from './modes.js';
import './data/validate.js'; // validates bundled JSON at import time

const require = createRequire(import.meta.url);
const { version: SERVER_VERSION } = require('../package.json') as { version: string };

export const SERVER_NAME = '@beacio/mcp';
export { SERVER_VERSION };

/** Options for buildServer: the flags that pick the tools. */
export interface BuildServerOptions {
  flags?: ParsedFlags;
}

/**
 * Build the MCP server with all tools registered.
 * Tools are filtered by the provided ParsedFlags (mode, read-only, local-only, experimental).
 * Exported for unit tests; cli.ts wires it to a stdio transport.
 */
export function buildServer(opts: BuildServerOptions = {}): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  const flags: ParsedFlags = opts.flags ?? { mode: 'consumer', readOnly: false, localOnly: false, experimentalTools: [] };
  const tools = filterTools(ALL_TOOLS, flags);

  // The SDK's high-level callback runs only after input validation. Use its
  // public protocol handlers so schema errors also return a redacted remedy.
  const entries = tools.map(describe);
  server.server.registerCapabilities({ tools: {} });
  server.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: entries.map(entry => entry.definition),
  }));
  server.server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const entry = entries.find(item => item.definition.name === params.name);
    if (!entry || params.task) {return reject('invalid_arguments', 'List the available tools and call one without a task.');}
    try {
      const checked = entry.input.safeParse(params.arguments ?? {});
      if (!checked.success) {
        // Never echo raw issue messages, extra keys, unknown paths or source text.
        const fields = Object.keys(entry.input.shape).join(', ');
        return reject('invalid_arguments', fields
          ? 'Check the input schema, sizes and allowed values for ' + fields + '.'
          : 'Call this tool without arguments.');
      }
      const result = await entry.tool.run(checked.data);
      const output = entry.output.safeParse(result);
      if (!output.success) {return reject('internal_error');}
      return reply(output.data, false);
    } catch (error) {
      return error instanceof ToolInputError ? reject(error.code, error.message) : reject('internal_error');
    }
  });

  registerResources(server);
  return server;
}

function describe(tool: ToolEntry) {
  const input = z.strictObject(tool.inputSchema);
  const output = z.object(tool.outputSchema ?? {});
  const definition = ToolSchema.parse({
    name: tool.name, title: tool.title, description: tool.description,
    inputSchema: { ...z.toJSONSchema(input, { target: 'draft-7', io: 'input' }), type: 'object' },
    outputSchema: { ...z.toJSONSchema(z.union([output, failureSchema]), { target: 'draft-7' }), type: 'object' },
    annotations: {
      readOnlyHint: tool.isReadOnly,
      destructiveHint: !tool.isReadOnly,
      idempotentHint: tool.isReadOnly,
      openWorldHint: tool.readsWorkspace,
    },
  });
  return { definition, tool, input, output };
}

function reply(result: Record<string, unknown>, isError: boolean): CallToolResult {
  return {
    ...(isError ? { isError: true } : {}),
    content: [{ type: 'text', text: JSON.stringify(result) }],
    structuredContent: result,
  };
}

function reject(code: Problem, message?: string) {
  return reply(failureSchema.parse(failureInfo(code, message)), true);
}
