import {APA, DOI, IEEE, MLA, UNKNOWN, YEAR, exactNumbers, normalize, sortName, surname} from "./parse.js";
import {BOUNDARY, DIGIT, LETTER, SPACE, full, integer, rx, strip, unquote} from "./unicode.js";

const S = "[" + SPACE + "]";

export function majority(references) {
  const counts = new Map();
  for (const {style} of references) {
    if (style !== UNKNOWN) counts.set(style, (counts.get(style) ?? 0) + 1);
  }
  const [first, second] = [...counts].sort((a, b) => b[1] - a[1]);
  return first && first[1] !== second?.[1] ? first[0] : UNKNOWN;
}

function citations(references, document, add) {
  const names = new Map();
  const numbers = new Map();
  const nameKey = (name, year) => JSON.stringify([name, year]);
  const indexBy = (map, key, index) => {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(index);
  };
  for (const [offset, ref] of references.entries()) {
    const index = offset + 1;
    if (ref.authors.length && ref.year) {
      for (const name of [surname(ref.authors[0]), normalize(ref.authors[0])]) {
        indexBy(names, nameKey(name, ref.year), index);
      }
    }
    if (ref.number !== null) indexBy(numbers, exactNumbers.get(ref) ?? BigInt(ref.number), index);
  }
  const cited = new Set();
  function record(label, matches) {
    if (matches?.size) {
      for (const index of matches) cited.add(index);
    } else {
      add("ATIF_KARSILIKSIZ", "uyari", "Kaynakçada karşılığı yok: " + label,
        "Kaynakçayı veya metindeki atfı düzeltin.");
    }
  }

  const authorYear = full(S + "*([^\\n]+?)," + S + "*(" + YEAR + ")[a-z]?(?:" +
    S + "*," + S + "*[^\\n]+)?" + S + "*");
  const conjunction = rx(S + "+(?:ve" + S + "+ark\\.?|et" + S + "+al\\.?|&|and|ve)" + S + "*", "i");
  for (const group of document.matchAll(/\(([^()]+)\)/gu)) {
    for (const part of group[1].split(";")) {
      const match = authorYear.exec(part);
      if (!match || !rx(LETTER).test(match[1])) continue;
      const first = match[1].split(conjunction, 1)[0];
      record("(" + strip(part) + ")", names.get(nameKey(normalize(first), Number(match[2]))));
    }
  }
  for (const match of document.matchAll(rx("\\[" + S + "*(" + DIGIT + "+(?:" +
      S + "*," + S + "*" + DIGIT + "+)*)" + S + "*\\]", "g"))) {
    for (const number of match[1].matchAll(rx(DIGIT + "+", "g"))) {
      record("[" + number[0] + "]", numbers.get(integer(number[0])));
    }
  }
  for (let index = 1; index <= references.length; index++) {
    if (!cited.has(index)) {
      add("ATIF_YOK", "bilgi", "Bu kaynağa metinde atıf bulunamadı.",
        "Metindeki atfı kontrol edin.", index);
    }
  }
}

const alphabet = "abcçdefgğhijklmnoöpqrsştuüvwxyz";
function collationKey(author) {
  return Array.from(author, char => alphabet.includes(char) ? alphabet.indexOf(char) : char.codePointAt(0) + 100);
}

function precedes(left, right) {
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    if (left[i] !== right[i]) return left[i] < right[i];
  }
  return left.length < right.length;
}

export function audit(references, document = null, year = new Date().getFullYear()) {
  const findings = [];
  function add(code, severity, message, suggestion, reference = null) {
    findings.push({code, severity, message, suggestion, reference});
  }

  const style = majority(references);
  const seen = new Map();
  const seenDoi = new Map();
  const shortForms = new Set();
  let lastAuthor = [];
  const checkNumbers = style === IEEE || references.some(ref => ref.style === IEEE);
  let expectedNumber = 0;

  for (const [offset, ref] of references.entries()) {
    const index = offset + 1;
    for (const [field, label] of [["year", "Yıl"], ["title", "Başlık"], ["authors", "Yazar"],
      ["source", "Dergi, yayınevi veya site adı"]]) {
      // APA 7: site adı yazarla aynıysa yazılmaz; web kaynağında URL yeterli.
      if (!(field === "authors" ? ref.authors.length : ref[field]) && !(field === "source" && ref.kind === "web")) {
        add("EKSIK_" + field.toUpperCase(), "hata", label + " eksik.",
          label + " bilgisini kaynağın künyesinden ekleyin.", index);
      }
    }
    const validDoi = DOI.test(ref.doi);
    if (ref.doi && !validDoi) {
      add("DOI_BICIMI", "hata", "DOI biçimi geçersiz.",
        "DOI’yi 10.xxxx/… biçiminde kontrol edin.", index);
    }
    const escapeRegExp = value => value.replace(/[.*+?^$(){}|[\]\\]/gu, "\\$&");
    if (ref.doi && !ref.doi_from_url &&
        full("https?://(?:dx\\.)?doi\\.org/" + escapeRegExp(ref.doi), "i").test(unquote(ref.url))) {
      add("DOI_TEKRARI", "uyari", "DOI, URL alanında da yer alıyor.",
        "DOI’yi stilinizin gerektirdiği tek gösterimle yazın.", index);
    }
    if (ref.year && ref.year > year) {
      add("GELECEK_YIL", "hata", "Yayın yılı gelecekte: " + ref.year + ".",
        "Yayın tarihini kontrol edin.", index);
    }
    if (ref.pages) {
      const match = full("([A-Za-z]?)(" + DIGIT + "+)(?:" + S + "*(?:--?|[–—])" +
        S + "*([A-Za-z]?)(" + DIGIT + "+))?").exec(ref.pages);
      if (!match) {
        add("SAYFA_BICIMI", "uyari", "Sayfa aralığı okunamadı.",
          "Sayfaları 12–18 biçiminde yazın.", index);
      } else if (match[4] && integer(match[2]) > integer(match[4])) {
        add("SAYFA_TERS", "uyari", "Başlangıç sayfası bitiş sayfasından büyük.",
          "Sayfa sırasını kontrol edin.", index);
      }
    }
    if (style !== UNKNOWN && ref.style !== UNKNOWN && ref.style !== style) {
      add("KARISIK_STIL", "uyari", ref.style + " tahmini, baskın " + style + " stilinden farklı.",
        "Kaynakçayı tek atıf stiline göre düzenleyin.", index);
    }
    const title = normalize(ref.title);
    const key = JSON.stringify([title, ref.year]);
    let duplicateTitle = false;
    if (title && ref.year) {
      duplicateTitle = seen.has(key);
      if (duplicateTitle) {
        add("YINELENEN", "uyari", "Başlık ve yıl " + seen.get(key) + ". kaynakla aynı.",
          "Kayıtları karşılaştırıp mükerrer kaydı kaldırın.", index);
      } else {
        seen.set(key, index);
      }
    }
    if (ref.doi && validDoi) {
      const doiKey = ref.doi.toLowerCase();
      if (seenDoi.has(doiKey) && !duplicateTitle) {
        add("DOI_YINELENEN", "uyari", "DOI " + seenDoi.get(doiKey) + ". kaynakla aynı.",
          "Aynı DOI iki farklı künyede olamaz; DOI'nin hangi kaynağa ait olduğunu kontrol edin.", index);
      }
      if (!seenDoi.has(doiKey)) seenDoi.set(doiKey, index);
    }
    for (const [label, pattern] of [["et al.", "et" + S + "+al\\."], ["ve ark.", "ve" + S + "+ark\\."]]) {
      if (rx(BOUNDARY + pattern, "i").test(ref.author_text)) shortForms.add(label);
    }
    if (ref.url && !ref.access_date && ["web", "online", "www", "electronic", "misc"].includes(ref.kind)) {
      add("ERISIM_TARIHI", "uyari", "Web kaynağında erişim tarihi eksik.",
        "Kaynağa eriştiğiniz tarihi ekleyin.", index);
    }
    if ([APA, MLA].includes(style) && ref.authors.length) {
      const collation = collationKey(sortName(ref.authors[0]));
      if (lastAuthor.length && precedes(collation, lastAuthor)) {
        add("ALFABETIK_SIRA", "uyari", "İlk yazar kaynakça sırasına uymuyor.",
          "Kaynakları ilk yazarın soyadına göre sıralayın.", index);
      }
      lastAuthor = collation;
    }
    if (checkNumbers && (style === IEEE || ref.style === IEEE)) {
      expectedNumber++;
      if (ref.number !== expectedNumber) {
        add("NUMARA_SIRASI", "uyari", "Beklenen IEEE numarası [" + expectedNumber + "].",
          "Kaynak numaralarını 1’den başlayarak ardışık yazın.", index);
      }
    }
  }

  if (shortForms.size > 1) {
    add("YAZAR_KISALTMASI", "uyari", "Kaynakçada hem “et al.” hem “ve ark.” kullanılmış.",
      "Atıf stiline ve belgenin diline uygun tek kısaltma kullanın.");
  }
  if (document !== null) citations(references, document, add);
  return findings;
}
