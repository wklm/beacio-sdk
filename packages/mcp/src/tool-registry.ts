import { z } from 'zod';
import type { ZodRawShape } from 'zod';
import type { ParsedFlags } from './modes.js';
import { installPlanTool, runInstallPlan, FRAMEWORKS, PACKAGE_MANAGERS, INTENTS, installOutput } from './tools/install-plan.js';
import { patchExistingAppTool, runPatchExistingApp, patchSchema, patchOutput } from './tools/patch-existing-app.js';
import { verifyIntegrationTool, runVerifyIntegration, verifySchema, verifyOutput } from './tools/verify-integration.js';
import { exampleTool, runExample, PROFILES, exampleOutput } from './tools/example.js';
import { detectIOSSupportTool, runDetectIOSSupport } from './tools/detect-ios-support.js';
import { iosExtrasGuideTool, runIOSExtrasGuide, IOS_EXTRAS_APIS, guideSchema } from './tools/ios-extras-guide.js';
import { prepareRegistrationRequestTool, registrationRequestSchema, registrationOutput } from './tools/prepare-registration-request.js';
import { troubleshootTool, runTroubleshoot, TOPICS } from './tools/troubleshoot.js';
import { reportDraftTool, reportInput, reportOutput } from './tools/report-draft.js';
import { specCitationTool, runSpecCitation } from './tools/spec-citation.js';
import { bestPracticesTool, runBestPractices } from './tools/dev/best-practices.js';
import { searchDocsTool, runSearchDocs } from './tools/dev/search-docs.js';
import { listStructureTool, runListStructure } from './tools/dev/list-structure.js';
import { findExamplesTool, runFindExamples } from './tools/dev/find-examples.js';

export interface ToolEntry {
  name: string;
  title: string;
  description: string;
  inputSchema: ZodRawShape;
  outputSchema?: ZodRawShape;
  run: (input: Record<string, unknown>) => unknown;
  mode: 'consumer' | 'developer';
  isReadOnly: boolean;
  /** Restricted to client-side use even if a different transport becomes available. */
  isLocalOnly: boolean;
  acceptsUserSource: boolean;
  /** Reads the caller's filesystem outside the bundled reference data. */
  readsWorkspace: boolean;
  isExperimental: boolean;
}

const installPlanSchema = z.object({
  framework: z.enum(FRAMEWORKS).optional(),
  package_manager: z.enum(PACKAGE_MANAGERS).optional(),
  intent: z.enum(INTENTS).optional().describe('Infer from the task. Use peripheral when a peer should connect to the phone, nearby for visible advertisements, beacons for background alerts from advertisements and background for a connection while hidden.'),
  include_ios_extras: z.boolean().optional().describe('Expand the included feature guide with stop and fallback details.'),
});

const exampleSchema = z.object({ profile: z.enum(PROFILES) });

const iosExtrasGuideSchema = z.object({ api: z.enum(IOS_EXTRAS_APIS) });

const troubleshootSchema = z.object({ topic: z.enum(TOPICS) });

const specCitationSchema = z.object({
  method: z
    .string()
    .min(1)
    .max(256)
    .describe('Fully-qualified Web Bluetooth method, e.g. "navigator.bluetooth.requestDevice".'),
});

const bestPracticesSchema = z.object({
  topic: z.string().trim().min(1).optional().describe('Section from topics_available in this project. Omit to read the file and list headings.'),
});

const searchDocsSchema = z.object({
  query: z.string().min(1).max(512).describe('Search query string for finding relevant documentation topics.'),
});

const listStructureSchema = z.object({
  rootPath: z.string().optional().describe('Root path to start from. Defaults to cwd.'),
  depth: z.number().optional().describe('Maximum traversal depth (1-4). Defaults to 3.'),
  gitignore: z.boolean().optional().describe('Whether to respect .gitignore patterns. Defaults to false.'),
});

const findExamplesSchema = z.object({
  query: z.string().min(1).max(512).describe('Search query string for finding relevant source files and examples.'),
});

const treeNode = z.object({
  name: z.string(),
  path: z.string(),
  type: z.enum(['file', 'directory']),
  get children(): z.ZodOptional<z.ZodArray<typeof treeNode>> {
    return z.array(treeNode).optional();
  },
});

export const ALL_TOOLS: Array<ToolEntry> = [
  {
    name: installPlanTool.name,
    title: installPlanTool.title,
    description: installPlanTool.description,
    inputSchema: installPlanSchema.shape,
    outputSchema: installOutput.shape,
    run: (input) => runInstallPlan(installPlanSchema.parse(input)),
    mode: 'consumer',
    isReadOnly: true,
    isLocalOnly: false,
    acceptsUserSource: false,
    readsWorkspace: false,
    isExperimental: false,
  },
  {
    name: patchExistingAppTool.name,
    title: patchExistingAppTool.title,
    description: patchExistingAppTool.description,
    inputSchema: patchSchema.shape,
    outputSchema: patchOutput.shape,
    run: (input) => runPatchExistingApp(patchSchema.parse(input)),
    mode: 'consumer',
    isReadOnly: true,
    isLocalOnly: true,
    acceptsUserSource: true,
    readsWorkspace: false,
    isExperimental: false,
  },
  {
    name: verifyIntegrationTool.name,
    title: verifyIntegrationTool.title,
    description: verifyIntegrationTool.description,
    inputSchema: verifySchema.shape,
    outputSchema: verifyOutput.shape,
    run: (input) => runVerifyIntegration(verifySchema.parse(input)),
    mode: 'consumer',
    isReadOnly: true,
    isLocalOnly: true,
    acceptsUserSource: true,
    readsWorkspace: false,
    isExperimental: false,
  },
  {
    name: exampleTool.name,
    title: exampleTool.title,
    description: exampleTool.description,
    inputSchema: exampleSchema.shape,
    outputSchema: exampleOutput.shape,
    run: (input) => runExample(exampleSchema.parse(input)),
    mode: 'consumer',
    isReadOnly: true,
    isLocalOnly: false,
    acceptsUserSource: false,
    readsWorkspace: false,
    isExperimental: false,
  },
  {
    name: detectIOSSupportTool.name,
    title: detectIOSSupportTool.title,
    description: detectIOSSupportTool.description,
    inputSchema: {},
    outputSchema: { detection_snippet: z.string(), global_name: z.literal('window.beacioIOS'), notes: z.array(z.string()), source_url: z.url() },
    run: () => runDetectIOSSupport(),
    mode: 'consumer',
    isReadOnly: true,
    isLocalOnly: false,
    acceptsUserSource: false,
    readsWorkspace: false,
    isExperimental: false,
  },
  {
    name: iosExtrasGuideTool.name,
    title: iosExtrasGuideTool.title,
    description: iosExtrasGuideTool.description,
    inputSchema: iosExtrasGuideSchema.shape,
    outputSchema: guideSchema.shape,
    run: (input) => runIOSExtrasGuide(iosExtrasGuideSchema.parse(input)),
    mode: 'consumer',
    isReadOnly: true,
    isLocalOnly: false,
    acceptsUserSource: false,
    readsWorkspace: false,
    isExperimental: false,
  },
  {
    name: prepareRegistrationRequestTool.name,
    title: prepareRegistrationRequestTool.title,
    description: prepareRegistrationRequestTool.description,
    inputSchema: registrationRequestSchema.shape,
    outputSchema: registrationOutput.shape,
    run: (input) => prepareRegistrationRequestTool.run(registrationRequestSchema.parse(input)),
    mode: 'consumer',
    isReadOnly: true,
    isLocalOnly: true,
    acceptsUserSource: false,
    readsWorkspace: false,
    isExperimental: false,
  },
  {
    name: troubleshootTool.name,
    title: troubleshootTool.title,
    description: troubleshootTool.description,
    inputSchema: troubleshootSchema.shape,
    outputSchema: { checklist: z.array(z.string()), common_fix: z.string(), source_url: z.url() },
    run: (input) => runTroubleshoot(troubleshootSchema.parse(input)),
    mode: 'consumer',
    isReadOnly: true,
    isLocalOnly: false,
    acceptsUserSource: false,
    readsWorkspace: false,
    isExperimental: false,
  },
  {
    name: reportDraftTool.name,
    title: reportDraftTool.title,
    description: reportDraftTool.description,
    inputSchema: reportInput.shape,
    outputSchema: reportOutput.shape,
    run: reportDraftTool.run,
    mode: 'consumer',
    isReadOnly: true,
    isLocalOnly: true,
    acceptsUserSource: false,
    readsWorkspace: false,
    isExperimental: false,
  },
  {
    name: specCitationTool.name,
    title: specCitationTool.title,
    description: specCitationTool.description,
    inputSchema: specCitationSchema.shape,
    outputSchema: { spec_url: z.url(), summary: z.string(), caveats: z.array(z.string()), source_url: z.url() },
    run: (input) => runSpecCitation(specCitationSchema.parse(input)),
    mode: 'consumer',
    isReadOnly: true,
    isLocalOnly: false,
    acceptsUserSource: false,
    readsWorkspace: false,
    isExperimental: false,
  },
  {
    name: bestPracticesTool.name,
    title: bestPracticesTool.title,
    description: bestPracticesTool.description,
    inputSchema: bestPracticesSchema.shape,
    outputSchema: { content: z.string(), topics_available: z.array(z.string()), source_file: z.string() },
    run: (input) => runBestPractices(bestPracticesSchema.parse(input)),
    mode: 'developer',
    isReadOnly: true,
    isLocalOnly: true,
    acceptsUserSource: false,
    readsWorkspace: true,
    isExperimental: false,
  },
  {
    name: searchDocsTool.name,
    title: searchDocsTool.title,
    description: searchDocsTool.description,
    inputSchema: searchDocsSchema.shape,
    outputSchema: {
      query: z.string(),
      results: z.array(z.object({ topic: z.string(), url: z.url(), snippet: z.string(), relevance: z.number() })),
    },
    run: (input) => runSearchDocs(searchDocsSchema.parse(input)),
    mode: 'developer',
    isReadOnly: true,
    isLocalOnly: false,
    acceptsUserSource: false,
    readsWorkspace: false,
    isExperimental: false,
  },
  {
    name: listStructureTool.name,
    title: listStructureTool.title,
    description: listStructureTool.description,
    inputSchema: listStructureSchema.shape,
    outputSchema: {
      tree: treeNode, root_path: z.string(), depth: z.number(), file_count: z.number(), dir_count: z.number(),
    },
    run: (input) => runListStructure(listStructureSchema.parse(input)),
    mode: 'developer',
    isReadOnly: true,
    isLocalOnly: true,
    acceptsUserSource: false,
    readsWorkspace: true,
    isExperimental: false,
  },
  {
    name: findExamplesTool.name,
    title: findExamplesTool.title,
    description: findExamplesTool.description,
    inputSchema: findExamplesSchema.shape,
    outputSchema: {
      query: z.string(),
      matches: z.array(z.object({
        file: z.string(), line: z.number(), snippet: z.string(), category: z.string(), relevance: z.number(),
      })),
    },
    run: (input) => runFindExamples(findExamplesSchema.parse(input)),
    mode: 'developer',
    isReadOnly: true,
    isLocalOnly: true,
    acceptsUserSource: false,
    readsWorkspace: false,
    isExperimental: false,
  },
];

export function filterTools(tools: Array<ToolEntry>, flags: ParsedFlags): Array<ToolEntry> {
  let filtered = tools;

  filtered = filtered.filter((t) => {
    if (flags.mode === 'consumer') {return t.mode === 'consumer';}
    return true;
  });

  if (flags.readOnly) {
    filtered = filtered.filter((t) => t.isReadOnly);
  }

  if (flags.localOnly) {
    filtered = filtered.filter((t) => t.isLocalOnly);
  }

  if (flags.experimentalTools.length > 0) {
    filtered = filtered.filter(
      (t) => !t.isExperimental || flags.experimentalTools.includes(t.name),
    );
  } else {
    filtered = filtered.filter((t) => !t.isExperimental);
  }

  if (filtered.length === 0) {
    throw new Error(
      `[beacio-mcp] No tools match the current filter (mode=${flags.mode}, readOnly=${flags.readOnly}, localOnly=${flags.localOnly}). ` +
        'Cannot start an MCP server with zero tools. Adjust flags or use --developer mode.',
    );
  }

  return filtered;
}
