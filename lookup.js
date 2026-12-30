// Inner'da yenile düğmesine basılan gönderinin numarasını sırayı beklemeden arar.
const SK_ASK_ALARM = "skNumaraIstegi";
// Chrome bu süreyi yalnız mağazadan kurulan eklentide 30 saniyeye uzatır.
const SK_ASK_MINUTES = 10 / 60;
// Sürat'in henüz listelemediği gönderi, açıldığı günden başlayarak bu kadar günde aranır.
const SK_ASK_DAYS = 7;
const answering = new Set();

function askInner(link, path, options) {
  const [, account, secret] = SK_CODE_RE.exec(link.code) || [];
  return fetch(SK_INNER_API + "/" + account + path, {
    credentials: "omit",
    cache: "no-store",
    headers: { Authorization: "Bearer " + secret, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(SK_REQUEST_TIMEOUT),
    ...options
  });
}

function askDays(ask) {
  if (ask.day) return [listedDate(ask.day)];
  const first = Date.parse(ask.created) || Date.now();
  return Array.from({ length: SK_ASK_DAYS }, (_, index) => first + index * SK_DAY)
    .filter((time) => time < Date.now() + SK_DAY / 2).map(panelDate);
}

async function findAsked(link, ask) {
  try {
    for (const day of askDays(ask)) {
      const [match] = matchRows(await panelRows(day), [ask]);
      if (!match) continue;
      const phone = await readPhone(match.row);
      return phone ? { phone } : { reason: "noPhone" };
    }
    const account = link.account && await panelAccount().catch(() => "");
    return { reason: account && account !== link.account ? "otherAccount" : "notListed" };
  } catch (err) {
    const { state } = await checkPanelSession();
    return { reason: state === "closed" ? "closed" : "panel" };
  }
}

async function answerAsk(link, ask) {
  const key = link.code + ":" + ask.key;
  if (answering.has(key)) return;
  answering.add(key);
  try {
    const answer = await withReader(() => findAsked(link, ask));
    // Cevap ulaşmazsa Inner aynı gönderiyi sonraki soruşta yeniden verir.
    await askInner(link, "/phone", { method: "POST", body: JSON.stringify({ key: ask.key, ...answer }) });
  } finally {
    answering.delete(key);
  }
}

async function checkAsks() {
  const { panelSession } = await sessionSettings();
  await Promise.all((await innerLinks()).map(async (link) => {
    const res = await askInner(link, "?open=" + (panelSession.state !== "closed"));
    if (!res.ok) return;
    // Panel aynı oturumun isteklerini sırayla işler.
    for (const ask of (await res.json()).asks) await answerAsk(link, ask);
  }));
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SK_ASK_ALARM) checkAsks().catch((err) => console.warn("SK istenen numara aranamadı", err.message));
});
