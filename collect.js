// Inner'da numarası eksik gönderilerin açık telefonunu panelden okuyup Inner'a yazar. Inner'dan açılmayan
// gönderinin desisini de panel listesinden yazar; Inner yedek parçayı bundan tanır.
// Panel sekmesinin veya Inner'ın açık olması gerekmez. Numara eklentide saklanmaz ve günlüğe yazılmaz.
const SK_INNER_API = "https://api-inner.ceneyra.com/v1/extension/surat";
const SK_INNER_CONNECT = "ceneyra-inner://surat-eklentisi";
const SK_PROFILE_URL = "https://ekargo.suratkargo.com.tr/Ayarlar/KullaniciProfili";
const SK_LIST_URL = "https://ekargo.suratkargo.com.tr/api/GonderilenKargoModel/GonderilenKargo";
const SK_PRINT_URL = "https://ekargo.suratkargo.com.tr/Raporlar/GonderilenKargo/GonderilenKargoCiktisi";
const SK_CODE_RE = /^([1-9]\d{0,17})-([0-9a-f]{64})$/;
const SK_REQUEST_TIMEOUT = 25000;
// Panel aynı oturumun isteklerini sırayla işler: istekler tek tek ve aralıklı gider ki
// kullanıcı panelde çalışırken beklemesin. Kalanlar sonraki tura kalır.
// 30 Aralık'ta birkaç yüz PDF'i saniyede bir okuyan oturum panel tarafından reddedildi; okuma bu yüzden yavaştır.
const SK_PAUSE = 5000;
const SK_PER_RUN = 15;
const SK_SEND_EVERY = 10;
// Yalnız desisi eksik gönderiler için bir turda en çok bu kadar günün listesi istenir.
const SK_DESI_DAYS = 10;
// Numarası okunamayan PDF aynı gün en çok bu kadar denenir.
const SK_MAX_TRIES = 3;
// Art arda bu kadar PDF okunamazsa sorun paneldedir; tur bırakılır.
const SK_MAX_ERRORS = 3;
// Son iki gün her turda, daha eski bekleyenler yarım saatte bir aranır.
const SK_FULL_SCAN = 30 * 60000;
const SK_DAY = 86400000;
const SK_SCAN_DAYS = 14;
// Kullanıcı Chrome'un sorusunu onaylayıp Inner açılana kadar beklenir.
const SK_CONNECT_WAIT = 2 * 60000;
const SK_CONNECT_EVERY = 2000;

let collecting = null;
let linkWrite = Promise.resolve();
let connectTurn = 0;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function innerLinks() {
  return (await chrome.storage.local.get({ innerLinks: [] })).innerLinks;
}

/** Kod aynı kaldıkça bağlantının durumunu günceller; bu arada kaldırılan bağlantı geri gelmez. */
function updateLink(code, change) {
  linkWrite = linkWrite.catch(() => {}).then(async () => {
    const links = await innerLinks();
    await chrome.storage.local.set({
      innerLinks: links.map((link) => (link.code === code ? { ...link, ...change } : link))
    });
  });
  return linkWrite;
}

async function exchangeWithInner(code, phones, listed = [], desi = []) {
  const [, account, secret] = SK_CODE_RE.exec(code) || [];
  if (!account) throw new Error("Bağlantı geçersiz, Inner'a yeniden bağlanın");
  let res;
  try {
    res = await fetch(SK_INNER_API + "/" + account, {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      headers: { Authorization: "Bearer " + secret, "Content-Type": "application/json" },
      // Eski Inner sunucusu bilmediği alanı reddeder; `listed` ve `desi` yalnız sunucu sorduysa gider.
      body: JSON.stringify({ phones, ...(listed.length ? { listed } : {}), ...(desi.length ? { desi } : {}) }),
      signal: AbortSignal.timeout(SK_REQUEST_TIMEOUT)
    });
  } catch (err) {
    throw new Error("Inner sunucusuna ulaşılamadı, yeniden denenecek");
  }
  if (res.status === 401) throw new Error("Bağlantı kesilmiş, Inner'a yeniden bağlanın");
  if (!res.ok) throw new Error("Inner sunucusu cevap vermedi (" + res.status + "), yeniden denenecek");
  return res.json();
}

function panelDate(time) {
  const date = new Date(time);
  return [date.getDate(), date.getMonth() + 1, date.getFullYear()].map((n) => String(n).padStart(2, "0")).join(".");
}

/** Bir günün gönderileri. Teslimat durumu gönderilmezse panel bütün listeyi tarar ve bir dakika kilitlenir. */
async function panelRows(day) {
  const res = await fetch(SK_LIST_URL, {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    headers: { "X-Requested-With": "XMLHttpRequest" },
    body: new URLSearchParams({
      BasTarihi: day, BitTarihi: day, WebSiparisKodu: "", IadeDurumu: "0", IsTeslimatDurum: "0"
    }),
    signal: AbortSignal.timeout(SK_REQUEST_TIMEOUT)
  });
  if (!res.ok || res.redirected) throw new Error("Panel listesi alınamadı (" + res.status + ")");
  const rows = await res.json();
  return Array.isArray(rows) ? rows : [];
}

function scanDays(waiting, full) {
  const now = Date.now();
  const oldest = Math.min(...waiting.map((item) => Date.parse(item.created) || now));
  const back = full ? Math.min(SK_SCAN_DAYS, Math.ceil((now - oldest) / SK_DAY)) : 1;
  return Array.from({ length: back + 1 }, (_, index) => panelDate(now - index * SK_DAY));
}

const rowKey = (value) => String(value || "").trim().toUpperCase();

/** Panel satırını gönderiyle takip numarasından, yoksa web sipariş kodundan eşler. */
function matchRows(rows, waiting) {
  const byTracking = new Map();
  const byCode = new Map();
  for (const row of rows) {
    if (rowKey(row.TakipNo)) byTracking.set(rowKey(row.TakipNo), row);
    if (rowKey(row.WebSiparisKodu)) byCode.set(rowKey(row.WebSiparisKodu), row);
  }
  return waiting.flatMap((item) => {
    const row = item.trackingNo ? byTracking.get(rowKey(item.trackingNo)) : byCode.get(rowKey(item.reference));
    return row && row.TesellumObjId ? [{ item, row }] : [];
  });
}

let readers = 0;
let readerOpening = null;

/** PDF okuyucusu, onu kullanan son iş bitince kapanır. */
async function withReader(job) {
  readers += 1;
  try {
    return await job();
  } finally {
    readers -= 1;
    if (await chrome.offscreen.hasDocument() && !readers) await chrome.offscreen.closeDocument();
  }
}

async function openReader() {
  if (await chrome.offscreen.hasDocument()) return;
  readerOpening = readerOpening || chrome.offscreen.createDocument({
    url: "offscreen.html",
    reasons: ["DOM_PARSER", "WORKERS"],
    justification: "Panelin Yazdır PDF'inden alıcı telefonunu okumak"
  }).finally(() => { readerOpening = null; });
  await readerOpening;
}

async function readPhone(row) {
  await openReader();
  const url = SK_PRINT_URL + "?" + new URLSearchParams({
    FaturaObjId: String(row.FaturaObjId ?? ""), TesellumObjId: String(row.TesellumObjId)
  });
  const result = await chrome.runtime.sendMessage({
    type: "skPdfTelefon", url, exclude: [row["VarisŞubeTel"], row["GönŞubeTel"]]
  });
  if (!result || result.error) throw new Error((result && result.error) || "PDF okunamadı");
  return result.phone;
}

/** Inner'dan açılanlar ve yalnız cari listesinde bulunanlar birlikte. */
const waitingCount = (answer) => answer.waiting.length + (answer.listed || []).length;
/** "2026-12-04" → "04.12.2026" */
const listedDate = (day) => day.split("-").reverse().join(".");

async function collectOnce() {
  const { phoneTries, phoneScan } = await chrome.storage.local.get({ phoneTries: {}, phoneScan: 0 });
  const today = panelDate(Date.now());
  const counts = phoneTries.day === today ? phoneTries.counts : {};
  const waiting = [];
  let unweighed = [];
  for (const { code } of await innerLinks()) {
    try {
      const answer = await exchangeWithInner(code, []);
      await updateLink(code, { company: answer.company, waiting: waitingCount(answer), error: "", syncedAt: Date.now() });
      const account = code.split("-")[0];
      waiting.push(...answer.waiting.map((item) => ({ ...item, code, key: account + ":" + item.id })));
      waiting.push(...(answer.listed || []).map((item) => ({ ...item, day: item.created, code, listed: true, key: account + ":t" + item.trackingNo })));
      unweighed.push(...(answer.desi || []).map((item) => ({ ...item, code, key: account + ":d" + item.trackingNo })));
    } catch (err) {
      await updateLink(code, { error: err.message });
    }
  }
  const tries = Object.fromEntries([...waiting, ...unweighed].filter((item) => counts[item.key]).map((item) => [item.key, counts[item.key]]));
  const untried = waiting.filter((item) => (tries[item.key] || 0) < SK_MAX_TRIES);
  unweighed = unweighed.filter((item) => (tries[item.key] || 0) < SK_MAX_TRIES);
  // Sürat'in listelediği gönderinin günü bellidir. Ötekiler henüz kabul edilmemiştir, son günlerde aranır.
  const dated = untried.filter((item) => item.day);
  let open = untried.filter((item) => !item.day && Date.parse(item.created) > Date.now() - SK_SCAN_DAYS * SK_DAY);
  if (!untried.length && !unweighed.length) {
    await chrome.storage.local.set({ phoneTries: { day: today, counts: tries } });
    return;
  }

  const found = new Map();
  const weighed = new Map();
  /** Bir günün listesini ister ve bu listede bulunan eksik desileri not eder. */
  const readList = async (day) => {
    const rows = await panelRows(day);
    const done = new Set();
    for (const { item, row } of matchRows(rows, unweighed)) {
      const desi = parseDesi(row.ToplamDesi);
      if (!(desi > 0)) continue;
      weighed.set(item.code, [...(weighed.get(item.code) || []), { trackingNo: item.trackingNo, desi }]);
      delete tries[item.key];
      done.add(item);
    }
    unweighed = unweighed.filter((item) => !done.has(item));
    return rows;
  };
  const send = async () => {
    for (const code of new Set([...found.keys(), ...weighed.keys()])) {
      const items = found.get(code) || [];
      const desi = weighed.get(code) || [];
      found.delete(code);
      weighed.delete(code);
      try {
        const answer = await exchangeWithInner(code,
          items.filter(({ item }) => !item.listed).map(({ item, phone }) => ({ id: item.id, phone })),
          items.filter(({ item }) => item.listed).map(({ item, phone }) => ({ trackingNo: item.trackingNo, phone })),
          desi);
        await updateLink(code, {
          waiting: waitingCount(answer), error: "", syncedAt: Date.now(), ...(items.length ? { savedAt: Date.now() } : {})
        });
      } catch (err) {
        // Gönderi Inner'da numarasız veya desisiz kaldığı için sonraki turda yeniden okunur.
        await updateLink(code, { error: err.message });
      }
    }
  };

  const full = Date.now() - phoneScan >= SK_FULL_SCAN;
  let left = SK_PER_RUN;
  let scanned = false;
  let errors = 0;
  /** Bir günün bekleyen gönderilerini okur. Listede bulunanların anahtarlarını, turun sınırı dolduysa null döner. */
  const readDay = async (day, items) => {
    const matches = matchRows(await readList(day), items);
    for (const { item, row } of matches) {
      if (!left) return null;
      left -= 1;
      await pause(SK_PAUSE);
      let phone = "";
      try {
        phone = await readPhone(row);
        errors = 0;
      } catch (err) {
        errors += 1;
        if (errors >= SK_MAX_ERRORS) throw err;
      }
      if (phone) {
        found.set(item.code, [...(found.get(item.code) || []), { item, phone }]);
        delete tries[item.key];
      } else {
        tries[item.key] = (tries[item.key] || 0) + 1;
      }
      if ([...found.values()].reduce((sum, list) => sum + list.length, 0) >= SK_SEND_EVERY) await send();
    }
    await pause(SK_PAUSE);
    return new Set(matches.map(({ item }) => item.key));
  };
  try {
    let complete = true;
    for (const day of open.length ? scanDays(open, full) : []) {
      if (!open.length) break;
      const done = await readDay(day, open);
      if (!done) {
        complete = false;
        break;
      }
      open = open.filter((item) => !done.has(item.key));
    }
    scanned = full && complete;
    // Günü belli olanlar yeniden eskiye, kalan hak kadar okunur.
    for (const code of new Set(dated.map((item) => item.code))) {
      const own = dated.filter((item) => item.code === code);
      // Panelde bulunamayan gönderinin günü sona kalır; henüz bakılmamış günleri bekletmez.
      const fresh = new Set(own.filter((item) => !tries[item.key]).map((item) => item.day));
      const days = [...new Set(own.map((item) => item.day))].sort().reverse();
      let matched = false;
      for (const day of [...days.filter((day) => fresh.has(day)), ...days.filter((day) => !fresh.has(day))]) {
        if (!left) break;
        const items = own.filter((item) => item.day === day);
        const done = await readDay(listedDate(day), items);
        if (!done) break;
        for (const item of items) if (!done.has(item.key)) tries[item.key] = (tries[item.key] || 0) + 1;
        matched = matched || done.size > 0;
        // Hiçbiri yoksa panelde başka bir cari açık olabilir; bu şirketin öteki günleri bu turda aranmaz.
        if (!matched) break;
      }
    }
    // Numarası zaten bulunan gönderilerin desisi için yalnız o günün listesi istenir, PDF okunmaz.
    let lists = SK_DESI_DAYS;
    for (const code of new Set(unweighed.map((item) => item.code))) {
      const own = () => unweighed.filter((item) => item.code === code);
      for (const day of [...new Set(own().map((item) => item.created))].sort().reverse()) {
        if (!lists) break;
        const before = own().length;
        if (!own().some((item) => item.created === day)) continue;
        lists -= 1;
        await readList(listedDate(day));
        for (const item of own()) if (item.created === day) tries[item.key] = (tries[item.key] || 0) + 1;
        await pause(SK_PAUSE);
        if (own().length === before) break;
      }
    }
  } catch (err) {
    console.warn("SK numara toplama yarım kaldı", err.message);
  } finally {
    await send();
    await chrome.storage.local.set({ phoneTries: { day: today, counts: tries }, ...(scanned ? { phoneScan: Date.now() } : {}) });
  }
}

function collectPhones() {
  collecting = collecting || withReader(collectOnce).finally(() => { collecting = null; });
  return collecting;
}

/** Panelde açık olan carinin numarası; Inner bağlantıyı bu carinin şirketine yapar. */
async function panelAccount() {
  let html;
  try {
    const res = await fetch(SK_PROFILE_URL, {
      credentials: "include", cache: "no-store", signal: AbortSignal.timeout(SK_REQUEST_TIMEOUT)
    });
    html = await res.text();
  } catch (err) {
    throw new Error("Sürat paneli cevap vermedi, yeniden deneyin");
  }
  const [, account] = /Kodu:\s*<\/\w+>\s*<span[^>]*>\s*(\d{4,20})\s*<\/span>/i.exec(html) || [];
  if (account) return account;
  throw new Error(html.includes("CaptchaValue") ? "Önce e-kargo paneline giriş yapın" : "Panelde cari numarası bulunamadı");
}

const hex = (buffer) => Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");

function showConnect(state, text) {
  return chrome.storage.local.set({ innerConnect: { state, text, at: Date.now() } });
}

/** Inner bağlantıyı bir şirkete yaptıysa o şirketin numarasını, henüz yapmadıysa null döner. */
async function acceptedAccount(secret) {
  try {
    const res = await fetch(SK_INNER_API, {
      credentials: "omit", cache: "no-store", headers: { Authorization: "Bearer " + secret },
      signal: AbortSignal.timeout(SK_REQUEST_TIMEOUT)
    });
    return res.ok ? (await res.json()).account : null;
  } catch (err) {
    return null;
  }
}

/** Anahtarı eklenti üretir ve Inner'a yalnız karmasını verir; anahtar tarayıcı adresinde görünmez. */
async function connectInner() {
  const turn = ++connectTurn;
  try {
    await showConnect("waiting", "Panel okunuyor…");
    const account = await panelAccount();
    // Aynı cariye yeniden bağlanan Chrome anahtarını korur; Inner'da ikinci bir tarayıcı olarak görünmez.
    const known = (await innerLinks()).find((link) => link.account === account);
    const secret = known ? known.code.split("-")[1] : hex(crypto.getRandomValues(new Uint8Array(32)));
    const hash = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)));
    if (turn !== connectTurn) return;
    await showConnect("waiting", "Inner bekleniyor. Açılmadıysa sayfaya bir kez tıklayıp yeniden basın");
    await chrome.tabs.update({ url: SK_INNER_CONNECT + "?" + new URLSearchParams({ v: "1", cari: account, anahtar: hash }) });
    const deadline = Date.now() + SK_CONNECT_WAIT;
    let company = null;
    let answer = null;
    let problem = "Inner bağlantıyı onaylamadı, yeniden deneyin";
    while (!answer) {
      if (Date.now() > deadline) throw new Error(problem);
      await pause(SK_CONNECT_EVERY);
      // Eklenti API'si çağrılmazsa Chrome beklerken arka planı kapatır.
      await chrome.runtime.getPlatformInfo();
      if (turn !== connectTurn) return;
      company = company || await acceptedAccount(secret);
      if (!company) continue;
      try {
        answer = await exchangeWithInner(company + "-" + secret, []);
      } catch (err) {
        problem = err.message;
      }
    }
    const code = company + "-" + secret;
    const links = (await innerLinks()).filter((link) => !link.code.startsWith(company + "-"));
    links.push({ code, account, company: answer.company, waiting: waitingCount(answer), error: "", syncedAt: Date.now() });
    await chrome.storage.local.set({ innerLinks: links, phoneScan: 0 });
    await showConnect("done", (answer.company || "Şirket") + " bağlandı");
    runPanelCycle();
  } catch (err) {
    if (turn === connectTurn) await showConnect("error", err.message);
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === "skInnerBaglan") connectInner();
});
