// Command line for the shared local harness commands. Parses arguments and calls the modules in lib/.
// Run from a trusted checkout with Node.js 22 or later. Uses only Node.js built-in modules.
import fs from 'node:fs';
import { parseArgs } from 'node:util';

import { openFile, writeBoard } from './lib/board.mjs';
import { CHECKPOINT, checkpointDrift, readCheckpoint, saveCheckpoint } from './lib/checkpoint.mjs';
import { runChecks } from './lib/checks.mjs';
import { listDecisions, recordAnswers, saveQuestions, showDecision, writeForm } from './lib/decisions.mjs';
import { logEvent } from './lib/events.mjs';
import { git, isInsideGit } from './lib/git.mjs';
import { branchCheck, commitCheck, hooks } from './lib/git-rules.mjs';
import { formatOrchestration, saveOrchestration } from './lib/orchestration.mjs';
import { loadConfig } from './lib/project.mjs';
import { applyRelease, formatProposal, releaseProposal } from './lib/release.mjs';
import {
  createTicket, exportTickets, formatParallelPlan, handoffSummary, listTickets, parallelPlan,
  releaseTicket, setTicketStatus, showTicket, startTicket, STATUSES, ticketScope,
} from './lib/tickets.mjs';
import { DEVICE_TARGETS, prototypeFolder, saveDevices } from './lib/workspace.mjs';

const USAGE = `Usage: node .harness/run.mjs <command>

Work and handoff:
  resume                          Show the checkpoint, tickets needing attention and Git status
  checkpoint --task "ID title" --done RESULT --next ACTION [--blocked DECISION]

Tickets (shared by every worktree of the repository):
  tickets [--all] [--parallel]    List open tickets, or startable ones, overlapping files and worker batches
  tickets board [--open]          Write a static HTML board to .harness/local/tickets.html
  tickets export FILE             Write every ticket to one Markdown file
  ticket new TITLE [--depends-on ID ...]
  ticket start ID [--take-over]   Hold a ticket in this worktree (take over only with user approval)
  ticket status ID STATUS [--reason R] [--evidence E] [--accepted A] [--reopen-when W]
                                  ${STATUSES.filter((status) => status !== 'in-progress').join(', ')}
  ticket release ID               Free a ticket held by a removed worktree (user approval)
  ticket show ID                  Show state and the plan file to read
  ticket scope ID BRANCH          Compare the files a worker branch changed since dev with the ticket's affected files

Orchestration (web-orchestrate):
  orchestration [--worker W] [--reviewer R] [--max N]
                                  Show or save the worker and reviewer client and model ("auto" lets the lead choose)

Decisions (offline form, see .harness/conventions/decisions.md):
  decide form NAME [--from FILE] [--open]
                                  Store questions from FILE and write the form (answers recorded so far fill it in)
  decide record NAME [FILE]       Record the answers pasted from the form (FILE, or standard input) and refresh the form
  decide show NAME                Show questions and answers
  decide list                     List decisions and how many questions are answered

Checks and Git:
  check [NAME ...]                Run configured checks (default_checks without names)
  commit-check MESSAGE_FILE       Check a feat or fix message against the staged devlog
  hooks [--enable | --disable]    Show, enable or disable the harness Git hooks
  branch-check                    Refuse a commit on a protected branch (used by the pre-commit hook)
  release [--version X.Y.Z] [--apply]  Propose a release or apply a configured filtered release locally

Project:
  devices TARGET                  Record ${DEVICE_TARGETS.join(', ')}
  explore NAME [--existing]       Create or locate a Git-ignored prototype folder
  explore NAME --variants N       Create one with a page comparing N variants (2 to 20, 10 by default in web-explore)`;

function parse(args, options = {}) {
  return parseArgs({ args, options, allowPositionals: true, strict: true });
}

function expectPositionals(positionals, count, label) {
  if (positionals.length !== count) {
    throw new Error(`Expected ${label}.\n\n${USAGE}`);
  }
}

function resume(config) {
  const stack = Array.isArray(config.stack) && config.stack.length ? config.stack.join(', ') : 'no stack listed';
  console.log(`${config.name ?? 'Unnamed project'} (${stack}) Checks: ${Object.keys(config.checks ?? {}).join(', ') || 'none'}`);
  const checkpoint = readCheckpoint();
  if (checkpoint) {
    console.log(checkpoint);
    checkpointDrift(checkpoint).forEach((warning) => console.log(`Warning: ${warning}`));
  } else {
    console.log('No checkpoint yet in this checkout.');
  }
  handoffSummary(config).forEach((line) => console.log(line));
  if (isInsideGit()) {
    console.log(git(['status', '--short', '--branch']));
  }
  logEvent('session.resumed');
}

function ticketCommand(config, [action, ...rest]) {
  if (action === 'new') {
    const { values, positionals } = parse(rest, { 'depends-on': { type: 'string', multiple: true, default: [] } });
    const { state, markdown } = createTicket(config, positionals.join(' '), values['depends-on']);
    console.log(`Created ${state.id}. Write its plan in ${markdown}`);
  } else if (action === 'start') {
    const { values, positionals } = parse(rest, { 'take-over': { type: 'boolean', default: false } });
    expectPositionals(positionals, 1, 'one ticket ID');
    const { state, warnings } = startTicket(config, positionals[0], { takeOver: values['take-over'] });
    console.log(`${state.id} is in progress on ${state.holder.branch}.`);
    warnings.forEach((warning) => console.log(`Warning: dependency ${warning}`));
  } else if (action === 'status') {
    const { values, positionals } = parse(rest, {
      reason: { type: 'string' }, evidence: { type: 'string' }, accepted: { type: 'string' },
      'reopen-when': { type: 'string' },
    });
    expectPositionals(positionals, 2, 'a ticket ID and a status');
    const state = setTicketStatus(config, positionals[0], positionals[1], {
      reason: values.reason, evidence: values.evidence, accepted: values.accepted, reopenWhen: values['reopen-when'],
    });
    console.log(`${state.id} is ${state.status}.`);
  } else if (action === 'release') {
    const { positionals } = parse(rest);
    expectPositionals(positionals, 1, 'one ticket ID');
    const state = releaseTicket(config, positionals[0]);
    console.log(`${state.id} released. Status: ${state.status}.`);
  } else if (action === 'show') {
    const { positionals } = parse(rest);
    expectPositionals(positionals, 1, 'one ticket ID');
    console.log(showTicket(config, positionals[0]));
  } else if (action === 'scope') {
    const { positionals } = parse(rest);
    expectPositionals(positionals, 2, 'one ticket ID and one branch');
    console.log(ticketScope(config, positionals[0], positionals[1]).text);
  } else {
    throw new Error(`Unknown ticket action: ${action ?? 'none'}\n\n${USAGE}`);
  }
}

function ticketsCommand(config, rest) {
  const { values, positionals } = parse(rest, {
    all: { type: 'boolean', default: false }, parallel: { type: 'boolean', default: false },
    open: { type: 'boolean', default: false },
  });
  if (positionals[0] === 'board') {
    expectPositionals(positionals, 1, 'board with no other argument');
    const { file, count } = writeBoard(config);
    console.log(`Board with ${count} tickets written to ${file}`);
    if (values.open) {
      openFile(file);
    }
  } else if (positionals[0] === 'export') {
    expectPositionals(positionals, 2, 'export and one file path');
    const count = exportTickets(config, positionals[1]);
    console.log(`Exported ${count} tickets to ${positionals[1]}.`);
  } else if (positionals.length) {
    throw new Error(`Unknown tickets action: ${positionals[0]}\n\n${USAGE}`);
  } else {
    console.log(values.parallel ? formatParallelPlan(parallelPlan(config)) : listTickets(config, { all: values.all }));
  }
}

function decideCommand(rest) {
  const { values, positionals } = parse(rest, { from: { type: 'string' }, open: { type: 'boolean', default: false } });
  const [action, name, file] = positionals;
  if (action === 'form') {
    expectPositionals(positionals, 2, 'form and one decision name');
    if (values.from) {
      saveQuestions(name, values.from);
    }
    const form = writeForm(name);
    console.log(`Form written to ${form}`);
    if (values.open) {
      openFile(form);
    }
  } else if (action === 'record') {
    if (positionals.length < 2 || positionals.length > 3) {
      throw new Error(`Expected record, one decision name and an optional answers file.\n\n${USAGE}`);
    }
    const text = fs.readFileSync(!file || file === '-' ? 0 : file, 'utf8');
    const { changed } = recordAnswers(name, text);
    writeForm(name);
    console.log(`Recorded ${changed.length} changed answer(s) for ${name}.\n\n${showDecision(name)}`);
  } else if (action === 'show') {
    expectPositionals(positionals, 2, 'show and one decision name');
    console.log(showDecision(name));
  } else if (action === 'list') {
    expectPositionals(positionals, 1, 'list with no other argument');
    console.log(listDecisions());
  } else {
    throw new Error(`Unknown decide action: ${action ?? 'none'}\n\n${USAGE}`);
  }
}

function main(argv) {
  const [action, ...rest] = argv;
  if (!action || action === '--help' || action === '-h') {
    console.log(USAGE);
  } else if (action === 'resume') {
    expectPositionals(parse(rest).positionals, 0, 'no arguments');
    resume(loadConfig());
  } else if (action === 'checkpoint') {
    const { values, positionals } = parse(rest, {
      task: { type: 'string' }, done: { type: 'string' }, next: { type: 'string' },
      blocked: { type: 'string', default: 'None' },
    });
    expectPositionals(positionals, 0, '--task, --done and --next');
    if (!values.task || !values.done || !values.next) {
      throw new Error(`Checkpoint needs --task, --done and --next.\n\n${USAGE}`);
    }
    saveCheckpoint(values);
    console.log(`Checkpoint saved in ${CHECKPOINT}`);
  } else if (action === 'ticket') {
    ticketCommand(loadConfig(), rest);
  } else if (action === 'tickets') {
    ticketsCommand(loadConfig(), rest);
  } else if (action === 'orchestration') {
    const { values, positionals } = parse(rest, {
      worker: { type: 'string' }, reviewer: { type: 'string' }, max: { type: 'string' },
    });
    expectPositionals(positionals, 0, 'only --worker, --reviewer and --max');
    saveOrchestration(values);
    console.log(formatOrchestration(loadConfig()));
  } else if (action === 'decide') {
    decideCommand(rest);
  } else if (action === 'check') {
    runChecks(loadConfig(), parse(rest).positionals);
  } else if (action === 'commit-check') {
    const { positionals } = parse(rest);
    expectPositionals(positionals, 1, 'one message file');
    commitCheck(loadConfig(), fs.readFileSync(positionals[0], 'utf8').replace(/^﻿/, ''));
  } else if (action === 'branch-check') {
    expectPositionals(parse(rest).positionals, 0, 'no arguments');
    branchCheck(loadConfig());
  } else if (action === 'release') {
    const { values, positionals } = parse(rest, { version: { type: 'string' }, apply: { type: 'boolean' } });
    expectPositionals(positionals, 0, 'only --version and --apply');
    const config = loadConfig();
    console.log(values.apply ? applyRelease(config, values) : formatProposal(releaseProposal(config, values)));
  } else if (action === 'hooks') {
    const { values, positionals } = parse(rest, {
      enable: { type: 'boolean', default: false }, disable: { type: 'boolean', default: false },
    });
    expectPositionals(positionals, 0, 'only --enable or --disable');
    hooks(values);
  } else if (action === 'devices') {
    const { positionals } = parse(rest);
    expectPositionals(positionals, 1, 'one device target');
    saveDevices(positionals[0]);
  } else if (action === 'explore') {
    const { values, positionals } = parse(rest, {
      existing: { type: 'boolean', default: false }, variants: { type: 'string' },
    });
    expectPositionals(positionals, 1, 'one prototype name');
    const folder = prototypeFolder(positionals[0], values.existing, values.variants);
    console.log(values.variants ? `${folder}/index.html` : folder);
  } else {
    throw new Error(`Unknown command: ${action}\n\n${USAGE}`);
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(process.env.HARNESS_DEBUG ? error.stack : error.message);
  process.exitCode = 1;
}
