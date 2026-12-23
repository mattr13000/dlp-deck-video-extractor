// List the context files for one task. Reads only the project configuration and file metadata.
// Run from a trusted checkout with Node.js 22 or later. Uses only Node.js built-in modules.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = fs.realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const SKILL_GUIDES = {
  'web-start': [],
  'web-adopt': [],
  'web-explore': [],
  'web-feature': [],
  'web-design-system': ['frontend'],
  'web-implement': ['development', 'verification'],
  'web-orchestrate': ['delivery'],
  'web-qa': ['verification'],
  'web-review': ['development', 'verification'],
  'web-resume': [],
  'web-release': ['delivery', 'verification'],
};
const CLIENT_FOLDERS = { claude: '.claude', codex: '.agents' };
const AREAS = ['frontend', 'backend'];
const USAGE = `Usage: node .harness/context.mjs SKILL [PATH ...] [--area frontend|backend] [--client codex|claude]

Lists the files to read for one task. It does not print their contents.
Skills: ${Object.keys(SKILL_GUIDES).join(', ')}`;

// Resolve a path under the project root, following links that already exist.
function projectPath(value) {
  let resolved = path.resolve(ROOT, value);
  if (fs.existsSync(resolved)) {
    resolved = fs.realpathSync(resolved);
  }
  const relative = path.relative(ROOT, resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Outside the project: ${value}`);
  }
  return resolved;
}

// HARNESS.md files from the project root down to the target, general to specific.
function* moduleGuides(target) {
  let directory = projectPath(target);
  if (fs.statSync(directory, { throwIfNoEntry: false })?.isFile()) {
    directory = path.dirname(directory);
  }
  const parts = path.relative(ROOT, directory).split(path.sep).filter(Boolean);
  for (let depth = 0; depth <= parts.length; depth += 1) {
    const guide = path.join(ROOT, ...parts.slice(0, depth), 'HARNESS.md');
    if (fs.statSync(guide, { throwIfNoEntry: false })?.isFile()) {
      yield guide;
    }
  }
}

function* contextPaths({ skill, paths, client, areas }) {
  const config = projectPath('.harness/project.json');
  yield path.join(ROOT, '.harness/WORKFLOW.md');
  yield config;
  const devices = path.join(ROOT, '.harness/devices.json');
  if (fs.existsSync(devices)) {
    yield devices;
  }
  const settings = JSON.parse(fs.readFileSync(config, 'utf8'));
  if (!settings || typeof settings !== 'object' || Array.isArray(settings) ||
      !['string', 'undefined'].includes(typeof settings.guide)) {
    throw new Error('Expected a project object with an optional guide path.');
  }
  if (skill === 'web-explore') {
    paths.forEach(projectPath);
  } else {
    if (settings.guide) {
      yield projectPath(settings.guide);
    }
    for (const target of paths.length ? paths : ['.']) {
      yield* moduleGuides(target);
    }
    for (const topic of [...SKILL_GUIDES[skill], ...areas]) {
      yield path.join(ROOT, '.harness/conventions', `${topic}.md`);
    }
  }
  yield path.join(ROOT, CLIENT_FOLDERS[client], 'skills', skill, 'SKILL.md');
  const skillFiles = { 'web-resume': '.harness/local/checkpoint.md', 'web-release': 'production/release.md' };
  if (Object.hasOwn(skillFiles, skill)) {
    const file = path.join(ROOT, skillFiles[skill]);
    if (fs.existsSync(file)) {
      yield file;
    }
  }
}

function parseCommandLine(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      client: { type: 'string', default: 'codex' },
      area: { type: 'string', multiple: true, default: [] },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    return null;
  }
  const [skill, ...paths] = positionals;
  if (!Object.hasOwn(SKILL_GUIDES, skill ?? '')) {
    throw new Error(`Choose a skill.\n\n${USAGE}`);
  }
  if (!Object.hasOwn(CLIENT_FOLDERS, values.client)) {
    throw new Error(`Choose --client codex or --client claude.`);
  }
  const unknownArea = values.area.find((area) => !AREAS.includes(area));
  if (unknownArea) {
    throw new Error(`Unknown area: ${unknownArea}. Use frontend or backend.`);
  }
  return { skill, paths, client: values.client, areas: values.area };
}

function main(argv) {
  const args = parseCommandLine(argv);
  if (!args) {
    console.log(USAGE);
    return;
  }
  const files = [...new Set(contextPaths(args))];
  for (const file of files) {
    if (!fs.statSync(projectPath(file), { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`Missing context file: ${path.relative(ROOT, file).split(path.sep).join('/')}`);
    }
  }
  for (const file of files) {
    console.log(path.relative(ROOT, file).split(path.sep).join('/'));
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(process.env.HARNESS_DEBUG ? error.stack : error.message);
  process.exitCode = 1;
}
