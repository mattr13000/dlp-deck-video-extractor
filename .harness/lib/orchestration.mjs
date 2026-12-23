// Orchestration settings in .harness/project.json: which client and model run workers and reviews,
// and how many workers run at once. Empty until the user answers on the first web-orchestrate run.
import path from 'node:path';

import { loadConfig, ROOT, writeFileAtomic } from './project.mjs';

export const DEFAULT_MAX_PARALLEL = 3;
const FIELDS = { worker: 'Worker', reviewer: 'Reviewer' };

// The settings with defaults filled in, and whether the user has answered yet.
export function orchestrationSettings(config) {
  const settings = config.orchestration ?? {};
  return {
    worker: settings.worker ?? null,
    reviewer: settings.reviewer ?? null,
    maxParallel: Number.isInteger(settings.max_parallel) && settings.max_parallel > 0 ? settings.max_parallel : DEFAULT_MAX_PARALLEL,
    isSet: Boolean(settings.worker),
  };
}

export function formatOrchestration(config) {
  const settings = orchestrationSettings(config);
  if (!settings.isSet) {
    return 'Orchestration: not set. On the first web-orchestrate run, ask the user, then save the answer with\n' +
      '  node .harness/run.mjs orchestration --worker "CLIENT MODEL or auto" [--reviewer "CLIENT MODEL or auto"] [--max N]';
  }
  return [
    ...Object.entries(FIELDS).map(([key, label]) => `${label}: ${settings[key] ?? 'auto'}`),
    `Workers at once: ${settings.maxParallel}`,
  ].join('\n');
}

// Save the user's answer. "auto" lets the lead choose and show its choice in each proposal.
export function saveOrchestration({ worker, reviewer, max }) {
  if (worker === undefined && reviewer === undefined && max === undefined) {
    return;
  }
  const config = loadConfig();
  const settings = { ...(config.orchestration ?? {}) };
  for (const [key, value] of Object.entries({ worker, reviewer })) {
    if (value !== undefined) {
      if (!value.trim()) {
        throw new Error(`--${key} needs a client and model, or auto.`);
      }
      settings[key] = value.trim();
    }
  }
  if (max !== undefined) {
    const count = Number(max);
    if (!Number.isInteger(count) || count < 1) {
      throw new Error('--max needs a whole number of workers, 1 or more.');
    }
    settings.max_parallel = count;
  }
  config.orchestration = settings;
  writeFileAtomic(path.join(ROOT, '.harness/project.json'), JSON.stringify(config, null, 2) + '\n');
}
