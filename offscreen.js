// PDF okuyucu sayfa ortamı ister, arka plan betiğinde çalışmaz. Bu gizli sayfa yalnız onun için açılır.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== "skPdfTelefon") return;
  phoneFromPdfUrl(msg.url, msg.exclude).then(
    (phone) => sendResponse({ phone }),
    (err) => sendResponse({ error: String((err && err.message) || err) })
  );
  return true;
});
