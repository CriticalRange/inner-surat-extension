// Klasördeki dosyalar yenilenince eklenti kendini yeniden yükler. Chrome, mağaza dışından kurulan eklentiyi
// güncellemez; yeni dosyaları Ceneyra Inner GitHub'dan indirip bu klasöre yazar ve manifest.json'u en son değiştirir.
const SK_UPDATE_ALARM = "skGuncelleme";
const SK_UPDATE_MINUTES = 5;
// Yeni sürüm yüklenemezse eklenti her turda yeniden başlamaz.
const SK_UPDATE_RETRY = 6 * 60 * 60000;
const SK_LIST_PAGES = "https://ekargo.suratkargo.com.tr/Raporlar/GonderilenKargo*";

function isNewer(next, current) {
  const [a, b] = [next, current].map((version) => String(version).split(".").map(Number));
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

/** Kullanıcı şu anda gönderi listesine bakıyorsa sayfası elinin altından yenilenmez, sonraki tur beklenir. */
async function isReadingList(tabs) {
  const focused = await chrome.windows.getLastFocused().catch(() => null);
  return Boolean(focused && focused.focused && tabs.some((tab) => tab.active && tab.windowId === focused.id));
}

async function applyFolderUpdate() {
  // Paketlenmemiş eklentide bu adres klasördeki dosyanın güncel hâlini verir.
  const { version } = await (await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" })).json();
  if (!isNewer(version, chrome.runtime.getManifest().version)) return;
  const { updateTried, innerConnect } = await chrome.storage.local.get({ updateTried: null, innerConnect: null });
  if (updateTried && updateTried.version === version && Date.now() - updateTried.at < SK_UPDATE_RETRY) return;
  const connecting = innerConnect && innerConnect.state === "waiting" && Date.now() - innerConnect.at < SK_CONNECT_WAIT;
  if (collecting || connecting) return;
  const tabs = await chrome.tabs.query({ url: SK_LIST_PAGES });
  if (await isReadingList(tabs)) return;
  await chrome.storage.local.set({ updateTried: { version, at: Date.now() }, refreshTabs: tabs.map((tab) => tab.id) });
  chrome.runtime.reload();
}

/** Eklenti yenilenince açık listedeki düğmeler eski sürümde kalır ve çalışmaz; sayfa bir kez yenilenir. */
async function refreshListPages() {
  const { refreshTabs } = await chrome.storage.local.get({ refreshTabs: [] });
  if (!refreshTabs.length) return;
  await chrome.storage.local.remove("refreshTabs");
  const open = await chrome.tabs.query({ url: SK_LIST_PAGES });
  for (const tab of open) if (refreshTabs.includes(tab.id)) chrome.tabs.reload(tab.id);
}

async function scheduleUpdateCheck() {
  if (!await chrome.alarms.get(SK_UPDATE_ALARM)) {
    await chrome.alarms.create(SK_UPDATE_ALARM, { delayInMinutes: 1, periodInMinutes: SK_UPDATE_MINUTES });
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SK_UPDATE_ALARM) applyFolderUpdate().catch((err) => console.warn("SK güncelleme bakılamadı", err.message));
});
chrome.runtime.onStartup.addListener(scheduleUpdateCheck);
chrome.runtime.onInstalled.addListener(scheduleUpdateCheck);
scheduleUpdateCheck();
refreshListPages();
