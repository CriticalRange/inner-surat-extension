// Panelin Yazdır çıktısından alıcının açık cep telefonunu okur.
// Listedeki düğmeler (content.js) ve arka plan toplaması (offscreen.js) aynı kuralı kullanır.

if (typeof pdfjsLib !== "undefined") {
  pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("pdf.worker.min.js");
}

const MOBILE_RE = /(?:\+90|00?90|0)?\s*5\d{2}[\s./-]*\d{3}[\s./-]*\d{2}[\s./-]*\d{2}/g;

function normalizeHeader(text) {
  return (text || "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("tr-TR")
    .replace(/ı/g, "i")
    .replace(/İ/g, "i");
}

function foldKey(text) {
  return normalizeHeader(text)
    .replace(/ş/g, "s")
    .replace(/ğ/g, "g")
    .replace(/ç/g, "c")
    .replace(/ö/g, "o")
    .replace(/ü/g, "u")
    .replace(/[^a-z0-9]/g, "");
}

function toDisplayPhone(raw) {
  if (!raw) return "";
  let digits = String(raw).replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("90") && digits.length >= 12) digits = "0" + digits.slice(2);
  if (digits.length === 10 && digits.startsWith("5")) digits = "0" + digits;
  if (digits.length === 11 && digits.startsWith("05")) return digits;
  return "";
}

function collectMobiles(text) {
  if (!text) return [];
  const found = [];
  const seen = new Set();
  const matches = String(text).match(MOBILE_RE) || [];
  for (const match of matches) {
    const phone = toDisplayPhone(match);
    if (phone && !seen.has(phone)) {
      seen.add(phone);
      found.push(phone);
    }
  }
  return found;
}

function cepPhonesFromText(text, skip) {
  const found = [];
  const re = /cep\s+((?:\+90|0)?5\d{2}[\s./-]*\d{3}[\s./-]*\d{2}[\s./-]*\d{2})/gi;
  let match;
  while ((match = re.exec(text))) {
    const phone = toDisplayPhone(match[1]);
    if (phone && !skip.has(phone) && !found.includes(phone)) found.push(phone);
  }
  return found;
}

function pickAliciPhone(layout, exclude) {
  const skip = new Set((exclude || []).map(toDisplayPhone).filter(Boolean));
  const items = layout.items || [];
  const pageWidth = layout.pageWidth || 0;
  const text = layout.text || "";
  const splitX = pageWidth ? pageWidth * 0.45 : 0;

  const phones = [];
  for (const item of items) {
    for (const phone of collectMobiles(item.str)) {
      if (!skip.has(phone)) phones.push({ phone, x: item.x, y: item.y });
    }
  }

  const cepLabels = items.filter((item) => foldKey(item.str) === "cep" && item.x >= splitX);
  const rightPhones = phones.filter((p) => p.x >= splitX);

  function nearestRight(label, pool) {
    let best = null;
    let bestScore = Infinity;
    for (const p of pool) {
      if (p.x < label.x - 4) continue;
      const dy = Math.abs(p.y - label.y);
      if (dy > 28) continue;
      const score = dy * 4 + (p.x - label.x);
      if (score < bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best;
  }

  for (const label of cepLabels) {
    const hit = nearestRight(label, rightPhones);
    if (hit) return hit.phone;
  }
  if (rightPhones.length) return rightPhones[0].phone;

  const cepPhones = cepPhonesFromText(text, skip);
  if (cepPhones.length >= 2) return cepPhones[cepPhones.length - 1];
  return "";
}

async function extractPdfLayout(buffer) {
  if (typeof pdfjsLib === "undefined") {
    throw new Error("PDF okuyucu yüklenemedi");
  }
  const loading = pdfjsLib.getDocument({ data: buffer });
  const pdf = await loading.promise;
  const items = [];
  let pageWidth = 0;
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const viewport = page.getViewport({ scale: 1 });
    pageWidth = Math.max(pageWidth, viewport.width);
    const content = await page.getTextContent();
    for (const item of content.items) {
      const str = (item.str || "").trim();
      if (!str) continue;
      items.push({
        str,
        x: item.transform[4],
        y: item.transform[5]
      });
    }
  }
  return {
    items,
    pageWidth,
    text: items.map((item) => item.str).join(" ")
  };
}

async function fetchCiktiBuffer(url) {
  const res = await fetch(url, {
    credentials: "include", cache: "no-store", signal: AbortSignal.timeout(25000)
  });
  if (!res.ok) {
    throw new Error("Yazdır çıktısı alınamadı (" + res.status + ")");
  }
  const type = (res.headers.get("content-type") || "").toLowerCase();
  const buffer = await res.arrayBuffer();
  return { type, buffer };
}

function ciktiToText(buffer) {
  const decoder = new TextDecoder("utf-8");
  const html = decoder.decode(buffer);
  const doc = new DOMParser().parseFromString(html, "text/html");
  return {
    login: Boolean(doc.querySelector("input[type=password]")),
    text: doc.body ? doc.body.innerText : html,
    pdfSrc: (doc.querySelector("embed[src], object[data], iframe[src]") || {}).src
      || (doc.querySelector("object") || {}).getAttribute?.("data")
      || ""
  };
}

async function phoneFromPdfUrl(url, exclude) {
  const { type, buffer } = await fetchCiktiBuffer(url);
  const looksPdf = type.includes("pdf") || (buffer.byteLength > 4 && String.fromCharCode(...new Uint8Array(buffer.slice(0, 4))) === "%PDF");

  if (looksPdf) {
    const layout = await extractPdfLayout(buffer);
    return pickAliciPhone(layout, exclude);
  }

  const parsed = ciktiToText(buffer);
  if (parsed.login) throw new Error("Panel oturumu kapalı");
  const fromHtml = pickAliciPhone({ items: [], pageWidth: 0, text: parsed.text }, exclude);
  if (fromHtml) return fromHtml;

  if (parsed.pdfSrc) {
    const nested = new URL(parsed.pdfSrc, url).href;
    const nestedFetch = await fetchCiktiBuffer(nested);
    const layout = await extractPdfLayout(nestedFetch.buffer);
    return pickAliciPhone(layout, exclude);
  }
  return "";
}
