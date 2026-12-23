// Offline decision forms: an agent writes compact questions, the user answers in a static HTML page,
// pastes the copied answers back, and the answers are stored by decision name, before any ticket exists.
// Stored in the Git common directory beside the tickets, so every worktree shares them. No server, no network.
import fs from 'node:fs';
import path from 'node:path';

import { logEvent } from './events.mjs';
import { sharedDirectory } from './git.mjs';
import { writeFileAtomic } from './project.mjs';

const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const LATER = 'later';
const OPEN = '?';
const HEADER = 'DECISIONS';

function decisionsDirectory() {
  const shared = sharedDirectory();
  if (!shared) {
    throw new Error('Decisions need Git. Initialize Git first, with user approval.');
  }
  const directory = path.join(shared, 'decisions');
  fs.mkdirSync(directory, { recursive: true });
  return directory;
}

function checkName(name, label) {
  if (typeof name !== 'string' || !NAME.test(name)) {
    throw new Error(`${label} must be a short lowercase slug such as search-page, not ${JSON.stringify(name)}.`);
  }
}

function isText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

// Validate the compact input an agent writes. Returns it with only the known fields.
export function readQuestions(input) {
  if (!input || typeof input !== 'object' || !isText(input.title) || !Array.isArray(input.questions) || !input.questions.length) {
    throw new Error('Expected {"title": "...", "questions": [...]} with at least one question.');
  }
  const ids = new Set();
  const questions = input.questions.map((question, index) => {
    const where = `Question ${index + 1}`;
    checkName(question?.id, `${where} id`);
    if (ids.has(question.id)) {
      throw new Error(`${where}: duplicate id ${question.id}.`);
    }
    ids.add(question.id);
    if (!isText(question.question) || !Array.isArray(question.options) || question.options.length < 2) {
      throw new Error(`${where} (${question.id}) needs a question and at least two options.`);
    }
    const optionIds = new Set();
    const options = question.options.map((option) => {
      checkName(option?.id, `${question.id} option id`);
      if (option.id === LATER || optionIds.has(option.id) || !isText(option.label)) {
        throw new Error(`${question.id}: option ids are unique, not "${LATER}", and each option has a label.`);
      }
      optionIds.add(option.id);
      return { id: option.id, label: option.label, ...(isText(option.impact) ? { impact: option.impact } : {}) };
    });
    if (question.recommended !== undefined && !optionIds.has(question.recommended)) {
      throw new Error(`${question.id}: recommended must be one of its option ids.`);
    }
    return {
      id: question.id, question: question.question, ...(isText(question.context) ? { context: question.context } : {}),
      options, ...(question.recommended ? { recommended: question.recommended } : {}),
    };
  });
  return { title: input.title, ...(isText(input.context) ? { context: input.context } : {}), questions };
}

function decisionFile(name) {
  return path.join(decisionsDirectory(), `${name}.json`);
}

export function loadDecision(name) {
  checkName(name, 'The decision name');
  const file = decisionFile(name);
  if (!fs.existsSync(file)) {
    throw new Error(`No decision named ${name}. Create it with: decide form ${name} --from FILE`);
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// Create a decision from a questions file, or replace its questions and keep answers to questions that remain.
export function saveQuestions(name, questionsFile) {
  checkName(name, 'The decision name');
  let input;
  try {
    input = JSON.parse(fs.readFileSync(questionsFile, 'utf8').replace(/^﻿/, ''));
  } catch (error) {
    throw new Error(`Cannot read the questions in ${questionsFile}: ${error.message}`);
  }
  const questions = readQuestions(input);
  const file = decisionFile(name);
  const previous = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  const kept = Object.fromEntries(Object.entries(previous?.answers ?? {})
    .filter(([id, answer]) => questions.questions.some((question) => question.id === id &&
      (answer.choice === LATER || question.options.some((option) => option.id === answer.choice)))));
  const now = new Date().toISOString();
  const decision = { name, ...questions, created: previous?.created ?? now, updated: now, answers: kept,
    history: [...(previous?.history ?? []), { time: now, action: previous ? 'questions replaced' : 'created' }] };
  writeFileAtomic(file, JSON.stringify(decision, null, 2) + '\n');
  logEvent('decision', { name, action: previous ? 'questions' : 'created', questions: questions.questions.length });
  return decision;
}

// Parse the text the form copies: a DECISIONS line with the name, then "id = choice | comment" lines.
export function parseAnswers(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const header = lines.findIndex((line) => line.startsWith(`${HEADER} `));
  if (header < 0) {
    throw new Error(`Paste the text copied from the form. It starts with "${HEADER} <name>".`);
  }
  const name = lines[header].slice(HEADER.length + 1).trim();
  const answers = {};
  for (const line of lines.slice(header + 1)) {
    const match = /^([a-z0-9][a-z0-9-]*)\s*=\s*([a-z0-9][a-z0-9-]*|\?)(?:\s*\|\s*(.*))?$/.exec(line);
    if (!match) {
      throw new Error(`Cannot read this answer line: ${line}`);
    }
    answers[match[1]] = { choice: match[2], comment: match[3]?.trim() ?? '' };
  }
  return { name, answers };
}

// Store the pasted answers. Unknown questions or options are refused, so nothing is half recorded.
export function recordAnswers(name, text) {
  const decision = loadDecision(name);
  const parsed = parseAnswers(text);
  if (parsed.name !== name) {
    throw new Error(`These answers are for ${parsed.name}, not ${name}.`);
  }
  const now = new Date().toISOString();
  const changed = [];
  for (const [id, answer] of Object.entries(parsed.answers)) {
    const question = decision.questions.find((candidate) => candidate.id === id);
    if (!question) {
      throw new Error(`${name} has no question ${id}.`);
    }
    if (answer.choice !== OPEN && answer.choice !== LATER && !question.options.some((option) => option.id === answer.choice)) {
      throw new Error(`${id}: ${answer.choice} is not one of ${question.options.map((option) => option.id).join(', ')} or ${LATER}.`);
    }
  }
  for (const [id, answer] of Object.entries(parsed.answers)) {
    const before = decision.answers[id];
    if (answer.choice === OPEN && !answer.comment) {
      continue;
    }
    if (before?.choice !== answer.choice || (before?.comment ?? '') !== answer.comment) {
      decision.answers[id] = { ...answer, time: now };
      changed.push(id);
    }
  }
  decision.updated = now;
  decision.history.push({ time: now, action: 'answers recorded', changed });
  writeFileAtomic(decisionFile(name), JSON.stringify(decision, null, 2) + '\n');
  logEvent('decision', { name, action: 'answers', changed: changed.length });
  return { decision, changed };
}

function choiceLabel(question, answer) {
  if (!answer || answer.choice === OPEN) {
    return 'open';
  }
  if (answer.choice === LATER) {
    return 'later';
  }
  const option = question.options.find((candidate) => candidate.id === answer.choice);
  return `${option.label} (${option.id})${question.recommended === option.id ? ', recommended' : ''}`;
}

export function showDecision(name) {
  const decision = loadDecision(name);
  const lines = [`${decision.name}: ${decision.title}`, `Updated: ${decision.updated}`];
  for (const question of decision.questions) {
    const answer = decision.answers[question.id];
    lines.push('', `${question.id}: ${question.question}`, `  Answer: ${choiceLabel(question, answer)}`);
    if (answer?.comment) {
      lines.push(`  Comment: ${answer.comment}`);
    }
  }
  const open = decision.questions.filter((question) => choiceLabel(question, decision.answers[question.id]) === 'open');
  const later = decision.questions.filter((question) => decision.answers[question.id]?.choice === LATER);
  lines.push('', `${decision.questions.length - open.length - later.length} answered, ${later.length} later, ${open.length} open.`);
  return lines.join('\n');
}

export function listDecisions() {
  const directory = decisionsDirectory();
  const rows = fs.readdirSync(directory).filter((file) => file.endsWith('.json')).sort().map((file) => {
    const decision = JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'));
    const answered = decision.questions.filter((question) => decision.answers[question.id]).length;
    return `${decision.name.padEnd(24)} ${answered}/${decision.questions.length} answered  ${decision.title}`;
  });
  return rows.length ? rows.join('\n') : 'No decisions yet.';
}

// Write the form next to the decision and return its path. Recorded answers fill it in.
export function writeForm(name) {
  const decision = loadDecision(name);
  const file = path.join(decisionsDirectory(), `${name}.html`);
  writeFileAtomic(file, formHtml(decision));
  return file;
}

export function formHtml(decision) {
  const data = {
    name: decision.name, title: decision.title, context: decision.context ?? '', questions: decision.questions,
    recorded: Object.fromEntries(Object.entries(decision.answers).map(([id, answer]) => [id, { choice: answer.choice, comment: answer.comment }])),
    version: decision.updated,
  };
  // Escaping < keeps question text from closing the script element.
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return FORM_TEMPLATE.replace('__DATA__', () => json);
}

const FORM_TEMPLATE = fs.readFileSync(new URL('./decision-form.html', import.meta.url), 'utf8');
