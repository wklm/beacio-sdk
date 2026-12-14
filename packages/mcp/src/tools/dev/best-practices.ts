import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ToolInputError } from '../_common.js';
import type { ToolDefinition } from '../_common.js';

function slug(heading: string) {
  return heading.trim().toLowerCase().replaceAll(/\s+/g, '-');
}

interface BestPracticesInput {
  topic?: string;
}

interface BestPracticesOutput {
  content: string;
  topics_available: ReadonlyArray<string>;
  source_file: string;
}

export function parseSections(content: string): Map<string, string> {
  const sections = new Map<string, string>();
  const lines = content.split('\n');
  let currentHeading = '';
  let currentContent: Array<string> = [];
  const preamble: Array<string> = [];

  let fence = '';
  for (const line of lines) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker && !fence) {fence = marker;}
    else if (marker?.startsWith(fence) && line.trim() === marker) {fence = '';}
    if (!fence && line.startsWith('## ')) {
      if (currentHeading) {
        sections.set(currentHeading, currentContent.join('\n').trim());
      } else {
        sections.set('_preamble', preamble.join('\n').trim());
      }
      currentHeading = slug(line.slice(3));
      currentContent = [];
    } else if (currentHeading) {
      currentContent.push(line);
    } else {
      preamble.push(line);
    }
  }

  if (currentHeading) {
    sections.set(currentHeading, currentContent.join('\n').trim());
  } else {
    sections.set('_preamble', preamble.join('\n').trim());
  }

  return sections;
}

export function runBestPractices(input: BestPracticesInput): BestPracticesOutput {
  const cwd = process.cwd();
  const agentsPath = join(cwd, 'AGENTS.md');

  if (!existsSync(agentsPath)) {
    throw new ToolInputError('project_error',
      `No AGENTS.md found. Run this tool from a Beacio monorepo or project directory.`,
    );
  }

  const raw = readFileSync(agentsPath, 'utf8');
  const sections = parseSections(raw);
  const knownTopics = Array.from(sections.keys()).filter((k) => k !== '_preamble');

  if (input.topic) {
    const key = slug(input.topic);
    const sectionContent = knownTopics.includes(key) ? sections.get(key) : undefined;
    return {
      content: sectionContent ?? 'Choose a heading from topics_available or omit topic for the full file.',
      topics_available: knownTopics,
      source_file: agentsPath,
    };
  }

  return {
    content: raw,
    topics_available: knownTopics,
    source_file: agentsPath,
  };
}

export const bestPracticesTool: ToolDefinition<BestPracticesInput, BestPracticesOutput> = {
  name: 'beacio_dev_best_practices',
  title: 'Beacio development best practices',
  description:
    'Read AGENTS.md in the current project. Omit topic to see topics_available, then choose a section to read.',
  run: runBestPractices,
};
