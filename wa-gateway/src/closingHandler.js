const config = require('./config');
const { log, summarizeBaileysError, statusName } = require('./logger');
const axios = require('axios');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { ADMIN_URL, AI_URL, MAX_HISTORY, axiosConfig } = config;
const helpers = require('./helpers');
const { cleanNumber, numberFromPhoneJid, phoneJidFromNumber, resolveSenderNumber, isLidJid, resolvePhoneForLid, resolveMessageAddress, normalizePhoneNumber, connectedPhoneNumber, boundedRandomMs, sleep, createCombinedTextFromBatch, isPromoGreetingText, normalizedPromoGreetingReply, orderDataForm, orderHowToReply, isPriceSummaryText, isCompositionReplyText, isDosageReplyText, splitAiOutputIntoBubbles, splitLongTextIntoBubbles, textBubblesFromTemplate, normalizedRecentReplyText, isOrderCriticalReplyText, wasRecentReplyTextSent, markRecentReplyTextSent, startReplySequence, cancelPendingReplySequence, isReplySequenceStillValid, ensureReplySequenceStillValid, presenceTargetJids, sendPresenceWithLog, waitReplySequenceMs, waitDebouncedInitialTyping, sendDebouncedReplySequence, sendMediaAfterDebouncedText, debounceChatId, nextDebounceRunId, isDebounceRunCurrent, nextDebounceScheduleVersion, isDebounceScheduleCurrent, ensureDebounceScheduleCurrent, markInboundSeen, debounceAbortError, isDebounceAbortError, ensureDebounceRunCurrent, normalizeReplyFingerprint, debounceReplyFingerprint, ensureDebounceReplyNotDuplicate, markDebounceReplySent, waitForChatProcessingSlot, queueDebouncedInboundMessage, sendDebounceTyping, finalizeDebouncedProcessing, parseOrderIdentity, cleanDisplayName, isAlreadyProvidedReply, isClosingThanksReply, isSelfRecipientReply, parseQuantity, normalizeFormLabel, cleanFlexibleOrderValue, titleCaseFlexibleOrder, isFlexibleOrderNoiseLine, inferIndonesianProvince, extractFlexibleOrderLocation, parseFlexibleOrderForm, hasConsultationOnlySignal, isDirectConsultationStartRequest, directConsultationStartReply, generalQuestionStartReply, isGreetingOnlyStart, hasProductInfoQuestionSignal, hasOrderDataSignal, isGeneralQuestionStart, isPackageOrderShortcut, shouldSkipOrderFormParsing, parseStructuredOrderForm, buildOrderPrefill, inferOrderPackage, buildOrderProductAndTotal, orderSubtotalFromQuantity, calculateConfirmedOrderTotal, shippingCourierLabelFromData, applyShippingAuditToOrderData, normalizeAddressPart, captureAddressPart, normalizeStructuredOrderFields, cleanOrderStreetForAddress, compactRtRwPart, buildOrderAddress, displayOrderPayment, displayOrderMoney, cleanProductName, formatCleanOrderConfirmation, mergeStructuredOrderFields, structuredOrderPartialFields, missingStructuredOrderReply, storeStructuredOrderPartial, validateStructuredOrder, paymentMode, compactRevisionText, normalizeRevisionCompare, orderPaymentDisplay, orderPaymentPatchValue, activeOrderPayment, isOrderRevisionRequest, isNoRevisionMessage, isRevisionApproval, isRevisionCancel, cleanRevisionValue, stopAtOtherRevisionField, extractRevisionMatch, inferProductRevision, buildRevisionPatch, orderFieldDisplay, orderFieldOldValue, buildRevisionDiff, unchangedRevisionSummary, formatRevisionDraftReply, formatNoRevisionReply, formatRevisionAppliedReply, startOrderRevisionDraft, applyOrderRevisionDraft, handleStructuredOrderForm, isDirectCustomerJid, notifAdminEskalasi, getHistory, saveHistory, unwrapMessageContent, textFromMessageContent, quotedTextFromMessage, incomingPaymentProofMedia, incomingStickerMessage, hasCompletedPostOrderContext, stickerAutoReply, looksLikePaymentProofContext, summarizeMediaDownloadError, bufferFromStream, bufferFromBaileysMedia, handleIncomingPaymentProofMedia, quotedMessageForJid, quotedMessageForMessage, sendMessageWithDelay, sendTextAndRemember, getProfile, looksLikeIncomingOrderData, isOrderStatusQuestion, getOrderStatusReply, saveProfile, getActiveHandoff, getAiSystemContext } = helpers;
const intentDetection = require('./intentDetection');
const { hasMaleHealthContext, isExplicitOrderRequest, isShortProductRequest, isProductPackagingQuestion, isShippingEstimateQuestion, isShippingCourierQuestion, localBenefitReply, localCompositionReply, localHalalReply, localBpomReply, isSideEffectQuestion, localSideEffectReply, localPriceReply, isPackageRecommendationRequest, localPainAreaFromContext, localPainTimingHint, localPainPackageRecommendation, localPackageRecommendationReply, localContextualPriceReply, localPainQualityFromText, localPainLocationsFromText, localFormatList, localPainDurationFromText, isConsultOnlyRequest, consultationResetProfileUpdates, localPainTimingFromText, localPainContextFromHistory, localPainRedFlagState, localPainRecommendation, localNegativePainRecommendation, localPainConsultationReply, localDigestiveRedFlagState, localDigestiveDetailLabel, localDigestiveTriggerLabel, localDigestiveRedFlagQuestion, localIndonesianNumberValue, localDurationValueFromText, localDigestiveFollowupReply, localAgeValueFromText, localVitalityContextFromHistory, localRecentVitalityAgeFromHistory, localVitalityFollowupReply, localConsultationReply, localAgeEligibilityReply, isAgeEligibilityQuestion, isHealthSafetyQuestion, localHealthSafetyReply, localDosageReply, localConsumptionReply, isConsumptionQuestion, localCourierReply, localShippingEstimateReply, isShippingCostQuestion, inferProvinceFromShippingText, parseShippingLocationForQuote, localShippingCostReply, compactShippingDestination, shippingQuoteReplyText, formatRupiahLabel, localShippingQuoteReply, extractOrderReference, hasRecentComplaintContext, localOperationalComplaintFollowupReply, isOperationalComplaint, localOperationalComplaintReply, hasConsultationTopicSignal, localConsultationTopicReply, localMultiTopicReply, localMultiTopicReplyWithFaqs, isTestimonialRequest, isProductPhotoRequest, productPhotoReply, selectProductPhotoMedia, productPackagingReply, isVideoUrl, mediaUrl, sendCatalogMedia, isShortPurchaseRequest, isOrderStartTemplateRequest, lastAssistantHasProductContext, hasPostOrderContext, hasLocalTemplateSignal, localTemplateReply, isOrderSessionSideQuestion, localOrderFormReply, localPackageOrderPrefill, localPackageOrderReply, localTransferInfoReply, localTransferFollowupReply, localPaymentQuestionReply, promoGreetingOpening, localGreetingReply, localSafeFallbackReply, isOfferAcceptance, hasMaleHealthConsultationContext, shouldStartOrderFlow, detectByKeyword, detectByAI, detectIntent, markIncomingMessageRead, previewForContext, buildPreReplyContextAnalysis, formatPreReplyContextAnalysis } = intentDetection;

// ------------------------------------------------------------------
async function handleClosingan(sock, from, text, senderNumber) {
  const cleanText = text.replace(/#closingan/gi, '').trim();
  if (!cleanText) {
    await sock.sendMessage(from, { text: "Teks closingan kosong." });
    return;
  }
  log('INFO', `Closingan dari ${senderNumber}`);

  try {
    const parseRes = await axios.post(`${AI_URL}/parse-closing`, { text: cleanText }, { ...axiosConfig, timeout: 15000 });
    if (!parseRes.data.success) throw new Error(parseRes.data.error);
    const d = parseRes.data.data;
    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);

    const saveRes = await axios.post(`${ADMIN_URL}/api/closings`, {
      timestamp: now, created_at: now,
      user_wa: senderNumber, raw_text: cleanText,
      ...d, status: 'draft', source: 'WA'
    }, axiosConfig);

    const closingId = saveRes.data.id;
    const val = d.nilai_cod ? `COD: Rp ${d.nilai_cod}` : `TRF: Rp ${d.harga_non_cod || '?'}`;

    await sock.sendMessage(from, {
      text: `*Closingan #${closingId} tersimpan!*\n\nNama: ${d.nama || "?"}\nTelepon: ${d.telepon || "?"}\nAlamat: ${(d.alamat || "?").substring(0, 50)}...\nProduk: ${d.produk || "?"} x ${d.qty || 1}\nPembayaran: ${val}\n\n_Cek di Admin Panel -> tab Closings_`
    });
    log('INFO', `Closingan #${closingId} saved`);
  } catch (e) {
    log('ERROR', `Closingan error: ${e.message}`);
    await sock.sendMessage(from, { text: `Gagal parse closingan: ${e.message}` });
  }
}

// ------------------------------------------------------------------

module.exports = {
  handleClosingan
};
