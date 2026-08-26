const config = require('./config');
const { log, summarizeBaileysError, statusName } = require('./logger');
const axios = require('axios');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { ADMIN_URL, AI_URL, MAX_HISTORY, axiosConfig, getDashboardPackagePrice, dashboardPriceLines } = config;
const helpers = require('./helpers');
const { cleanNumber, numberFromPhoneJid, phoneJidFromNumber, resolveSenderNumber, isLidJid, resolvePhoneForLid, resolveMessageAddress, normalizePhoneNumber, connectedPhoneNumber, boundedRandomMs, sleep, createCombinedTextFromBatch, isPromoGreetingText, normalizedPromoGreetingReply, orderDataForm, orderHowToReply, isPriceSummaryText, isCompositionReplyText, isDosageReplyText, splitAiOutputIntoBubbles, splitLongTextIntoBubbles, textBubblesFromTemplate, normalizedRecentReplyText, isOrderCriticalReplyText, wasRecentReplyTextSent, markRecentReplyTextSent, startReplySequence, cancelPendingReplySequence, isReplySequenceStillValid, ensureReplySequenceStillValid, presenceTargetJids, sendPresenceWithLog, waitReplySequenceMs, waitDebouncedInitialTyping, sendDebouncedReplySequence, sendMediaAfterDebouncedText, debounceChatId, nextDebounceRunId, isDebounceRunCurrent, nextDebounceScheduleVersion, isDebounceScheduleCurrent, ensureDebounceScheduleCurrent, markInboundSeen, debounceAbortError, isDebounceAbortError, ensureDebounceRunCurrent, normalizeReplyFingerprint, debounceReplyFingerprint, ensureDebounceReplyNotDuplicate, markDebounceReplySent, waitForChatProcessingSlot, queueDebouncedInboundMessage, sendDebounceTyping, finalizeDebouncedProcessing, parseOrderIdentity, cleanDisplayName, isAlreadyProvidedReply, isClosingThanksReply, isSelfRecipientReply, parseQuantity, normalizeFormLabel, cleanFlexibleOrderValue, titleCaseFlexibleOrder, isFlexibleOrderNoiseLine, inferIndonesianProvince, extractFlexibleOrderLocation, parseFlexibleOrderForm, hasConsultationOnlySignal, isDirectConsultationStartRequest, directConsultationStartReply, generalQuestionStartReply, isGreetingOnlyStart, hasProductInfoQuestionSignal, hasOrderDataSignal, isGeneralQuestionStart, isPackageOrderShortcut, shouldSkipOrderFormParsing, parseStructuredOrderForm, buildOrderPrefill, inferOrderPackage, buildOrderProductAndTotal, orderSubtotalFromQuantity, calculateConfirmedOrderTotal, shippingCourierLabelFromData, applyShippingAuditToOrderData, normalizeAddressPart, captureAddressPart, normalizeStructuredOrderFields, cleanOrderStreetForAddress, compactRtRwPart, buildOrderAddress, displayOrderPayment, displayOrderMoney, cleanProductName, formatCleanOrderConfirmation, mergeStructuredOrderFields, structuredOrderPartialFields, missingStructuredOrderReply, storeStructuredOrderPartial, validateStructuredOrder, paymentMode, compactRevisionText, normalizeRevisionCompare, orderPaymentDisplay, orderPaymentPatchValue, activeOrderPayment, isOrderRevisionRequest, isNoRevisionMessage, isRevisionApproval, isRevisionCancel, cleanRevisionValue, stopAtOtherRevisionField, extractRevisionMatch, inferProductRevision, buildRevisionPatch, orderFieldDisplay, orderFieldOldValue, buildRevisionDiff, unchangedRevisionSummary, formatRevisionDraftReply, formatNoRevisionReply, formatRevisionAppliedReply, startOrderRevisionDraft, applyOrderRevisionDraft, handleStructuredOrderForm, isDirectCustomerJid, notifAdminEskalasi, getHistory, saveHistory, unwrapMessageContent, textFromMessageContent, quotedTextFromMessage, incomingPaymentProofMedia, incomingStickerMessage, hasCompletedPostOrderContext, stickerAutoReply, looksLikePaymentProofContext, summarizeMediaDownloadError, bufferFromStream, bufferFromBaileysMedia, handleIncomingPaymentProofMedia, quotedMessageForJid, quotedMessageForMessage, sendMessageWithDelay, sendTextAndRemember, getProfile, looksLikeIncomingOrderData, isOrderStatusQuestion, getOrderStatusReply, saveProfile, getActiveHandoff, getAiSystemContext } = helpers;

// ------------------------------------------------------------------
const ORDER_KEYWORDS = ['mau beli', 'mau pesan', 'mau pesen', 'mau order', 'ingin beli', 'ingin pesan', 'pengen beli', 'pengen pesan', 'saya beli', 'saya pesan', 'aku pesan', 'aku beli', 'ak mau', 'pesan sekarang', 'beli sekarang', 'order sekarang', 'pesan dong', 'beli dong', 'order dong', 'pesan deh', 'beli deh', 'mo beli', 'mo pesan', 'mo pesen', 'mo order', 'gas pesan', 'gas beli', 'tertarik beli', 'mau cobain', 'cara beli', 'cara pesan', 'cara pesen', 'cara order', 'cara pemesanan', 'langsung beli', 'langsung pesan', 'langsung pesen', 'langsung order', 'langsung checkout', 'langsung co'];
const ORDER_STATUS_KEYWORDS = ['nomor resi', 'resi', 'status pesanan', 'pesanan saya', 'order saya', 'cek pesanan', 'sudah pesan', 'udah pesan', 'tracking'];
const CANCEL_KEYWORDS = ['gak jadi', 'ga jadi', 'tidak jadi', 'batalkan', 'cancel'];
const MALE_HEALTH_KEYWORDS = ['burung', 'mr p', 'alat vital', 'ereksi', 'kurang keras', 'gak keras', 'ga keras', 'tidak keras', 'loyo', 'letoy', 'stamina pria', 'stamina ranjang', 'vitalitas', 'gairah', 'libido', 'cepat keluar', 'cepet keluar', 'ejakulasi', 'tahan lama', 'hubungan suami istri', 'hubungan intim', 'ranjang'];
const NEURO_PAIN_RE = /\b(saraf|syaraf)\s+(kejepit|terjepit|kepencet|ketekan|tertekan|ketarik|tertarik|bermasalah|nyeri|sakit)\b|\b(kejepit|terjepit|kepencet|ketekan)\s+(saraf|syaraf)\b|\bhnp\b|\biskias\b|\bsciatica\b/i;
const PAIN_SIGNAL_RE = /\b(pegal|pegel|pagel|linu|ngilu|remuk|nyeri|sakit|kaku|kemeng|encok|cekot|cenut|nyut|kram|keram|ketarik|sendi|otot|lutut|dengkul|pinggang|pinggul|punggung|bahu|pundak|leher|kaki|betis|paha|telapak|kesemutan|kesmutan|kebas|baal)\b/i;

function hasPainConsultationSignal(text) {
  const value = String(text || '');
  return PAIN_SIGNAL_RE.test(value) || NEURO_PAIN_RE.test(value);
}

function hasMaleHealthContext(text) {
  const lower = text.toLowerCase();
  return MALE_HEALTH_KEYWORDS.some(kw => lower.includes(kw));
}

function isExplicitOrderRequest(text) {
  const lower = String(text || "").toLowerCase().trim();
  if (!lower) return false;
  if (ORDER_STATUS_KEYWORDS.some(kw => lower.includes(kw))) return false;
  if (/\b(?:nomor\s+resi|no\.?\s*resi|resi|tracking|lacak|cek\s+(?:pesanan|order)|status\s+(?:pesanan|order)|paket\s+saya|pesanan\s+saya|order\s+saya|sudah\s+pesan|udah\s+pesan)\b/i.test(lower)) return false;

  return /\b(?:cara\s+(?:beli|pesan|pesen|order|pemesanan)|(?:beli|pesan|pesen|order|pemesanan)\s+(?:gimana|bagaimana|gmn|gmna|caranya))\b/i.test(lower)
    || /\b(?:mau|ingin|pengen|mo|langsung|lanjut|gas)\s+(?:beli|pesan|pesen|order|checkout|co)\b/i.test(lower)
    || /\b(?:pesan|pesen|order|beli|checkout|co)\s+(?:sekarang|dong|deh|kak|ya)\b/i.test(lower)
    || /\b(?:ambil|pesan|pesen|order|beli)\s*(?:paket\s*)?(?:1|2|satu|dua)\s*(?:box|bok|paket)\b/i.test(lower)
    || /\b(?:1|2|satu|dua)\s*(?:box|bok|paket)\s*(?:cod|tf|trf|transfer|checkout|co|pesan|pesen|order|beli)?\b/i.test(lower);
}

function isShortProductRequest(text) {
  const lower = String(text || '').toLowerCase().trim().replace(/[.!?]+$/g, '');
  return ['info', 'info deh', 'info dong', 'info kak', 'produk', 'produk kak', 'info produk', 'tanya produk', 'jelasin', 'jelaskan'].includes(lower);
}

function isProductPackagingQuestion(text) {
  const lower = String(text || '').toLowerCase().trim();
  return /\b(isi|netto|berat|gram|gr|berapa\s+gram|sachet|bungkus|takaran)\b|\b(1|satu)\s*box\b.*\b(berapa|isi|gram|gr|netto|berat)\b/i.test(lower);
}

function isShippingEstimateQuestion(text) {
  const lower = String(text || '').toLowerCase().trim();
  const hasShippingContext = /\b(kirim|pengiriman|sampai|paket|barang|pesanan|kurir|ekspedisi)\b/i.test(lower);
  const hasEstimatePhrase = /\b(estimasi\s+berapa\s+lama|estimasi\s+(sampai|pengiriman|pengantaran)|berapa\s+lama\s*(?:pengiriman|sampai|paket(?:nya)?\s+sampai|barang(?:nya)?\s+sampai)?|pengiriman\s+berapa\s+(?:lama|hari)|lama\s+pengiriman|sampai\s+berapa\s+hari|kapan.{0,30}sampai|sampainya\s+(?:kapan|berapa\s+lama))\b/i.test(lower);
  const asksSentStatus = /\b(?:sudah|udah|sdh|belum|blm)\s+(?:di)?kirim\b|\b(?:di)?kirim\s+(?:belum|blm)\b/i.test(lower);
  return hasEstimatePhrase && hasShippingContext && !asksSentStatus;
}


function isShippingCourierQuestion(text) {
  const lower = String(text || '').toLowerCase().trim();
  return /\b(kurir\s*(?:nya)?|ekspedisi\s*(?:nya)?|jasa\s+(kirim|pengiriman)|pengiriman\s+(apa|pakai\s+apa)|pakai\s+(kurir|ekspedisi)\s+apa|jne|jnt|j&t|sicepat|anteraja)\b/i.test(lower);
}

function localBenefitReply() {
  return 'Manfaat Sukumba ya Kak: SUKUMBA dapat menjadi ikhtiar untuk membantu mendukung kenyamanan sendi dan otot, menunjang fleksibilitas gerak, membantu badan terasa lebih nyaman saat pegal linu atau pegal/linu, serta mendukung stamina tubuh. Aturan minumnya 2x sehari sesudah makan.';
}

function localCompositionReply() {
  return 'Komposisi Sukumba ya Kak:\n1. Susu Kuda Sumbawa\n2. Krimer Nabati\n3. Padatan Susu\n4. Ekstrak Jahe\n5. Ekstrak Sereh\n6. Ekstrak Kayu Manis\n7. Ekstrak Kunyit';
}

function localHalalReply() {
  return 'InsyaAllah halal untuk dikonsumsi ya Kak. SUKUMBA dibuat dari bahan pangan/herbal dan produknya juga sudah terdaftar BPOM.';
}

function localBpomReply() {
  return 'SUKUMBA sudah terdaftar BPOM ya Kak, dengan BPOM RI MD 071182004300360.';
}

function isSideEffectQuestion(text) {
  return /\b(efek\s+samping(nya)?|ada\s+efek|bahaya|reaksi\s+(setelah|habis)\s+(minum|konsumsi)|alergi)\b/i.test(String(text || ''));
}
function localSideEffectReply() {
  return "Sukumba sudah BPOM ya Kak. Umumnya bisa dikonsumsi sesuai aturan minum, tapi kalau Kakak punya diabetes, alergi susu, penyakit tertentu, atau sedang minum obat dokter, lebih aman konsultasi dulu ke tenaga medis dan atur porsinya.";
}
async function localPriceReply() {
  return dashboardPriceLines();
}


function isPackageRecommendationRequest(text) {
  const lower = String(text || '').toLowerCase().trim();
  return /\b(pilih(?:kan)?\s+(paket|produk)(?:nya)?|pilihan\s+paket|rekomendasi(?:nya)?(?:\s+(paket|produk))?|rekomendasikan(?:\s+(paket|produk)(?:nya)?)?|saran(?:nya)?(?:\s+(paket|produk))?|rekomendasinya|sarannya|bagusnya\s+(ambil|pilih)\s+(yang\s+)?mana|enaknya\s+(ambil|pilih)\s+(yang\s+)?mana|ambil\s+paket\s+(yang\s+)?mana|paket(?:nya)?\s+(yang\s+)?(pas|cocok|bagus|recommended|rekomendasi))\b/i.test(lower)
    || /\b(rekomendasi|rekomendasinya|saran|sarannya)\b.{0,30}\b(apa|gimana|bagaimana|dong|kak|ambil|pilih|pesan)?\b/i.test(lower);
}

function localPainAreaFromContext(context) {
  const lower = String(context || '').toLowerCase();
  const checks = [
    ['lutut', /\blutut\b|\bdengkul\b/i],
    ['pinggang', /\bpinggang\b|\bpinggul\b/i],
    ['punggung', /\bpunggung\b/i],
    ['betis', /\bbetis\b/i],
    ['telapak kaki', /\btelapak\s+kaki\b/i],
    ['kaki', /\bkaki\b|\bpaha\b/i],
    ['bahu/tangan', /\bbahu\b|\bpundak\b|\btangan\b/i],
    ['sendi', /\bsendi\b/i],
    ['otot', /\botot\b/i],
  ];
  for (const [label, pattern] of checks) {
    if (pattern.test(lower)) return label;
  }
  return '';
}

function localPainTimingHint(context) {
  const lower = String(context || '').toLowerCase();
  if (/\bnaik\s*turun\s*tangga|\btangga\b|\bditekuk\b|\bmenekuk\b|\bjongkok\b/i.test(lower)) return 'gerakan seperti naik-turun tangga/ditekuk';
  if (/\bduduk\s+lama|\bhabis\s+duduk|\bkelamaan\s+duduk/i.test(lower)) return 'duduk lama';
  if (/\bberdiri\s+lama|\bhabis\s+berdiri|\bjalan\s+jauh|\bhabis\s+jalan/i.test(lower)) return 'jalan atau berdiri lama';
  if (/\bangkat\s+berat|\bmembungkuk|\bbungkuk/i.test(lower)) return 'membungkuk atau angkat berat';
  if (/\bsetelah\s+(aktivitas|aktifitas|kerja)|\bhabis\s+(aktivitas|aktifitas|kerja)/i.test(lower)) return 'setelah aktivitas';
  if (/\bbangun\s+tidur|\bpagi\b/i.test(lower)) return 'pagi/bangun tidur';
  return '';
}

function localPainPackageRecommendation(context) {
  const area = localPainAreaFromContext(context);
  const timing = localPainTimingHint(context);
  const timingText = timing ? ` terutama saat ${timing}` : '';
  if (area === 'lutut') {
    return `Kalau fokusnya pegal/linu di lutut${timingText} dan tidak ada tanda berat, arahnya bisa mulai dari support pemulihan badan sambil aktivitas lutut jangan dipaksa dulu.\n\nUntuk awal saya sarankan 1 box dulu, Kak. Kalau lututnya sudah sering kambuh atau aktivitas harian banyak naik-turun tangga, 2 box promo lebih pas untuk pemakaian lanjutan. Sukumba diminum 2x sehari sesudah makan. Mau mulai 1 box dulu atau ambil 2 box promo?`;
  }
  if (area === 'pinggang' || area === 'punggung') {
    return `Kalau keluhannya di ${area}${timingText} dan tidak ada tanda berat, biasanya perlu dibantu dari istirahat cukup, kurangi posisi yang memicu, dan jangan angkat berat dulu.\n\nSaran saya mulai 1 box dulu untuk lihat respons badan. Kalau keluhannya sering muncul saat kerja/aktivitas atau sudah beberapa minggu, 2 box promo lebih hemat untuk pemakaian rutin. Mau mulai 1 box dulu atau 2 box promo?`;
  }
  if (['betis', 'kaki', 'telapak kaki'].includes(area)) {
    return `Kalau pegal/linunya lebih terasa di ${area}${timingText} dan tidak ada tanda berat, bisa dibantu dari istirahat cukup, jangan terlalu dipaksa berdiri/jalan jauh dulu, dan support stamina tubuh.\n\nUntuk mulai, 1 box dulu sudah cukup untuk coba rutin. Kalau aktivitas harian banyak jalan/berdiri atau keluhan sering kambuh, 2 box promo lebih hemat. Mau ambil 1 box dulu atau 2 box promo?`;
  }
  if (area === 'bahu/tangan') {
    return `Kalau keluhannya di bahu/tangan${timingText} dan tidak ada tanda berat, sementara hindari beban berlebih dan gerakan yang memicu dulu ya Kak.\n\nSukumba bisa dibantu sebagai support stamina dan badan terasa lebih enak saat aktivitas. Saya sarankan 1 box dulu; kalau keluhan sering berulang, 2 box promo lebih hemat untuk rutin. Mau mulai yang 1 box dulu?`;
  }
  if (area === 'sendi' || area === 'otot') {
    return `Kalau lebih terasa di ${area}${timingText} dan tidak ada tanda berat, arahnya bisa dibantu dari istirahat cukup, aktivitas jangan dipaksa, dan support pemulihan badan.\n\nUntuk awal saya sarankan 1 box dulu. Kalau keluhan sering kambuh atau sudah beberapa minggu, 2 box promo lebih pas untuk pemakaian lanjutan. Mau mulai 1 box atau 2 box promo?`;
  }
  return 'Kalau dari keluhan pegal/linu tadi dan tidak ada tanda berat, saya sarankan mulai dari 1 box dulu, Kak, untuk coba rutin sambil lihat respons badan. Kalau keluhannya sudah sering atau aktivitas harian berat, 2 box promo lebih hemat untuk pemakaian lanjutan. Mau mulai 1 box dulu atau ambil 2 box promo?';
}

function localPackageRecommendationReply(text, history = [], profile = {}) {
  const historyText = (history || []).slice(-10).map(item => String(item?.content || '')).join(' ');
  const profileText = [
    profile?.summary,
    profile?.complaint,
    profile?.complaint_detail,
    profile?.consultation_topic,
    profile?.consultation_goal,
    profile?.duration,
    profile?.diabetes,
    profile?.hypertension,
    profile?.heart_issue,
    profile?.medication,
  ].filter(Boolean).join(' ');
  const context = `${text || ''} ${historyText} ${profileText}`.toLowerCase();
  const hasRisk = /\b(diabetes|gula\s+darah|tensi|hipertensi|darah\s+tinggi|jantung|obat\s+rutin|obat\s+dokter)\b/i.test(context)
    && !/\b(tidak|tdk|gak|ga|nggak|ngga|normal|aman)\b.{0,30}\b(diabetes|tensi|jantung|obat)\b/i.test(context);
  if (hasRisk) {
    return 'Kalau ada riwayat tensi, diabetes, jantung, atau obat rutin, saran saya mulai lebih hati-hati ya Kak. Untuk awal bisa ambil 1 box dulu sambil lihat kecocokan tubuh, dan kalau kondisi sedang tidak stabil lebih aman konsultasi tenaga medis dulu.';
  }
  if (/\b(maag|asam\s+lambung|gerd|lambung|ulu\s+hati|perut\s+kembung|begah|perut\s+begah|mual)\b/i.test(context)) {
    return 'Kalau konteksnya maag/asam lambung, Sukumba saya posisikan sebagai support stamina dan daya tahan tubuh ya Kak, bukan pengganti obat lambung. Untuk mulai coba, lebih aman 1 box dulu dan diminum 2x sehari sesudah makan. Tetap jaga makan teratur, kurangi kopi/pedas/asam dulu, dan kalau ada tanda berat sebaiknya periksa ke tenaga medis.';
  }
  if (/\b(vitalitas|ereksi|gairah|libido|loyo|letoy|cepat\s+keluar|ejakulasi|stamina\s+(pria|hubungan|ranjang))\b/i.test(context)) {
    const longNeed = /\b(\d{1,2}\s*(minggu|bulan|tahun|thn|th)|sudah\s+lama|rutin)\b/i.test(context);
    if (longNeed) return 'Kalau untuk program stamina/vitalitas yang sudah berjalan beberapa waktu, saya lebih rekomendasikan 2 box promo supaya pemakaian rutinnya lebih cukup. Kalau Kakak mau coba ringan dulu, 1 box juga bisa.';
    return 'Kalau untuk vitalitas/stamina dan baru mau mulai, bisa coba 1 box dulu. Kalau mau lebih hemat untuk rutin, 2 box promo lebih pas.';
  }
  if (/\b(pegal|linu|ngilu|nyeri|sakit|kaku|kram|sendi|otot|lutut|pinggang|punggung|bahu|kaki|betis|paha|telapak)\b/i.test(context)) {
    return localPainPackageRecommendation(context);
  }
  if (/\b(capek|cape|lelah|lemes|kurang\s+tenaga|drop|stamina|pemulihan)\b/i.test(context)) {
    return 'Kalau arahnya untuk stamina/pemulihan rutin, 2 box promo lebih hemat. Kalau baru mau coba dulu, 1 box juga bisa. Mau saya bantu arahkan paketnya, Kak?';
  }
  return 'Bisa Kak. Untuk mulai coba, 1 box cocok untuk lihat kecocokan tubuh. Kalau mau lebih hemat untuk konsumsi rutin, 2 box promo lebih pas. Kakak lebih mau coba dulu atau langsung yang hemat?';
}

async function localContextualPriceReply(text, history = [], profile = {}) {
  const lower = String(text || '').toLowerCase();
  if (!/\b(harga|harganya|berapa\s+harg|promo|paket|price|biaya)\b|\b(paket(?:nya)?\s*berapa|berapa\s+paket)\b/i.test(lower)) return '';
  const historyText = (history || []).slice(-8).map(item => String(item?.content || '')).join(' ');
  const profileText = [
    profile?.summary,
    profile?.complaint,
    profile?.complaint_detail,
    profile?.consultation_topic,
    profile?.consultation_goal,
    profile?.duration,
    profile?.diabetes,
    profile?.hypertension,
    profile?.heart_issue,
    profile?.medication,
  ].filter(Boolean).join(' ');
  const context = `${lower} ${historyText} ${profileText}`.toLowerCase();
  const activeConsult = profile?.active_flow === 'consultation' || profile?.conversation_mode === 'consultation' || /\b(keluhan|konsultasi|maag|asam\s+lambung|gerd|lambung|ulu\s+hati|pegal|linu|nyeri|sendi|otot|capek|lelah|stamina|vitalitas|ereksi|loyo|cepat\s+keluar|diabetes|tensi|jantung)\b/i.test(context);
  if (!activeConsult) return '';

  const priceLines = await dashboardPriceLines();
  if (/\b(diabetes|gula\s+darah|tensi|hipertensi|darah\s+tinggi|jantung|obat\s+rutin|obat\s+dokter)\b/i.test(context)) {
    return `${priceLines}\n\nKarena tadi ada konteks riwayat tensi/diabetes/jantung atau obat rutin, saran saya mulai 1 box dulu sambil lihat kecocokan tubuh ya Kak. Kalau kondisi sedang tidak stabil, lebih aman konsultasi tenaga medis dulu. Ongkir menyesuaikan alamat tujuan.`;
  }
  if (/\b(vitalitas|male_vitality|ereksi|gairah|libido|loyo|letoy|cepat\s+keluar|ejakulasi|stamina\s+(pria|hubungan|ranjang))\b/i.test(context)) {
    const longNeed = /\b(\d{1,2}\s*(minggu|bulan|tahun|thn|th)|sudah\s+lama|rutin)\b/i.test(context);
    const rec = longNeed ? 'saya lebih rekomendasikan 2 box promo supaya pemakaian rutinnya lebih cukup' : 'bisa mulai 1 box; kalau mau lebih hemat untuk rutin, 2 box promo';
    return `${priceLines}\n\nKalau melihat konteks konsultasi vitalitas Kakak, ${rec}. Ongkir menyesuaikan alamat tujuan. Mau saya bantu arahkan 1 box dulu atau 2 box promo, Kak?`;
  }
  if (/\b(pegal|linu|ngilu|nyeri|sakit|kaku|kram|sendi|otot|lutut|pinggang|punggung|bahu|kaki|betis|paha|telapak)\b/i.test(context)) {
    return `${priceLines}\n\nDari keluhan Kakak tadi, kalau masih ringan bisa mulai 1 box dulu. Kalau pegal/linunya sudah sering atau mau stok lebih hemat untuk rutin, 2 box promo lebih pas. Ongkir menyesuaikan alamat tujuan.`;
  }
  if (/\b(capek|cape|lelah|lemes|kurang\s+tenaga|drop|stamina|pemulihan)\b/i.test(context)) {
    return `${priceLines}\n\nKalau arahnya untuk stamina/pemulihan rutin, 2 box promo lebih hemat. Kalau baru mau coba dulu, 1 box juga bisa. Ongkir menyesuaikan alamat tujuan.`;
  }
  return '';
}



function localPainQualityFromText(text) {
  const lower = String(text || '').toLowerCase();
  const qualities = [];
  const add = value => { if (!qualities.includes(value)) qualities.push(value); };
  if (/\b(kesemutan|kesmutan|ksemutan|kebas|kbas|baal|ba\s*al|mati\s+rasa|tebal\s+rasa)\b/i.test(lower)) add('kesemutan/kebas');
  if (/\b(kram|keram|kejang|ketarik|tertarik|tarik)\b/i.test(lower)) add('kram/ketarik');
  if (/\b(kaku|kekakuan|tegang)\b/i.test(lower)) add('kaku');
  if (/\b(pegal|pegel|pagel|kemeng|capek\s+badan|badan\s+remuk|remuk|encok|linu)\b/i.test(lower)) add('pegal/linu');
  if (/\b(nyeri|sakit|ngilu|ngilu2|ngilu-ngilu|nyut|nyut2|nyut-nyutan|cekot|cekot2|cekot-cekot|cenut|cenut2|cenut-cenut)\b/i.test(lower)) add('nyeri/ngilu');
  return qualities[0] || '';
}

function localPainLocationsFromText(text) {
  const lower = String(text || '').toLowerCase();
  const patterns = [
    ['telapak kaki', /\b(telapak\s+kaki|tapak\s+kaki)\b/i],
    ['pinggang', /\b(pinggang|pingul|pinggul|pinggang\s+bawah)\b/i],
    ['punggung', /\b(punggung|pungung|punggung\s+bawah)\b/i],
    ['lutut', /\b(lutut|dengkul)\b/i],
    ['betis', /\bbetis\b/i],
    ['paha', /\bpaha\b/i],
    ['bahu', /\b(bahu|pundak)\b/i],
    ['leher', /\bleher\b/i],
    ['saraf', /\b(saraf|syaraf)\s+(kejepit|terjepit|kepencet|ketekan|tertekan|ketarik|tertarik|bermasalah|nyeri|sakit)\b|\b(kejepit|terjepit|kepencet|ketekan)\s+(saraf|syaraf)\b|\bhnp\b|\biskias\b|\bsciatica\b/i],
    ['tangan', /\b(tangan|lengan|pergelangan\s+tangan)\b/i],
    ['sendi', /\b(sendi|persendian|ruas)\b/i],
    ['otot', /\botot\b/i],
    ['kaki', /\b(kaki|tumit|pergelangan\s+kaki)\b/i],
    ['badan', /\b(badan|tubuh|sekujur\s+badan)\b/i],
  ];
  const found = [];
  for (const [label, pattern] of patterns) {
    if (!pattern.test(lower)) continue;
    if (label === 'kaki' && found.includes('telapak kaki')) continue;
    if (label === 'badan' && found.length) continue;
    if (!found.includes(label)) found.push(label);
  }
  return found;
}

function localFormatList(items) {
  const clean = (items || []).filter(Boolean);
  if (clean.length <= 1) return clean[0] || '';
  if (clean.length === 2) return `${clean[0]} dan ${clean[1]}`;
  return `${clean.slice(0, -1).join(', ')}, dan ${clean[clean.length - 1]}`;
}

function localPainDurationFromText(text) {
  const lower = String(text || '').toLowerCase();
  if (/\b(baru\s+aja|barusan|tadi|hari\s+ini)\b/i.test(lower)) return 'hari ini';
  if (/\b(kemarin|dari\s+kemarin)\b/i.test(lower)) return '1 hari';
  if (/\b(seminggu|sepekan)\b/i.test(lower)) return '1 minggu';
  if (/\b(sebulan)\b/i.test(lower)) return '1 bulan';
  if (/\b(setahun)\b/i.test(lower)) return '1 tahun';
  if (/\b(udah|sudah|dari)\s+lama|lama\s+banget|menahun|sering\s+kambuh|sering\s+kum?at/i.test(lower)) return 'cukup lama';
  const match = lower.match(/\b(?:sudah|udah|udh|selama|dari|sekitar|sktr|kurang\s+lebih|kira\s*kira|kurleb|hampir|\+\/-)?\s*(\d{1,2})\s*(hari|hr|harian|minggu|mgg|mingguan|bulan|bln|bulanan|tahun|thn|th)\b/i);
  if (!match) return '';
  const unitMap = { hr: 'hari', harian: 'hari', mgg: 'minggu', mingguan: 'minggu', bln: 'bulan', bulanan: 'bulan', th: 'tahun', thn: 'tahun' };
  const unit = unitMap[match[2].toLowerCase()] || match[2].toLowerCase();
  const value = parseInt(match[1], 10);
  if (unit === 'tahun' && value >= 18) return '';
  return `${value} ${unit}`;
}

function isConsultOnlyRequest(text) {
  const lower = String(text || '').toLowerCase().trim();
  if (!/\b(konsultasi|konsul|consult|consul)\b/i.test(lower)) return false;
  return !/\b(stamina|capek|cape|lelah|lemes|kurang\s+tenaga|mudah\s+drop|drop|pegal|pegel|pagel|linu|ngilu|remuk|nyeri|sakit|kaku|kemeng|encok|remuk|cekot|cenut|nyut|kram|keram|ketarik|sendi|otot|lutut|dengkul|pinggang|pinggul|punggung|bahu|pundak|leher|kaki|betis|paha|telapak|kesemutan|kesmutan|kebas|baal|burung|ereksi|loyo|vitalitas|gairah|libido|cepat\s+keluar|cepet\s+keluar|ejakulasi)\b/i.test(lower);
}

function consultationResetProfileUpdates() {
  return {
    active_flow: 'consultation',
    active_stage: 'collect_complaint',
    conversation_mode: 'consultation',
    consultation_topic: '',
    topic: '',
    consultation_stage: 'collect_complaint',
    next_question: 'keluhan atau tujuan konsultasi',
    complaint: '',
    complaint_detail: '',
    duration: '',
    red_flags: '',
    last_question_id: 'ask_complaint',
    pending_slot: 'complaint',
    last_offer_type: 'none',
  };
}

function localPainTimingFromText(text) {
  const lower = String(text || '').toLowerCase();
  if (/\b(duduk\s+lama|kelamaan\s+duduk|habis\s+duduk|kebanyakan\s+duduk)\b/i.test(lower)) return 'setelah duduk lama';
  if (/\b(berdiri\s+lama|kelamaan\s+berdiri|habis\s+berdiri|kebanyakan\s+berdiri)\b/i.test(lower)) return 'setelah berdiri lama';
  if (/\b(naik\s*turun\s*tangga|tangga)\b/i.test(lower)) return 'saat naik-turun tangga';
  if (/\b(ditekuk|tekuk|jongkok|sujud)\b/i.test(lower)) return 'saat ditekuk/jongkok';
  if (/\b(angkat\s+berat|angkat\s+barang|angkat2|angkat-angkat|membungkuk|bungkuk|nyangkul|gendong)\b/i.test(lower)) return 'setelah membungkuk atau angkat berat';
  if (/\b(di\s*gerak(?:kan)?|digerak(?:kan)?|bergerak|gerak|dipakai\s+gerak|buat\s+gerak)\b/i.test(lower)) return 'saat digerakkan';
  if (/\b(setelah|sesudah|habis|abis|sehabis|pasca)\s+(aktivitas|aktifitas|kerja|jalan|berdiri|banyak\s+gerak|olahraga)|\bhabis\s+banyak\s+(gerak|jalan|berdiri|kerja)\b|\bjalan\s+jauh\b/i.test(lower)) {
    if (/\b(kerja|bekerja|pekerjaan)\b/i.test(lower)) return 'setelah aktivitas kerja';
    if (/\bjalan\s+jauh|jalan\b/i.test(lower)) return 'setelah jalan jauh';
    return 'setelah banyak aktivitas';
  }
  if (/\b(pagi|bangun\s+tidur|baru\s+bangun|bangun2|bangun-bangun)\b/i.test(lower)) return 'saat bangun tidur/pagi hari';
  if (/\b(malam|malem|sore|menjelang\s+tidur)\b/i.test(lower)) return 'saat malam/menjelang tidur';
  if (/\b(sepanjang\s+hari|seharian|terus-terusan|terus\s+terusan|terus|tidak\s+hilang|gak\s+hilang|nggak\s+hilang|ga\s+ilang|gak\s+ilang|ngga\s+ilang)\b/i.test(lower)) return 'hampir sepanjang hari';
  if (/\b(hilang\s+timbul|kadang|kadang-kadang|kadang2|kambuh|kum?at|datang\s+pergi)\b/i.test(lower)) return 'hilang-timbul';
  return '';
}

function localPainContextFromHistory(history = [], profile = {}) {
  const recentUserText = (history || []).slice(-8).filter(item => item?.role === 'user').map(item => String(item?.content || '')).join(' ').toLowerCase();
  const recentAssistantText = (history || []).slice(-8).filter(item => item?.role === 'assistant').map(item => String(item?.content || '')).join(' ').toLowerCase();
  const recentText = `${recentUserText} ${recentAssistantText}`;
  const profileText = [profile?.summary, profile?.complaint, profile?.complaint_detail, profile?.consultation_topic, profile?.consultation_goal].filter(Boolean).join(' ').toLowerCase();
  const customerText = `${recentUserText} ${profileText}`;
  const painSignalContext = hasPainConsultationSignal(`${recentText} ${profileText}`)
    || /paling\s+terasa\s+di\s+bagian|bagian\s+mana.{0,80}(pegal|linu|nyeri|sakit|sendi|otot)|saat\s+keluhannya\s+muncul/i.test(`${recentText} ${profileText}`);
  return {
    text: customerText,
    active: painSignalContext,
    quality: localPainQualityFromText(customerText),
    locations: localPainLocationsFromText(customerText),
    duration: localPainDurationFromText(customerText),
    timing: localPainTimingFromText(customerText),
    askedRedFlags: /\b(bengkak|kemerahan|kesemutan|kebas|nyeri\s+tajam|mengganggu\s+jalan|mengganggu\s+duduk)\b/i.test(recentAssistantText),
  };
}

function localPainRedFlagState(text) {
  const lower = String(text || '').toLowerCase().trim();
  const neg = '(?:tidak|tdk|gak|ga|nggak|ngga|enggak|engga|nda|tak)';
  const genericNo = /^(tidak ada|tdk ada|gak ada|ga ada|nggak ada|ngga ada|enggak ada|engga ada|nda ada|ngada|tidak|tdk|gak|ga|nggak|ngga|enggak|engga|nda|aman|normal)(\s+kak|\s+ya|\s+kok)?[.!?]*$/i.test(lower);
  const mildNo = /\b(tidak ada|tdk ada|gak ada|ga ada|nggak ada|ngga ada|enggak ada|engga ada|nda ada|tidak|tdk|gak|ga|nggak|ngga|aman)\b.{0,30}\b(cuma|hanya|sekadar|sekedar)?\s*(pegal|linu|ngilu|nyeri|sakit)\b.{0,30}\b(biasa|ringan|sedikit|dikit)\b/i.test(lower);
  const noSwelling = new RegExp(String.raw`\b${neg}\s+(?:ada\s+)?bengkak\b|\bbengkak\s+${neg}\b`, 'i').test(lower);
  const noTingling = new RegExp(String.raw`\b${neg}\s+(?:ada\s+)?(?:kesemutan|kesmutan|ksemutan|kebas|kbas|baal)\b`, 'i').test(lower);
  const noSharpPain = new RegExp(String.raw`\b${neg}\s+(?:ada\s+)?(?:nyeri\s+tajam|sakit\s+tajam|menusuk|nyeri\s+berat|sakit\s+berat)\b`, 'i').test(lower);
  const noMobilityIssue = new RegExp(String.raw`\b${neg}\s+(?:sampai\s+)?(?:sulit|susah|terganggu|ganggu|mengganggu)\s+(?:jalan|berjalan|duduk|berdiri)\b|\b${neg}\s+(?:sampai\s+)?(?:tidak\s+bisa|nggak\s+bisa|gak\s+bisa)\s+(?:jalan|berjalan|duduk|berdiri)\b`, 'i').test(lower);
  const noSignals = genericNo || mildNo || noSwelling || noTingling || noSharpPain || noMobilityIssue;
  const signals = [];
  if (/\b(bengkak|membengkak|benjol|bengkaknya)\b/i.test(lower) && !noSwelling) signals.push('bengkak');
  if (/\b(kesemutan|kesmutan|ksemutan|kebas|kbas|baal|mati\s+rasa|tebal\s+rasa)\b/i.test(lower) && !noTingling) signals.push('kesemutan/kebas');
  if (/\b(nyeri\s+tajam|sakit\s+tajam|menusuk|nyeri\s+berat|sakit\s+berat|sakit\s+banget|sakitnya\s+parah|parah\s+banget)\b/i.test(lower) && !noSharpPain) signals.push('nyeri tajam');
  if (/\b(sulit|susah|tidak\s+bisa|gak\s+bisa|nggak\s+bisa)\s+(jalan|berjalan|duduk|berdiri)\b|\b(mengganggu|ganggu)\s+(jalan|berjalan|duduk|berdiri)\b/i.test(lower) && !noMobilityIssue) signals.push('mengganggu jalan/duduk');
  if (/\b(kemerahan|merah|panas)\b/i.test(lower) && !new RegExp(String.raw`\b${neg}\s+(?:ada\s+)?(?:kemerahan|merah|panas)\b`, 'i').test(lower)) signals.push('kemerahan/panas');
  return { noSignals, signals };
}

function localPainRecommendation(focus, timing, duration) {
  const focusText = focus ? ` di ${focus}` : '';
  const timingText = timing ? ` yang sering terasa ${timing}` : '';
  const durationText = duration ? ` dan sudah sekitar ${duration}` : '';
  return `Kalau tidak ada tanda berat, pegal/linu ringan sampai sedang${focusText}${timingText}${durationText} bisa dibantu dari istirahat cukup, jangan dipaksa aktivitas berat dulu, dan support pemulihan badan. Sukumba bisa dibantu sebagai support stamina, daya tahan tubuh, dan membantu badan terasa lebih enak saat aktivitas. Aturan minumnya 2x sehari sesudah makan.`;
}

function localNegativePainRecommendation(text, focus, timing, duration) {
  const lower = String(text || '').toLowerCase();
  const mildPhrase = /\b(cuma|hanya|sekadar|sekedar)\b.{0,40}\b(pegal|linu|ngilu|nyeri|sakit)\b.{0,30}\b(biasa|ringan|sedikit|dikit)\b|\b(pegal|linu|ngilu|nyeri|sakit)\b.{0,30}\b(biasa|ringan|sedikit|dikit)\b/i.test(lower);
  const intro = mildPhrase
    ? 'Baik Kak, berarti tidak ada bengkak, kesemutan/kebas, nyeri tajam, atau gangguan jalan/duduk; keluhannya lebih ke pegal biasa ya. '
    : 'Baik Kak, berarti tidak ada bengkak, kesemutan/kebas, nyeri tajam, atau gangguan jalan/duduk ya. ';
  return intro + localPainRecommendation(focus, timing, duration);
}

function localPainConsultationReply(text, history = [], profile = {}) {
  const lower = String(text || '').toLowerCase().trim();
  const context = localPainContextFromHistory(history, profile);
  const hasPainSignal = hasPainConsultationSignal(lower);
  const hasConsultOnly = isConsultOnlyRequest(lower) && !localPainDurationFromText(lower) && !localPainTimingFromText(lower) && !localPainLocationsFromText(lower).length;
  if (hasConsultOnly) return '';
  const rawQuality = localPainQualityFromText(lower);
  const quality = rawQuality || context.quality || 'pegal/linu';
  const rawLocations = localPainLocationsFromText(lower);
  const locations = rawLocations.length ? rawLocations : context.locations;
  const locationText = localFormatList(locations.slice(0, 2));
  const rawDuration = localPainDurationFromText(lower);
  const profileDigestiveText = [profile?.complaint, profile?.complaint_detail, profile?.summary].filter(Boolean).join(' ').toLowerCase();
  const previousIsDigestive = /\b(maag|asam\s+lambung|gerd|lambung|ulu\s+hati)\b/i.test(profileDigestiveText);
  const rawIsNewPainComplaint = hasPainSignal && hasPainConsultationSignal(lower);
  const duration = rawDuration || (rawIsNewPainComplaint && previousIsDigestive ? '' : context.duration);
  const rawTiming = localPainTimingFromText(lower);
  const timing = rawTiming || (rawIsNewPainComplaint && previousIsDigestive ? '' : context.timing);
  const redFlags = localPainRedFlagState(lower);
  const hasPainContext = context.active || hasPainSignal;

  if (!hasPainContext && !hasPainSignal && !hasConsultOnly) return '';
  if (!hasPainSignal && !rawLocations.length && !rawDuration && !rawTiming && !redFlags.noSignals && !redFlags.signals.length && !hasConsultOnly) return '';

  if (context.askedRedFlags && redFlags.signals.length) {
    const symptoms = localFormatList(redFlags.signals);
    const focus = locationText || 'bagian yang terasa';
    if (redFlags.signals.includes('nyeri tajam') || redFlags.signals.includes('mengganggu jalan/duduk') || (redFlags.signals.includes('bengkak') && redFlags.signals.includes('kemerahan/panas'))) {
      return `Keluhannya di ${focus} disertai ${symptoms} ya Kak. Kalau sudah ada tanda seperti ini, lebih aman jangan dipaksa aktivitas berat dulu dan sebaiknya cek ke tenaga medis, terutama kalau nyerinya berat, kebas makin sering, atau sampai sulit jalan/duduk.`;
    }
    if (redFlags.signals.includes('kesemutan/kebas')) {
      return `Keluhannya di ${focus} disertai kesemutan/kebas ya Kak. Kesemutan perlu dipantau karena bisa terkait saraf atau aliran darah, jadi jangan dipijat terlalu keras dulu. Kesemutannya muncul terus-menerus atau hilang-timbul Kak?`;
    }
    return `Keluhannya di ${focus} disertai ${symptoms} ya Kak. Bengkaknya makin besar atau hanya ringan setelah aktivitas Kak?`;
  }

  if (context.askedRedFlags && redFlags.noSignals) {
    const focus = locationText || localFormatList(context.locations.slice(0, 2));
    return localNegativePainRecommendation(text, focus, timing, duration);
  }

  if (locationText && duration && timing) {
    return `Baik Kak, berarti ${quality} di ${locationText} sudah sekitar ${duration} dan biasanya terasa ${timing} ya. Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?`;
  }

  if (locationText && duration) {
    const question = locations.length >= 2
      ? `Dari area ${locationText}, mana yang paling mengganggu dulu Kak? Biasanya muncul setelah aktivitas, saat istirahat, atau terasa terus?`
      : `Biasanya muncul setelah aktivitas, saat istirahat, atau terasa terus Kak?`;
    return `Baik Kak, berarti ${quality} di ${locationText} sudah sekitar ${duration} ya. ${question}`;
  }

  if (locationText && timing && !duration) {
    return `Baik Kak, berarti ${quality} di ${locationText} biasanya terasa ${timing} ya. Keluhan ini sudah berapa lama Kak?`;
  }

  if (duration && timing && !locationText) {
    return `Baik Kak, keluhannya sudah sekitar ${duration} dan biasanya terasa ${timing} ya. Paling terasa di bagian mana Kak?`;
  }

  if (rawTiming && context.locations.length && context.duration) {
    const focus = localFormatList(context.locations.slice(0, 2));
    return `Baik Kak, berarti ${quality} di ${focus} sudah sekitar ${context.duration} dan sering terasa ${rawTiming} ya. Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?`;
  }

  if (rawTiming && !locationText && !duration) {
    return `Baik Kak, berarti keluhannya sering terasa ${rawTiming} ya. Paling terasa di bagian mana dan sudah berapa lama Kak?`;
  }

  if (locationText && !duration) {
    return `Baik Kak, saya pahami ${quality}nya terasa di ${locationText} ya. Keluhan ini sudah berapa lama, dan biasanya muncul setelah aktivitas, saat istirahat, atau terasa terus?`;
  }

  if (duration && !locationText) {
    return `Baik Kak, keluhannya sudah sekitar ${duration} ya. Paling terasa di bagian mana, misalnya kaki, pinggang, punggung, sendi, atau otot?`;
  }

  if (hasPainSignal || hasConsultOnly) {
    return `Baik Kak, untuk keluhan ${quality} saya bantu arahkan pelan-pelan ya. Paling terasa di bagian mana, sudah berapa lama, dan biasanya muncul setelah aktivitas, saat istirahat, atau terasa terus sepanjang hari?`;
  }

  return '';
}

function localDigestiveRedFlagState(text, history = [], profile = {}) {
  const lower = String(text || '').toLowerCase().trim();
  const terms = /(nyeri\s+dada\s+berat|dada\s+sakit\s+berat|sesak|muntah\s+darah|bab\s+hitam|nyeri\s+hebat|muntah\s+terus)/i;
  const asked = profile?.pending_slot === 'digestive_detail'
    || profile?.last_question_id === 'ask_digestive_detail'
    || (history || []).slice(-4).some(item => item?.role === 'assistant' && /sesak|nyeri\s+dada|muntah\s+darah|bab\s+hitam|muntah\s+terus|nyeri\s+hebat/i.test(String(item.content || '')));
  const shortNo = /^(tidak ada|tdk ada|gak ada|ga ada|nggak ada|ngga ada|enggak ada|engga ada|tidak|tdk|gak|ga|nggak|ngga|aman|normal)(\s+(kak|ya|kok|min))?$/i.test(lower);
  const mild = /\b(cuma|hanya|sekadar|sekedar)?\s*(maag|perih|asam\s+naik|kembung|begah|perut\s+begah|mual|sendawa|mulut\s+pahit)\b.{0,40}\b(biasa|ringan|sedikit|dikit|aja|saja)\b|\b(cuma|hanya|sekadar|sekedar)\b.{0,40}\b(maag|perih|asam\s+naik|kembung|begah|perut\s+begah|mual|sendawa|mulut\s+pahit)\b/i.test(lower);
  if (asked && (shortNo || mild)) return 'negative';
  if (!terms.test(lower)) return '';
  if (/\b(tidak|tdk|gak|ga|nggak|ngga|enggak|tanpa)\b.{0,90}(nyeri\s+dada\s+berat|dada\s+sakit\s+berat|sesak|muntah\s+darah|bab\s+hitam|nyeri\s+hebat|muntah\s+terus)/i.test(lower)) return 'negative';
  return 'positive';
}

function localDigestiveDetailLabel(text) {
  const lower = String(text || '').toLowerCase();
  if (/\b(perih|nyeri\s+ulu\s+hati|ulu\s+hati|dada\s+panas|panas\s+di\s+dada|heartburn)\b/i.test(lower)) return 'perih/nyeri ulu hati atau dada terasa panas';
  if (/\b(asam\s+lambung\s+naik|asam\s+naik|sendawa|mulut\s+pahit|tenggorokan\s+panas)\b/i.test(lower)) return 'asam naik, sendawa, atau mulut pahit';
  if (/\b(kembung|begah|perut\s+begah)\b/i.test(lower)) return 'kembung/begah';
  if (/\b(mual|enek|eneg)\b/i.test(lower)) return 'mual/enek';
  if (/\bdi\s+(perut|lambung|ulu\s+hati)\b/i.test(lower)) {
    if (/\bdi\s+ulu\s+hati\b/i.test(lower)) return 'terasa di ulu hati';
    if (/\bdi\s+lambung\b/i.test(lower)) return 'terasa di lambung';
    return 'terasa di perut';
  }
  return '';
}

function localDigestiveTriggerLabel(text) {
  const lower = String(text || '').toLowerCase();
  if (/\btelat\s+makan|belum\s+makan\b/i.test(lower)) return 'telat makan';
  if (/\bkopi|teh|susu\b/i.test(lower)) return 'kopi/teh/susu';
  if (/\bpedas|makanan\s+asam|minuman\s+asam\b/i.test(lower)) return 'makanan pedas/asam';
  if (/\bstres|stress\b/i.test(lower)) return 'stres';
  if (/\blangsung\s+rebahan|rebahan\b/i.test(lower)) return 'langsung rebahan setelah makan';
  return '';
}

function localDigestiveRedFlagQuestion(duration = '', detail = '', trigger = '') {
  const durationText = duration ? ` sudah sekitar ${duration}` : '';
  const detailText = detail ? ` dengan keluhan ${detail}` : '';
  const triggerText = trigger ? ` yang sering kepicu ${trigger}` : '';
  return `Baik Kak, berarti maag/asam lambungnya${durationText}${detailText}${triggerText} ya. Ada tanda berat seperti sesak, nyeri dada berat, muntah darah, BAB hitam, muntah terus, atau nyeri hebat tidak Kak?`;
}


function localIndonesianNumberValue(value) {
  const raw = String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (/^\d+$/.test(raw)) return parseInt(raw, 10);
  const words = {
    satu: 1,
    se: 1,
    dua: 2,
    tiga: 3,
    empat: 4,
    lima: 5,
    enam: 6,
    tujuh: 7,
    delapan: 8,
    sembilan: 9,
    sepuluh: 10,
    sebelas: 11,
    'dua belas': 12,
    'tiga belas': 13,
    'empat belas': 14,
    'lima belas': 15,
  };
  return words[raw] || 0;
}

function localDurationValueFromText(text) {
  const lower = String(text || '').toLowerCase();
  if (/\b(sehari)\b/i.test(lower)) return '1 hari';
  if (/\b(seminggu|sepekan)\b/i.test(lower)) return '1 minggu';
  if (/\b(sebulan)\b/i.test(lower)) return '1 bulan';
  if (/\b(setahun)\b/i.test(lower)) return '1 tahun';
  const numberPattern = '\\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua\\s+belas|tiga\\s+belas|empat\\s+belas|lima\\s+belas';
  const matches = [...lower.matchAll(new RegExp(`\\b(?:sudah|udah|udh|selama|dari|sekitar|sktr|kurang\\s+lebih|kira\\s*kira|kurleb)?\\s*(${numberPattern})\\s*(hari|hr|harian|minggu|mgg|mingguan|bulan|bln|bulanan|tahun|thn|th)\\b`, 'gi'))];

  const unitMap = { hr: 'hari', harian: 'hari', mgg: 'minggu', mingguan: 'minggu', bln: 'bulan', bulanan: 'bulan', th: 'tahun', thn: 'tahun' };

  for (const match of matches) {
    const value = localIndonesianNumberValue(match[1]);
    if (!value || value < 1 || value > 60) continue;

    const unit = unitMap[String(match[2]).toLowerCase()] || String(match[2]).toLowerCase();
    if (unit === 'tahun' && value >= 18) continue;

    return `${value} ${unit}`;
  }
  return '';
}

function localDigestiveFollowupReply(text, history = [], profile = {}) {
  const lower = String(text || '').toLowerCase().trim();
  const historyText = (history || []).slice(-8).map(item => String(item?.content || '')).join(' ').toLowerCase();
  const profileText = [profile?.complaint, profile?.complaint_detail, profile?.consultation_topic, profile?.duration, profile?.summary].filter(Boolean).join(' ').toLowerCase();
  const context = `${lower} ${historyText} ${profileText}`;
  const rawDigestiveSignal = /\b(maag|asam\s+lambung|gerd|lambung|ulu\s+hati|perut\s+kembung|perut\s+begah|begah|kembung|mual|enek|eneg|asam\s+lambung\s+naik|asam\s+naik|sendawa|mulut\s+pahit|tenggorokan\s+panas|dada\s+panas|heartburn)\b/i.test(lower);
  const vitalityContext = /\b(vitalitas|ereksi|ejakulasi|cepat\s+keluar|cepet\s+keluar|gairah|libido|stamina\s+(pria|hubungan|ranjang))\b/i.test(historyText)
    || profile?.consultation_topic === 'male_vitality'
    || /\bmale_vitality|vitalitas|ereksi|ejakulasi|gairah|libido|stamina\s+hubungan\b/i.test(String(profile?.consultation_goal || ''));
  const hasAgeAnswer = /\b(?:usia|umur)?\s*\d{2}\s*(?:tahun|thn|th)\b/i.test(lower);
  const hasDurationAnswer = Boolean(localDurationValueFromText(lower));
  if (!rawDigestiveSignal && vitalityContext && (hasAgeAnswer || hasDurationAnswer)) return '';
  const active = profile?.pending_slot === 'digestive_detail'
    || profile?.last_question_id === 'ask_digestive_detail'
    || /\b(maag|asam\s+lambung|gerd|lambung|ulu\s+hati|perut\s+kembung|perut\s+begah|begah|kembung|mual|enek|eneg|asam\s+lambung\s+naik|asam\s+naik|sendawa|mulut\s+pahit|tenggorokan\s+panas|dada\s+panas|heartburn)\b/i.test(context);
  if (!active) return '';
  const redFlag = localDigestiveRedFlagState(text, history, profile);
  if (redFlag === 'positive') return 'Kalau maag/asam lambung disertai nyeri dada berat, sesak, muntah darah, BAB hitam, muntah terus, atau nyeri hebat, lebih aman segera periksa ke tenaga medis ya Kak.';
  if (redFlag === 'negative') {
    const mild = /\b(cuma|hanya|sekadar|sekedar|biasa|ringan|sedikit|dikit)\b/i.test(lower);
    const intro = mild
      ? 'Baik Kak, berarti tidak ada tanda berat seperti sesak, muntah darah, BAB hitam, muntah terus, atau nyeri berat; keluhannya masih ringan/biasa ya. '
      : 'Baik Kak, berarti tidak ada tanda berat seperti sesak, muntah darah, BAB hitam, muntah terus, atau nyeri berat ya. ';
    return intro + 'Untuk maag/asam lambung, coba makan porsi kecil tapi lebih sering, hindari kopi/pedas/asam dulu, cukup minum, dan jangan rebahan 2-3 jam setelah makan. Kalau makin sering, makin nyeri, muntah terus, BAB hitam, atau berat badan turun, lebih aman cek ke tenaga medis ya Kak. Kalau Kakak mau, saya bisa bantu rekomendasikan Sukumba sebagai support stamina dan daya tahan tubuh.';
  }
  const explicitDuration = localDurationValueFromText(lower);
  const duration = explicitDuration || (rawDigestiveSignal ? '' : (profile?.duration || ''));
  const hasTriggerNow = /\b(telat\s+makan|belum\s+makan|kopi|teh|susu|pedas|makanan\s+asam|minuman\s+asam|stres|stress|langsung\s+rebahan|rebahan)\b/i.test(lower);
  const hasTriggerContext = /\b(telat\s+makan|belum\s+makan|kopi|teh|susu|pedas|makanan\s+asam|minuman\s+asam|stres|stress|langsung\s+rebahan|rebahan)\b/i.test(context);
  const detailNow = localDigestiveDetailLabel(text);
  const detailContext = localDigestiveDetailLabel(context);
  const triggerNow = localDigestiveTriggerLabel(text);
  const triggerContext = localDigestiveTriggerLabel(context);
  const detail = detailNow || detailContext;
  const trigger = triggerNow || triggerContext;

  if (detailNow) {
    if (!duration) return `Baik Kak, berarti maag/asam lambungnya dengan keluhan ${detailNow} ya. Keluhan ini sudah berapa lama? Biasanya kambuh setelah telat makan, kopi, pedas/asam, stres, atau langsung rebahan setelah makan?`;
    if (!hasTriggerNow && !hasTriggerContext) return `Baik Kak, berarti maag/asam lambungnya dengan keluhan ${detailNow} sudah sekitar ${duration} ya. Biasanya paling sering kepicu apa Kak: telat makan, kopi/teh/susu, pedas/asam, stres, atau langsung rebahan setelah makan? Ada sesak, nyeri dada berat, muntah darah, BAB hitam, atau muntah terus tidak Kak?`;
    return localDigestiveRedFlagQuestion(duration, detailNow, trigger);
  }
  if (explicitDuration) {
    if (!detail) return `Baik Kak, maag/asam lambungnya sudah sekitar ${explicitDuration} ya. Yang paling terasa apa Kak: perih di ulu hati, asam naik/mulut pahit, kembung/begah, atau mual? Biasanya kambuh setelah telat makan, kopi, pedas/asam, stres, atau rebahan setelah makan?`;
    if (!hasTriggerNow && !hasTriggerContext) return `Baik Kak, maag/asam lambungnya sudah sekitar ${explicitDuration} dengan keluhan ${detail} ya. Biasanya paling sering kepicu apa Kak: telat makan, kopi/teh/susu, pedas/asam, stres, atau langsung rebahan setelah makan?`;
    return localDigestiveRedFlagQuestion(explicitDuration, detail, trigger);
  }
  if (hasTriggerNow) {
    if (!duration) return `Baik Kak, berarti maag/asam lambungnya sering kepicu ${triggerNow || 'pola makan/kopi/pedas/asam/stres'} ya. Keluhan ini sudah berapa lama? Yang paling terasa perih ulu hati, asam naik/mulut pahit, kembung/begah, atau mual?`;
    return localDigestiveRedFlagQuestion(duration, detail, triggerNow);
  }
  if (/^(ya|iya|betul|benar|bener|sering|kadang|kadang-kadang)(\s+kak)?$/i.test(lower) && hasTriggerContext) {
    return 'Baik Kak, kalau pemicunya memang sering dari pola makan/kopi/stres, coba makan lebih teratur dan hindari pemicu dulu ya. Ada tanda berat seperti sesak, nyeri dada berat, muntah darah, BAB hitam, muntah terus, atau nyeri hebat tidak Kak?';
  }
  return '';
}


function localAgeValueFromText(text) {
  const match = String(text || '').toLowerCase().match(/\b(?:usia|umur)?\s*(\d{2})\s*(?:tahun|thn|th)\b/i);
  if (!match) return '';
  const age = parseInt(match[1], 10);
  return age >= 18 && age <= 80 ? String(age) : '';
}

function localVitalityContextFromHistory(history = [], profile = {}) {
  const historyText = (history || []).slice(-3).map(item => String(item?.content || '')).join(' ').toLowerCase();
  const profileText = [profile?.summary, profile?.complaint, profile?.complaint_detail, profile?.consultation_topic, profile?.consultation_goal, profile?.pending_slot, profile?.last_question_id].filter(Boolean).join(' ').toLowerCase();
  return /\b(vitalitas|ereksi|ejakulasi|cepat\s+keluar|cepet\s+keluar|gairah|libido|stamina\s+(pria|hubungan|ranjang)|male_vitality)\b/i.test(`${historyText} ${profileText}`)
    || profile?.consultation_topic === 'male_vitality';
}

function localRecentVitalityAgeFromHistory(history = []) {
  const recentUsers = (history || [])
    .slice(-6)
    .filter(item => item?.role === 'user')
    .map(item => String(item?.content || ''))
    .reverse();
  for (const content of recentUsers) {
    const age = localAgeValueFromText(content);
    if (age) return age;
  }
  return '';
}

function localVitalityFollowupReply(text, history = [], profile = {}) {
  const lower = String(text || '').toLowerCase().trim();
  if (isGreetingOnlyStart(lower) || isGeneralQuestionStart(lower)) return '';
  if (hasPainConsultationSignal(lower)) return '';
  if (!localVitalityContextFromHistory(history, profile)) return '';
  if (/\b(maag|asam\s+lambung|gerd|lambung|ulu\s+hati|pegal|pegel|linu|ngilu|nyeri|sakit|sendi|otot|lutut|pinggang|punggung|bahu|kaki|betis|paha|kesemutan|kebas|resi|pengiriman|kirim|paket|harga|pesan|beli|order|isi|komposisi)\b/i.test(lower)) return '';

  const ageNow = localAgeValueFromText(lower);
  const durationNow = localDurationValueFromText(lower);
  const recentAge = localRecentVitalityAgeFromHistory(history);
  const age = ageNow || recentAge || String(profile?.age || '').trim();
  const hasAgeNow = Boolean(ageNow);
  const hasDurationNow = Boolean(durationNow);
  const timingOnly = /\b(pagi|bangun\s+tidur|malam|malem|setelah|sesudah|habis|abis|aktivitas|aktifitas|kerja|capek|lelah|stres|stress|begadang|kurang\s+tidur)\b/i.test(lower);
  const vitalityDetail = /\b(ereksi|kurang\s+keras|gak\s+keras|ga\s+keras|tidak\s+keras|cepat\s+keluar|cepet\s+keluar|ejakulasi|gairah|libido|stamina\s+hubungan|vitalitas)\b/i.test(lower);

  if (hasAgeNow && hasDurationNow) {
    return `usia ${ageNow}, sudah ${durationNow} ya. Biar arahnya aman, ada riwayat diabetes, tensi tinggi, jantung, atau obat rutin dari dokter? Ini penting karena faktor medis dan obat tertentu bisa ikut memengaruhi vitalitas.`;
  }
  if (hasAgeNow && !hasDurationNow) {
    return `usia ${ageNow} tahun ya. Kondisi vitalitas menurun ini sudah berapa lama Kak?`;
  }
  if (hasDurationNow && age) {
    return `usia ${age}, sudah ${durationNow} ya. Biar arahnya aman, ada riwayat diabetes, tensi tinggi, jantung, atau obat rutin dari dokter? Ini penting karena faktor medis dan obat tertentu bisa ikut memengaruhi vitalitas.`;
  }
  if (hasDurationNow && !age) {
    return `vitalitas pria terasa menurun sudah sekitar ${durationNow} ya. Usia Kakak berapa?`;
  }
  if (timingOnly) {
    return 'Baik Kak, biasanya terasa di waktu itu ya. Untuk vitalitasnya, yang paling terasa lebih ke ereksi/kerasnya kurang maksimal, cepat keluar, gairah turun, atau stamina hubungan?';
  }
  if (vitalityDetail) {
    return 'Saya pahami Kak, vitalitas pria terasa kurang maksimal ya. Supaya arahnya lebih pas, usia Kakak berapa dan keluhan ini sudah berapa lama?';
  }
  return '';
}

function localConsultationReply(text, history = [], profile = {}) {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return '';

  const historyText = (history || []).slice(-6).map(item => String(item?.content || '')).join(' ').toLowerCase();
  const profileText = [
    profile?.summary,
    profile?.complaint,
    profile?.complaint_detail,
    profile?.consultation_topic,
    profile?.consultation_goal,
  ].filter(Boolean).join(' ').toLowerCase();
  const context = `${lower} ${historyText} ${profileText}`;
  const previousContext = `${historyText} ${profileText}`;
  const vitalityContext = localVitalityContextFromHistory(history, profile);
  const hasPain = hasPainConsultationSignal(lower);
  const painContext = hasPainConsultationSignal(previousContext) || localPainContextFromHistory(history, profile).active;
  const negatedVitality = /\b(?:bukan|tidak|tdk|gak|ga|nggak|ngga|enggak|engga)\s+(?:ke\s+)?(?:arah\s+)?(?:masalah\s+)?(?:vitalitas|stamina\s+(?:pria|hubungan|ranjang)|ereksi|gairah|libido|cepat\s+keluar|ejakulasi)\b|\b(?:sendi|otot|pegal|pegel|linu|nyeri|sakit|lutut|kaki|pinggang|punggung|bahu)\b.{0,60}\b(?:bukan|tidak|tdk|gak|ga|nggak|ngga|enggak|engga)\s+(?:vitalitas|stamina\s+(?:pria|hubungan|ranjang)|ereksi|gairah|libido|cepat\s+keluar|ejakulasi)\b/i.test(lower);
  const vitalityFollowup = (!hasPain && !painContext && !negatedVitality) ? localVitalityFollowupReply(text, history, profile) : '';
  if (vitalityFollowup) return vitalityFollowup;
  const hasMaleVitality = !negatedVitality && /\b(burung|mr\s*p|alat\s+vital|ereksi|kurang\s+keras|gak\s+keras|ga\s+keras|tidak\s+keras|loyo|letoy|vitalitas|gairah|libido|cepat\s+keluar|cepet\s+keluar|ejakulasi|stamina\s+(pria|hubungan|ranjang))\b/i.test(lower);
  const hasGeneralStamina = /\b(stamina|capek|cape|lelah|lemes|kurang\s+tenaga|mudah\s+drop|drop|badan\s+kurang\s+fit|tenaga\s+menurun)\b/i.test(lower) && !hasMaleVitality;
  const hasDigestive = /\b(maag|asam\s+lambung|gerd|lambung|ulu\s+hati|perut\s+kembung|perut\s+begah|begah|kembung|mual|enek|eneg|asam\s+lambung\s+naik|asam\s+naik|sendawa|mulut\s+pahit|tenggorokan\s+panas|dada\s+panas|heartburn)\b/i.test(lower);
  const rawDigestiveDuration = /\b(?:sudah|udah|udh|selama|sekitar|kurang\s+lebih|kira\s*kira|kurleb)?\s*\d{1,2}\s*(hari|minggu|mingguan|bulan|bulanan|tahun|thn|th)\b/i.test(lower);
  const rawDigestiveTrigger = /\b(telat\s+makan|belum\s+makan|kopi|pedas|makanan\s+asam|minuman\s+asam|stres|stress|kembung|begah|perut\s+begah|mual|enek|eneg|perih|ulu\s+hati|sendawa|mulut\s+pahit|tenggorokan\s+panas|dada\s+panas|rebahan)\b/i.test(lower);
  if (hasDigestive && !rawDigestiveDuration && !rawDigestiveTrigger) {
    return 'Saya pahami Kak, keluhan maag/asam lambung ya. Keluhan ini sudah berapa lama? Biasanya kambuh setelah telat makan, makanan pedas/asam, kopi, atau saat stres?';
  }
  const digestiveFollowup = localDigestiveFollowupReply(text, history, profile);
  if (digestiveFollowup) return digestiveFollowup;
  if (hasDigestive) {
    return 'Saya pahami Kak, keluhan maag/asam lambung ya. Keluhan ini sudah berapa lama? Biasanya kambuh setelah telat makan, makanan pedas/asam, kopi, atau saat stres?';
  }
  const asksOnlyConsult = isConsultOnlyRequest(lower) && !hasPain && !hasGeneralStamina && !hasMaleVitality;
  if (asksOnlyConsult) {
    return 'Boleh banget Kak. Ceritain aja pelan-pelan, lagi ada keluhan apa atau mau dibantu soal apa? Nanti saya arahin dari kondisinya dulu.';
  }

  const hasConsultSignal = hasPainConsultationSignal(context) || /\b(konsultasi|konsul|consult|consul|keluhan|stamina|capek|cape|lelah|lemes|kurang\s+tenaga|mudah\s+drop|drop|maag|asam\s+lambung|gerd|lambung|ulu\s+hati|perut\s+kembung|begah|perut\s+begah|mual|burung|ereksi|loyo|vitalitas|cepat\s+keluar|ejakulasi)\b/i.test(context);
  if (!hasConsultSignal) return '';

  const painFlowReply = localPainConsultationReply(text, history, profile);
  if (painFlowReply) return painFlowReply;

  const durationText = localDurationValueFromText(lower);
  const contextPain = hasPainConsultationSignal(context);
  if (!hasPain && durationText && contextPain && !vitalityContext) {
    const locationMatches = context.match(/\b(telapak kaki|kaki|lutut|betis|paha|pinggang|punggung|bahu|tangan|telapak|sendi|otot|leher|badan)\b/gi) || [];
    const uniqueLocations = [...new Set(locationMatches.map(item => item.toLowerCase()).filter(item => item !== 'badan'))].slice(0, 2);
    const locationText = uniqueLocations.length ? uniqueLocations.join(' dan ') : 'bagian yang terasa';
    const quality = /\bnyeri|sakit\b/i.test(context) ? 'nyeri' : (/\bkaku\b/i.test(context) ? 'kaku' : (/\bkram|keram\b/i.test(context) ? 'kram' : 'pegal/linu'));
    if (uniqueLocations.length >= 2) return `${quality} di ${locationText} sudah sekitar ${durationText} ya. Dari area ${locationText}, mana yang paling mengganggu dulu Kak?`;
    return `${quality} di ${locationText} sudah sekitar ${durationText} ya. Biasanya lebih terasa setelah aktivitas, saat bangun tidur, atau saat digerakkan Kak?`;
  }
  if (hasPain) {
    const previousPainContext = hasPainConsultationSignal(previousContext)
      || (profile && profile.active_flow === "consultation" && ["pain_detail", "age_duration", "consultation_context"].includes(profile.pending_slot));
    const tinglingSignal = /\b(kesemutan|kebas|baal|mati\s+rasa)\b/i.test(lower);
    const noTingling = /\b(tidak|tdk|gak|ga|nggak|ngga|enggak|tak)\s+(ada\s+)?(kesemutan|kebas|baal|mati\s+rasa)\b|\b(kesemutan|kebas|baal)\s+(tidak|tdk|gak|ga|nggak|ngga)\b/i.test(lower);
    if (tinglingSignal && previousPainContext) {
      if (noTingling) {
        return "Baik Kak, berarti tidak ada kesemutan/kebas ya. Ada bengkak, kemerahan, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?";
      }
      return "Baik Kak, ada kesemutan/kebas ya. Kesemutan perlu dipantau karena bisa terkait saraf atau aliran darah, jadi jangan dipijat terlalu keras dulu. Kesemutannya muncul terus-menerus atau hilang-timbul Kak?";
    }
    const hasDuration = /\b(baru|akhir[ -]?akhir|beberapa\s+hari|\d+\s*(hari|minggu|bulan|tahun|thn)|sudah\s+lama|lama|sering|tiap\s+hari|setiap\s+hari)\b/i.test(lower);
    const locationMatches = lower.match(/\b(kaki|lutut|betis|paha|pinggang|punggung|bahu|tangan|telapak kaki|telapak|sendi|otot|leher|badan)\b/gi) || [];
    const uniqueLocations = [...new Set(locationMatches.map(item => item.toLowerCase()))];
    const locationText = uniqueLocations.length ? uniqueLocations.slice(0, 2).join(' dan ') : '';
    const previousTinglingContext = /\b(kesemutan|kebas|baal|mati\s+rasa)\b/i.test(previousContext);
    const painLabel = (tinglingSignal || previousTinglingContext) ? 'kesemutan/kebas' : (/\bnyeri\b/i.test(lower) ? 'nyeri' : (/\bsakit\b/i.test(lower) ? 'sakit' : 'pegal/linu'));
    if (locationText && hasDuration) {
      const durationLabel = durationText || 'beberapa waktu';
      const followup = painLabel === 'kesemutan/kebas'
        ? 'Kesemutannya lebih sering muncul setelah aktivitas, saat duduk lama, atau hilang-timbul Kak?'
        : 'Biasanya muncul setelah aktivitas, saat istirahat, atau terasa terus Kak?';
      return `Baik Kak, berarti ${painLabel} di ${locationText} sudah sekitar ${durationLabel} ya. ${followup}`;
    }
    if (hasDuration && !locationText) {
      return `Baik Kak, saya pahami keluhan ${painLabel}nya sudah mulai terasa ya. Paling terasa di bagian mana, misalnya kaki, pinggang, punggung, atau sendi?`;
    }
    if (locationText && !hasDuration) {
      return `Baik Kak, saya pahami ${painLabel}nya terasa di ${locationText} ya. Keluhan ini sudah berapa lama, dan munculnya lebih sering setelah aktivitas, saat istirahat, atau terasa terus?`;
    }
    return `Baik Kak, untuk keluhan ${painLabel} saya bantu arahkan pelan-pelan ya. Paling terasa di bagian mana, dan sudah berapa lama?`;
  }

  if (hasMaleVitality) {
    return 'Saya pahami Kak, vitalitas pria terasa kurang maksimal ya. Supaya arahnya lebih pas, usia Kakak berapa dan keluhan ini sudah berapa lama?';
  }

  if (hasGeneralStamina) {
    const recentSignal = /\b(akhir[ -]?akhir|belakangan|baru\s+ini|beberapa\s+hari)\b/i.test(lower);
    const timing = /\b(pagi|bangun\s+tidur|setelah|sesudah|habis|abis|aktivitas|aktifitas|kerja|sepanjang\s+hari|seharian)\b/i.test(lower);
    const riskSignal = /\b(pusing\s+berat|mual|lemas\s+sekali|sesak|dada\s+sakit|tensi|diabetes|gula\s+darah|jantung|obat\s+rutin)\b/i.test(lower);
    if (riskSignal) {
      return 'Saya pahami Kak, stamina menurun dan ada keluhan penyerta ya. Kalau ada pusing berat, mual, sesak, nyeri dada, tensi/gula tidak stabil, lebih aman cek kondisi dulu ke tenaga medis. Untuk saya arahkan, keluhan stamina ini sudah berapa lama dan paling terasa kapan?';
    }
    if (timing) {
      return 'Baik Kak, saya pahami stamina Kakak sedang menurun. Biar saya arahkan lebih pas, keluhan ini sudah berapa lama dan ada keluhan lain seperti pusing berat, mual, atau lemas sekali tidak?';
    }
    if (recentSignal) {
      return 'Saya pahami Kak, akhir-akhir ini stamina Kakak menurun ya. Biar saya arahkan lebih pas, biasanya paling terasa kapan: setelah aktivitas, pagi hari, atau hampir sepanjang hari?';
    }
    return 'Saya pahami Kak, stamina sedang menurun ya. Biar saya arahkan lebih pas, keluhan ini sudah berapa lama dan paling terasa kapan: setelah aktivitas, pagi hari, atau hampir sepanjang hari?';
  }

  if (asksOnlyConsult) {
    return 'Boleh Kak, saya bantu konsultasi. Keluhan yang paling terasa apa ya: stamina mudah drop, pegal/linu, atau vitalitas pria?';
  }

  return '';
}

function localAgeEligibilityReply(text) {
  const lower = String(text || '').toLowerCase();
  const match = lower.match(/\b(?:umur|usia|anak(?:\s+saya)?)\s*(\d{1,2})\s*(?:tahun|thn|th)?\b|\b(\d{1,2})\s*(?:tahun|thn|th)\b/i);
  const age = match ? parseInt(match[1] || match[2], 10) : null;
  if (Number.isFinite(age) && age < 12) {
    return 'Untuk umur ' + age + ' tahun sebaiknya jangan dulu ya Kak, karena Sukumba dianjurkan mulai umur 12 tahun. Kalau untuk anak, lebih aman konsultasi dulu ke dokter atau tenaga kesehatan.';
  }
  if (Number.isFinite(age) && age >= 12) {
    return 'Boleh Kak, karena Sukumba bisa dikonsumsi mulai umur 12 tahun. Untuk usia ' + age + ' tahun, tetap diminum sesuai aturan dan sesudah makan ya.';
  }
  return 'Sukumba boleh dikonsumsi mulai umur 12 tahun ya Kak. Untuk usia di bawah 12 tahun, ibu hamil/menyusui, atau punya riwayat penyakit dan sedang minum obat dokter, lebih aman konsultasi dulu ke tenaga medis.';
}

function isAgeEligibilityQuestion(text) {
  const lower = String(text || '').toLowerCase();
  if (!lower) return false;
  const hasAgeWord = /\b(umur|usia|anak|remaja|dewasa|minimal\s+umur|batas\s+umur)\b/i.test(lower);
  const hasProductOrConsume = /\b(sukumba|minum|konsumsi|dikonsumsi|boleh\s+minum|boleh\s+konsumsi|diperbolehkan)\b/i.test(lower);
  const hasQuestionStyle = /[?]|\b(berapa|boleh|bisa|aman|diperbolehkan|minimal|mulai)\b/i.test(lower);
  return hasAgeWord && hasProductOrConsume && hasQuestionStyle;
}


function isHealthSafetyQuestion(text) {
  const lower = String(text || '').toLowerCase();
  if (!lower) return false;
  const hasProductContext = /\b(sukumba|produk|susu\s+kuda|minum|konsumsi|dikonsumsi|aman|boleh|efek\s+samping|bpom)\b/i.test(lower);
  const sensitiveTopic = /\b(hamil|mengandung|program\s+hamil|promil|menyusui|busui|diabetes|gula\s+darah|kencing\s+manis|jantung|tensi|hipertensi|darah\s+tinggi|ginjal|liver|hati|asam\s+lambung|maag\s+parah|gerd|alergi|obat\s+dokter|obat\s+rutin|minum\s+obat|efek\s+samping|bahaya|sembuh|menyembuhkan|pasti\s+sembuh|jamin\s+sembuh|sembuh\s+total)\b/i.test(lower);
  const questionOrClaim = /[?]|\b(aman|boleh|bisa|apakah|apa|gimana|bagaimana|efek|bahaya|sembuh|menyembuhkan)\b/i.test(lower);
  return sensitiveTopic && (hasProductContext || questionOrClaim);
}

function localHealthSafetyReply(text) {
  const lower = String(text || '').toLowerCase();
  if (/\b(pasti\s+sembuh|jamin\s+sembuh|sembuh\s+total|menyembuhkan|obat\s+(diabetes|jantung|tensi|hipertensi|ginjal|liver))\b/i.test(lower)) {
    return 'Sukumba bukan obat dan tidak boleh dijanjikan menyembuhkan penyakit ya Kak. Sukumba bisa diposisikan sebagai ikhtiar/support tubuh. Kalau ada penyakit medis seperti diabetes, jantung, tensi, ginjal/liver, atau sedang terapi dokter, lebih aman konsultasi dulu ke tenaga medis.';
  }
  if (/\b(hamil|mengandung|program\s+hamil|promil|menyusui|busui)\b/i.test(lower)) {
    return 'Untuk ibu hamil, program hamil, atau menyusui, sebaiknya konsultasi dulu ke dokter/bidan sebelum konsumsi Sukumba ya Kak, supaya disesuaikan dengan kondisi ibu dan bayi.';
  }
  if (/\b(jantung|tensi|hipertensi|darah\s+tinggi|ginjal|liver|hati|obat\s+dokter|obat\s+rutin|minum\s+obat)\b/i.test(lower)) {
    return 'Kalau Kakak punya riwayat jantung, tensi tinggi, ginjal/liver, atau sedang minum obat dokter, lebih aman konsultasi dulu ke tenaga medis ya Kak. Kalau tetap ingin konsumsi, jangan menggantikan obat dokter dan beri jeda 1-2 jam dari obat.';
  }
  if (/\b(diabetes|gula\s+darah|kencing\s+manis)\b/i.test(lower)) {
    return 'Untuk diabetes atau gula darah, sebaiknya lebih hati-hati ya Kak. Sukumba mengandung bahan susu dan ada kandungan alami, jadi porsinya perlu diperhatikan dan lebih aman konsultasi dulu ke dokter, terutama kalau gula darah sedang tidak stabil atau rutin minum obat.';
  }
  if (/\b(alergi|efek\s+samping|bahaya|reaksi)\b/i.test(lower)) {
    return 'Secara umum Sukumba sudah BPOM dan aman dikonsumsi sesuai aturan ya Kak. Tapi kalau Kakak punya alergi susu/bahan tertentu, riwayat penyakit, atau muncul reaksi yang tidak nyaman setelah konsumsi, sebaiknya hentikan dulu dan konsultasi ke tenaga medis.';
  }
  return 'Secara umum Sukumba aman dikonsumsi sesuai aturan dan sudah BPOM ya Kak. Untuk anak di bawah 12 tahun, ibu hamil/menyusui, riwayat penyakit serius, atau sedang minum obat dokter, lebih aman konsultasi dulu ke tenaga medis.';
}

function localDosageReply() {
  return 'Aturan minum Sukumba ya Kak: 1. Pemulihan: 2 x 2 sendok makan per hari, sesudah makan. 2. Penjagaan: 1 x 2 sendok makan per hari. 3. Jika sedang minum obat dokter, beri jeda 1-2 jam ya Kak.';
}

function localConsumptionReply() {
  return 'Cara konsumsi Sukumba ya Kak: 1. Larutkan sekitar 2-3 sendok makan ke dalam 150-200 ml air hangat. 2. Aduk hingga rata. 3. Minum 1-2 kali sehari, pagi dan malam hari. 4. Hindari air yang terlalu panas agar kandungan nutrisinya tetap terjaga.';
}

function isConsumptionQuestion(text) {
  return /\b(cara\s+(minum|konsumsi|pakai|seduh)|penyajian|diseduh)\b/i.test(String(text || ""));
}
function localCourierReply() {
  return 'Untuk pengiriman biasanya memakai JNE REG ya Kak.';
}

function localShippingEstimateReply() {
  return 'Estimasi pengiriman biasanya sekitar 4-7 hari kerja setelah paket diproses ya Kak. Kalau pesanan Kakak sudah punya resi dan ingin cek posisi paket, boleh kirim nomor order atau nomor resinya.';
}

function isShippingCostQuestion(text) {
  return /\b(cek\s+ongkir|ongkir\s*(?:nya)?|ongkos\s+kirim|biaya\s+kirim|tarif\s+kirim)\b/i.test(String(text || '').toLowerCase());
}

function inferProvinceFromShippingText(text) {
  const lower = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const checks = [
    [/\b(dki\s+jakarta|jakarta)\b/i, 'DKI Jakarta'],
    [/\b(jawa\s+tengah|jateng)\b/i, 'Jawa Tengah'],
    [/\b(jawa\s+barat|jabar)\b/i, 'Jawa Barat'],
    [/\b(jawa\s+timur|jatim)\b/i, 'Jawa Timur'],
    [/\b(di\s+yogyakarta|yogyakarta|jogja)\b/i, 'DI Yogyakarta'],
    [/\b(banten)\b/i, 'Banten'],
    [/\b(bali)\b/i, 'Bali'],
  ];
  for (const [pattern, province] of checks) {
    if (pattern.test(lower)) return province;
  }
  return inferIndonesianProvince(String(text || '').split(/[,;\n]/).map(part => part.trim()).filter(Boolean).pop() || '');
}



function normalizeShippingLocationAliases(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[.,;:!?]+/g, " ")
    .replace(/\b(?:pwt|purwokerto)\s+(timur|barat|utara|selatan)\b/g, "purwokerto $1")
    .replace(/\bpwt\b/g, "purwokerto")
    .replace(/\bjateng\b/g, "jawa tengah")
    .replace(/\bjabar\b/g, "jawa barat")
    .replace(/\bjatim\b/g, "jawa timur")
    .replace(/\bdiy\b|\bjogja\b/g, "di yogyakarta")
    .replace(/\b(?:kecamatan|kec\.?|kabupaten|kab\.?|kota|provinsi|prov\.?)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseNaturalShippingLocation(raw, options = {}) {
  const normalized = normalizeShippingLocationAliases(raw);
  if (!normalized) return null;
  const province = inferProvinceFromShippingText(normalized);
  if (!province) return null;

  let compact = normalized
    .replace(/\b(dki\s+jakarta|jakarta|jawa\s+tengah|jawa\s+barat|jawa\s+timur|di\s+yogyakarta|yogyakarta|banten|bali)\b/ig, " ")
    .replace(/\b(?:cek\s+ongkir|ongkir(?:nya)?|ongkos\s+kirim|biaya\s+kirim|tarif\s+kirim|kalau|ke|tujuan|alamat|kirim\s+ke|berapa|nya)\b/ig, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!compact) return null;

  let district = "";
  let city = "";
  const purwokertoMatch = compact.match(/\bpurwokerto\s+(timur|barat|utara|selatan)\b\s*(.*)$/i);
  if (purwokertoMatch) {
    district = titleCaseFlexibleOrder(`Purwokerto ${purwokertoMatch[1]}`);
    city = titleCaseFlexibleOrder((purwokertoMatch[2] || "").trim());
  }

  const tokens = compact.split(/\s+/).filter(Boolean);
  if (!district && tokens.length >= 2) {
    city = titleCaseFlexibleOrder(tokens.slice(-1).join(" "));
    district = titleCaseFlexibleOrder(tokens.slice(0, -1).join(" "));
  }
  if (!district || !city) return null;
  if (!options.allowPlainLocation && !isShippingCostQuestion(raw)) return null;
  return { district, city, province };
}

function parseShippingLocationForQuote(text, options = {}) {
  let raw = String(text || '').trim();
  const naturalLocation = parseNaturalShippingLocation(raw, options);
  if (naturalLocation) return naturalLocation;
  if (!isShippingCostQuestion(raw)) return null;
  raw = raw
    .replace(/\b(?:berapa\s+)?(?:cek\s+ongkir|ongkir(?:nya)?|ongkos\s+kirim|biaya\s+kirim|tarif\s+kirim)(?:\s+berapa)?\b/ig, ' ')
    .replace(/\b(?:kalau|ke|tujuan|alamat|kirim\s+ke|berapa|nya)\b/ig, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return null;

  const explicit = extractFlexibleOrderLocation(raw, {});
  const province = explicit.province || inferProvinceFromShippingText(raw);
  let district = explicit.district || '';
  let city = explicit.city || '';

  if (!city) {
    const cityMatch = raw.match(/\b(?:kota\s+)?(jakarta\s+(?:timur|barat|utara|selatan|pusat))\b|\b(?:kab(?:upaten)?|kota)\s+([^,;]+?)(?=\s+\b(?:prov(?:insi)?|dki|jawa|banten|bali)\b|[,;]|$)/i);
    if (cityMatch) city = titleCaseFlexibleOrder(cityMatch[1] || cityMatch[2] || '');
  }

  let compact = raw;
  if (province) compact = compact.replace(new RegExp(province.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), ' ');
  compact = compact.replace(/\b(dki\s+jakarta|jawa\s+tengah|jateng|jawa\s+barat|jabar|jawa\s+timur|jatim|di\s+yogyakarta|yogyakarta|jogja|banten|bali)\b/ig, ' ');
  if (city) compact = compact.replace(new RegExp(city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'ig'), ' ');
  compact = compact
    .replace(/\b(?:berapa\s+)?(?:cek\s+ongkir|ongkir(?:nya)?|ongkos\s+kirim|biaya\s+kirim|tarif\s+kirim)(?:\s+berapa)?\b/ig, ' ')
    .replace(/\b(?:kalau|ke|tujuan|alamat|kirim\s+ke|berapa|nya)\b/ig, ' ')
    .replace(/[,;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!city && compact) {
    const tokens = compact.split(/\s+/).filter(Boolean);
    if (tokens.length >= 2) {
      city = titleCaseFlexibleOrder(tokens[tokens.length - 1]);
      compact = tokens.slice(0, -1).join(' ').trim();
    }
  }

  if (!district && compact) district = titleCaseFlexibleOrder(compact);
  if (!district && explicit.village) district = explicit.village;

  if (!province || !city || !district) return null;
  return { district, city, province };
}

function localShippingCostReply(text = '') {
  if (parseShippingLocationForQuote(text)) return '';
  return 'Boleh Kak, saya bantu cek ongkirnya ya. Boleh kirim kecamatan, kabupaten/kota, dan provinsi tujuan dulu?';
}

function compactShippingDestination(location = {}) {
  const parts = [];
  for (const key of ['district', 'city', 'province']) {
    const value = String(location[key] || '')
      .replace(/[?!.]+$/g, '')
      .replace(/\b(?:berapa|ongkir(?:nya)?|nya)\b/ig, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (value && !parts.some(part => part.toLowerCase() === value.toLowerCase())) parts.push(value);
  }
  return parts.join(', ');
}

function shippingQuoteReplyText(location, quote) {
  const shippingCost = quote?.shipping_cost_label || formatRupiahLabel(quote?.shipping_cost || 0);
  const destination = compactShippingDestination(location);
  return `Ongkir ke ${destination} sekitar ${shippingCost} ya Kak. Total pastinya nanti dicek ulang setelah alamat lengkap dan paket final ya.`;
}

function formatRupiahLabel(value) {
  const amount = parseInt(value || 0, 10);
  if (!amount) return 'Dihitung sesuai alamat tujuan';
  return 'Rp' + amount.toLocaleString('id-ID');
}

async function localShippingQuoteReply(text) {
  const location = parseShippingLocationForQuote(text, { allowPlainLocation: true });
  if (!location) return '';
  try {
    const quote = await calculateConfirmedOrderTotal({
      district: location.district,
      city: location.city,
      province: location.province,
      quantity: '1',
      payment: 'transfer',
    });
    if (quote && quote.success) return shippingQuoteReplyText(location, quote);
    return `Maaf Kak, ongkir ke ${[location.district, location.city, location.province].filter(Boolean).join(', ')} belum ketemu di sistem. Boleh cek lagi penulisan kecamatan/kota/provinsinya?`;
  } catch (e) {
    log('WARN', `Gagal hitung ongkir lokal: ${e.message}`);
    return 'Maaf Kak, cek ongkirnya belum berhasil sebentar ini. Boleh kirim ulang kecamatan, kab/kota, dan provinsi tujuan?';
  }
}

function extractOrderReference(text) {
  const raw = String(text || '').trim();
  const direct = raw.match(/#?\b(?:oid|order|ord)[-\s]*[a-z0-9-]{4,}\b/i);
  if (direct) return direct[0].trim();
  const compact = raw.match(/\b[A-Z]{2,}\d{4,}[A-Z0-9-]*\b/i);
  return compact ? compact[0].trim() : '';
}

function hasRecentComplaintContext(history = [], profile = {}) {
  if (profile && (profile.active_flow === 'complaint' || ['complaint_detail', 'complaint_evidence', 'complaint_order_ref'].includes(profile.pending_slot))) return true;
  const recent = (history || []).slice(-8).map(item => String(item && item.content || '')).join(' ');
  return /mohon maaf.+kendala|solusi klaim|foto produk|video unboxing|nomor order\/nama penerima|posisi paket|retur\/refund|teruskan ke admin/i.test(recent);
}

function localOperationalComplaintFollowupReply(text, history = [], profile = {}) {
  if (!hasRecentComplaintContext(history, profile)) return '';
  const lower = String(text || '').toLowerCase().trim();
  const orderRef = extractOrderReference(text);
  if (orderRef) {
    return "Terima kasih Kak, nomor ordernya sudah saya terima: " + orderRef + ". Untuk bantu cek kendalanya, boleh kirim foto produk/kemasan dan video unboxing kalau ada ya? CS Syifa teruskan ke admin supaya bisa dicek solusi klaimnya.";
  }
  if (/^(ok|oke|baik|siap|iya|ya|sip|noted|terima\s+kasih|makasih|thanks|thank\s+you)[.!\s]*$/i.test(lower)) {
    return "Siap Kak. Ditunggu foto produk/kemasan atau video unboxingnya ya supaya admin bisa cek kendalanya lebih lengkap.";
  }
  return '';
}

function isOperationalComplaint(text) {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return false;

  const explicitComplaint = /\b(komplain|complain|kecewa|marah|tidak\s+puas|ga\s+puas|gak\s+puas|nggak\s+puas|buruk|parah|kapok|mengecewakan)\b/i.test(lower);
  const deliveryIssue = /\b(paket|barang|pesanan|order|kiriman)\b.{0,60}\b(belum\s+sampai|tidak\s+sampai|ga\s+sampai|gak\s+sampai|nggak\s+sampai|lama\s+banget|terlambat|telat|nyasar|hilang|tertahan)\b/i.test(lower)
    || /\b(belum\s+sampai|tidak\s+sampai|ga\s+sampai|gak\s+sampai|nggak\s+sampai)\b.{0,60}\b(paket|barang|pesanan|order|kiriman)\b/i.test(lower);
  const itemIssue = /\b(rusak|pecah|bocor|sobek|penyok|cacat|salah\s+kirim|barang\s+salah|kurang|tidak\s+lengkap|ga\s+lengkap|gak\s+lengkap|expired|kadaluarsa|kedaluwarsa)\b/i.test(lower)
    && /\b(paket|barang|produk|pesanan|order|sukumba|box|kemasan)\b/i.test(lower);
  const refundIssue = /\b(refund|retur|return|uang\s+kembali|balikin\s+uang|ganti\s+barang|klaim|garansi)\b/i.test(lower);
  return explicitComplaint || deliveryIssue || itemIssue || refundIssue;
}

function localOperationalComplaintReply(text) {
  const lower = String(text || '').toLowerCase();
  if (/\b(rusak|pecah|bocor|sobek|penyok|cacat|salah\s+kirim|barang\s+salah|kurang|tidak\s+lengkap|ga\s+lengkap|gak\s+lengkap|expired|kadaluarsa|kedaluwarsa)\b/i.test(lower)) {
    return 'Mohon maaf ya Kak, CS Syifa bantu cek kendalanya. Boleh kirim nomor order/nama penerima, foto produk atau kemasan, dan video unboxing kalau ada? Saya teruskan ke admin agar bisa dicek untuk solusi klaimnya.';
  }
  if (/\b(belum\s+sampai|tidak\s+sampai|ga\s+sampai|gak\s+sampai|nggak\s+sampai|lama\s+banget|terlambat|telat|nyasar|hilang|tertahan|resi|tracking)\b/i.test(lower)) {
    return 'Mohon maaf ya Kak kalau pengirimannya belum nyaman. Boleh kirim nomor order/nama penerima dan nomor resi kalau sudah ada? CS Syifa teruskan ke admin untuk dicek posisi paketnya.';
  }
  if (/\b(refund|retur|return|uang\s+kembali|balikin\s+uang|ganti\s+barang|klaim|garansi)\b/i.test(lower)) {
    return 'Baik Kak, mohon maaf atas kendalanya. Untuk pengajuan retur/refund/klaim, boleh kirim nomor order, nama penerima, alasan kendala, dan foto atau video pendukungnya ya. CS Syifa teruskan ke admin untuk dicek sesuai prosedur.';
  }
  return 'Mohon maaf ya Kak atas kendalanya. Boleh ceritakan detail masalahnya dan kirim nomor order/nama penerima jika ada? CS Syifa teruskan ke admin supaya bisa dibantu cek dan follow up.';
}

function hasConsultationTopicSignal(text) {
  return hasPainConsultationSignal(text) || /\b(konsultasi|konsul|consult|consul|keluhan|stamina|capek|cape|lelah|lemes|kurang\s+tenaga|mudah\s+drop|drop|burung|ereksi|loyo|vitalitas|cepat\s+keluar|ejakulasi)\b/i.test(String(text || ""));
}

function localConsultationTopicReply(text, history = [], profile = {}) {
  const reply = localConsultationReply(text, history, profile);
  if (!reply) return '';
  return reply
    .replace(/^Baik Kak,\s*/i, '')
    .replace(/^Siap Kak,\s*/i, '')
    .trim();
}

async function localMultiTopicReply(text, history = [], profile = {}, isInOrderFlow = false, paymentInfo = '') {
  const lower = String(text || '').toLowerCase().trim();
  const topics = [];
  const add = (key, reply) => {
    const clean = String(reply || '').trim();
    if (clean && !topics.some(item => item.key === key)) topics.push({ key, reply: clean });
  };

  if (hasConsultationTopicSignal(lower)) add('consultation', localConsultationTopicReply(text, history, profile));
  if (isHealthSafetyQuestion(lower) && !isAgeEligibilityQuestion(lower) && !isSideEffectQuestion(lower)) add('health_safety', localHealthSafetyReply(text));
  if (isAgeEligibilityQuestion(lower)) add('age_eligibility', localAgeEligibilityReply(text));
  if (isSideEffectQuestion(lower)) add('side_effect', localSideEffectReply());
  if (/\b(manfaat(nya)?|khasiat(nya)?|buat\s+apa|fungsi(nya)?|kegunaan(nya)?)\b/i.test(lower)) add('benefit', localBenefitReply());
  if (/\b(komposisi(nya)?|kandungan(nya)?|bahan(nya)?|terbuat\s+dari)\b/i.test(lower)) add('composition', localCompositionReply());
  if (/\b(halal|haram|mui|sertifikat\s+halal|label\s+halal)\b/i.test(lower)) add('halal', localHalalReply());
  if (/\b(bpom|legal|izin|terdaftar)\b/i.test(lower)) add('bpom', localBpomReply());
  if (/\b(harga|harganya|berapa\s+harg|promo|paket|diskon|price)\b/i.test(lower)) add('price', await localPriceReply());
  if (/\b(aturan\s+minum|dosis|sehari\s+berapa|berapa\s+kali\s+(minum|konsumsi))\b/i.test(lower)) add('dosage', localDosageReply());
  if (/\b(cara\s+(minum|konsumsi|pakai|seduh)|penyajian|diseduh)\b/i.test(lower)) add('consumption', localConsumptionReply());
  if (isShippingCostQuestion(lower)) add('shipping_cost', localShippingCostReply(lower));
  if (isShippingCourierQuestion(lower)) add('courier', localCourierReply());
  if (isShippingEstimateQuestion(lower)) add('shipping_estimate', localShippingEstimateReply());
  const paymentReply = localPaymentQuestionReply(lower, isInOrderFlow, paymentInfo);
  if (paymentReply) add('payment', paymentReply);
  if (isTestimonialRequest(lower)) add('testimony', 'Boleh Kak, saya kirimkan testimoni customer SUKUMBA ya.');

  if (topics.length < 2) return '';
  const priority = { consultation: 0, health_safety: 1, age_eligibility: 2, side_effect: 3, benefit: 4, composition: 5, halal: 6, bpom: 7, dosage: 8, consumption: 9, price: 10, payment: 11, shipping_cost: 12, courier: 13, shipping_estimate: 14, testimony: 15 };
  return topics
    .sort((a, b) => (priority[a.key] ?? 99) - (priority[b.key] ?? 99))
    .map(item => item.reply)
    .join('\n.\n');
}

async function localMultiTopicReplyWithFaqs(text, history = [], profile = {}, faqs = []) {
  const lower = String(text || '').toLowerCase().trim();
  const topics = [];
  const media = [];
  const add = (key, reply, faq = null) => {
    const clean = String(reply || '').trim();
    if (!clean || topics.some(item => item.key === key)) return;
    topics.push({ key, reply: clean });
    if (faq && faq.image_url && !media.some(item => item.type === 'faq' && item.id === faq.id)) {
      media.push({ type: 'faq', id: faq.id, name: faq.question, url: faq.image_url, answer: faq.answer || '' });
    }
  };
  const faqReply = (query, fallback) => {
    const match = findBestFaqFirstMatch(query, faqs);
    return { reply: match ? formatFaqFirstReply(match) : fallback, faq: match || null };
  };
  const addFaqTopic = (key, query, fallback) => {
    const result = faqReply(query, fallback);
    add(key, result.reply, result.faq);
  };

  if (hasConsultationTopicSignal(lower)) add('consultation', localConsultationTopicReply(text, history, profile));
  if (isHealthSafetyQuestion(lower) && !isAgeEligibilityQuestion(lower) && !isSideEffectQuestion(lower)) add('health_safety', localHealthSafetyReply(text));
  if (isAgeEligibilityQuestion(lower)) add('age_eligibility', localAgeEligibilityReply(text));
  if (isSideEffectQuestion(lower)) add('side_effect', localSideEffectReply());
  if (/\b(manfaat(nya)?|khasiat(nya)?|buat\s+apa|fungsi(nya)?|kegunaan(nya)?)\b/i.test(lower)) addFaqTopic('benefit', 'Apa manfaat Sukumba untuk kesehatan sendi manfaat khasiat', localBenefitReply());
  if (/\b(komposisi(nya)?|kandungan(nya)?|bahan(nya)?|terbuat\s+dari)\b/i.test(lower)) addFaqTopic('composition', 'komposisinya apa aja komposisi kandungan bahan Sukumba', localCompositionReply());
  if (/\b(halal|haram|mui|sertifikat\s+halal|label\s+halal)\b/i.test(lower)) addFaqTopic('halal', 'halal sertifikat halal MUI Sukumba', localHalalReply());
  if (/\b(bpom|legal|izin|terdaftar)\b/i.test(lower)) addFaqTopic('bpom', 'BPOM legal izin terdaftar Sukumba', localBpomReply());
  if (/\b(harga|harganya|berapa\s+harg|promo|paket|diskon|price)\b/i.test(lower)) addFaqTopic('price', 'harga promo paket Sukumba', await localPriceReply());
  if (/\b(aturan\s+minum|dosis|sehari\s+berapa|berapa\s+kali\s+(minum|konsumsi))\b/i.test(lower)) addFaqTopic('dosage', 'Aturan Minum dosis konsumsi Sukumba', localDosageReply());
  if (/\b(cara\s+(minum|konsumsi|pakai|seduh)|penyajian|diseduh)\b/i.test(lower)) addFaqTopic('consumption', 'cara konsumsi cara minum seduh Sukumba', localConsumptionReply());
  if (isShippingCostQuestion(lower)) add('shipping_cost', localShippingCostReply(lower));
  if (isShippingCourierQuestion(lower)) add('courier', localCourierReply());
  if (isShippingEstimateQuestion(lower)) add('shipping_estimate', localShippingEstimateReply());

  if (topics.length < 2) return { reply: '', media: [] };
  const priority = { consultation: 0, health_safety: 1, age_eligibility: 2, side_effect: 3, benefit: 4, composition: 5, halal: 6, bpom: 7, dosage: 8, consumption: 9, price: 10, shipping_cost: 11, courier: 12, shipping_estimate: 13, testimony: 14 };
  const reply = topics
    .sort((a, b) => (priority[a.key] ?? 99) - (priority[b.key] ?? 99))
    .map(item => item.reply)
    .join('\n.\n');
  return { reply, media };
}

function isTestimonialRequest(text) {
  return /\b(testimoni|testimomi|testimonial|testi|review|ulasan|bukti|hasil)\b/i.test(String(text || ""));
}

function isProductPhotoRequest(text) {
  const lower = String(text || "").toLowerCase();
  const mediaWords = "(?:foto|photo|gambar|pict|pic|katalog|lihat|liat|tampak|bentuk|kemasan(?:nya)?|packaging)";
  const productWords = "(?:produk(?:nya)?|sukumba|box(?:nya)?|kemasan(?:nya)?|barang(?:nya)?)";
  return new RegExp("\\b" + mediaWords + "\\b.{0,50}\\b" + productWords + "\\b", "i").test(lower)
    || new RegExp("\\b" + productWords + "\\b.{0,50}\\b" + mediaWords + "\\b", "i").test(lower);
}

function productPhotoReply(text, history = [], profile = {}) {
  const recent = (history || []).slice(-8).map(item => String(item.content || "")).join(" ").toLowerCase();
  const profileText = String(Object.values(profile || {}).join(" ")).toLowerCase();
  const context = recent + " " + profileText;
  if (/\b(order|pesan|pemesanan|awaiting_order_form|order_form)\b/i.test(context)) {
    return "Boleh Kak, ini foto produk Sukumba ya. Kalau cocok, Kakak bisa lanjut pilih 1 box atau 2 box.";
  }
  if (/\b(komplain|complaint|kendala|rusak|pecah|bocor|salah\s+kirim|klaim|retur|refund|bukti\s+kendala|video\s+unboxing)\b/i.test(context)) {
    return "Boleh Kak, ini foto produk Sukumba ya. Kalau yang Kakak maksud foto untuk kendala pesanan, boleh kirim foto paket/produknya juga ya.";
  }
  if (/\b(manfaat|khasiat|sendi|pegal|linu|nyeri)\b/i.test(context)) {
    return "Boleh Kak, ini foto produk Sukumba sekaligus ringkasan manfaatnya ya.";
  }
  return "Boleh Kak, ini foto produk Sukumba ya.";
}

async function selectProductPhotoMedia() {
  try {
    const [pRes, fRes] = await Promise.all([
      axios.get(ADMIN_URL + "/api/public/products", axiosConfig),
      axios.get(ADMIN_URL + "/api/public/faqs", axiosConfig)
    ]);
    const products = Array.isArray(pRes.data) ? pRes.data : [];
    const faqs = Array.isArray(fRes.data) ? fRes.data : [];
    const product = products.filter(isSukumbaProduct).find(item => item.image_url);
    if (product) return { type: "product", id: product.id, name: product.name, url: product.image_url };
    const faq = faqs.find(item => item.image_url && /\b(manfaat|sukumba|sendi|produk|kemasan)\b/i.test(String((item.question || "") + " " + (item.answer || "") + " " + (item.image_url || ""))));
    if (faq) return { type: "faq", id: faq.id, name: faq.question, url: faq.image_url, answer: faq.answer || "" };
    
    // Fallback if no products/FAQs in DB have images
    return { type: "product", id: 0, name: "Susu Kuda Sukumba", url: "/static/uploads/manfaat-sukumba-sendi.jpeg" };
  } catch (e) {
    log("WARN", "Gagal ambil media foto produk: " + e.message);
  }
  return null;
}

function productPackagingReply() {
  const gram = String(process.env.SUKUMBA_BOX_CONTENT_GRAM || '200').trim();
  if (gram) {
    const gramText = /\b(gr|gram)\b/i.test(gram) ? gram : `${gram} gram`;
    return `Isi 1 box SUKUMBA ${gramText}, Kak. Aturan minumnya 2 x 2 sendok makan per hari sesudah makan untuk pemulihan.`;
  }
  return 'Untuk isi/berat per box SUKUMBA, data gramnya belum tercantum di sistem saya, Kak. Supaya tidak salah info, saya cekkan dulu ke admin ya.';
}

function isVideoUrl(url) {
  return /\.(mp4|mov|webm)(\?.*)?$/i.test(String(url || ''));
}

function mediaUrl(url) {
  const raw = String(url || '').trim();
  if (/^https?:\/\//i.test(raw)) return raw;
  return `${ADMIN_URL}${raw}`;
}

async function sendCatalogMedia(sock, from, item) {
  const url = mediaUrl(item.url);
  const caption = item.type === 'faq' ? undefined : (item.name || 'Testimoni SUKUMBA');
  if (isVideoUrl(item.url)) {
    await sendMessageWithDelay(sock, from, { video: { url }, caption });
  } else {
    await sendMessageWithDelay(sock, from, { image: { url }, caption });
  }
}

function isShortPurchaseRequest(text) {
  const lower = String(text || "").toLowerCase().trim().replace(/[.!?]+$/g, "");
  return ["beli", "pesan", "pesen", "order", "checkout", "co", "mau", "ambil"].includes(lower);
}

function isOrderStartTemplateRequest(text) {
  return isExplicitOrderRequest(text);
}

function lastAssistantHasProductContext(history = []) {
  const lastAI = [...history].reverse().find(h => h.role === 'assistant');
  return !!(lastAI && /sukumba|susu\s+kuda|info\s+manfaat|cara\s+minum|vitalitas|stamina|produk/i.test(lastAI.content || ''));
}

function hasPostOrderContext(history = [], profile = {}) {
  if (profile && profile.active_flow === 'post_order') return true;
  const lastAI = [...history].reverse().find(h => h.role === 'assistant');
  return !!(lastAI && /pesanan\s+berhasil\s+diterima|terima\s+kasih\s+telah\s+memesan|order\s+id\s*:\s*#?\d+/i.test(lastAI.content || ''));
}

function hasLocalTemplateSignal(text, history = [], profile = {}) {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return false;
  if (hasPostOrderContext(history, profile) && /^(ok|oke|baik|siap|iya|ya|sip|noted)[.!?]*$/i.test(lower)) return true;
  if (localOperationalComplaintFollowupReply(lower, history, profile)) return true;
  if (isOperationalComplaint(lower)) return true;
  if (localPaymentQuestionReply(lower)) return true;
  if (isShortProductRequest(lower) || isProductPackagingQuestion(lower) || isShippingEstimateQuestion(lower) || isTestimonialRequest(lower)) return true;
  if (isShortPurchaseRequest(lower) && (lastAssistantHasProductContext(history) || (profile && profile.active_flow === 'product') || hasPostOrderContext(history, profile))) return true;
  if (/^(assalamu?alaikum|assalamualaikum|salam|halo|hai|hallo|helo|hello|pagi|siang|sore|malam|selamat\s+(pagi|siang|sore|malam)|semangat\s+pagi)(\s+(kak|min|admin|cs))?[.!?]*$|^(p|min|kak|sis|gan)[.!?]*$/i.test(lower)) return true;
  if (/\b(nama\s+kamu\s+siapa|kamu\s+siapa|ini\s+siapa|dengan\s+siapa|admin\s+siapa|cs\s+siapa|bot\s+apa)\b/i.test(lower)) return true;
  if (/\b(jualan|produk|jual\s+apa|menjual|harga|harganya|khasiat|manfaat|kandungan|cara\s+minum|aturan\s+minum|dosis|promo|ongkir|cod|sukumba|info\s+produk|isi|netto|berat|gram|gr|sachet|bungkus|box|testimoni|testimonial|review|ulasan|bukti|hasil|pengiriman|kirim|sampai|estimasi)\b/i.test(lower)) return true;
  if (/\bcara\s+(beli|pesan|pesen|order|pemesanan)(?:nya)?\b|\b(beli|pesan|pesen|order|pemesanan)(?:nya)?\s+(gimana|bagaimana|gmn|gmna|caranya)\b/i.test(lower)) return true;
  if (/\b(konsultasi|konsul|consult|consul|keluhan|stamina|capek|cape|lelah|lemes|kurang\s+tenaga|mudah\s+drop|drop|pegal|linu|ngilu|nyeri|sakit|kaku|kram|sendi|otot|lutut|pinggang|punggung|bahu|kaki|betis|paha|telapak|kesemutan|kebas|burung|ereksi|loyo|vitalitas|cepat keluar|ejakulasi)\b/i.test(lower)) return true;
  if (isExplicitOrderRequest(lower)) return true;
  return false;
}

async function localTemplateReply(text, history = [], profile = {}, isInOrderFlow = false) {
  const lower = String(text || '').toLowerCase().trim();
  if (isTestimonialRequest(lower)) {
    return 'Boleh Kak, saya kirimkan testimoni customer SUKUMBA ya.';
  }
  return '';
}

function isOrderSessionSideQuestion(text) {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return false;
  const asksProduct = /\b(manfaat(nya)?|khasiat(nya)?|fungsi(nya)?|kegunaan(nya)?|buat\s+apa|efek\s+samping|aman|bpom|legal|halal|komposisi|kandungan|bahan|cara\s+(minum|konsumsi|pakai|seduh)|aturan\s+minum|dosis|harga|harganya|promo|paket|testimoni|testimonial|review|ulasan|bukti|hasil)\b/i.test(lower);
  const asksShipping = isShippingCostQuestion(lower) || isShippingCourierQuestion(lower) || isShippingEstimateQuestion(lower);
  const asksPayment = Boolean(localPaymentQuestionReply(lower));
  const hasQuestionStyle = /[?]|\b(apa|apakah|berapa|gimana|bagaimana|boleh|bisa|aman|ada|pakai|pake|cek|tanya)\b/i.test(lower);
  const looksLikeFormData = /\b(?:\+?62|0)\d[\d\s().-]{7,}\d\b|\b(jl|jln|jalan|rt|rw|kel|kelurahan|desa|kec|kecamatan|kab|kabupaten|kota|prov|provinsi)\b/i.test(lower);
  return !looksLikeFormData && (asksPayment || (hasQuestionStyle && (asksProduct || asksShipping)));
}

function localOrderShortcutForm(prefill = {}) {
  const paket = prefill.packageLabel || prefill.package || prefill.product || '';
  const payment = prefill.payment || '';
  return `Nama:
No. HP:
Alamat lengkap:
Patokan:
Kecamatan:
Kab/Kota:
Provinsi:

Paket: ${paket || '1 box/2 box'}
Pembayaran: ${payment || 'COD/TRF'}`;
}

function localOrderFormReply(intro = '', prefill = {}) {
  let opening = intro || 'Boleh lengkapi data berikut ya Kak.';
  if (prefill && (prefill.package || prefill.payment)) {
    const packageText = prefill.package ? ` SUKUMBA ${prefill.package}` : '';
    const paymentText = prefill.payment === 'TRF' ? ' transfer' : (prefill.payment ? ` ${prefill.payment}` : '');
    opening = `Siap Kak, CS Syifa bantu pemesanan${packageText}${paymentText} ya. Boleh lengkapi data berikut:`;
  }
  return `${opening}\n\n${localOrderShortcutForm(prefill)}`;
}



async function localPackageOrderPrefill(text) {
  const lower = String(text || '').toLowerCase().trim();
  const hasPackage = /\b(1|satu|2|dua)\s*(box|bok|paket)?\b/i.test(lower);
  const hasPayment = /\b(cod|bayar\s+di\s+tempat|tf|trf|transfer)\b/i.test(lower);
  if (!hasPackage && !hasPayment) return {};

  const payment = /\b(cod|bayar\s+di\s+tempat)\b/i.test(lower) ? 'COD' : (/\b(tf|trf|transfer)\b/i.test(lower) ? 'TRF' : '');
  if (!hasPackage) return payment ? { payment } : {};

  const isTwoBox = /\b(2|dua)\s*(box|bok|paket)?\b/i.test(lower);
  const quantity = isTwoBox ? '2' : '1';
  const item = await getDashboardPackagePrice(quantity);
  const price = item.price;
  const productName = item.name || `SUKUMBA ${quantity} box`;
  const prefill = {
    quantity,
    product: `${productName} - ${price}`,
    package: `${quantity} box`,
    packageLabel: `${productName} - ${price}`,
    total: price,
    order_subtotal: price,
  };
  if (payment) prefill.payment = payment;
  return prefill;
}

function localPackageOrderReply(text) {
  const lower = String(text || '').toLowerCase().trim();
  if (!/\b(mau|ingin|pengen|pesan|pesen|order|beli|ambil|checkout|co)\b/i.test(lower)) return '';
  if (!/\b(?:1|2|satu|dua)\s*(?:box|bok|paket)?\b/i.test(lower) && !/\b(cod|tf|trf|transfer)\b/i.test(lower)) return '';
  const prefill = {};
  const isTwoBox = /\b(2|dua)\s*(?:box|bok|paket)?\b/i.test(lower);
  const isOneBox = /\b(1|satu)\s*(?:box|bok|paket)?\b/i.test(lower);
  if (isTwoBox || isOneBox) prefill.package = `${isTwoBox ? '2' : '1'} box`;
  if (/\b(cod|bayar\s+di\s+tempat)\b/i.test(lower)) prefill.payment = 'COD';
  else if (/\b(tf|trf|transfer)\b/i.test(lower)) prefill.payment = 'TRF';
  return localOrderFormReply('', prefill);
}


function localTransferInfoReply(paymentInfo) {
  const info = paymentInfo || 'Informasi rekening belum dikonfigurasi. CS Syifa akan bantu konfirmasi rekening pembayaran yang aktif ya Kak.';
  return `Bisa transfer ke rekening berikut ya Kak:\n\n${info}\n\nKalau sudah transfer, boleh kirim bukti transaksinya di sini ya Kak.`;
}

function localTransferFollowupReply() {
  return 'Siap Kak, terima kasih. Setelah transfer, boleh kirim bukti transaksinya di sini ya. Nanti CS Syifa bantu teruskan untuk diproses.';
}

function localPaymentQuestionReply(text, isInOrderFlow = false, paymentInfo = '') {
  const lower = String(text || '').toLowerCase().trim();
  const hasPayment = /\b(cod|bayar|bayaran|bayar\s+di\s+tempat|tf|trf|transfer|rekening|rek|norek|no\s*rek|nomor\s*rekening|pembayaran)\b/i.test(lower);
  const wantsCod = /\b(cod|bayar\s+di\s+tempat)\b/i.test(lower);
  const wantsTransfer = /\b(tf|trf|transfer|rekening|rek|norek|no\s*rek|nomor\s*rekening)\b/i.test(lower);
  const asksAccount = /[?]/.test(lower) || /\b(kemana|ke\s*mana|mana|tujuan|nomor|norek|rekening|rek|no\s*rek|nomor\s*rekening)\b/i.test(lower);
  const transferFollowup = wantsTransfer && /\b(habis\s+ini|setelah\s+ini|sudah|udah)\b/i.test(lower);
  const asksPayment = hasPayment && (asksAccount || /\b(bisa|ngga|nggak|ga|gak|boleh|ada|tersedia|pakai|pake|support|gimana|bagaimana|cek|tanya|mau|untuk|bayar|pembayaran)\b/i.test(lower));
  if (transferFollowup && !asksAccount) return localTransferFollowupReply();
  if (!asksPayment) return '';

  const followUpCod = isInOrderFlow
    ? 'Silakan lanjut isi form ordernya ya Kak. Di bagian pembayaran tulis COD.'
    : 'Kalau mau lanjut, Kakak boleh pilih paket 1 box atau 2 box, lalu kirim alamat lengkap dulu ya.';

  const followUpGeneral = isInOrderFlow
    ? 'Silakan lanjut lengkapi form ordernya ya Kak.'
    : 'Kalau Kakak mau order, CS Syifa bantu arahkan pilih paket dan cek totalnya.';

  if (wantsCod && wantsTransfer) {
    return 'Bisa Kak, pembayaran tersedia COD dan transfer. Untuk COD, bayarnya ke kurir saat paket sampai; total akhirnya CS Syifa bantu hitungkan setelah alamat lengkap karena ongkir dan biaya COD menyesuaikan wilayah.\n\n' + localTransferInfoReply(paymentInfo);
  }
  if (wantsCod) {
    return `Bisa COD ya Kak. Nanti bayarnya ke kurir saat paket sampai. Total akhirnya CS Syifa bantu hitungkan setelah alamat lengkap, karena ongkir dan biaya COD menyesuaikan wilayah.\n\n${followUpCod}`;
  }
  if (wantsTransfer) {
    return localTransferInfoReply(paymentInfo);
  }
  return `Bisa Kak, pembayaran tersedia COD dan transfer. ${followUpGeneral}`;
}

function promoGreetingOpening(text) {
  return 'Hallo Kak, salam kenal ini dengan CS Syifa.';
}


function localGreetingReply(text) {
  const lower = String(text || '').toLowerCase();
  if (/assalamu?alaikum|assalamualaikum/i.test(lower)) {
    return 'Waalaikumsalam Kak, salam kenal ini dengan CS Syifa. Ada yang bisa saya bantu?';
  }
  return 'Halo Kak, salam kenal ini dengan CS Syifa. Ada yang bisa saya bantu?';
}

function lastAssistantText(history = []) {
  const last = [...(history || [])].reverse().find(h => h && h.role === 'assistant');
  return String((last && last.content) || '').toLowerCase();
}

function localCustomerObjectionReply(text) {
  const lower = String(text || '').toLowerCase().trim().replace(/[.!?]+$/g, '');
  if (/\b(mahal|kemahalan|mahal\s+ya|kok\s+mahal|harga\s+tinggi|nggak\s+murah|ngga\s+murah|ga\s+murah|gak\s+murah)\b/i.test(lower)) {
    return 'Syifa paham Kak, kalau dilihat sekali bayar memang terasa lumayan. Kalau Kakak mau coba dulu, bisa mulai 1 box dulu. Kalau mau lebih hemat untuk rutin, 2 box biasanya lebih worth it. Syifa bantu hitungkan paket yang paling pas ya Kak?';
  }
  if (/\b(takut|khawatir|was[-\s]?was|ragu)\b.*\b(tipu|penipuan|scam|bohong|amanah)\b|\b(tipu|penipuan|scam)\b/i.test(lower)) {
    return 'Syifa paham banget Kak, wajar kok kalau belanja online pengin hati-hati dulu. Biar lebih tenang, Kakak bisa pilih COD, jadi bayarnya ke kurir saat paket sampai. Sukumba juga sudah BPOM, jadi Syifa bantu prosesnya pelan-pelan ya Kak.';
  }
  const budgetDelay = /\b(belum|blm|nggak|ngga|ga|gak)\s+(ada\s+)?(uang|budget|dana|duit|biaya)|\b(uang|budget|dana|duit|biaya)(nya)?\s+(belum|blm)\s+(ada|siap)|\b(nunggu|menunggu|tunggu|nungguin|pas|abis|habis|setelah)\s+(gajian|gaji)|\b(gajian|gaji|budget)\s+(dulu|belum|nanti)|\b(bulan\s+depan|tanggal\s+muda|belum\s+pegang\s+uang|belum\s+ada\s+rezeki)\b/i.test(lower);
  if (budgetDelay) {
    return 'Ngga apa-apa Kak, santai aja ya, jangan dipaksakan. Kalau nanti sudah gajian atau sudah siap, tinggal kabari Syifa aja. Nanti Syifa bantu arahin lagi dari paket yang paling pas buat Kakak.';
  }
  if (/\b(takut|khawatir|ragu)\b.*\b(cocok|nggak\s+cocok|ngga\s+cocok|ga\s+cocok|gak\s+cocok|efek|reaksi|alergi)\b|\b(cocok\s+nggak|cocok\s+ga|cocok\s+ngga|efek\s+samping)\b/i.test(lower)) {
    return 'Wajar Kak kalau mau hati-hati dulu. Tiap tubuh bisa beda responsnya, jadi kalau mau coba Syifa sarankan mulai 1 box dulu dan minum sesuai aturan, 2x sehari sesudah makan. Kalau Kakak punya alergi susu, riwayat penyakit tertentu, atau sedang minum obat dokter, lebih aman konsultasi dulu ke tenaga medis ya.';
  }
  if (/\b(aman\s+nggak|aman\s+ngga|aman\s+ga|aman\s+gak|aman\s+tidak|beneran\s+aman)\b/i.test(lower)) {
    if (/\b(diabetes|gula\s+darah|kencing\s+manis|jantung|tensi|darah\s+tinggi|hipertensi|hamil|menyusui|obat\s+dokter|obat\s+rutin|alergi)\b/i.test(lower)) return '';
    return 'Secara umum Sukumba aman dikonsumsi sesuai aturan dan sudah BPOM ya Kak. Tapi kalau Kakak punya alergi susu, riwayat penyakit tertentu, hamil/menyusui, atau sedang minum obat dokter, lebih aman konsultasi dulu ke tenaga medis.';
  }
  return '';
}

function localShortContextualAckReply(text, history = [], profile = {}) {
  const lower = String(text || '').toLowerCase().trim().replace(/[.!?]+$/g, '');
  const yesWords = new Set(['ya', 'iya', 'betul', 'benar', 'bener']);
  const ackWords = new Set(['ok', 'oke', 'baik', 'siap', 'sip', 'noted']);
  if (!yesWords.has(lower) && !ackWords.has(lower)) return '';

  const pendingSlot = String((profile && profile.pending_slot) || '').toLowerCase();
  const lastQuestionId = String((profile && profile.last_question_id) || '').toLowerCase();
  const activeFlow = String((profile && profile.active_flow) || '').toLowerCase();
  const lastAi = lastAssistantText(history);

  if (pendingSlot === 'package_choice' || lastQuestionId === 'ask_package_choice') {
    return 'Siap Kak. Untuk lanjut, Kakak mau pilih paket 1 box atau 2 box dulu ya?';
  }
  if (pendingSlot === 'payment_method' || pendingSlot === 'order_payment' || lastQuestionId === 'ask_payment_method') {
    return 'Siap Kak. Untuk pembayarannya Kakak mau pilih COD atau transfer ya?';
  }
  if (activeFlow === 'product' || lastQuestionId === 'ask_product_info') {
    return 'Siap Kak. Kalau Kakak mau lanjut, Syifa bisa bantu pilihkan paket yang pas atau bantu pemesanannya ya.';
  }
  if (activeFlow === 'consultation' || /^ask_(complaint|age_duration|pain_detail|digestive_detail|stamina_timing|risk_factors|lifestyle|bp)$/.test(lastQuestionId)) {
    if (yesWords.has(lower) && /ada\s+(bengkak|kesemutan|kebas|nyeri\s+tajam|gangguan|mengganggu|sesak|muntah\s+darah|bab\s+hitam|nyeri\s+dada)/i.test(lastAi)) {
      return 'Baik Kak, berarti ada salah satu tanda yang tadi Syifa tanyakan ya. Yang paling terasa yang mana dulu Kak: bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu aktivitas?';
    }
    if (yesWords.has(lower) && lastQuestionId === 'ask_risk_factors') {
      return 'Baik Kak, berarti ada riwayat yang perlu diperhatikan ya. Yang ada riwayat apa Kak: diabetes, tensi tinggi, jantung, atau sedang minum obat rutin?';
    }
    if (yesWords.has(lower)) {
      return 'Baik Kak, Syifa catat ya. Biar arahnya lebih pas, bagian mana yang paling terasa dan sudah berapa lama keluhannya?';
    }
    return 'Siap Kak. Boleh dijawab pelan-pelan ya, supaya Syifa bisa arahkan lebih pas sesuai keluhannya.';
  }
  return '';
}

async function localSafeFallbackReply(text, history = [], profile = {}, isInOrderFlow = false, paymentInfo = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (isDirectConsultationStartRequest(lower)) {
    return directConsultationStartReply();
  }
  if (/\b(nanti|ntar|besok|lain\s+waktu|tunda|pending|pikir(?:in)?\s+dulu|dipikir(?:in)?\s+dulu|tanya\s+(?:istri|suami|keluarga|orang\s+rumah)\s+dulu|kabari|kabarin)\b/i.test(lower)) {
    if (/\b(istri|suami|keluarga|orang\s+rumah)\b/i.test(lower)) {
      return 'Ngga apa-apa banget Kak, silakan didiskusikan dulu ya 🙏 Kalau nanti Kakak sudah cocok, tinggal kabari Syifa aja biar dibantu pilih paket dan cek promonya';
    }
    return 'Siap Kak, ngga apa-apa. Kalau nanti mau lanjut atau masih ada yang mau ditanyakan, tinggal kabari Syifa ya 🙏';
  }
  const complaintFollowupReply = localOperationalComplaintFollowupReply(text, history, profile);
  if (complaintFollowupReply) return complaintFollowupReply;
  const customerObjectionReply = localCustomerObjectionReply(text);
  if (customerObjectionReply) return customerObjectionReply;
  if (hasPostOrderContext(history, profile) && /^(ok|oke|baik|siap|iya|ya|sip|noted)[.!?]*$/i.test(lower)) {
    return 'Baik Kak, terima kasih. CS Syifa teruskan pesanan Kakak ke tim kami ya.';
  }
  const shortContextualAckReply = localShortContextualAckReply(text, history, profile);
  if (shortContextualAckReply) return shortContextualAckReply;
  if (isOperationalComplaint(lower)) {
    return localOperationalComplaintReply(lower);
  }
  const multiTopicReply = await localMultiTopicReply(text, history, profile, isInOrderFlow, paymentInfo);
  if (multiTopicReply) return multiTopicReply;
  if (isAgeEligibilityQuestion(lower)) {
    return localAgeEligibilityReply(text);
  }
  if (isHealthSafetyQuestion(lower) && !isSideEffectQuestion(lower)) {
    return localHealthSafetyReply(text);
  }
  const packageOrderReply = localPackageOrderReply(lower);
  if (packageOrderReply) return packageOrderReply;
  const paymentQuestionReply = localPaymentQuestionReply(lower, isInOrderFlow, paymentInfo);
  if (paymentQuestionReply) return paymentQuestionReply;
  if (isPackageRecommendationRequest(lower)) {
    return localPackageRecommendationReply(text, history, profile);
  }
  const consultationReply = localConsultationReply(text, history, profile);
  if (consultationReply) return consultationReply;
  if (isShortProductRequest(lower)) {
    if (/\b(khasiat|manfaat|kegunaan|fungsi|faedah|buat\s+apa)\b/i.test(lower)) return localBenefitReply();
    return 'Sukumba adalah susu kuda Sumbawa/herbal, Kak. Manfaatnya dapat menjadi ikhtiar untuk membantu meredakan peradangan sendi, menguatkan tulang dan sendi, melenturkan otot dan sendi, membantu mengurangi rasa nyeri, serta meredakan pegal linu. Diminum 2x sehari sesudah makan. Kakak mau info cara minum atau harga promonya?';
  }
  if (isProductPackagingQuestion(lower)) {
    return productPackagingReply();
  }
  if (isShippingEstimateQuestion(lower)) {
    return localShippingEstimateReply();
  }
  if (isShortPurchaseRequest(lower) && (lastAssistantHasProductContext(history) || (profile && profile.active_flow === 'product') || hasPostOrderContext(history, profile))) {
    return localOrderFormReply();
  }
  if (isPackageRecommendationRequest(lower)) {
    return localPackageRecommendationReply(text, history, profile);
  }
  if (/^(assalamu?alaikum|assalamualaikum|salam|halo|hai|hallo|helo|hello|pagi|siang|sore|malam|selamat\s+(pagi|siang|sore|malam)|semangat\s+pagi)(\s+(kak|min|admin|cs))?[.!?]*$|^(p|min|kak|sis|gan)[.!?]*$/i.test(lower)) {
    return localGreetingReply(text);
  }
  if (/\b(nama\s+kamu\s+siapa|kamu\s+siapa|ini\s+siapa|dengan\s+siapa|admin\s+siapa|cs\s+siapa|bot\s+apa)\b/i.test(lower)) {
    if (/\b(konsultasi|konsul|consult|consul)\b/i.test(lower)) {
      return 'Saya CS Sukumba, Kak. Boleh, ceritain pelan-pelan dulu keluhan atau tujuan konsultasinya apa?';
    }
    return 'Saya CS Sukumba, Kak. Saya bantu info produk dan konsultasi seputar stamina/kesehatan pria dengan bahasa yang tetap nyaman.';
  }
  if (/\b(jualan|produk|jual\s+apa|menjual|harga|harganya|khasiat|manfaat|kandungan|cara\s+minum|aturan\s+minum|dosis|promo|ongkir|cod|sukumba|info\s+produk|isi|netto|berat|gram|gr|sachet|bungkus|box|testimoni|testimonial|review|ulasan|bukti|hasil|pengiriman|kirim|sampai|estimasi|kurir|ekspedisi)\b/i.test(lower)) {
    if (isShippingCostQuestion(lower)) {
      return localShippingCostReply(lower);
    }
    if (isShippingCourierQuestion(lower) && !isShippingEstimateQuestion(lower)) {
      return localCourierReply();
    }
    if (isShippingEstimateQuestion(lower)) {
      return localShippingEstimateReply();
    }
    if (/\b(harga|harganya|berapa\s+harg|promo|paket)\b/i.test(lower)) {
      if (/\b(1|satu)\s*(box|bok|paket)?\b/i.test(lower)) { const item = await getDashboardPackagePrice('1'); return `Harga ${item.name || '1 box SUKUMBA'} ${item.price} ya Kak. Kalau Kakak mau lebih hemat, boleh cek juga paket lain yang tersedia.`; }
      if (/\b(2|dua)\s*(box|bok|paket)?\b/i.test(lower)) { const item = await getDashboardPackagePrice('2'); return `Harga ${item.name || '2 box SUKUMBA'} ${item.price} ya Kak. Kalau mau, CS Syifa bisa bantu cek ongkir sesuai alamat Kakak.`; }
      return await localPriceReply();
    }
    if (isProductPackagingQuestion(lower)) {
      return productPackagingReply();
    }
    if (isShippingEstimateQuestion(lower)) {
      return localShippingEstimateReply();
    }
    if (/\b(cara\s+minum|aturan\s+minum|dosis|minum|konsumsi)\b/i.test(lower)) {
      return 'Sukumba diminum 2x sehari sesudah makan, Kak. Bentuknya susu kuda Sumbawa/herbal, sebagai support stamina dan kondisi tubuh.';
    }
    if (/\b(khasiat|manfaat|kegunaan|fungsi|faedah|buat\s+apa)\b/i.test(lower)) {
      return localBenefitReply();
    }
    if (isShippingCostQuestion(lower)) {
      return localShippingCostReply(lower);
    }
    if (/\b(harga|harganya|berapa\s+harg|promo|paket)\b/i.test(lower)) {
      return await localPriceReply();
    }
    return 'Sukumba adalah susu kuda Sumbawa/herbal, Kak. Manfaatnya dapat menjadi ikhtiar untuk membantu meredakan peradangan sendi, menguatkan tulang dan sendi, melenturkan otot dan sendi, membantu mengurangi rasa nyeri, serta meredakan pegal linu. Diminum 2x sehari sesudah makan. Kakak mau info cara minum atau harga promonya?';
  }
  if (/\bcara\s+(beli|pesan|pesen|order|pemesanan)(?:nya)?\b|\b(beli|pesan|pesen|order|pemesanan)(?:nya)?\s+(gimana|bagaimana|gmn|gmna|caranya)\b/i.test(lower)) {
    return await orderHowToReply();
  }
  if (/\b(konsultasi|konsul|consult|consul|keluhan|stamina|burung|ereksi|loyo|vitalitas|cepat keluar|ejakulasi)\b/i.test(lower)) {
    return localConsultationReply(text, history, profile) || 'Boleh Kak, saya bantu konsultasi. Keluhan yang paling terasa apa ya: stamina mudah drop, pegal/linu, atau vitalitas pria?';
  }
  if (isExplicitOrderRequest(lower)) {
    return await orderHowToReply();
  }
  return 'Maaf Kak, koneksi sistem sedang kurang stabil. Tapi saya tetap bantu: mau info produk Sukumba atau konsultasi dulu?';
}

function isOfferAcceptance(text, history) {
  const lower = text.toLowerCase().trim().replace(/[.!?]+$/g, '');
  const accepted = ['ok coba', 'oke coba', 'iya coba', 'ya coba', 'boleh coba', 'saya coba', 'coba kak', 'coba dulu', 'boleh', 'ok', 'oke', 'ya', 'iya'].includes(lower)
    || /\b(coba|boleh|ok|oke|iya|ya)\b.*\b(sukumba|produk|paket)\b/i.test(lower);
  if (!accepted) return false;
  const lastAI = [...history].reverse().find(h => h.role === 'assistant');
  return !!(lastAI && /ingin mencoba|mau mencoba|coba sukumba|mencoba sukumba|mulai dari|paket|program|order|pesan|produk kami/i.test(lastAI.content || ''));
}

function hasMaleHealthConsultationContext(history, profile) {
  if (profile && profile.active_flow === 'consultation') return true;
  if (profile && profile.conversation_mode === 'consultation' && /^ask_(complaint|age_duration|risk_factors|lifestyle|bp)$/.test(profile.last_question_id || '')) return true;
  if (profile && (profile.complaint || profile.complaint_detail || profile.duration)) return true;
  if (profile && /vitalitas|ereksi|stamina pria|stamina hubungan|keluhan|diabetes|tensi|jantung|rokok|stres|konsultasi/i.test(profile.summary || '')) return true;
  return history.slice(-8).some(h =>
    h.role === 'assistant' &&
    /vitalitas|ereksi|stamina hubungan|keluhan|usia kak|diabetes|tensi|jantung|pola tidur|rokok|stres|konsultasi/i.test(h.content || '')
  );
}

function shouldStartOrderFlow(text, history, profile) {
  const lastAI = [...history].reverse().find(h => h.role === 'assistant');
  const aiAskedOrderData = lastAI && /nama lengkap|nama penerima|nomor hp|alamat lengkap|data order|data pesanan/i.test(lastAI.content || '');
  if (isOfferAcceptance(text, history)) return true;
  if (aiAskedOrderData && isExplicitOrderRequest(text)) return true;
  if (hasMaleHealthConsultationContext(history, profile)) return isExplicitOrderRequest(text);
  return isExplicitOrderRequest(text);
}

function detectByKeyword(text, history) {
  const lower = text.toLowerCase().trim();
  if (CANCEL_KEYWORDS.some(kw => lower.includes(kw))) return 'cancel';
  if (ORDER_STATUS_KEYWORDS.some(kw => lower.includes(kw))) return 'order_status';
  if (isExplicitOrderRequest(text)) return 'order';
  if (isOfferAcceptance(text, history)) return 'order';
  if (ORDER_KEYWORDS.some(kw => lower.includes(kw)) && !hasMaleHealthContext(lower)) return 'order';
  const shortAffirm = ['boleh', 'boleh deh', 'gas beli', 'gas pesen', 'gas order', 'yuk beli', 'yuk pesen', 'yuk order', 'mau beli', 'mau pesen', 'mau order', 'mo beli', 'mo pesen', 'mo order', 'pesen dong', 'beli dong', 'order dong', 'pesan dong', 'setuju beli', 'setuju pesan', 'deal beli', 'deal', 'lanjut pesan', 'lanjut order', 'iya beli', 'iya pesen', 'iya order', 'oke beli', 'oke pesen', 'oke order', 'ok beli', 'ok pesen', 'ok order'];
  const isAffirm = shortAffirm.some(kw => lower === kw || lower === kw + '!' || lower === kw + '.');
  if (isAffirm && history.length > 0) {
    const lastAI = [...history].reverse().find(h => h.role === 'assistant');
    if (lastAI && /mau pesan|mau beli|mau order|ketik.*pesan|ingin memesan|tertarik.*beli|pesan.*sekarang/i.test(lastAI.content)) return 'order';
  }
  return null;
}

async function detectByAI(text, history) {
  try {
    const res = await axios.post(`${AI_URL}/detect-intent`, { message: text, history }, { ...axiosConfig, timeout: 8000 });
    return res.data.intent || 'general';
  } catch (e) { return 'general'; }
}

async function detectIntent(text, history) {
  const kw = detectByKeyword(text, history);
  if (kw) { log('INFO', `Keyword intent: ${kw}`); return kw; }
  const ai = await detectByAI(text, history);
  log('INFO', `AI intent: ${ai}`);
  return ai;
}

async function markIncomingMessageRead(sockRef, msg, senderNumber) {
  if (!sockRef || !msg?.key) return false;
  try {
    await sockRef.readMessages([msg.key]);
    log('INFO', `WA read dulu sebelum analisis konteks ${senderNumber} messageId=${msg.key.id || '-'}`);
    return true;
  } catch (e) {
    log('WARN', `Gagal mark read sebelum analisis konteks ${senderNumber}: ${e.message}`);
    return false;
  }
}

function previewForContext(value, maxLength = 220) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function isFaqFirstProductQuestion(text) {
  return false;
  const lower = String(text || '').toLowerCase();
  const asksPackageInfo = /\b(paket(?:nya)?\s*(apa|berapa|mana|gimana|bagaimana)|paket\s+promo|paket\s+hemat|apa\s+saja\s+paket|daftar\s+paket)\b/i.test(lower);
  const asksPriceOrPromo = /\b(harga|harganya|berapa\s+harg|promo|diskon)\b/i.test(lower);
  if (isExplicitOrderRequest(lower) && !asksPriceOrPromo && !asksPackageInfo) return false;
  return /\b(manfaat(nya)?|khasiat(nya)?|kasiat(nya)?|fungsi(nya)?|kegunaan(nya)?|buat\s+apa|kesehatan\s+sendi|sendi|efek\s+samping(nya)?|ada\s+efek|bahaya|aman|bpom|legal|izin|terdaftar|halal|haram|mui|komposisi(nya)?|kandungan(nya)?|bahan(nya)?|cara\s+(minum|konsumsi|pakai|seduh)|penyajian|diseduh|aturan\s+minum|dosis|minum|konsumsi|hasil|perubahan|mulai\s+terasa|terasa|beda|membedakan|produk\s+lain|isi\s+bersih|isinya|isi|netto|berat|gram|usia|umur|boleh\s+dikonsumsi|diperbolehkan|harga|harganya|berapa\s+harg|promo|diskon)\b/i.test(lower) || asksPackageInfo;
}

function buildPreReplyContextAnalysis({ combinedText, batchMessages = [], dbHistory = [], profile = {}, hasOrderSession = false }) {
  const lower = String(combinedText || '').toLowerCase();
  const lastAssistant = [...(dbHistory || [])].reverse().find(item => item?.role === 'assistant')?.content || '';
  const likelyIntent = detectByKeyword(combinedText, dbHistory || []) || 'contextual';
  const signals = [];
  if (hasOrderSession) signals.push('order_session_active');
  if (isOperationalComplaint(combinedText) || hasRecentComplaintContext(dbHistory, profile)) signals.push('complaint_context');
  if (isShippingCostQuestion(combinedText) || isShippingEstimateQuestion(combinedText) || isShippingCourierQuestion(combinedText)) signals.push('shipping_context');
  if (isTestimonialRequest(combinedText)) signals.push('testimonial_request');
  if (isProductPackagingQuestion(combinedText) || isFaqFirstProductQuestion(combinedText) || isShortProductRequest(combinedText)) signals.push('product_question');
  if (hasMaleHealthContext(lower) || hasConsultationOnlySignal(lower) || profile?.active_flow === 'consultation' || profile?.conversation_mode === 'consultation') signals.push('consultation_context');
  if (shouldStartOrderFlow(combinedText, dbHistory || [], profile || {})) signals.push('order_ready_or_requested');
  try {
    if (parseStructuredOrderForm(combinedText)) signals.push('order_form_like_message');
  } catch (e) { }

  return {
    message_count: Array.isArray(batchMessages) ? batchMessages.length : 1,
    current_text_preview: previewForContext(combinedText, 300),
    history_count: Array.isArray(dbHistory) ? dbHistory.length : 0,
    last_assistant_preview: previewForContext(lastAssistant, 260),
    active_flow: profile?.active_flow || 'none',
    active_stage: profile?.active_stage || 'none',
    pending_slot: profile?.pending_slot || 'none',
    last_question_id: profile?.last_question_id || 'none',
    likely_intent: likelyIntent,
    signals: signals.length ? signals : ['general_context'],
  };
}

function formatPreReplyContextAnalysis(analysis) {
  if (!analysis) return '';
  const signals = (analysis.signals || []).join(', ');
  return [
    'ANALISIS KONTEKS SEBELUM MENJAWAB:',
    `- Jumlah pesan customer dalam batch: ${analysis.message_count}`,
    `- Pesan terbaru/gabungan: ${analysis.current_text_preview || '-'}`,
    `- Riwayat terbaca: ${analysis.history_count} pesan`,
    `- Balasan AI terakhir: ${analysis.last_assistant_preview || '-'}`,
    `- State customer: flow=${analysis.active_flow}, stage=${analysis.active_stage}, pending=${analysis.pending_slot}, last_question=${analysis.last_question_id}`,
    `- Dugaan konteks/intent: ${analysis.likely_intent}`,
    `- Sinyal terdeteksi: ${signals}`,
    'Instruksi: pahami analisis ini dulu sebelum menjawab. Jangan mengulang pertanyaan yang sudah dijawab customer, lanjutkan dari konteks terakhir, dan jawab sesuai kebutuhan pesan terbaru.'
  ].join('\n');
}

// ------------------------------------------------------------------

module.exports = {
  hasPainConsultationSignal,
  hasMaleHealthContext,
  isExplicitOrderRequest,
  isShortProductRequest,
  isProductPackagingQuestion,
  isShippingEstimateQuestion,
  isShippingCourierQuestion,
  localBenefitReply,
  localCompositionReply,
  localHalalReply,
  localBpomReply,
  isSideEffectQuestion,
  localSideEffectReply,
  localPriceReply,
  isPackageRecommendationRequest,
  localPainAreaFromContext,
  localPainTimingHint,
  localPainPackageRecommendation,
  localPackageRecommendationReply,
  localContextualPriceReply,
  localPainQualityFromText,
  localPainLocationsFromText,
  localFormatList,
  localPainDurationFromText,
  isConsultOnlyRequest,
  consultationResetProfileUpdates,
  localPainTimingFromText,
  localPainContextFromHistory,
  localPainRedFlagState,
  localPainRecommendation,
  localNegativePainRecommendation,
  localPainConsultationReply,
  localDigestiveRedFlagState,
  localDigestiveDetailLabel,
  localDigestiveTriggerLabel,
  localDigestiveRedFlagQuestion,
  localIndonesianNumberValue,
  localDurationValueFromText,
  localDigestiveFollowupReply,
  localAgeValueFromText,
  localVitalityContextFromHistory,
  localRecentVitalityAgeFromHistory,
  localVitalityFollowupReply,
  localConsultationReply,
  localAgeEligibilityReply,
  isAgeEligibilityQuestion,
  isHealthSafetyQuestion,
  localHealthSafetyReply,
  localDosageReply,
  localConsumptionReply,
  isConsumptionQuestion,
  localCourierReply,
  localShippingEstimateReply,
  isShippingCostQuestion,
  inferProvinceFromShippingText,
  parseShippingLocationForQuote,
  localShippingCostReply,
  compactShippingDestination,
  shippingQuoteReplyText,
  formatRupiahLabel,
  localShippingQuoteReply,
  extractOrderReference,
  hasRecentComplaintContext,
  localOperationalComplaintFollowupReply,
  isOperationalComplaint,
  localOperationalComplaintReply,
  hasConsultationTopicSignal,
  localConsultationTopicReply,
  localMultiTopicReply,
  localMultiTopicReplyWithFaqs,
  isTestimonialRequest,
  isProductPhotoRequest,
  productPhotoReply,
  selectProductPhotoMedia,
  productPackagingReply,
  isVideoUrl,
  mediaUrl,
  sendCatalogMedia,
  isShortPurchaseRequest,
  isOrderStartTemplateRequest,
  lastAssistantHasProductContext,
  hasPostOrderContext,
  hasLocalTemplateSignal,
  localTemplateReply,
  isOrderSessionSideQuestion,
  localOrderFormReply,
  orderHowToReply,
  localPackageOrderPrefill,
  localPackageOrderReply,
  localCustomerObjectionReply,
  localShortContextualAckReply,
  localTransferInfoReply,
  localTransferFollowupReply,
  localPaymentQuestionReply,
  promoGreetingOpening,
  localGreetingReply,
  localSafeFallbackReply,
  isOfferAcceptance,
  hasMaleHealthConsultationContext,
  shouldStartOrderFlow,
  detectByKeyword,
  detectByAI,
  detectIntent,
  markIncomingMessageRead,
  previewForContext,
  buildPreReplyContextAnalysis,
  formatPreReplyContextAnalysis,
  isFaqFirstProductQuestion
};
