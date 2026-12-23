// Project-local settings and folders: the agreed device target and disposable prototype folders.
import fs from 'node:fs';
import path from 'node:path';

import { isRedirected, LOCAL, ROOT, toPosix } from './project.mjs';

const MAX_VARIANTS = 20;

export const DEVICE_TARGETS = ['desktop-only', 'desktop-first', 'mobile-first', 'multi-device'];

export function saveDevices(target) {
  if (!DEVICE_TARGETS.includes(target)) {
    throw new Error(`Choose one device target: ${DEVICE_TARGETS.join(', ')}.`);
  }
  const file = path.join(ROOT, '.harness/devices.json');
  if (isRedirected(file)) {
    throw new Error('Refusing a redirected device settings path.');
  }
  if (fs.existsSync(file)) {
    const current = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (current?.target !== target || Object.keys(current).length !== 1) {
      throw new Error('Device settings already exist. Review changes with the user.');
    }
    return;
  }
  fs.writeFileSync(file, JSON.stringify({ target }, null, 2) + '\n', { flag: 'wx' });
}

// A comparison page with one empty template per variant, for the agent to fill in with directed variants.
function variantsPage(name, count) {
  const template = fs.readFileSync(new URL('./variants.html', import.meta.url), 'utf8');
  const blocks = Array.from({ length: count }, (_, index) => [
    `<template class="variant" data-title="Variant ${index + 1}" data-direction="Direction to fill in">`,
    `<p>Variant ${index + 1}</p>`,
    '</template>',
  ].join('\n')).join('\n\n');
  return template.replace('__NAME__', () => name).replace('__VARIANTS__', () => blocks);
}

export function prototypeFolder(name, existing, variants) {
  const count = variants === undefined ? null : Number(variants);
  if (count !== null && (!Number.isInteger(count) || count < 2 || count > MAX_VARIANTS)) {
    throw new Error(`Choose between 2 and ${MAX_VARIANTS} variants.`);
  }
  if (count !== null && existing) {
    throw new Error('Variants start a new prototype. Edit the existing page with --existing alone.');
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 64) {
    throw new Error('Use a lowercase slug up to 64 characters long.');
  }
  if (/^(?:con|prn|aux|nul|(?:com|lpt)[1-9])$/.test(name)) {
    throw new Error('Reserved folder name.');
  }
  const scaffold = new Set(['AGENTS.md', 'CLAUDE.md', 'production', 'README.md', 'LICENSE', 'node_modules']);
  const projectEntries = fs.readdirSync(ROOT).filter((entry) => !scaffold.has(entry) && !entry.startsWith('.'));
  if (projectEntries.length === 0) {
    throw new Error('Explore requires an existing project.');
  }
  const folder = path.join(LOCAL, 'prototypes', name);
  if (isRedirected(folder)) {
    throw new Error('Refusing a redirected prototype path.');
  }
  if (existing) {
    if (!fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error('Prototype does not exist.');
    }
  } else {
    fs.mkdirSync(path.dirname(folder), { recursive: true });
    try {
      fs.mkdirSync(folder);
    } catch (error) {
      if (error.code === 'EEXIST') {
        throw new Error('Prototype already exists. Add --existing to continue it.');
      }
      throw error;
    }
    if (count !== null) {
      fs.writeFileSync(path.join(folder, 'index.html'), variantsPage(name, count), { flag: 'wx' });
    }
  }
  return toPosix(path.relative(ROOT, folder));
}
