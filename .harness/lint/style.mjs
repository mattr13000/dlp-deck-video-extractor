// Function style checks that oxlint has no rule for:
//   - one statement per line, and an `if` with an `else` uses braces;
//   - no function name that labels a piece instead of naming what it does (buildPart2, handleThing);
//   - no line longer than the limit (lint.max_line_length, 120 by default; a tab counts lint.tab_width, 4).
// A line ending in `// style-ok -- <reason>` is skipped. Scope: lint.files in .harness/project.json.
//
//   node .harness/lint/style.mjs          every JavaScript or TypeScript file in scope
//   node .harness/lint/style.mjs FILE...  those files, if in scope
import { filesToScan, lintSettings, readProjectFile } from './scope.mjs';

const CODE_EXTENSIONS = ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx'];
const DEFAULT_MAX_LINE_LENGTH = 120;
const DEFAULT_TAB_WIDTH = 4;

const exception = /\/\/ style-ok -- \s*\S/;
// Quoted text and comments, blanked before looking for semicolons and keywords.
const quotedOrComment = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\*.*?\*\/|\/\/.*$/g;
// After a semicolon: a type member (`out: GainNode`), not a second statement.
const typeMember = /^\s*(?:readonly\s+)?[\w$]+\??\s*:/;
// Function names that number or label a piece instead of naming what it does.
const vagueSuffix = /(?:Part|Step|Helper|Inner|Impl)\d*$|\d$/;
const vaguePrefix = /^(?:handle|process|do|run)[A-Z]/;
const declaration =
  /\bfunction\s+([\w$]+)\s*\(|\b(?:const|let)\s+([\w$]+)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[\w$]+)\s*=>/g;

// The line with quoted text and comments blanked, so their semicolons do not count.
function codeOnly(line) {
  return line.replace(quotedOrComment, (match) => (match.startsWith('/') ? '' : '""'));
}

// The line with every `for (…)` header emptied: its semicolons are not statements.
function withoutForHeaders(line) {
  let out = '';
  let index = 0;
  for (const match of line.matchAll(/\bfor\s*\(/g)) {
    if (match.index < index) {
      continue;
    }
    out += `${line.slice(index, match.index)}for (`;
    let depth = 1;
    let cursor = match.index + match[0].length;
    while (cursor < line.length && depth > 0) {
      depth += line[cursor] === '(' ? 1 : line[cursor] === ')' ? -1 : 0;
      cursor += 1;
    }
    out += ')';
    index = cursor;
  }
  return out + line.slice(index);
}

function hasTwoStatements(code) {
  const parts = withoutForHeaders(code).split(';');
  return parts.slice(1).some((rest) => {
    const trimmed = rest.trim();
    return trimmed !== '' && !trimmed.startsWith('}') && !trimmed.startsWith(')') && !typeMember.test(rest);
  });
}

function isBareElse(code) {
  return /\belse\b(?!\s*(?:\{|if\b))/.test(code);
}

function isBareIf(code) {
  return /^\s*(?:\}\s*else\s+)?if\s*\(.*\)\s*[^\s{]/.test(code) && code.trim().endsWith(';');
}

// Every style error in one source text, as { line, message }.
export function scanStyle(source, { maxLineLength = DEFAULT_MAX_LINE_LENGTH, tabWidth = DEFAULT_TAB_WIDTH } = {}) {
  const lines = source.split(/\r?\n/);
  const codes = lines.map(codeOnly);
  const nextCode = (index) => codes.slice(index + 1).find((code) => code.trim() !== '') ?? '';
  return lines.flatMap((line, index) => {
    if (exception.test(line)) {
      return [];
    }
    const code = codes[index];
    const found = [];
    if (line.replaceAll('\t', ' '.repeat(tabWidth)).length > maxLineLength) {
      found.push(`line longer than ${maxLineLength} characters`);
    }
    if (hasTwoStatements(code)) {
      found.push('two statements on one line');
    }
    if (isBareElse(code)) {
      found.push('else without braces');
    }
    if (isBareIf(code) && /^\s*else\b/.test(nextCode(index))) {
      found.push('if with an else needs braces');
    }
    for (const match of code.matchAll(declaration)) {
      const name = match[1] ?? match[2];
      if (vagueSuffix.test(name) || vaguePrefix.test(name)) {
        found.push(`function name ${name} labels a piece, name what it does`);
      }
    }
    return found.map((message) => ({ line: index + 1, message }));
  });
}

function main(args) {
  const settings = lintSettings();
  const options = { maxLineLength: settings.max_line_length, tabWidth: settings.tab_width };
  let failed = false;
  for (const file of filesToScan(args, CODE_EXTENSIONS, settings.files)) {
    for (const { line, message } of scanStyle(readProjectFile(file), options)) {
      console.error(`${file}:${line}: ${message} (.harness/conventions/development.md, Names and flow)`);
      failed = true;
    }
  }
  process.exitCode = failed ? 1 : 0;
}

main(process.argv.slice(2));
