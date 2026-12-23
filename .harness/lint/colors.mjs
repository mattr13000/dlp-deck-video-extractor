// Color literals belong in the design token files (lint.tokens in .harness/project.json).
// Flags hex colors and color functions in JavaScript, TypeScript and CSS files in scope (lint.files).
// In CSS only declaration values count, so an id selector such as #fade is not a color.
// A line with `color-literal-ok -- <reason>` in a comment is skipped.
//
//   node .harness/lint/colors.mjs          every file in scope
//   node .harness/lint/colors.mjs FILE...  those files, if in scope
import path from 'node:path';

import { filesToScan, lintSettings, matchesAny, readProjectFile } from './scope.mjs';

const EXTENSIONS = ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.css', '.scss'];
const STYLE_EXTENSIONS = ['.css', '.scss'];

const color = /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{4}|[\da-f]{3})(?![\w-])|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/gi;
const exception = /color-literal-ok -- \s*\S/;
const comments = /\/\*.*?\*\/|\/\/.*$/g;
const declarationValue = /[\w-]+\s*:\s*([^;{}]+)/g;

// The parts of a line where a color literal would count.
function searchedText(line, isStyleSheet) {
  const code = isStyleSheet ? line.replace(/\/\*.*?\*\//g, '') : line.replace(comments, '');
  if (!isStyleSheet) {
    return [code];
  }
  return Array.from(code.matchAll(declarationValue), (match) => match[1]);
}

// Every color literal in one source text, as { line, literal }.
export function scanColors(source, file) {
  const isStyleSheet = STYLE_EXTENSIONS.includes(path.extname(file).toLowerCase());
  return source.split(/\r?\n/).flatMap((line, index) => {
    if (exception.test(line)) {
      return [];
    }
    return searchedText(line, isStyleSheet)
      .flatMap((text) => Array.from(text.matchAll(color), ([literal]) => ({ line: index + 1, literal })));
  });
}

function main(args) {
  const settings = lintSettings();
  const destination = settings.tokens.length ? settings.tokens.join(', ') : 'a design token file listed in lint.tokens';
  let failed = false;
  for (const file of filesToScan(args, EXTENSIONS, settings.files)) {
    if (matchesAny(file, settings.tokens)) {
      continue;
    }
    for (const { line, literal } of scanColors(readProjectFile(file), file)) {
      console.error(`${file}:${line}: ${literal} belongs in ${destination}`);
      failed = true;
    }
  }
  process.exitCode = failed ? 1 : 0;
}

main(process.argv.slice(2));
