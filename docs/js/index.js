import {doiRequests} from "./crossref.js";
import {parse} from "./parse.js";
import {build, render} from "./report.js";

export function collectDois(text) {
  return doiRequests(parse(text));
}

export function audit(text, responses = null, {year} = {}) {
  const report = build(text, {responses, year});
  return {report, markdown: render(report, true)};
}
