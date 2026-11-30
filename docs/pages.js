import {audit, collectDois} from "./js/index.js";

const crossrefOption = document.querySelector("#crossref");
const actions = document.querySelector("#report-actions");
let lastCrossrefStart = -Infinity;
let markdown;

window.auditBibliography = async (text, progress) => {
  actions.hidden = true;
  const online = crossrefOption.checked;
  try {
    let responses = null;
    if (online) {
      const dois = Object.entries(collectDois(text));
      responses = {};
      for (const [index, [key, doi]] of dois.entries()) {
        progress(`Crossref kayıtları sorgulanıyor (${index + 1}/${dois.length})…`);
        let delay = crossrefDelay(lastCrossrefStart, performance.now());
        while (delay > 0) {
          await new Promise((resolve) => setTimeout(resolve, delay));
          delay = crossrefDelay(lastCrossrefStart, performance.now());
        }
        lastCrossrefStart = performance.now();
        responses[key] = await fetchCrossref(doi);
      }
    }
    progress("Kaynakça denetleniyor…");
    const result = audit(text, responses);
    markdown = result.markdown;
    actions.hidden = false;
    return result.report;
  } catch {
    throw new Error("Kaynakça işlenemedi. Metni veya BibTeX sözdizimini kontrol edip yeniden deneyin.");
  }
};

document.querySelector("#markdown").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([markdown], {type: "text/markdown;charset=utf-8"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = "kaynakca-raporu.md";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
document.querySelector("#print").addEventListener("click", () => window.print());

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
