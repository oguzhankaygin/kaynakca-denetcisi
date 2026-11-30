import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";

import {audit, collectDois} from "../docs/js/index.js";
import {build, render} from "../docs/js/report.js";

const {year, cases} = JSON.parse(readFileSync(new URL("./parite.json", import.meta.url), "utf8"));

function verify(call, expected) {
  if (Object.hasOwn(expected, "error")) {
    assert.throws(call, {message: expected.error});
  } else {
    const actual = call();
    assert.deepStrictEqual(actual, expected.value);
    // Also check field and DOI request order, which deepStrictEqual ignores for objects.
    assert.equal(JSON.stringify(actual), JSON.stringify(expected.value));
  }
}

for (const entry of cases) {
  test(entry.name, () => {
    verify(() => collectDois(entry.text), entry.dois);
    verify(() => audit(entry.text, entry.responses ?? null, {year}), entry.audit);
    if (Object.hasOwn(entry, "document")) {
      const report = build(entry.text, {document: entry.document, year});
      verify(() => ({report, markdown: render(report)}), {value: entry.document_audit});
      assert.equal(render(report, false), entry.plain);
    }
  });
}
