// Both languages must define the same strings, without characters lost to a wrong encoding.
import { test } from "node:test";
import assert from "node:assert/strict";
import en from "../../static/js/i18n/en.js";
import fr from "../../static/js/i18n/fr.js";

const LOST = /\p{L}\?\p{L}|\s\?\p{L}|\?\?|\uFFFD|Ã/u;
const LOST_IN_CODE = /\p{L}\?\p{L}|\uFFFD|Ã/u;   // strings with parameters: "??" is an operator there

test("English and French define the same keys", () => {
  assert.deepEqual(Object.keys(fr).sort(), Object.keys(en).sort());
});

for (const [language, strings] of Object.entries({ en, fr })) {
  test(`no lost characters in ${language}`, () => {
    for (const [key, value] of Object.entries(strings)) {
      assert.doesNotMatch(String(value), typeof value === "function" ? LOST_IN_CODE : LOST, key);
    }
  });
}
