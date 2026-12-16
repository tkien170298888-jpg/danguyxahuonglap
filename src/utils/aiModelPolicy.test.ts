import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compactPromptText,
  formatGeminiModelHumanName,
  FREE_GEMINI_DEFAULT_MODEL,
  FREE_GEMINI_LITE_MODEL,
  getFreeFallbackModel,
  normalizeAiModelPreference,
  resolveAssignedGeminiModel,
} from './aiModelPolicy.ts';

test('resolveAssignedGeminiModel defaults to free Gemini models and auto-assigns on Google login', () => {
  const defaultStatus = resolveAssignedGeminiModel({});
  assert.equal(defaultStatus.model, FREE_GEMINI_DEFAULT_MODEL);
  assert.equal(defaultStatus.assignmentSource, 'free_default');
  assert.equal(defaultStatus.isGoogleAccountAuto, false);
  assert.equal(defaultStatus.isFreeTierModel, true);

  const shortTextNonGoogle = resolveAssignedGeminiModel({
    authProvider: 'password',
    hasBinaryMedia: false,
    textLength: 1200,
  });
  assert.equal(shortTextNonGoogle.model, FREE_GEMINI_LITE_MODEL);
  assert.equal(shortTextNonGoogle.assignmentSource, 'free_lite_auto');

  const binaryNonGoogle = resolveAssignedGeminiModel({
    authProvider: 'password',
    hasBinaryMedia: true,
    textLength: 1200,
  });
  assert.equal(binaryNonGoogle.model, FREE_GEMINI_DEFAULT_MODEL);
  assert.equal(binaryNonGoogle.assignmentSource, 'free_default');

  const googleSignedIn = resolveAssignedGeminiModel({
    authProvider: 'google.com',
    authEmail: 'canbo@quangtri.gov.vn',
    hasBinaryMedia: false,
    textLength: 900,
  });
  assert.equal(googleSignedIn.model, FREE_GEMINI_DEFAULT_MODEL);
  assert.equal(googleSignedIn.assignmentSource, 'google_account_auto');
  assert.equal(googleSignedIn.isGoogleAccountAuto, true);
  assert.match(googleSignedIn.assignmentReason, /Google/i);

  const googleWithEnvModel = resolveAssignedGeminiModel({
    authProvider: 'google.com',
    authEmail: 'admin@gmail.com',
    env: { GOOGLE_AUTH_GEMINI_MODEL: 'gemini-3.5-flash-lite' },
  });
  assert.equal(googleWithEnvModel.model, 'gemini-3.5-flash-lite');
  assert.equal(googleWithEnvModel.assignmentSource, 'google_account_auto');
});

test('resolveAssignedGeminiModel constrains client preference to free allowlist and respects server overrides', () => {
  assert.equal(normalizeAiModelPreference('gemini-4-carbon'), 'auto');
  assert.equal(normalizeAiModelPreference('gemini-3.5-flash-lite'), 'gemini-3.5-flash-lite');

  const userPickedLite = resolveAssignedGeminiModel({
    preferredModel: 'gemini-3.5-flash-lite',
    authProvider: 'google.com',
  });
  assert.equal(userPickedLite.model, FREE_GEMINI_LITE_MODEL);
  assert.equal(userPickedLite.assignmentSource, 'user_free_choice');

  const blockedPaidAttempt = resolveAssignedGeminiModel({
    preferredModel: 'gemini-4-neon',
    authProvider: 'password',
  });
  assert.equal(blockedPaidAttempt.model, FREE_GEMINI_DEFAULT_MODEL);
  assert.equal(blockedPaidAttempt.assignmentSource, 'free_default');

  const serverEnv = resolveAssignedGeminiModel({
    env: { GEMINI_MODEL: 'gemini-2.5-flash' },
  });
  assert.equal(serverEnv.model, 'gemini-2.5-flash');
  assert.equal(serverEnv.assignmentSource, 'env');
});

test('getFreeFallbackModel, compactPromptText, and formatGeminiModelHumanName behave predictably', () => {
  assert.equal(getFreeFallbackModel('gemini-4-hydrogen'), 'gemini-3.5-flash-lite');
  assert.equal(getFreeFallbackModel('gemini-3.5-flash-lite'), 'gemini-4-hydrogen');
  assert.equal(getFreeFallbackModel('gemini-2.5-flash'), 'gemini-4-hydrogen');

  const compacted = compactPromptText('\uFEFF  Dòng 1   có  nhiều khoảng   trắng  \r\n\r\n\r\n\r\nDòng 2\u200B  ');
  assert.equal(compacted, 'Dòng 1 có nhiều khoảng trắng\n\nDòng 2');

  assert.equal(formatGeminiModelHumanName('gemini-4-hydrogen'), 'Gemini 4 Hydrogen');
  assert.equal(formatGeminiModelHumanName('gemini-3.5-flash-lite'), 'Gemini Flash Lite');
});
