"""Python denetim çekirdeğinden tarayıcı parite vakalarını üretir."""

from contextlib import ExitStack
from datetime import date
import io
import json
from pathlib import Path
import sys
import unicodedata
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from kaynakca import browser, crossref, report
from kaynakca.parse import parse
import test_outputs
import test_parse
import test_rules
import test_site

FIXTURE = ROOT / "tests/parite.json"
YEAR = 2026
ENTRY = test_site.ENTRY


def existing_inputs():
    """Mevcut testlerden ayrıştırıcıya ulaşan tam girdileri al."""
    inputs = {}

    def capture(text, *args, **kwargs):
        inputs.setdefault(text, None)
        return parse(text, *args, **kwargs)

    test_modules = (test_outputs, test_parse, test_rules, test_site)
    loader = unittest.TestLoader()
    suite = unittest.TestSuite(loader.loadTestsFromModule(module) for module in test_modules)
    stream = io.StringIO()
    with ExitStack() as patches:
        for module in (browser, report, test_outputs, test_parse, test_rules):
            patches.enter_context(patch.object(module, "parse", capture))
        result = unittest.TextTestRunner(stream=stream).run(suite)
    if not result.wasSuccessful():
        raise RuntimeError(stream.getvalue())
    return dict(zip((f"python-testi-{i}" for i in range(1, len(inputs) + 1)), inputs))


def custom_inputs():
    return {
        "boş": "",
        "python-boşlukları": "\t\x1f\x85\u2003\u00a0\r\n",
        "tek-satır": "Tek satırlık künye",
        "yalnız-yıl": "1999",
        "satır-sonu-crlf": ENTRY + "\r\n    devam\r\n\r\n" + ENTRY,
        "çoklu-bom": "\ufeff\ufeff" + ENTRY,
        "satır-ortası-bom": "Bir\ufeffBaşlık",
        "unicode-satır-ayraçları": "İlk\x85İkinci\u2028Üçüncü\x1cDördüncü",
        "unicode-boşluk": ENTRY.replace(" ", "\x1f"),
        "girintili-devam": "Işık, A. (2022). Kurgusal iz.\n\tÖrnek Yay.\n    https://example.invalid",
        "girintili-numara": '[1] A. Example, "One," Press, 2022.\n    [3] B. Example, "Two," Press, 2022.',
        "girintili-madde": ENTRY + "\n  – " + ENTRY.replace("iz", "satır"),
        "karma-madde": "\n".join(mark + " " + ENTRY for mark in ("-", "*", "•", "–")),
        "numara-türleri": '[٠٢] A. Example, "One," Press, 2022.\n३. B. Example, "Two," Press, 2022.',
        "büyük-numara": '[9007199254740993] A. Example, "One," Press, 2022.',
        "numara-basamak-sınırı": "[" + "1" * 4301 + "] A. Author, \"Başlık\", Dergi, 2022.",
        "büyük-çok-satır": (" " * 440 + "\n").join([ENTRY] * 400),
        "uzun-satır": "A. (2022). " + "x" * 65536 + ". Dergi.",
        "çok-başharf": "Ç. " * 2048 + "Örnek",
        "turkce-sıra": "\n".join(ENTRY.replace("Işık", name) for name in ("Şen", "Sarı", "Öz", "Oz", "İnci", "Işık", "ışık", "Çelik")),
        "turkce-i": "İncİ, A. (2022İ). İZ. Dergi, CİLT 2, SAYI 3, s. 1–2.",
        "nfd": unicodedata.normalize("NFD", "Şen, Ç. (2022). Çağrı. Örnek Dergisi."),
        "casefold": "Straße, Σ. (2022). Straße ﬁnal. Dergi.\nSTRASSE, Σ. (2022). STRASSE final. Dergi.",
        "unicode-sözcük-sınırı": "A. Test. kayıtχ2021i. yayınevi. çdoi:bozuk",
        "unicode-initial": '[1] 𐐀. Åuthor, "Başlık", Dergi, vol. 𝟙, no. ٢, pp. ٨–١, 2022.',
        "yıl-sonekleri": "Işık, A. (2022a). İz. Dergi.\nIşık, A. (2022b). İz. Dergi.",
        "yıl-yok": "Işık, A. (t.y.). İz. Dergi.\nSmith, A. (n.d.). Trace. Press.",
        "yıl-sınırı": ENTRY.replace("2022", str(YEAR)) + "\n" + ENTRY.replace("2022", str(YEAR + 1)),
        "kısaltmalar": "Işık, A. et al. (2022). İz. Yay.\nŞen, A. ve ark. (2022). İz. Yay.\nÖz, A. vd. (2022). İz. Yay.",
        "yazar-ayraçları": "Işık, A.; Şen, B. and Çelik, C. ve Örnek, D., & Öteki, E. (2022). İz. Yay.",
        "sayfa-etiketleri": "Yazar, A. (2022). Başlık. Dergi; cilt: 4; sayı: 2; sayfa: S44—S20.",
        "sayfa-çok-büyük": "@article{k, pages={9007199254740993--9007199254740992}}",
        "doi-türkçe": ENTRY.replace("doi:", "DOİ:").replace("ornek.iz", "İŞIK"),
        "doi-casefold": ENTRY.replace("ornek.iz", "Straße") + "\n" + ENTRY.replace("ornek.iz", "STRASSE"),
        "doi-dx": ENTRY.replace("doi:", "http://dx.doi.org/"),
        "doi-bare": ENTRY.replace("doi:", ""),
        "doi-yüzde": ENTRY.replace("doi:", "https://doi.org/").replace("ornek.iz", "%C4%B0z%2F%FF%EF%BB%BF%ZZ"),
        "doi-unicode-rakam": ENTRY.replace("0000", "٠٠٠٠"),
        "doi-soru": ENTRY.replace("ornek.iz", "ornek.iz?query=1"),
        "doi-url-tekrar": ENTRY + " HTTPS://DOI.ORG/10.0000/ORNEK.IZ.",
        "doi-url-tekrar-türkçe": ENTRY.replace("ornek.iz", "iz") + " https://doi.org/10.0000/%C4%B1Z",
        "url-seçimi": ENTRY.replace("doi:", "https://example.invalid/ https://doi.org/"),
        "url-işaretleri": "Yazar, A. (2022). A & B <C> *D* 'E' ! [F] / 🤖. Site. https://example.invalid/p(q).",
        "erişim-tarihi": "\n".join(ENTRY.split(" doi:")[0] + " https://example.invalid/ " + suffix
                                   for suffix in ("ERİŞİM TARİHİ: 4 Mayıs 2024", "Accessed 2024-05-04",
                                                  "Retrieved May 4, 2024", "erişim: 4/5/2024")),
        "bib-yorum": '% ilk\n@comment(parentheses)\n@book{k, title="A {B}", editor={Örnek, A.}, publisher={Yay.}}',
        "bib-makro": '@string{abc="A", ABC="B"}\n@preamble{"X"}\n@article{k, title=ABC # { & C}, author={{A and B} and C}, year=2022}',
        "bib-alan-adı": '@article{k, __proto__={X}, TITLE={Y}, doi={DOİ: 10.0000/örnek}, langid={tr-TR}}',
        "bib-url": "@online{k, title={İz}, url={https://doi.org/10.0000/%C4%B0Z}, urldate={2024-01-02}}",
        "bib-url-satır-ayırıcı": "@misc{k, url={https://doi.org/10.0000/iz\u2028}}",
        "bib-url-satır-sonu": "@misc{k, url={https://doi.org/10.0000/iz\ndevam}}",
        "bib-boş-anahtar": "@book{, title={A}}",
        "bib-eksik-virgül": "@book{k title={A}}",
        "bib-eksik-alan": "@book{k, title=}",
        "bib-eksik-değer-sonu": '@book{k, title="A}',
        "bib-eksik-kayıt-sonu": "@book{k, title={A},",
        "bib-bilinmeyen-alan-sözdizimi": "@book{k, title {A}}",
        "bib-kapanmamış-yorum": "@comment(kapanmamış",
        "bib-geçersiz-kayıt-başlığı": "@book{k}\nsonrası",
        "bib-yorum-sonrası": "% yorum\n% yorum\n@book{k, title={A}}",
        "parantezli-doi-bağlantısı": "Wakefield, A. J. (1998). Başlık. The Lancet, 351(9103), 637–641. "
                                     "https://doi.org/10.1016/S0140-6736(97)11096-0",
        "parantez-içinde-bağlantı": "Işık, A. (2022). Kurgusal iz (https://example.invalid/a). Örnek Yay.",
        "iç-içe-parantezli-bağlantı": "Işık, A. (2022). Kurgusal iz. https://example.invalid/a(b(c))d",
        "iki-düzey-parantez-ve-kapanış": "Işık, A. (2022). Kurgusal iz (bkz. https://example.invalid/a_(b_(c))).",
        "üç-düzey-parantez": "Işık, A. (2022). Kurgusal iz. https://example.invalid/a(b(c(d)))e",
        "kapanmamış-iç-parantez": "Işık, A. (2022). Kurgusal iz. https://example.invalid/a(b(c",
    }


def crossref_inputs():
    metadata = {"title": ["Kurgusal iz"], "author": [{"family": "IŞIK"}],
                "published": {"date-parts": [[2022]]}}
    notice = {"type": "retraction", "label": "Retraction", "DOI": "10.0000/bildirim(1)",
              "updated": {"date-parts": [[2010, 2, 6]]}}
    updates = {
        kind: {"updated-by": [{**notice, "type": kind, "label": kind}]}
        for kind in ("retraction", "withdrawal", "removal", "partial_retraction",
                     "expression_of_concern", "correction", "erratum", "corrigendum", "reinstatement")
    }
    updates.update({
        "birleşik-ve-sıralı": {"updated-by": [
            notice, {"type": "correction"},
            {**notice, "type": " RETRACTION ", "DOI": "10.0000/eski", "updated": {"date-parts": [[2004, 3]]}},
            {**notice, "updated": {"date-parts": [[2010]]}},
            {"type": "Retraction", "label": "Tarihi olmayan bildirim"},
        ]},
        "tarihsiz": {"updated-by": [{"type": "correction", "label": "Correction"}]},
        "bilinmeyen-tür": {"updated-by": [{"type": "__proto__", "label": "Publisher Update"}]},
        "bildirim-kaydı": {"update-to": [{**notice, "DOI": "10.0000/ornek(1)/iz"}]},
        "iki-yönlü-bildirim": {"updated-by": [notice], "update-to": [{"type": "ERRATUM"}]},
        "eksik-alanlar": {"updated-by": [{}, {"label": "Başka bildirim"}]},
        "yanlış-alan-tipleri": {"updated-by": [{"type": 7, "label": ["Retraction"], "DOI": {}, "updated": 4}]},
        "hatalı-tarih-ve-doi": {"updated-by": [
            {**notice, "DOI": "https://baska.example/", "updated": {"date-parts": [[2010, True]]}},
            {**notice, "updated": {"date-parts": [2010]}},
        ]},
        "boş-güncellemeler": {"updated-by": None, "update-to": None},
        "nesne-güncelleme": {"updated-by": notice, "update-to": notice},
        "önem-sırası": {"updated-by": [{"type": "correction", "label": "Correction"},
                                       {"type": "expression_of_concern", "label": "EoC"}, notice]},
        "hatalı-dizi-öğeleri": {"updated-by": [3, None, [], notice], "update-to": [3]},
    })
    for name, update in updates.items():
        yield {"name": "crossref-güncelleme-" + name, "text": ENTRY,
               "responses": {"10.0000/ornek.iz": {"status": 200, "payload": {"message": metadata | update}}}}
    for name, response in {
        "eşleşme": {"status": 200, "payload": {"message": metadata}},
        "uyuşmazlık": {"status": 200, "payload": {"message": {
            "title": ["Başka eser"], "author": [{"name": "Örnek"}], "issued": {"date-parts": [[2021]]},
        }}},
        "404": {"status": 404},
        "429": {"status": 429},
        "ondalık-durum": {"status": 1e-7},
        "zaman-aşımı": {"status": 0},
        "hatalı-json": {"status": 200},
        "yanlış-json-türü": {"status": 200, "payload": ["message"]},
        "hatalı-yazar": {"status": 200, "payload": {"message": {"author": ["Örnek"]}}},
        "hatalı-başlık": {"status": 200, "payload": {"message": {"title": [7]}}},
        "hatalı-tarih": {"status": 200, "payload": {"message": {"published": {"date-parts": [2021]}}}},
        "eksik-tarih": {"status": 200, "payload": {"message": {
            "title": ["Kurgusal iz"], "author": [], "published": {}, "published-online": {"date-parts": [[]]},
        }}},
        "bozuk-sözlük-indeksi": {"status": 200, "payload": {"message": {"title": {"x": "y"}}}},
    }.items():
        yield {"name": "crossref-" + name, "text": ENTRY, "responses": {"10.0000/ornek.iz": response}}
    yield {"name": "crossref-boş-yanıtlar", "text": ENTRY, "responses": {}}
    text = "\n".join([ENTRY, ENTRY.replace("2022", "2023").replace("ornek.iz", "ORNEK.IZ"),
                      ENTRY.replace("10.0000/ornek.iz", "bozuk")])
    yield {"name": "crossref-tekrarlı-doi", "text": text,
           "responses": {"10.0000/ornek.iz": {"status": 200, "payload": {"message": metadata}}}}


def outcome(call):
    try:
        return {"value": call()}
    except (AttributeError, KeyError, TypeError, ValueError) as error:
        return {"error": str(error)}


def generate():
    examples = {path.name: path.read_bytes().decode("utf-8")
                for path in sorted((ROOT / "ornekler").iterdir()) if path.suffix in {".txt", ".bib"}}
    cases = [{"name": name, "text": text}
             for name, text in (examples | existing_inputs() | custom_inputs()).items()]
    cases.extend(crossref_inputs())
    cases.append({"name": "ödev-ve-kaynakça", "text": examples["kaynakca.txt"], "document": examples["odev.txt"]})
    cases.append({
        "name": "unicode-metin-içi-atıf",
        "text": ENTRY + '\n[٩٠٠٧١٩٩٢٥٤٧٤٠٩٩٣] B. Author, "Title", Journal, 2021.',
        "document": "İz (IŞIK et al., 2022a; Kurgu, 2022).\n[9007199254740993, ৯]",
    })
    cases.append({
        "name": "python-testi-metin-içi-atıf",
        "text": "Işık, A. (2021). Kurgusal eser. Örnek Yay.\n"
                '[1] C. Example, "Imaginary Tools," Fictional Press, 2022.\n'
                "Örnek, E. (2020). Atıfsız kurgusal eser. Örnek Yay.",
        "document": "Bilgi (IŞIK ve ark., 2021; Kurgu, 2020, s. 3) ve [1, 9].",
    })
    with patch("kaynakca.rules.date") as clock:
        clock.today.return_value = date(YEAR, 1, 1)
        for case in cases:
            text = case["text"]
            responses = case.get("responses")
            case["dois"] = outcome(lambda: json.loads(browser.collect_dois(text)))
            case["audit"] = outcome(lambda: json.loads(browser.audit_json(
                text, json.dumps(responses) if responses is not None else None)))
            if "document" in case:
                built = report.build(text, document=case["document"])
                case["document_audit"] = {"report": built, "markdown": report.render(built, markdown=True)}
                case["plain"] = report.render(built)
    return json.dumps({"year": YEAR, "cases": cases}, ensure_ascii=False, indent=2) + "\n"


if __name__ == "__main__":
    FIXTURE.write_text(generate(), encoding="utf-8")
