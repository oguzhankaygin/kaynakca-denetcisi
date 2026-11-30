"""İsteğe bağlı DOI meta verisi karşılaştırması."""

import json
import re
import time
from dataclasses import dataclass, field
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

from .parse import DOI, normalize, surname


RETRACTION_NOTICE = (
    "Geri çekilme bilgisi Crossref'teki Retraction Watch verisine dayanır; "
    "bulgu yoksa bu, yayının geri çekilmediğini kanıtlamaz."
)

RETRACTION_SUGGESTION = (
    "Kaynağı kullanmayın veya geri çekilme bildirimini ve gerekçesini okuyup metinde açıkça belirtin."
)
UPDATE_SUGGESTION = "Bildirimi okuyun ve kullandığınız bilgiyi yayının güncel sürümünden kontrol edin."
UPDATE_TYPES = {
    "retraction": ("GERI_CEKILMIS", "hata", "Bu yayın geri çekilmiş"),
    "withdrawal": ("GERI_CEKILMIS", "hata", "Bu yayın geri çekilmiş"),
    "removal": ("GERI_CEKILMIS", "hata", "Bu yayın kaldırılmış"),
    "partial_retraction": ("GERI_CEKILMIS", "hata", "Bu yayın kısmen geri çekilmiş"),
    "expression_of_concern": ("ENDISE_BILDIRIMI", "uyari", "Bu yayın için endişe bildirimi var"),
    "correction": ("DUZELTME_VAR", "bilgi", "Bu yayın için düzeltme var"),
    "erratum": ("DUZELTME_VAR", "bilgi", "Bu yayın için düzeltme var"),
    "corrigendum": ("DUZELTME_VAR", "bilgi", "Bu yayın için düzeltme var"),
    "reinstatement": ("DUZELTME_VAR", "bilgi", "Bu yayın yeniden yayımlandı"),
}


def _string(value):
    # Eşi olmayan vekil karakterler UTF-8 çıktısını bozar; Crossref etiketlerinden at.
    return " ".join(re.sub(r"[\ud800-\udfff]", "", value).split()) if isinstance(value, str) else ""


def _date(value):
    parts = value.get("date-parts") if isinstance(value, dict) else None
    if not isinstance(parts, list) or not parts:
        return ""
    date = parts[0]
    if not isinstance(date, list) or not 1 <= len(date) <= 3:
        return ""
    if any(type(part) not in (int, float) or not 1 <= part <= limit or part % 1
           for part, limit in zip(date, (9999, 12, 31))):
        return ""
    return "-".join(f"{int(part):0{width}d}" for part, width in zip(date, (4, 2, 2)))


def _records(value):
    if isinstance(value, list):
        for item in value:
            if isinstance(item, dict):
                kind = _string(item.get("type")).lower()
                label = _string(item.get("label")) or kind or "Tür belirtilmemiş"
                yield kind, (label, _date(item.get("updated")), _string(item.get("DOI")))


def _finding(code, severity, message, suggestion, records, link_label):
    ordered = sorted(records, key=lambda record: (not record[1], record[1]))
    details = ", ".join(f"{label}, {date or 'tarihsiz'}" for label, date, _ in ordered)
    dois = dict.fromkeys(doi for _, _, doi in ordered
                         if DOI.fullmatch(doi) and not re.search(r"[\ud800-\udfff]", doi))
    return {
        "code": code, "severity": severity, "message": f"{message} ({details}).",
        "suggestion": suggestion,
        "links": [{"label": f"{link_label} DOI: {doi}", "url": "https://doi.org/" + quote(doi, safe="/")}
                  for doi in dois],
    }


def _updates(metadata):
    groups = {}
    for kind, record in _records(metadata.get("updated-by")):
        groups.setdefault(kind, []).append(record)

    findings = []
    for kind, records in groups.items():
        code, severity, message = UPDATE_TYPES.get(
            kind, ("GUNCELLEME_VAR", "bilgi", "Bu yayın için güncelleme bildirimi var")
        )
        suggestion = RETRACTION_SUGGESTION if severity == "hata" else UPDATE_SUGGESTION
        findings.append(_finding(code, severity, message, suggestion, records, "Bildirim"))

    targets = [record for _, record in _records(metadata.get("update-to"))]
    if targets:
        findings.append(_finding(
            "BILDIRIM_KAYDI", "uyari", "Bu DOI bir bildirim kaydı",
            "Asıl makaleyi kaynak gösterin.", targets, "Asıl makale",
        ))
    # Geri çekilme gibi önemli bildirimler bilgi düzeyindeki düzeltmelerden önce gelsin.
    findings.sort(key=lambda finding: ("hata", "uyari", "bilgi").index(finding["severity"]))
    return findings


@dataclass
class CrossrefResult:
    status: str
    message: str
    findings: list[dict] = field(default_factory=list)


def _compare(ref, metadata):
    title = (metadata.get("title") or [""])[0]
    authors = metadata.get("author") or []
    first_author = authors[0].get("family") or authors[0].get("name", "") if authors else ""
    year = None
    for field in ("published", "issued", "published-print", "published-online"):
        parts = (metadata.get(field) or {}).get("date-parts") or []
        if parts and parts[0]:
            year = parts[0][0]
            break
    differences = []
    for label, local, remote in (
        ("başlık", normalize(ref.title), normalize(title)),
        ("yıl", ref.year, year),
        ("ilk yazar", surname(ref.authors[0]) if ref.authors else "", normalize(first_author)),
    ):
        if not local or not remote:
            differences.append(f"{label} karşılaştırılamadı")
        elif local != remote:
            differences.append(label)
    findings = _updates(metadata)
    if differences:
        return CrossrefResult("mismatch", "DOI kaydıyla uyumsuz: " + ", ".join(differences), findings)
    return CrossrefResult("match", "DOI kaydıyla uyumlu", findings)


def doi_requests(references):
    """Tekil geçerli DOI'leri ilk yazımlarıyla döndür."""
    requests = {}
    for ref in references:
        if ref.doi and DOI.fullmatch(ref.doi):
            requests.setdefault(ref.doi.casefold(), ref.doi)
    return requests


def lookup(references, fetch=None):
    results = {}
    cache = {}
    if fetch is None:
        fetch = _network_fetcher()
    for index, ref in enumerate(references, 1):
        if not ref.doi:
            continue
        if not DOI.fullmatch(ref.doi):
            results[index] = CrossrefResult("invalid", "Geçersiz DOI biçimi; sorgu yapılmadı.")
            continue
        key = ref.doi.casefold()
        if key not in cache:
            cache[key] = fetch(ref.doi)
        value = cache[key]
        try:
            results[index] = value if isinstance(value, CrossrefResult) else _compare(ref, value)
        except (AttributeError, IndexError, TypeError, ValueError) as error:
            results[index] = CrossrefResult("response_error", f"Crossref yanıtı okunamadı: {error}")
    return results


def _network_fetcher():
    last_start = None

    def fetch(doi):
        nonlocal last_start
        if last_start is not None:
            time.sleep(max(0, 0.5 - (time.monotonic() - last_start)))
        request = Request(
            "https://api.crossref.org/works/" + quote(doi, safe="/"),
            headers={"User-Agent": "kaynakca-denetcisi/0.1", "Accept": "application/json"},
        )
        last_start = time.monotonic()
        try:
            with urlopen(request, timeout=10) as response:
                metadata = json.load(response)["message"]
            if not isinstance(metadata, dict):
                raise ValueError("Nesne bekleniyordu.")
            return metadata
        except HTTPError as error:
            error.close()
            return (
                CrossrefResult("not_found", "DOI bulunamadı (404)") if error.code == 404
                else CrossrefResult("network_error", f"Crossref ağ hatası (HTTP {error.code}).")
            )
        except (URLError, OSError) as error:
            return CrossrefResult("network_error", f"Crossref ağ hatası: {error}")
        except (AttributeError, KeyError, TypeError, ValueError) as error:
            return CrossrefResult("response_error", f"Crossref yanıtı okunamadı: {error}")

    return fetch


def compare_responses(references, responses):
    """Tarayıcının aldığı Crossref yanıtlarını ağ isteği yapmadan karşılaştır."""
    def fetch(doi):
        response = responses.get(doi.casefold(), {})
        status = response.get("status")
        if status == 404:
            return CrossrefResult("not_found", "DOI bulunamadı (404)")
        if not status:
            return CrossrefResult("network_error", "Crossref isteği başarısız oldu veya zaman aşımına uğradı.")
        if not 200 <= status < 300:
            return CrossrefResult("network_error", f"Crossref ağ hatası (HTTP {status}).")
        payload = response.get("payload")
        metadata = payload.get("message") if isinstance(payload, dict) else None
        if not isinstance(metadata, dict):
            return CrossrefResult("response_error", "Crossref yanıtı okunamadı.")
        return metadata

    return lookup(references, fetch)
