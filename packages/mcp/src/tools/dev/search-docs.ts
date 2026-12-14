import { ToolInputError } from '../_common.js';
import type { ToolDefinition } from '../_common.js';
import { DOC_ENTRIES, rankCatalog } from './catalog.js';

interface SearchDocsInput {
  query: string;
}

interface SearchDocsResult {
  topic: string;
  url: string;
  snippet: string;
  relevance: number;
}

interface SearchDocsOutput {
  results: Array<SearchDocsResult>;
  query: string;
}

export function runSearchDocs(input: SearchDocsInput): SearchDocsOutput {
  if (typeof input.query !== 'string' || input.query.trim().length === 0) {
    throw new ToolInputError('invalid_arguments', 'query must be a non-empty string');
  }

  const results = rankCatalog(DOC_ENTRIES, input.query, 'docs').map((s) => ({
    topic: s.entry.topic as string,
    url: s.entry.url as string,
    snippet: s.entry.snippet,
    relevance: s.score,
  }));

  return { results, query: input.query.trim() };
}

export const searchDocsTool: ToolDefinition<SearchDocsInput, SearchDocsOutput> = {
  name: 'beacio_dev_search_docs',
  title: 'Search Beacio documentation by keyword',
  description:
    'Search the Beacio documentation index for topics matching a query string. Returns ranked results with links to beacio.com and the public SDK.',
  run: runSearchDocs,
};
