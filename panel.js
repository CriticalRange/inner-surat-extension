// Panelde oturum açıkken arka planı uyandırır; giriş sayfasında çalışmaz ki doğrulama kodu yenilenmesin.
if (!document.querySelector('[name="CaptchaValue"]')) {
  chrome.runtime.sendMessage({ type: "skPanelAcildi" }).catch(() => {});
}
