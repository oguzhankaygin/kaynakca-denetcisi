import {BOUNDARY, DIGIT, END, LETTER, SPACE, WORD, casefold, full, integer, rx, strip, rstrip,
  stripChars, unquote, words} from "./unicode.js";

export const APA = "APA 7";
export const IEEE = "IEEE";
export const MLA = "MLA";
export const CHICAGO = "Chicago (yazar-tarih)";
export const UNKNOWN = "bilinmeyen";
export const YEAR = "(?:1[0-9]{3}|2[0-9]{3})";
const S = "[" + SPACE + "]";
const NUMBER = rx(String.raw`^${S}*(?:\[(${DIGIT}+)\]|(${DIGIT}+)\.)${S}*`);
const BULLET = rx("^" + S + "*[-*•–]" + S + "+");
const DOI_PATTERN = String.raw`10\.${DIGIT}{4,9}/[^${SPACE}<>"?#]+`;
export const DOI = full(DOI_PATTERN, "i");
// Dengeli parantezler bağlantının parçasıdır; eşi olmayan kapanış parantezi çevre metne aittir.
const URL = rx(String.raw`https?://(?:[^${SPACE}<>"\]})(]|\((?:[^${SPACE}<>"()]|\([^${SPACE}<>"()]*\))*\))+`, "gi");
const LINKED_DOI = String.raw`https?://(?:dx\.)?doi\.org/([^\n]+)`;
const ACCESS = rx(String.raw`(?:erişim(?: tarihi)?|accessed|retrieved)${S}*[:.,]?${S}*(${DIGIT}{4}-${DIGIT}{2}-${DIGIT}{2}|${DIGIT}{1,2}[./-]${DIGIT}{1,2}[./-]${DIGIT}{4}|${DIGIT}{1,2}\.?${S}+${LETTER}+\.?${S}+${DIGIT}{4}|${LETTER}+${S}+${DIGIT}{1,2},?${S}+${DIGIT}{4})`, "i");

// APA Türkçe kalıbı: "… adresinden 5 Ocak 2024 tarihinde erişildi."
const ACCESS_TR = rx(String.raw`(${DIGIT}{4}-${DIGIT}{2}-${DIGIT}{2}|${DIGIT}{1,2}[./-]${DIGIT}{1,2}[./-]${DIGIT}{4}|${DIGIT}{1,2}\.?${S}+${LETTER}+${S}+${DIGIT}{4})${S}+tarihinde${S}+erişil${LETTER}*`, "i");
const SOURCE_LABEL = rx(String.raw`(?:erişim adresi|adresinden|retrieved from|available (?:at|from))${S}*:?|\(${S}*\)`, "gi");
// Başlık sonundaki baskı ve tez notları aramayı bozar: "(5. baskı)", "(Yayımlanmamış yüksek lisans tezi)".
const TITLE_NOTE = rx(String.raw`${S}*[(\[][^()\[\]]*(?:baskı|bs\.|ed\.|edition|tez|thesis|dissertation)[^()\[\]]*[)\]]${END}`, "i");

function reference(raw) {
  return {
    raw, authors: [], year: null, title: "", source: "", volume: "", issue: "",
    pages: "", doi: "", url: "", access_date: "", style: UNKNOWN, confidence: 0,
    number: null, kind: "", language: "", author_text: "", doi_from_url: false,
  };
}

// Retain the exact IEEE number for matching before converting the report to JSON numbers.
export const exactNumbers = new WeakMap();

export function normalize(value) {
  const folded = casefold(value.normalize("NFC").replace(/[Iİı]/gu, "i"));
  return (folded.match(/[\p{L}\p{N}]+/gu) ?? []).join(" ");
}

// Sıralama anahtarı: kişi için soyadı, kurum yazarı için adın tamamı.
export function sortName(author) {
  if (author.includes(",") || rx(String.raw`(?:^|${S})${LETTER}\.`).test(author)) return surname(author);
  return normalize(author);
}

export function surname(author) {
  if (author.includes(",")) return normalize(author.split(",", 1)[0]);
  return normalize(words(author).filter(word => stripChars(word, ".")).at(-1) ?? "");
}

function authors(value, style) {
  value = value.replace(rx(BOUNDARY + String.raw`(?:et${S}+al|ve${S}+ark)\.?`, "gi"), "");
  const parts = value.split(rx(S + "*(?:;|" + S + "+&|" + S + "+ve" + S +
    "+|" + S + "+and" + S + "+)" + S + "*", "i"));
  const result = [];
  for (const part of parts) {
    const name = stripChars(part, " ,;");
    if (!name) continue;
    const inverted = [...name.matchAll(rx(String.raw`(?:^|,${S}*)([^,]+,${S}*(?:${LETTER}\.${S}*)+)(?=,|$)`, "g"))];
    if (inverted.length > 1) {
      result.push(...inverted.map(match => strip(match[1])));
    } else if (style === IEEE) {
      result.push(...name.split(rx(String.raw`,${S}*(?=${LETTER}\.)`)));
    } else {
      result.push(name);
    }
  }
  return result;
}

function period(value) {
  const abbreviations = new Set(["ark", "al", "yay", "vol", "no", "pp", "ed", "eds", "dr"]);
  const letter = rx(LETTER);
  for (const match of value.matchAll(rx(String.raw`\.(?=${S}|$)`, "g"))) {
    let start = match.index;
    let length = 0;
    while (start > 0) {
      const end = start;
      start--;
      if (value.charCodeAt(start) >= 0xDC00 && value.charCodeAt(start) <= 0xDFFF &&
          start > 0 && value.charCodeAt(start - 1) >= 0xD800 && value.charCodeAt(start - 1) <= 0xDBFF) start--;
      if (!letter.test(value.slice(start, end))) {
        start = end;
        break;
      }
      length++;
    }
    const prefix = value.slice(0, match.index);
    const count = char => prefix.split(char).length - 1;
    if (count("(") > count(")") || count("[") > count("]")) continue;
    if (length === 1 || (length && abbreviations.has(casefold(value.slice(start, match.index))))) continue;
    return [strip(value.slice(0, match.index)), strip(value.slice(match.index + 1))];
  }
  return [stripChars(value, " ."), ""];
}

function metadata(ref, source) {
  for (const [name, label] of [["volume", "vol\\.?|cilt"], ["issue", "no\\.?|sayı"],
    ["pages", "pp?\\.?|s\\.|sayfa"]]) {
    const match = rx(String.raw`(?:^|[,;])${S}*(?:${label})(?=${S}|:|${DIGIT})${S}*:?${S}*([^,;]+)`, "i").exec(source);
    if (match) ref[name] = stripChars(match[1], " .");
  }
  // Kitap bölümü: "İçinde A. Editör (Ed.), Kitap (ss. 112-130)" / "In … (pp. 12–30)".
  const chapter = rx(String.raw`\((?:ss?|pp?)\.${S}*(${DIGIT}+${S}*[-–]${S}*${DIGIT}+)\)`, "i").exec(source);
  if (chapter && !ref.pages) ref.pages = chapter[1];
  const compact = !ref.volume && rx(String.raw`(,${S}*|${S}+)(${DIGIT}+)(?:${S}*\(${S}*(${DIGIT}+)${S}*\))?${S}*[:,]${S}*([^,;]+)`).exec(source);
  if (compact) {
    ref.volume = compact[2];
    ref.issue ||= compact[3] || "";
    ref.pages ||= stripChars(compact[4], " .");
  }
  const boundary = rx(String.raw`[,;]${S}*(?:(?:vol\.?|cilt|no\.?|sayı|pp?\.|s\.|sayfa)${S}*:?${S}*${DIGIT}|${DIGIT}+(?:${S}*[(:,]|${S}*$))`, "i").exec(source);
  const separator = boundary || compact;
  ref.source = stripChars(separator ? source.slice(0, separator.index) : source, " ,.;:");
}

function plain(raw) {
  const ref = reference(raw);
  raw = words(raw).join(" ");
  const numbered = NUMBER.exec(raw);
  if (numbered) {
    const number = integer(numbered[1] || numbered[2]);
    exactNumbers.set(ref, number);
    ref.number = Number(number);
    raw = raw.slice(numbered[0].length);
  }
  raw = raw.replace(BULLET, "");
  const links = [...raw.matchAll(URL)];
  if (links.length) {
    const link = links.find(match => match[0].toLowerCase().includes("doi.org/")) ?? links[0];
    ref.url = link[0].replace(/[.,;]+$/u, "");
    const linked = rx("^" + LINKED_DOI, "i").exec(ref.url);
    if (linked) {
      ref.doi = unquote(linked[1]);
      ref.doi_from_url = true;
    }
  }
  raw = raw.replace(URL, "");
  const explicit = rx(BOUNDARY + "doi" + S + "*:" + S + "*([^" + SPACE + ",;]+)", "i").exec(raw);
  const doi = explicit || rx(DOI_PATTERN, "i").exec(raw);
  if (doi) {
    ref.doi = (explicit ? doi[1] : doi[0]).replace(/[.,;]+$/u, "");
    ref.doi_from_url = false;
    raw = raw.slice(0, doi.index) + raw.slice(doi.index + doi[0].length);
  }
  const access = ACCESS.exec(raw) ?? ACCESS_TR.exec(raw);
  if (access) {
    ref.access_date = access[1];
    raw = raw.slice(0, access.index) + raw.slice(access.index + access[0].length);
  }
  raw = stripChars(raw.replace(rx(S + "+\\.", "g"), "."), " ,;[]");
  const quoted = /["“]([^"”]+)["”]/u.exec(raw);
  const apa = rx(String.raw`\(${S}*(${YEAR}|t\.y\.|n\.d\.)[a-z]?(?:${S}*,[^()]*)?${S}*\)${S}*\.`, "i").exec(raw);
  const chicago = rx(String.raw`\.${S}+(${YEAR})[a-z]?\.${S}*`).exec(raw);
  const yearPattern = rx(BOUNDARY + "(" + YEAR + ")[a-z]?" + BOUNDARY);
  let year = yearPattern.exec(raw);
  let source;
  if (apa) {
    [ref.style, ref.confidence] = [APA, 0.95];
    ref.author_text = stripChars(raw.slice(0, apa.index), " ,");
    [ref.title, source] = period(raw.slice(apa.index + apa[0].length));
    year = rx(YEAR).exec(apa[1]);
  } else if (chicago && (!quoted || chicago.index + chicago[0].length <= quoted.index)) {
    [ref.style, ref.confidence] = [CHICAGO, 0.9];
    ref.author_text = stripChars(raw.slice(0, chicago.index + 1), " ,");
    if (quoted) {
      ref.title = stripChars(quoted[1], " .,");
      source = raw.slice(quoted.index + quoted[0].length);
    } else {
      [ref.title, source] = period(raw.slice(chicago.index + chicago[0].length));
    }
  } else if (quoted) {
    const ieee = ref.number !== null || (rx(BOUNDARY + String.raw`vol\.${S}*${DIGIT}[^\n]*${BOUNDARY}no\.`, "i").test(raw) &&
      rx("^" + S + "*" + LETTER + "\\.").test(raw));
    [ref.style, ref.confidence] = ieee ? [IEEE, 0.95] : [MLA, 0.8];
    ref.author_text = stripChars(raw.slice(0, quoted.index), " ,");
    ref.title = stripChars(quoted[1], " .,");
    source = raw.slice(quoted.index + quoted[0].length);
    year = yearPattern.exec(source);
  } else {
    let tail;
    [ref.author_text, tail] = period(raw);
    [ref.title, source] = period(tail);
    if (year && rx("," + S + "*" + YEAR + "\\.?" + S + "*$").test(raw)) {
      if (ref.number !== null && rx("^" + S + "*" + LETTER + "\\.").test(raw)) {
        [ref.style, ref.confidence] = [IEEE, 0.75];
      } else if (ref.author_text.includes(",") && source) {
        [ref.style, ref.confidence] = [MLA, 0.7];
      }
    }
    if (!tail) [ref.author_text, ref.title] = ["", ref.author_text];
  }
  if (year) {
    ref.year = Number(year[0].slice(0, 4));
    source = source.replace(rx("(?:[, (]|^)" + ref.year + "[a-z]?(?![" + WORD + "])\\)?", "g"), "");
  }
  ref.title = ref.title.replace(TITLE_NOTE, "");
  source = source.replace(SOURCE_LABEL, "");
  ref.authors = authors(ref.author_text, ref.style);
  metadata(ref, stripChars(source, " .,;"));
  if (ref.url && !ref.doi && !ref.volume && !ref.pages) ref.kind = "web";
  return ref;
}

const BIB_TOKEN = rx(S + "*(?:%[^\\n]*" + S + "*)*", "y");
const BIB_ENTRY = rx("@([" + WORD + "]+)" + S + "*([({])", "y");
const BIB_BARE = rx("[^" + SPACE + ",#})]+", "y");
const BIB_KEY = rx("[^" + SPACE + ",})]+", "y");
const BIB_FIELD = rx("([" + WORD + "]+)" + S + "*=" + S + "*", "y");

function matchAt(pattern, text, pos) {
  pattern.lastIndex = pos;
  return pattern.exec(text);
}

function bibSpace(text, pos) {
  matchAt(BIB_TOKEN, text, pos);
  return BIB_TOKEN.lastIndex;
}

function bibValue(text, pos) {
  const start = pos;
  const opener = text[pos];
  if (opener !== "{" && opener !== '"') {
    const match = matchAt(BIB_BARE, text, pos);
    if (!match) throw new Error("BibTeX alan değeri eksik.");
    return [match[0], BIB_BARE.lastIndex, false];
  }
  const closer = opener === "{" ? "}" : '"';
  let depth = 0;
  for (pos++; pos < text.length; pos++) {
    const char = text[pos];
    if (char === "\\") {
      pos += (text.codePointAt(pos + 1) ?? 0) > 0xFFFF ? 2 : 1;
      continue;
    }
    if (depth === 0 && char === closer) return [text.slice(start + 1, pos), pos + 1, true];
    if (char === "{") depth++;
    else if (char === "}") depth--;
  }
  throw new Error("Kapanmamış BibTeX alan değeri.");
}

function* bibEntries(text) {
  let pos = 0;
  const macros = new Map();
  while (pos < text.length) {
    pos = bibSpace(text, pos);
    if (pos === text.length) break;
    const entry = matchAt(BIB_ENTRY, text, pos);
    if (!entry) throw new Error("BibTeX kayıt başlığı bekleniyor.");
    const kind = entry[1].toLowerCase();
    const opener = entry[2];
    const closer = opener === "{" ? "}" : ")";
    const start = pos;
    const entryEnd = BIB_ENTRY.lastIndex;
    pos = bibSpace(text, entryEnd);
    if (kind === "comment") {
      pos = opener === "{" ? bibValue(text, entryEnd - 1)[1] : text.indexOf(")", pos) + 1;
      if (!pos) throw new Error("Kapanmamış BibTeX yorumu.");
      continue;
    }
    if (kind !== "string" && kind !== "preamble") {
      const key = matchAt(BIB_KEY, text, pos);
      if (!key) throw new Error("BibTeX kayıt anahtarı eksik.");
      pos = bibSpace(text, BIB_KEY.lastIndex);
      if (text[pos] === ",") pos++;
      else if (text[pos] !== closer) throw new Error("BibTeX kayıt anahtarından sonra virgül bekleniyor.");
    }
    const fields = new Map();
    while (true) {
      pos = bibSpace(text, pos);
      if (text[pos] === closer) {
        pos++;
        break;
      }
      const name = matchAt(BIB_FIELD, text, pos);
      if (!name && kind !== "preamble") throw new Error("BibTeX alanı veya kayıt sonu bekleniyor.");
      if (name) pos = BIB_FIELD.lastIndex;
      const pieces = [];
      while (true) {
        let value, literal;
        [value, pos, literal] = bibValue(text, bibSpace(text, pos));
        pieces.push(literal ? value : (macros.get(value.toLowerCase()) ?? value));
        pos = bibSpace(text, pos);
        if (text[pos] !== "#") break;
        pos++;
      }
      if (name) fields.set(name[1].toLowerCase(), pieces.join(""));
      if (text[pos] === ",") pos++;
      else if (text[pos] !== closer) throw new Error("BibTeX alanından sonra virgül bekleniyor.");
    }
    if (kind === "string") {
      for (const [key, value] of fields) macros.set(key, value);
    } else if (kind !== "preamble") {
      yield [kind, fields, text.slice(start, pos)];
    }
  }
}

function* bib(text) {
  for (const [kind, fields, raw] of bibEntries(text)) {
    const get = key => fields.get(key) ?? "";
    const authorText = get("author") || get("editor");
    const authors = [];
    let depth = 0;
    let start = 0;
    for (const token of authorText.matchAll(rx("[{}]|" + S + "+and" + S + "+", "gi"))) {
      if (token[0] === "{") depth++;
      else if (token[0] === "}") depth--;
      else if (!depth) {
        authors.push(strip(authorText.slice(start, token.index)));
        start = token.index + token[0].length;
      }
    }
    authors.push(strip(authorText.slice(start)));
    const clean = value => strip(value.replace(/[{}]/gu, ""));
    const year = rx(YEAR).exec(get("year") || get("date"));
    let doi = get("doi").replace(rx(String.raw`^(?:doi:${S}*|https?://(?:dx\.)?doi\.org/)`, "i"), "");
    const url = clean(get("url"));
    if (!doi) doi = full(LINKED_DOI, "i").exec(url)?.[1] ?? "";
    const source = ["journaltitle", "journal", "booktitle", "publisher", "institution",
      "school", "organization", "howpublished"].find(key => get(key));
    yield Object.assign(reference(raw), {
      authors: authors.map(clean).filter(Boolean),
      year: year ? Number(year[0]) : null,
      title: clean(get("title")), source: clean(get(source)), volume: clean(get("volume")),
      issue: clean(get("number")), pages: clean(get("pages")), doi: clean(doi), url,
      access_date: clean(get("urldate")), kind, language: clean(get("langid") || get("language")),
      author_text: clean(authorText), doi_from_url: Boolean(doi && !get("doi")),
    });
  }
}

export function parse(text, bibtex = false) {
  text = strip(text.replace(/^\uFEFF+/u, ""));
  const bibStart = text.replace(rx("^(?:%[^\\n]*(?:\\n|" + END + ")" + S + "*)+"), "");
  if (bibtex || matchAt(BIB_ENTRY, bibStart, 0)) return [...bib(text)];
  const entries = [];
  let pending = [];
  for (let line of text.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/u)) {
    line = rstrip(line);
    if (!strip(line)) {
      if (pending.length) entries.push(pending.join(" "));
      pending = [];
    } else if (pending.length && rx("^" + S).test(line) && !(NUMBER.test(line) || BULLET.test(line))) {
      pending.push(strip(line));
    } else {
      if (pending.length) entries.push(pending.join(" "));
      pending = [strip(line)];
    }
  }
  if (pending.length) entries.push(pending.join(" "));
  return entries.map(plain);
}
