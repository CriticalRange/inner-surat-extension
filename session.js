// Panel oturumunu açık tutar. İstek sekmeden değil arka plandan gider: Chrome'un arka plandaki
// sekmeyi yavaşlatması veya uykuya alması oturumu düşürmez.
const SK_PANEL_URL = "https://ekargo.suratkargo.com.tr/Raporlar/GonderilenKargo";
const SK_SESSION_ALARM = "skOturum";
const SK_HOME_URL = "https://ekargo.suratkargo.com.tr/";
// Yeni oturum için bu siteye ait çerezlerin silindiği Chrome sayfası.
const SK_SITE_DATA_URL = "chrome://settings/content/siteDetails?site=" + encodeURIComponent("https://ekargo.suratkargo.com.tr");
const SK_SESSION_MINUTES = 5;
// Chrome 30 saniyede cevap gelmeyen istekte arka planı kapatır. Panel aynı oturumun isteklerini
// sıraya koyduğu için uzun bir liste sorgusu yoklamayı bekletebilir; bu "cevap yok" sayılır.
const SK_SESSION_TIMEOUT = 25000;
const SK_SESSION_DEFAULT = { state: "", checkedAt: 0, openSince: 0 };

let sessionCheck = null;

function sessionSettings() {
  return chrome.storage.local.get({ keepSession: true, panelSession: SK_SESSION_DEFAULT });
}

/** Panel bu Chrome'un çerezleriyle gelen her isteği reddediyor, çerezsiz isteğe cevap veriyor mu? */
async function refusesThisChrome(signal) {
  const answers = async (credentials) => (await fetch(SK_HOME_URL, { credentials, cache: "no-store", signal })).ok;
  return !await answers("include") && await answers("omit");
}

/**
 * "open", "closed" (giriş sayfası geldi), "refused" (panel yalnız bu Chrome'un oturumunu reddediyor)
 * veya "unknown" (panel cevap vermedi; oturum kapanmış sayılmaz).
 */
async function readPanelSession() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SK_SESSION_TIMEOUT);
  try {
    const res = await fetch(SK_PANEL_URL, { credentials: "include", cache: "no-store", signal: ctrl.signal });
    if (!res.ok) return await refusesThisChrome(ctrl.signal) ? "refused" : "unknown";
    const html = await res.text();
    if (html.includes("GonderilenKargoModel")) return "open";
    return res.redirected || /type=["']?password/i.test(html) ? "closed" : "unknown";
  } catch (err) {
    return "unknown";
  } finally {
    clearTimeout(timer);
  }
}

/** Bu durumlarda kullanıcı yeniden giriş yapana kadar numara aranmaz. */
const needsLogin = (state) => state === "closed" || state === "refused";

function showSessionState(state) {
  const closed = needsLogin(state);
  chrome.action.setBadgeBackgroundColor({ color: "#b91c1c" });
  chrome.action.setBadgeText({ text: closed ? "!" : "" });
  chrome.action.setTitle({ title: state === "refused" ? "Sürat paneli bu Chrome'daki oturumu reddediyor" : closed ? "Sürat paneli oturumu kapandı, yeniden giriş yapın" : "Ceneyra Inner - Kargo Eklentisi" });
}

async function runSessionCheck() {
  const { keepSession, panelSession } = await sessionSettings();
  if (!keepSession) return SK_SESSION_DEFAULT;
  const state = await readPanelSession();
  const now = Date.now();
  const next = {
    state,
    checkedAt: now,
    openSince: state === "open" ? panelSession.openSince || now : needsLogin(state) ? 0 : panelSession.openSince
  };
  await chrome.storage.local.set({ panelSession: next });
  showSessionState(state);
  // openSince yalnız kapanışta sıfırlanır; böylece kapanış bir kez bildirilir.
  if (needsLogin(state) && panelSession.openSince) {
    chrome.notifications.create("skOturum", {
      type: "basic",
      iconUrl: "icons/icon128.png",
      title: state === "refused" ? "Sürat paneli bu oturumu reddediyor" : "Sürat paneli oturumu kapandı",
      message: state === "refused" ? "Tıklayın, açılan sayfada Verileri sil'e basın, sonra panele yeniden giriş yapın."
        : "Müşteri numaraları alınamıyor. Panele yeniden giriş yapın."
    });
  }
  return next;
}

function checkPanelSession() {
  sessionCheck = sessionCheck || runSessionCheck().finally(() => { sessionCheck = null; });
  return sessionCheck;
}

async function runPanelCycle() {
  const session = await checkPanelSession();
  if (session.state === "open") await collectPhones();
}

async function scheduleSessionCheck() {
  const { keepSession } = await sessionSettings();
  if (!keepSession) {
    await chrome.alarms.clear(SK_SESSION_ALARM);
    await chrome.alarms.clear(SK_ASK_ALARM);
    showSessionState("");
    return;
  }
  if (!await chrome.alarms.get(SK_SESSION_ALARM)) {
    await chrome.alarms.create(SK_SESSION_ALARM, { delayInMinutes: 0.5, periodInMinutes: SK_SESSION_MINUTES });
  }
  if (!await chrome.alarms.get(SK_ASK_ALARM)) {
    await chrome.alarms.create(SK_ASK_ALARM, { delayInMinutes: SK_ASK_MINUTES, periodInMinutes: SK_ASK_MINUTES });
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SK_SESSION_ALARM) runPanelCycle();
});
chrome.notifications.onClicked.addListener(async (id) => {
  if (id !== "skOturum") return;
  chrome.notifications.clear(id);
  if ((await sessionSettings()).panelSession.state === "refused") {
    chrome.tabs.create({ url: SK_SITE_DATA_URL });
    return;
  }
  const [tab] = await chrome.tabs.query({ url: "https://ekargo.suratkargo.com.tr/*" });
  if (!tab) {
    chrome.tabs.create({ url: SK_PANEL_URL });
    return;
  }
  chrome.tabs.update(tab.id, { active: true, url: SK_PANEL_URL });
  chrome.windows.update(tab.windowId, { focused: true });
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.keepSession) scheduleSessionCheck();
});
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== "skOturumYokla") return;
  checkPanelSession().then(sendResponse, () => sendResponse(null));
  return true;
});
// Panel sayfası açılınca (girişten sonra da) sıradaki tur beklenmez.
chrome.runtime.onMessage.addListener(async (msg) => {
  if (!msg || msg.type !== "skPanelAcildi") return;
  const { panelSession } = await sessionSettings();
  if (panelSession.state !== "open" || Date.now() - panelSession.checkedAt > SK_SESSION_MINUTES * 60000) runPanelCycle();
});
// Chrome kapanınca zamanlayıcı silinebilir; açılışta ve güncellemede yeniden kurulur.
chrome.runtime.onStartup.addListener(scheduleSessionCheck);
chrome.runtime.onInstalled.addListener(scheduleSessionCheck);
scheduleSessionCheck();
