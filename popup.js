const templateEl = document.getElementById("template");
const statusEl = document.getElementById("status");
const chipsEl = document.getElementById("chips");

const tabEls = [...document.querySelectorAll(".tab")];
const DEFAULT_TEMPLATES = {
  template: SK_DEFAULT_TEMPLATE,
  spareTemplate: SK_DEFAULT_SPARE_TEMPLATE
};
const drafts = { ...DEFAULT_TEMPLATES };
let activeTemplate = "template";

let savedSel = { start: 0, end: 0, scroll: 0 };

function rememberCaret() {
  savedSel = {
    start: templateEl.selectionStart,
    end: templateEl.selectionEnd,
    scroll: templateEl.scrollTop
  };
}

function selectTemplate(key) {
  if (key === activeTemplate) return;
  drafts[activeTemplate] = templateEl.value;
  activeTemplate = key;
  templateEl.value = drafts[key];
  templateEl.scrollTop = 0;
  templateEl.setSelectionRange(0, 0);
  rememberCaret();
  tabEls.forEach((tab) => {
    tab.setAttribute("aria-selected", String(tab.dataset.template === key));
  });
}

tabEls.forEach((tab) => {
  tab.addEventListener("click", () => selectTemplate(tab.dataset.template));
});

function flash(text) {
  statusEl.textContent = text;
  clearTimeout(flash._t);
  flash._t = setTimeout(() => {
    if (statusEl.textContent === text) statusEl.textContent = "";
  }, 1800);
}

const warnEl = document.getElementById("warnIfDelivered");
const spareEl = document.getElementById("spareDesi");

function normalizeSpareDesi(value) {
  const n = Number(String(value).replace(",", "."));
  if (!Number.isFinite(n) || n < 0) return SK_DEFAULT_SPARE_DESI;
  return n;
}

function load() {
  chrome.storage.sync.get(
    {
      ...DEFAULT_TEMPLATES,
      warnIfDelivered: SK_DEFAULT_WARN_IF_DELIVERED,
      spareDesi: SK_DEFAULT_SPARE_DESI
    },
    (result) => {
      const stored = result.template || SK_DEFAULT_TEMPLATE;
      const template = migratePlanlananTemplate(stored);
      drafts.template = template;
      drafts.spareTemplate = result.spareTemplate || SK_DEFAULT_SPARE_TEMPLATE;
      templateEl.value = drafts[activeTemplate];
      if (template !== stored) chrome.storage.sync.set({ template });
      warnEl.checked = result.warnIfDelivered !== false;
      spareEl.value = String(normalizeSpareDesi(result.spareDesi));
      savedSel = { start: 0, end: 0, scroll: 0 };
    }
  );
}

function insertToken(token) {
  const start = templateEl.selectionStart ?? savedSel.start;
  const end = templateEl.selectionEnd ?? savedSel.end;
  const scroll = templateEl.scrollTop;
  templateEl.setRangeText(token, start, end, "end");
  templateEl.scrollTop = scroll;
  rememberCaret();
}

["select", "click", "keyup", "mouseup"].forEach((evt) => {
  templateEl.addEventListener(evt, rememberCaret);
});

SK_PLACEHOLDERS.forEach((name) => {
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "chip";
  chip.textContent = `{{${name}}}`;
  chip.addEventListener("mousedown", (e) => {
    e.preventDefault();
  });
  chip.addEventListener("click", () => {
    insertToken(`{{${name}}}`);
  });
  chipsEl.appendChild(chip);
});

warnEl.addEventListener("change", () => {
  chrome.storage.sync.set({ warnIfDelivered: warnEl.checked }, () => {
    flash(warnEl.checked ? "Teslim uyarısı açık" : "Teslim uyarısı kapalı");
  });
});

function saveSpareDesi() {
  const n = normalizeSpareDesi(spareEl.value);
  spareEl.value = String(n);
  chrome.storage.sync.set({ spareDesi: n }, () => {
    flash("Yedek desi: " + n);
  });
}

spareEl.addEventListener("change", saveSpareDesi);

document.getElementById("save").addEventListener("click", () => {
  const spareDesi = normalizeSpareDesi(spareEl.value);
  spareEl.value = String(spareDesi);
  drafts[activeTemplate] = templateEl.value;
  chrome.storage.sync.set(
    {
      ...drafts,
      warnIfDelivered: warnEl.checked,
      spareDesi
    },
    () => flash("Kaydedildi")
  );
});

document.getElementById("reset").addEventListener("click", () => {
  const value = DEFAULT_TEMPLATES[activeTemplate];
  drafts[activeTemplate] = value;
  templateEl.value = value;
  chrome.storage.sync.set({ [activeTemplate]: value }, () => flash("Varsayılan yüklendi"));
});

const contactedCountEl = document.getElementById("contactedCount");

function refreshContactedCount() {
  chrome.storage.local.get({ contactedSiparis: {} }, (result) => {
    contactedCountEl.textContent = String(Object.keys(result.contactedSiparis || {}).length);
  });
}

document.getElementById("clearContacted").addEventListener("click", () => {
  chrome.storage.local.set({ contactedSiparis: {} }, () => {
    refreshContactedCount();
    flash("İşaretler temizlendi");
  });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.contactedSiparis) refreshContactedCount();
});

const keepSessionEl = document.getElementById("keepSession");
const sessionStateEl = document.getElementById("sessionState");

function clock(time) {
  return new Date(time).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
}

const siteDataEl = document.getElementById("siteData");
siteDataEl.addEventListener("click", () => {
  chrome.tabs.create({ url: "chrome://settings/content/siteDetails?site=" + encodeURIComponent("https://ekargo.suratkargo.com.tr") });
});

function showSession() {
  chrome.storage.local.get({ keepSession: true, panelSession: null }, ({ keepSession, panelSession }) => {
    keepSessionEl.checked = keepSession;
    siteDataEl.hidden = !keepSession || !panelSession || panelSession.state !== "refused";
    const session = panelSession || {};
    sessionStateEl.dataset.tone = !keepSession || !session.checkedAt ? "neutral"
      : session.state === "open" ? "good" : ["closed", "refused"].includes(session.state) ? "error" : "pending";
    if (!keepSession) sessionStateEl.textContent = "Kapalı: panel bir süre sonra çıkış yapabilir";
    else if (!session.checkedAt) sessionStateEl.textContent = "Henüz bakılmadı";
    else if (session.state === "closed") sessionStateEl.textContent = "Oturum kapandı, panele yeniden giriş yapın";
    else if (session.state === "refused") sessionStateEl.textContent = "Panel bu Chrome'daki oturumu reddediyor. Site verilerini silip panele yeniden giriş yapın";
    else if (session.state === "open") {
      sessionStateEl.textContent = `Oturum açık (${clock(session.openSince)} beri), son kontrol ${clock(session.checkedAt)}`;
    } else sessionStateEl.textContent = `Panel ${clock(session.checkedAt)} kontrolünde cevap vermedi, yeniden denenecek`;
  });
}

keepSessionEl.addEventListener("change", () => {
  chrome.storage.local.set({ keepSession: keepSessionEl.checked });
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.panelSession || changes.keepSession)) showSession();
});

const innerLinksEl = document.getElementById("innerLinks");
const innerConnectEl = document.getElementById("innerConnect");
const innerStatusEl = document.getElementById("innerStatus");

function linkState(link) {
  if (link.error) return link.error;
  const saved = link.savedAt ? `, son aktarım ${clock(link.savedAt)}` : "";
  return (link.waiting ? `${link.waiting} gönderi numara bekliyor` : "Bütün numaralar aktarıldı") + saved;
}

function showInnerLinks() {
  chrome.storage.local.get({ innerLinks: [] }, ({ innerLinks }) => {
    innerLinksEl.replaceChildren(...innerLinks.map((link) => {
      const item = document.createElement("li");
      const text = document.createElement("span");
      const title = document.createElement("span");
      title.className = "setting-title";
      title.textContent = link.company || "Şirket";
      const state = document.createElement("span");
      state.className = "setting-sub";
      state.dataset.tone = link.error ? "error" : link.waiting ? "pending" : "good";
      state.textContent = linkState(link);
      text.append(title, state);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "secondary";
      remove.textContent = "Kaldır";
      remove.setAttribute("aria-label", `${title.textContent} bağlantısını kaldır`);
      remove.addEventListener("click", () => {
        chrome.storage.local.get({ innerLinks: [] }, (saved) => {
          chrome.storage.local.set({ innerLinks: saved.innerLinks.filter((other) => other.code !== link.code) });
        });
      });
      item.append(text, remove);
      return item;
    }));
  });
}

// Inner açılınca bu pencere kapanır; bağlanmayı arka plan sürdürür, sonuç storage üzerinden ekrana gelir.
const CONNECT_WAIT = 3 * 60000;

function showInnerConnect() {
  chrome.storage.local.get({ innerConnect: null }, ({ innerConnect }) => {
    const recent = innerConnect && Date.now() - innerConnect.at < CONNECT_WAIT;
    innerStatusEl.textContent = recent ? innerConnect.text : "";
  });
}

innerConnectEl.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "skInnerBaglan" }).catch(() => {});
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.innerLinks) showInnerLinks();
  if (changes.innerConnect) showInnerConnect();
});

document.getElementById("version").textContent = chrome.runtime.getManifest().version;

load();
showSession();
showInnerLinks();
showInnerConnect();
// Pencere açılınca durum tazelenir; sonuç storage üzerinden ekrana gelir.
chrome.runtime.sendMessage({ type: "skOturumYokla" }).catch(() => {});
refreshContactedCount();
