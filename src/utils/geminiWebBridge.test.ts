import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGeminiWebExtractionPrompt,
  copyTextSyncWithExecCommand,
  copyTextToClipboardSafe,
  GEMINI_WEB_APP_URL,
  parseGeminiWebOutputToResponse,
} from './geminiWebBridge';

test('buildGeminiWebExtractionPrompt includes catalogs, file hints, and strict JSON template', () => {
  assert.equal(GEMINI_WEB_APP_URL, 'https://gemini.google.com/app');

  const prompt = buildGeminiWebExtractionPrompt({
    mode: 'full',
    includeTargets: true,
    referenceDateIso: '2026-12-14',
    pastedText: 'Giao UBND xã hoàn thành rà soát hộ nghèo trước 25/12/2026.',
    binaryFileNames: ['cong-van-286.pdf'],
    unitNames: ['Ủy ban nhân dân xã', 'Văn phòng Đảng ủy'],
    sources: ['Ban Thường vụ Đảng ủy'],
  });

  assert.match(prompt, /2026-12-14/);
  assert.match(prompt, /cong-van-286\.pdf/);
  assert.match(prompt, /Ủy ban nhân dân xã/);
  assert.match(prompt, /"tasks":/);
  assert.match(prompt, /"targets":/);
});

test('parseGeminiWebOutputToResponse normalizes Vietnamese deadlines, comma decimals, and markdown fences', () => {
  const raw = `Đây là JSON kết quả:
\`\`\`json
{
  "documentRef": "286-TB/ĐU ngày 14/12/2026",
  "documentSummary": "Thông báo kết luận",
  "source": "Ban Thường vụ Đảng ủy",
  "tasks": [
    {
      "title": "Hoàn thiện hồ sơ chuyển đổi số",
      "leadUnit": "Văn phòng Đảng ủy",
      "deadline": "28/12/2026",
      "weight": 2
    }
  ],
  "targets": [
    {
      "category": "nq_57",
      "name": "Tỷ lệ văn bản xử lý điện tử",
      "unit": "%",
      "planValue": "100%",
      "actualValue": "92,5%",
      "planNumeric": "100",
      "actualNumeric": "92,5"
    }
  ]
}
\`\`\``;

  const res = parseGeminiWebOutputToResponse(raw, { mode: 'full' });
  assert.equal(res.documentRef, '286-TB/ĐU ngày 14/12/2026');
  assert.equal(res.tasks.length, 1);
  assert.equal(res.tasks[0].deadline, '2026-12-28');
  assert.equal(res.targets?.length, 1);
  assert.equal(res.targets?.[0].actualNumeric, 92.5);
  assert.equal(res.meta?.modelUsed, 'gemini-web-manual');

  const targetsOnly = parseGeminiWebOutputToResponse(raw, {
    mode: 'targets_only',
    defaultPeriodType: 'term',
    defaultPeriodLabel: 'Nhiệm kỳ 2025-2030',
  });
  assert.equal(targetsOnly.tasks.length, 0);
  assert.equal(targetsOnly.targets?.[0].periodType, 'term');
  assert.equal(targetsOnly.targets?.[0].periodLabel, 'Nhiệm kỳ 2025-2030');
});

test('clipboard helpers handle empty strings and blocked environments safely without throwing', async () => {
  assert.equal(copyTextSyncWithExecCommand(''), false);
  assert.equal(await copyTextToClipboardSafe(''), false);
  assert.equal(copyTextSyncWithExecCommand('test prompt'), false);
  assert.equal(await copyTextToClipboardSafe('test prompt'), false);
});
