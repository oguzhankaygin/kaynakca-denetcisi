import {DOI, normalize, surname} from "./parse.js";
import {casefold} from "./unicode.js";

const result = (status, message, findings = []) => ({status, message, findings});
const isDict = value => value !== null && typeof value === "object" && !Array.isArray(value);
const truthy = value => isDict(value) ? Object.keys(value).length > 0 :
  Array.isArray(value) ? value.length > 0 : Boolean(value);

export const RETRACTION_NOTICE =
  "Geri çekilme bilgisi Crossref'teki Retraction Watch verisine dayanır; " +
  "bulgu yoksa bu, yayının geri çekilmediğini kanıtlamaz.";

const RETRACTION_SUGGESTION =
  "Kaynağı kullanmayın veya geri çekilme bildirimini ve gerekçesini okuyup metinde açıkça belirtin.";
const UPDATE_SUGGESTION = "Bildirimi okuyun ve kullandığınız bilgiyi yayının güncel sürümünden kontrol edin.";
const UPDATE_TYPES = new Map(Object.entries({
  retraction: ["GERI_CEKILMIS", "hata", "Bu yayın geri çekilmiş"],
  withdrawal: ["GERI_CEKILMIS", "hata", "Bu yayın geri çekilmiş"],
  removal: ["GERI_CEKILMIS", "hata", "Bu yayın kaldırılmış"],
  partial_retraction: ["GERI_CEKILMIS", "hata", "Bu yayın kısmen geri çekilmiş"],
  expression_of_concern: ["ENDISE_BILDIRIMI", "uyari", "Bu yayın için endişe bildirimi var"],
  correction: ["DUZELTME_VAR", "bilgi", "Bu yayın için düzeltme var"],
  erratum: ["DUZELTME_VAR", "bilgi", "Bu yayın için düzeltme var"],
  corrigendum: ["DUZELTME_VAR", "bilgi", "Bu yayın için düzeltme var"],
  reinstatement: ["DUZELTME_VAR", "bilgi", "Bu yayın yeniden yayımlandı"],
}));

export function doiUrl(doi) {
  return "https://doi.org/" + encodeURIComponent(doi).replace(/[!'()*]|%2F/gu, part =>
    part === "%2F" ? "/" : "%" + part.charCodeAt(0).toString(16).toUpperCase());
}

function cleanString(value) {
  // Eşi olmayan vekil karakterler UTF-8 çıktısını bozar; Crossref etiketlerinden at (Python ile aynı).
  return typeof value === "string"
    ? value.replace(/\p{Cs}/gu, "").split(/[\p{White_Space}\x1c-\x1f]+/u).filter(Boolean).join(" ") : "";
}

function updateDate(value) {
  const parts = isDict(value) ? value["date-parts"] : null;
  const date = Array.isArray(parts) ? parts[0] : null;
  if (!Array.isArray(date) || date.length < 1 || date.length > 3) return "";
  const limits = [9999, 12, 31];
  if (date.some((part, index) => !Number.isInteger(part) || part < 1 || part > limits[index])) return "";
  return date.map((part, index) => String(part).padStart(index === 0 ? 4 : 2, "0")).join("-");
}

function records(value) {
  if (!Array.isArray(value)) return [];
  return value.filter(isDict).map(item => {
    const kind = cleanString(item.type).toLowerCase();
    return {kind, label: cleanString(item.label) || kind || "Tür belirtilmemiş",
      date: updateDate(item.updated), doi: cleanString(item.DOI)};
  });
}

function finding(code, severity, message, suggestion, items, linkLabel) {
  const ordered = [...items].sort((a, b) => {
    const first = a.date || "~";
    const second = b.date || "~";
    return first < second ? -1 : Number(first > second);
  });
  const details = ordered.map(({label, date}) => label + ", " + (date || "tarihsiz")).join(", ");
  const dois = new Set(ordered.map(item => item.doi).filter(doi => DOI.test(doi) && !/[\uD800-\uDFFF]/u.test(doi)));
  return {code, severity, message: message + " (" + details + ").", suggestion,
    links: [...dois].map(doi => ({label: linkLabel + " DOI: " + doi, url: doiUrl(doi)}))};
}

function updates(metadata) {
  const groups = new Map();
  for (const item of records(metadata["updated-by"])) {
    if (!groups.has(item.kind)) groups.set(item.kind, []);
    groups.get(item.kind).push(item);
  }
  const findings = [];
  for (const [kind, items] of groups) {
    const [code, severity, message] = UPDATE_TYPES.get(kind) ??
      ["GUNCELLEME_VAR", "bilgi", "Bu yayın için güncelleme bildirimi var"];
    const suggestion = severity === "hata" ? RETRACTION_SUGGESTION : UPDATE_SUGGESTION;
    findings.push(finding(code, severity, message, suggestion, items, "Bildirim"));
  }
  const targets = records(metadata["update-to"]);
  if (targets.length) {
    findings.push(finding("BILDIRIM_KAYDI", "uyari", "Bu DOI bir bildirim kaydı",
      "Asıl makaleyi kaynak gösterin.", targets, "Asıl makale"));
  }
  // Geri çekilme gibi önemli bildirimler bilgi düzeyindeki düzeltmelerden önce gelsin.
  const order = ["hata", "uyari", "bilgi"];
  return findings.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
}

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
  const findings = updates(metadata);
  return differences.length
    ? result("mismatch", "DOI kaydıyla uyumsuz: " + differences.join(", "), findings)
    : result("match", "DOI kaydıyla uyumlu", findings);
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
