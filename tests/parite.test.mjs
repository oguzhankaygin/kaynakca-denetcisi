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

test("eşi olmayan vekil karakterler Crossref etiketlerinden atılır (Python ile aynı)", () => {
  const text = "Işık, A. (2022). Kurgusal iz. Örnek Yay. doi:10.0000/ornek.iz";
  const message = {"updated-by": [{type: "retraction\ud800", label: "Ret\udc00raction \u{1F600}"}]};
  const {report} = audit(text, {"10.0000/ornek.iz": {status: 200, payload: {message}}}, {year});
  const [finding] = report.references[0].crossref.findings;
  assert.equal(finding.code, "GERI_CEKILMIS");
  assert.match(finding.message, /Retraction \u{1F600}/u);
  assert.ok(JSON.stringify(report).isWellFormed());
});
