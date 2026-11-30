import {compareResponses, doiUrl, RETRACTION_NOTICE} from "./crossref.js";
import {normalize, parse} from "./parse.js";
import {audit, majority} from "./rules.js";

export const NOTICE = "Biçim denetimi ve DOI meta verisi karşılaştırması kaynak gerçekliğini kanıtlamaz.";

function quote(value) {
  const encoded = encodeURIComponent(value).replace(/[!'()*]/gu, char =>
    "%" + char.charCodeAt(0).toString(16).toUpperCase());
  return encoded.replace(/%20/gu, "+");
}

export function links(ref) {
  const query = quote(ref.title || ref.authors.join(" ") || ref.raw);
  const result = {
    "Google Scholar": "https://scholar.google.com/scholar?q=" + query,
    "Crossref": "https://search.crossref.org/?q=" + query,
  };
  if (ref.doi) result.DOI = doiUrl(ref.doi);
  const language = normalize(ref.language);
  const sample = [ref.title, ref.source, ref.author_text].join(" ");
  if (["tr", "tr tr", "tur", "turkish", "türkçe"].includes(language) ||
      /[çğıöşüİÇĞÖŞÜ]/u.test(sample) ||
      normalize(sample).split(" ").some(word => ["ve", "icin", "yayinlari", "dergisi"].includes(word))) {
    result["TR Dizin"] = "https://search.trdizin.gov.tr/tr/yayin/ara";
    result["YÖK Tez"] = "https://tez.yok.gov.tr/UlusalTezMerkezi/";
  }
  return result;
}

export function build(text, {bibtex = false, document = null, responses = null, year} = {}) {
  const refs = parse(text, bibtex);
  const findings = audit(refs, document, year);
  const byReference = new Map();
  const counts = {hata: 0, uyari: 0, bilgi: 0};
  for (const finding of findings) {
    counts[finding.severity]++;
    if (!byReference.has(finding.reference)) byReference.set(finding.reference, []);
    byReference.get(finding.reference).push(finding);
  }
  const results = responses === null ? new Map() : compareResponses(refs, responses);
  return {
    notice: NOTICE + (responses !== null ? "\n" + RETRACTION_NOTICE : ""),
    crossref_enabled: responses !== null,
    summary: {references: refs.length, style: majority(refs), ...counts},
    findings: byReference.get(null) ?? [],
    references: refs.map((ref, offset) => {
      const index = offset + 1;
      return {...ref, index, findings: byReference.get(index) ?? [], links: links(ref),
        crossref: results.get(index) ?? null};
    }),
  };
}

const entities = {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;"};
function markup(value) {
  return String(value).replace(/[&<>"']/gu, char => entities[char])
    .replace(/([\\`*_{}\[\]()#+.!|~\-])/gu, "\\$1");
}

function findings(items, markdown) {
  const safe = markdown ? markup : String;
  return items.map(item => {
    let line = "- [" + item.severity + "] " + item.code + " — " +
      safe(item.message) + " Öneri: " + safe(item.suggestion);
    for (const {label, url} of item.links ?? []) {
      line += markdown ? " [" + safe(label) + "](<" + url + ">)" : " " + label + " (" + url + ")";
    }
    return line;
  });
}

export function render(report, markdown = true) {
  const {summary} = report;
  const lines = [
    (markdown ? "# " : "") + "Kaynakça denetim raporu", "", ...report.notice.split("\n"),
    "Crossref: " + (report.crossref_enabled ? "açık" : "kapalı"), "",
  ];
  if (markdown) {
    lines.push("| Kaynak | Baskın stil | Hata | Uyarı | Bilgi |",
      "| ---: | --- | ---: | ---: | ---: |",
      `| ${summary.references} | ${summary.style} | ${summary.hata} | ${summary.uyari} | ${summary.bilgi} |`);
  } else {
    lines.push(summary.references + " kaynak · Baskın stil: " + summary.style + " · " +
      summary.hata + " hata, " + summary.uyari + " uyarı, " + summary.bilgi + " bilgi");
  }
  if (report.findings.length) {
    lines.push("", markdown ? "## Belge bulguları" : "Belge bulguları", "");
    for (const line of findings(report.findings, markdown)) lines.push(line);
  }
  for (const ref of report.references) {
    let title = ref.title || "Başlık ayrıştırılamadı";
    if (markdown) title = markup(title);
    lines.push("", (markdown ? "## " : "") + ref.index + ". " + title, "",
      "Stil tahmini: " + ref.style + " (" + (ref.confidence * 100).toFixed(0) + "%)");
    if (ref.findings.length) lines.push("", ...findings(ref.findings, markdown));
    else lines.push("", "Biçim bulgusu yok.");
    if (ref.crossref) {
      const {message} = ref.crossref;
      lines.push("", markdown ? markup(message) : message);
      if (ref.crossref.findings.length) lines.push("", ...findings(ref.crossref.findings, markdown));
    }
    lines.push("", "Elle doğrulama kontrol listesi", "");
    for (const [name, url] of Object.entries(ref.links)) {
      lines.push(markdown ? "- [ ] [" + name + "](<" + url + ">)" : "[ ] " + name + ": " + url);
    }
  }
  return lines.join("\n");
}
