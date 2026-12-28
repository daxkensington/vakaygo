// Shared by the client warning and the server boundary. This catches common
// identifying patterns. The form should also ask for public service facts only.
const privatePatterns = [
  /(?:^|[^\p{L}])(?:mi nombre es|me llamo|mi direcci[oó]n|mon nom est|je m['’]appelle|mon adresse|n[uú]mero de cuenta|num[eé]ro de compte|mot de passe|contrase[nñ]a|pasaporte|passeport|tel[eé]fono|t[eé]l[eé]phone|identificaci[oó]n fiscal|num[eé]ro fiscal)\s*(?:[:=#]|[\p{L}\d])/iu,
  /(?:^|[^\p{L}])(?:nomor telepon|nomor rekening|kata sandi|nama saya|alamat saya|nomor kartu|nomor hp|paspor|nomor ktp|số điện thoại|số tài khoản|mật khẩu|tên tôi|tôi tên|địa chỉ của tôi|căn cước|hộ chiếu|mã xác nhận)\s*(?:là\s+|[:=#]|[\p{L}\d])/iu,
  /@|(?:https?|ftp|mailto|tel|sms|data|javascript):|www\.|[\p{L}\p{N}-]+\.[\p{L}]{2,}/iu,
  /\b(?:whatsapp|line\s*id|telegram|wechat|instagram|facebook|signal|email|phone|mobile|call me|contact me)\s*(?:is\b|at\b|[:=+#]|\d)/i,
  /\b[\w.+-]+\s+(?:at|\[at\])\s+\w+\s+(?:dot|\[dot\])\s+\w+/i,
  /(?:\p{Nd}[\s().+/-]*){7}/u,
  /\b(?:passport|national id|tax id|driver'?s? licen[cs]e|ssn|iban|swift|routing|account|card|password|passcode|otp|pin|cvv|cvc|api key|verification code)\s*(?:number|no\.?|code)?\s*(?:is\b|[:=#]|[a-z]{0,5}\d)/i,
  /\b[A-Z]{2}\d{2}\s?[A-Z]{4}\s?\d{4}|\b(?:sk-|pk_live_|Bearer\s+)[\w-]{8,}/i,
  /\b(?:my name is|i am called|full name|my address is|date of birth|born on|address\s*[:=]|name\s*[:=]|dob\s*[:=])/i,
  /\b\d{1,5}\s+[\p{L} -]{1,40}\s+(?:street|road|lane|avenue|drive|rd|st|ave)\b/iu,
  /(?:เบอร์โทร|โทรศัพท์|โทร|ไลน์|อีเมล|เลขบัญชี|บัญชีธนาคาร|รหัสผ่าน|เลขบัตร|บัตรประชาชน|พาสปอร์ต|หนังสือเดินทาง|รหัสยืนยัน|เลขภาษี|ที่อยู่)\s*(?:คือ|[:=#]|[A-Za-z]{0,4}\p{Nd})/u,
  /(?:ผมชื่อ|ฉันชื่อ|ชื่อจริง|นามสกุล|วันเกิด|บ้านเลขที่|ชื่อ\s*[:=])/,
];

export function hasPrivateDetails(value: string): boolean {
  const text = value.normalize("NFKC").replace(/\p{Cf}/gu, "");
  return privatePatterns.some(pattern => pattern.test(text));
}
