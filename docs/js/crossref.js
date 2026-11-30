import {DOI, normalize, surname} from "./parse.js";
import {casefold} from "./unicode.js";

const result = (status, message) => ({status, message});
const isDict = value => value !== null && typeof value === "object" && !Array.isArray(value);
const truthy = value => isDict(value) ? Object.keys(value).length > 0 :
  Array.isArray(value) ? value.length > 0 : Boolean(value);

function typeName(value) {
  if (value === null) return "NoneType";
  if (Array.isArray(value)) return "list";
  if (isDict(value)) return "dict";
  if (typeof value === "string") return "str";
  if (typeof value === "boolean") return "bool";
  return /^[+-]?\d+$/u.test(String(value)) ? "int" : "float";
}

function get(value, key, fallback = null) {
  if (!isDict(value)) throw new Error("'" + typeName(value) + "' object has no attribute 'get'");
  return Object.hasOwn(value, key) ? value[key] : fallback;
}

class MissingIndex extends Error {}

function first(value) {
  if (isDict(value)) throw new MissingIndex("0");
  if (Array.isArray(value) || typeof value === "string") {
    if (!value.length) throw new Error(typeName(value) + " index out of range");
    return typeof value === "string" ? String.fromCodePoint(value.codePointAt(0)) : value[0];
  }
  throw new Error("'" + typeName(value) + "' object is not subscriptable");
}

function normalizedString(value) {
  if (typeof value !== "string") {
    throw new Error("normalize() argument 2 must be str, not " + typeName(value));
  }
  return normalize(value);
}

function compare(ref, metadata) {
  const titles = get(metadata, "title");
  const title = truthy(titles) ? first(titles) : "";
  const authors = get(metadata, "author");
  let firstAuthor = "";
  if (truthy(authors)) {
    const author = first(authors);
    const family = get(author, "family");
    firstAuthor = truthy(family) ? family : get(author, "name", "");
  }
  let year = null;
  for (const field of ["published", "issued", "published-print", "published-online"]) {
    const date = get(metadata, field);
    const parts = get(truthy(date) ? date : {}, "date-parts");
    if (truthy(parts) && truthy(first(parts))) {
      year = first(first(parts));
      break;
    }
  }
  const differences = [];
  for (const [label, local, remote] of [
    ["başlık", normalize(ref.title), normalizedString(title)],
    ["yıl", ref.year, year],
    ["ilk yazar", ref.authors.length ? surname(ref.authors[0]) : "", normalizedString(firstAuthor)],
  ]) {
    if (!truthy(local) || !truthy(remote)) differences.push(label + " karşılaştırılamadı");
    else if (local !== (typeof remote === "boolean" ? Number(remote) : remote)) differences.push(label);
  }
  return differences.length
    ? result("mismatch", "DOI kaydıyla uyumsuz: " + differences.join(", "))
    : result("match", "DOI kaydıyla uyumlu");
}

export function doiRequests(references) {
  const requests = new Map();
  for (const ref of references) {
    if (ref.doi && DOI.test(ref.doi)) {
      const key = casefold(ref.doi);
      if (!requests.has(key)) requests.set(key, ref.doi);
    }
  }
  return Object.fromEntries(requests);
}

function suppliedResponse(responses, key) {
  const response = get(responses, key, {});
  const status = get(response, "status");
  if (status === 404) return {failure: result("not_found", "DOI bulunamadı (404)")};
  if (!truthy(status)) {
    return {failure: result("network_error", "Crossref isteği başarısız oldu veya zaman aşımına uğradı.")};
  }
  if (typeof status !== "number" && typeof status !== "boolean") {
    throw new Error("'<=' not supported between instances of 'int' and '" + typeName(status) + "'");
  }
  if (!(200 <= status && status < 300)) {
    const code = status === true ? "True" : String(status).replace(/e[+-]\d$/u, exponent => exponent.slice(0, 2) + "0" + exponent[2]);
    return {failure: result("network_error", "Crossref ağ hatası (HTTP " + code + ").")};
  }
  const payload = get(response, "payload");
  const metadata = isDict(payload) ? get(payload, "message") : null;
  return isDict(metadata) ? {metadata} :
    {failure: result("response_error", "Crossref yanıtı okunamadı.")};
}

export function compareResponses(references, responses) {
  const results = new Map();
  const cache = new Map();
  for (const [offset, ref] of references.entries()) {
    const index = offset + 1;
    if (!ref.doi) continue;
    if (!DOI.test(ref.doi)) {
      results.set(index, result("invalid", "Geçersiz DOI biçimi; sorgu yapılmadı."));
      continue;
    }
    const key = casefold(ref.doi);
    if (!cache.has(key)) cache.set(key, suppliedResponse(responses, key));
    const {failure, metadata} = cache.get(key);
    try {
      results.set(index, failure ?? compare(ref, metadata));
    } catch (error) {
      if (error instanceof MissingIndex) throw error; // Python lookup propagates KeyError.
      results.set(index, result("response_error", "Crossref yanıtı okunamadı: " + error.message));
    }
  }
  return results;
}
