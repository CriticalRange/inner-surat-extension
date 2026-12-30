const SK_DEFAULT_TEMPLATE = `Merhaba {{Alici}},
{{SiparisMagazadan}} almış olduğunuz mobilya ürününüzle ilgili sizinle iletişime geçmek istedik. Ben satış temsilciniz Hasan.

{{SiparisCumlesi}}

Takip no: {{TakipNo}}
Kargo takip: {{TakipLink}}

{{TekrarGidisUyarisi}}

{{PlanlananTeslimCumlesi}}

{{CokluPaketUyarisi}}

Kurulum sonrasında ürününüzle ilgili herhangi bir sorun yaşamanız durumunda, bu numara üzerinden bizimle hemen iletişime geçebilirsiniz. Size yardımcı olmaktan memnuniyet duyarız.

Ürününüzden ve hizmetimizden memnun kalmanız hâlinde, deneyiminizi 5 yıldızlı değerlendirmenizle paylaşmanız bizi çok mutlu eder ve memnuniyet duyarız.

Değerlendirmeniz, hem bizim için büyük önem taşımakta hem de diğer müşterilerimize alışveriş sürecinde yol göstermektedir.

Şimdiden iyi günlerde kullanmanızı diler, bizi tercih ettiğiniz için teşekkür ederiz.`;

const SK_DEFAULT_SPARE_TEMPLATE = `Merhaba {{Alici}},
{{SiparisMagazadan}} almış olduğunuz mobilya ürününüzün yedek parçasıyla ilgili sizinle iletişime geçmek istedik. Ben satış temsilciniz Hasan.

Yedek parçanız Sürat Kargo'ya teslim edilmiştir.

Takip no: {{TakipNo}}
Kargo takip: {{TakipLink}}

{{TekrarGidisUyarisi}}

{{PlanlananTeslimCumlesi}}

Yedek parçanız ulaştıktan sonra herhangi bir sorun yaşamanız durumunda, bu numara üzerinden bizimle hemen iletişime geçebilirsiniz.

Anlayışınız için teşekkür eder, iyi günler dileriz.`;

const SK_DEFAULT_WARN_IF_DELIVERED = true;
const SK_DEFAULT_SPARE_DESI = 10;

/** Panel desiyi "1.028,50" biçiminde yazar. */
function parseDesi(raw) {
  if (raw == null || raw === "") return NaN;
  let text = String(raw).trim().replace(/\s/g, "");
  if (!text) return NaN;
  if (text.indexOf(",") !== -1 && text.indexOf(".") !== -1) {
    text = text.replace(/\./g, "").replace(",", ".");
  } else {
    text = text.replace(",", ".");
  }
  return parseFloat(text);
}

function migratePlanlananTemplate(template) {
  return String(template || "").replace(
    /^[^\S\n]*(?:Kargo tarafından planlanan teslim tarihi|Planlanan teslim tarihi)[^\S\n]*:[^\S\n]*\*?[^\S\n]*\{\{[^\S\n]*PlanlananTeslimTarihi[^\S\n]*\}\}(?:[^\S\n]*\{\{[^\S\n]*PlanlananTeslimGunu[^\S\n]*\}\})?[^\S\n]*\*?[^\S\n]*$/gim,
    "{{PlanlananTeslimCumlesi}}"
  );
}

const SK_PLACEHOLDERS = [
  "TakipNo",
  "TakipLink",
  "TekrarGidisUyarisi",
  "PaketSayisi",
  "PaketIfadesi",
  "PaketCumlesi",
  "SiparisCumlesi",
  "SiparisMagazadan",
  "Magaza",
  "CokluPaketUyarisi",
  "Alici",
  "AliciTelefon",
  "Barkod",
  "WebSiparisKodu",
  "TeslimatDurum",
  "VarisSube",
  "VarisSubeTel",
  "Adres",
  "Il",
  "Ilce",
  "PlanlananTeslimTarihi",
  "PlanlananTeslimGunu",
  "PlanlananTeslimCumlesi",
  "TeslimTarihi",
  "TeslimAlan"
];
