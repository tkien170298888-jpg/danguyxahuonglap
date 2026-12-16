import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import {
  AiExtractionHttpError,
  autoConfigureFreeGemini,
  CACHE_TTL_MS,
  classifyGeminiUpstreamError,
  clearAiExtractionCache,
  diagnoseGeminiConnection,
  extractTasksFromDocumentRequest,
  GEMINI_MODEL_NAME,
  getAiStatusSnapshot,
  getDetailedAiUsageReport,
  MAX_INLINE_MEDIA_TOTAL_BYTES,
  MAX_TOTAL_UPLOAD_BYTES,
  MAX_UPLOAD_BYTES,
  parseSpreadsheetToStructuredText,
  resetAiExtractorRuntimeStateForTest,
  resetAiUsageStats,
  resolveGeminiApiKey,
  resolveGeminiModelInfo,
  resolveGeminiModelName,
  supportsThinkingLevel,
  validateAndPrepareRequest,
} from './aiTaskExtractor';
import { buildCorsHeaders, handleAiApiRequest } from './aiHttpHandler';

function makeValidGeminiResponseJson() {
  return JSON.stringify({
    documentRef: '265-TB/ĐU ngày 12/12/2026',
    documentSummary: 'Thông báo kết luận giao nhiệm vụ trọng tâm tháng 12/2026.',
    source: 'Ban Thường vụ Đảng ủy',
    tasks: [
      {
        title: 'Hoàn thành giải ngân đầu tư công năm 2026',
        leadUnit: 'Ủy ban nhân dân xã',
        coordinatingUnits: 'Phòng Kinh tế',
        focalAgency: 'Văn phòng Đảng ủy',
        primaryLeader: 'Phó Bí thư, Chủ tịch UBND xã',
        field: 'Kinh tế',
        deadline: '2026-12-25',
        weight: 2,
        resultSummary: 'Báo cáo kết quả giải ngân đạt 100%',
      },
    ],
    targets: [
      {
        category: 'dau_tu_cong',
        name: 'Tỷ lệ giải ngân vốn đầu tư công',
        unit: '%',
        planValue: '100%',
        actualValue: '88%',
        planNumeric: 100,
        actualNumeric: 88,
        leadUnit: 'Phòng Kinh tế',
        note: 'Hoàn thành cuối năm',
      },
    ],
  });
}

test('single-pass extraction tracks usageMetadata and status snapshot with 1 Gemini call', async () => {
  resetAiExtractorRuntimeStateForTest();
  let calls = 0;

  const res = await extractTasksFromDocumentRequest(
    {
      text: 'Giao UBND xã hoàn thành giải ngân vốn đầu tư công trước 25/12/2026.',
      referenceDateIso: '2026-12-12',
    },
    {
      apiKey: 'test-key-123',
      now: () => 1_700_000_000_000,
      generateContent: async (input) => {
        calls += 1;
        assert.equal(input.model, GEMINI_MODEL_NAME);
        return {
          text: makeValidGeminiResponseJson(),
          usageMetadata: {
            promptTokenCount: 320,
            candidatesTokenCount: 140,
            totalTokenCount: 460,
          },
        };
      },
    }
  );

  assert.equal(calls, 1);
  assert.equal(res.meta.cacheHit, false);
  assert.equal(res.meta.modelUsed, GEMINI_MODEL_NAME);
  assert.equal(res.meta.usage.promptTokens, 320);
  assert.equal(res.meta.usage.outputTokens, 140);
  assert.equal(res.meta.usage.totalTokens, 460);
  assert.equal(res.statusSnapshot.configured, true);
  assert.equal(res.statusSnapshot.session.liveGeminiCalls, 1);
  assert.equal(res.statusSnapshot.session.totalTokens, 460);
  assert.equal(res.tasks.length, 1);
  assert.equal(res.targets.length, 1);
});

test('identical requests hit SHA-256 cache without invoking Gemini a second time', async () => {
  resetAiExtractorRuntimeStateForTest();
  let calls = 0;
  let nowMs = 1_700_000_000_000;

  const deps = {
    apiKey: 'test-key-123',
    now: () => nowMs,
    generateContent: async () => {
      calls += 1;
      return {
        text: makeValidGeminiResponseJson(),
        usageMetadata: {
          promptTokenCount: 200,
          candidatesTokenCount: 100,
          totalTokenCount: 300,
        },
      };
    },
  };

  const body = {
    text: 'Thông báo kết luận họp giao ban tháng 12/2026.',
    referenceDateIso: '2026-12-12',
  };

  const first = await extractTasksFromDocumentRequest(body, deps);
  assert.equal(calls, 1);
  assert.equal(first.meta.cacheHit, false);

  nowMs += 5_000;
  const second = await extractTasksFromDocumentRequest(body, deps);
  assert.equal(calls, 1);
  assert.equal(second.meta.cacheHit, true);
  assert.equal(second.meta.usage.totalTokens, 0);
  assert.equal(second.meta.usage.cachedContentTokens, 300);
  assert.equal(second.statusSnapshot.cache.hits, 1);
  assert.equal(second.statusSnapshot.cache.savedCalls, 1);
  assert.equal(second.statusSnapshot.session.liveGeminiCalls, 1);

  // After TTL expires, next request invokes Gemini once more
  nowMs += CACHE_TTL_MS + 1000;
  const third = await extractTasksFromDocumentRequest(body, deps);
  assert.equal(calls, 2);
  assert.equal(third.meta.cacheHit, false);
});

test('concurrent identical requests coalesce into a single Gemini call', async () => {
  resetAiExtractorRuntimeStateForTest();
  let calls = 0;

  const body = {
    text: 'Công văn chỉ đạo chuyển đổi số quý IV/2026.',
    referenceDateIso: '2026-12-12',
  };

  const deps = {
    apiKey: 'test-key-123',
    now: () => 1_700_000_000_000,
    generateContent: async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 25));
      return {
        text: makeValidGeminiResponseJson(),
        usageMetadata: {
          promptTokenCount: 150,
          candidatesTokenCount: 80,
          totalTokenCount: 230,
        },
      };
    },
  };

  const [a, b] = await Promise.all([
    extractTasksFromDocumentRequest(body, deps),
    extractTasksFromDocumentRequest(body, deps),
  ]);

  assert.equal(calls, 1);
  assert.equal(a.meta.cacheHit, false);
  assert.equal(b.meta.cacheHit, true);

  const snapshot = getAiStatusSnapshot('test-key-123', 1_700_000_000_100);
  assert.equal(snapshot.session.liveGeminiCalls, 1);
  assert.equal(snapshot.session.coalescedHits, 1);
  assert.equal(snapshot.cache.savedCalls, 1);
});

test('multi-file payload combines all files into a single Gemini API call', async () => {
  resetAiExtractorRuntimeStateForTest();
  let calls = 0;
  let capturedPartsCount = 0;

  const res = await extractTasksFromDocumentRequest(
    {
      referenceDateIso: '2026-12-12',
      files: [
        {
          name: 'trang-1.png',
          mimeType: 'image/png',
          base64Data: Buffer.from('fake-png-1').toString('base64'),
        },
        {
          name: 'trang-2.png',
          mimeType: 'image/png',
          base64Data: Buffer.from('fake-png-2').toString('base64'),
        },
        {
          name: 'phu-luc.txt',
          mimeType: 'text/plain',
          base64Data: Buffer.from('Phụ lục chỉ tiêu năm 2026', 'utf8').toString('base64'),
        },
      ],
    },
    {
      apiKey: 'test-key-123',
      now: () => 1_700_000_000_000,
      generateContent: async (input) => {
        calls += 1;
        capturedPartsCount = input.contents[0].parts.length;
        return {
          text: makeValidGeminiResponseJson(),
          usageMetadata: {
            promptTokenCount: 510,
            candidatesTokenCount: 160,
            totalTokenCount: 670,
          },
        };
      },
    }
  );

  assert.equal(calls, 1);
  assert.ok(capturedPartsCount >= 3);
  assert.equal(res.statusSnapshot.session.liveGeminiCalls, 1);
});

test('zero retry loops on explicit model 429/503, while auto mode performs at most 1 single fallback', async () => {
  resetAiExtractorRuntimeStateForTest();
  let explicitCalls = 0;

  await assert.rejects(
    () =>
      extractTasksFromDocumentRequest(
        {
          preferredModel: 'gemini-4-hydrogen',
          text: 'Văn bản kiểm tra lỗi 429 không lặp lại ở chế độ chỉ định.',
          referenceDateIso: '2026-12-12',
        },
        {
          apiKey: 'test-key-123',
          now: () => 1_700_000_000_000,
          generateContent: async () => {
            explicitCalls += 1;
            const err = new Error('RESOURCE_EXHAUSTED 429');
            (err as Error & { status?: number }).status = 429;
            throw err;
          },
        }
      ),
    (err: unknown) => {
      assert.ok(err instanceof AiExtractionHttpError);
      assert.equal(err.statusCode, 429);
      return true;
    }
  );

  assert.equal(explicitCalls, 1);
  const explicitSnap = getAiStatusSnapshot('test-key-123', 1_700_000_000_000);
  assert.equal(explicitSnap.session.liveGeminiCalls, 1);
  assert.equal(explicitSnap.session.failedRequests, 1);

  // In auto mode, a 429 on Flash Lite performs at most 1 fallback to the primary free model
  resetAiExtractorRuntimeStateForTest();
  const attemptedAuto: string[] = [];
  const autoRecovered = await extractTasksFromDocumentRequest(
    {
      preferredModel: 'auto',
      text: 'Văn bản ngắn kiểm tra tự chuyển dự phòng khi gặp 429.',
      referenceDateIso: '2026-12-12',
    },
    {
      apiKey: 'test-key-123',
      now: () => 1_700_000_000_000,
      generateContent: async (input) => {
        attemptedAuto.push(input.model);
        if (input.model === 'gemini-3.5-flash-lite') {
          const err = new Error('RESOURCE_EXHAUSTED 429');
          (err as Error & { status?: number }).status = 429;
          throw err;
        }
        return {
          text: makeValidGeminiResponseJson(),
          usageMetadata: { promptTokenCount: 90, candidatesTokenCount: 40, totalTokenCount: 130 },
        };
      },
    }
  );
  assert.deepEqual(attemptedAuto, ['gemini-3.5-flash-lite', 'gemini-4-hydrogen']);
  assert.equal(autoRecovered.meta.modelUsed, 'gemini-4-hydrogen');
  assert.equal(autoRecovered.meta.fallbackFrom, 'gemini-3.5-flash-lite');

  // If both free models return 429 in auto mode, fail cleanly after 2 total calls (no retry loop)
  resetAiExtractorRuntimeStateForTest();
  let both429Calls = 0;
  await assert.rejects(
    () =>
      extractTasksFromDocumentRequest(
        {
          preferredModel: 'auto',
          text: 'Văn bản kiểm tra không lặp khi cả 2 model 429.',
          referenceDateIso: '2026-12-12',
        },
        {
          apiKey: 'test-key-123',
          now: () => 1_700_000_000_000,
          generateContent: async () => {
            both429Calls += 1;
            const err = new Error('RESOURCE_EXHAUSTED 429');
            (err as Error & { status?: number }).status = 429;
            throw err;
          },
        }
      ),
    (err: unknown) => err instanceof AiExtractionHttpError && err.statusCode === 429
  );
  assert.equal(both429Calls, 2);
});

test('targets_only extraction parses real Excel (.xlsx) workbook in 1 Gemini call, normalizes period fields, and caches identically', async () => {
  resetAiExtractorRuntimeStateForTest();

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['STT', 'Tên chỉ tiêu', 'ĐVT', 'Kế hoạch', 'Thực hiện', 'Đơn vị'],
    [1, 'Tỷ lệ độ che phủ rừng nhiệm kỳ', '%', '68%', '67,5%', 'Phòng Kinh tế'],
    [2, 'Kết nạp đảng viên mới cả nhiệm kỳ', 'Đảng viên', '65', '22', 'Ban Xây dựng Đảng'],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'ChiTieuNhiemKy');
  const xlsxBuffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  const parsedText = parseSpreadsheetToStructuredText(
    xlsxBuffer,
    'chi-tieu-nhiem-ky.xlsx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  assert.ok(parsedText.includes('ChiTieuNhiemKy'));
  assert.ok(parsedText.includes('Tỷ lệ độ che phủ rừng nhiệm kỳ'));

  const csvText = parseSpreadsheetToStructuredText(
    Buffer.from('\uFEFFChỉ tiêu,Kế hoạch,Thực hiện\nThu ngân sách,100 tỷ,85 tỷ', 'utf8'),
    'bao-cao.csv',
    'text/csv'
  );
  assert.ok(csvText.includes('Thu ngân sách'));
  assert.ok(csvText.includes('100 tỷ'));

  let calls = 0;
  let capturedPromptText = '';

  const requestBody = {
    extractionMode: 'targets_only' as const,
    defaultPeriodType: 'term' as const,
    defaultPeriodLabel: 'Nhiệm kỳ 2025-2030',
    referenceDateIso: '2026-12-12',
    files: [
      {
        name: 'chi-tieu-nhiem-ky.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        base64Data: xlsxBuffer.toString('base64'),
      },
    ],
  };

  const deps: Parameters<typeof extractTasksFromDocumentRequest>[1] = {
    apiKey: 'test-key-123',
    now: () => 1_700_000_000_000,
    generateContent: async (input) => {
      calls += 1;
      capturedPromptText = input.contents[0].parts
        .map((p) => ('text' in p ? p.text : ''))
        .join('\n');
      return {
        text: JSON.stringify({
          documentRef: 'NQ-01/ĐHĐB',
          documentSummary: 'Nghị quyết Đại hội Đảng bộ xã nhiệm kỳ 2025-2030.',
          source: 'Đảng ủy xã',
          tasks: [],
          targets: [
            {
              category: 'kt_xh',
              periodType: 'term',
              periodLabel: 'Nhiệm kỳ 2025-2030',
              sourceDocument: 'NQ-01/ĐHĐB',
              name: 'Tỷ lệ độ che phủ rừng nhiệm kỳ',
              unit: '%',
              planValue: '68%',
              actualValue: '67,5%',
              planNumeric: 68,
              actualNumeric: 67.5,
              leadUnit: 'Phòng Kinh tế',
              note: 'Theo bảng Excel đính kèm',
            },
          ],
        }),
        usageMetadata: {
          promptTokenCount: 410,
          candidatesTokenCount: 120,
          totalTokenCount: 530,
        },
      };
    },
  };

  const first = await extractTasksFromDocumentRequest(requestBody, deps);
  assert.equal(calls, 1);
  assert.equal(first.meta.cacheHit, false);
  assert.equal(first.tasks.length, 0);
  assert.equal(first.targets.length, 1);
  assert.equal(first.targets[0].periodType, 'term');
  assert.equal(first.targets[0].periodLabel, 'Nhiệm kỳ 2025-2030');
  assert.equal(first.targets[0].sourceDocument, 'NQ-01/ĐHĐB');
  assert.ok(capturedPromptText.includes('Tỷ lệ độ che phủ rừng nhiệm kỳ'));

  const second = await extractTasksFromDocumentRequest(requestBody, deps);
  assert.equal(calls, 1);
  assert.equal(second.meta.cacheHit, true);
  assert.equal(second.targets.length, 1);
});

test('validateAndPrepareRequest enforces 25 MB per-file and 50 MB combined batch limits', () => {
  assert.equal(MAX_UPLOAD_BYTES, 25 * 1024 * 1024);
  assert.equal(MAX_TOTAL_UPLOAD_BYTES, 50 * 1024 * 1024);

  const ok20MbBase64 = Buffer.alloc(20 * 1024 * 1024, 0x41).toString('base64');
  const preparedSingle = validateAndPrepareRequest({
    file: {
      name: 'van-ban-20mb.pdf',
      mimeType: 'application/pdf',
      base64Data: ok20MbBase64,
    },
  });
  assert.equal(preparedSingle.files.length, 1);
  assert.equal(preparedSingle.files[0].fileBuffer.byteLength, 20 * 1024 * 1024);

  // Reject single file > 25 MB
  const over25MbBase64 = Buffer.alloc(25 * 1024 * 1024 + 1024, 0x42).toString('base64');
  assert.throws(
    () =>
      validateAndPrepareRequest({
        file: {
          name: 'qua-lon.pdf',
          mimeType: 'application/pdf',
          base64Data: over25MbBase64,
        },
      }),
    (err: unknown) =>
      err instanceof AiExtractionHttpError &&
      err.statusCode === 400 &&
      /25 MB/.test(err.message)
  );

  // Accept 2 x 20 MB = 40 MB (<= 50 MB), reject 3 x 20 MB = 60 MB (> 50 MB)
  const prepared40Mb = validateAndPrepareRequest({
    files: [
      { name: 'phan-1.pdf', mimeType: 'application/pdf', base64Data: ok20MbBase64 },
      { name: 'phan-2.pdf', mimeType: 'application/pdf', base64Data: ok20MbBase64 },
    ],
  });
  assert.equal(prepared40Mb.files.length, 2);

  assert.throws(
    () =>
      validateAndPrepareRequest({
        files: [
          { name: 'phan-1.pdf', mimeType: 'application/pdf', base64Data: ok20MbBase64 },
          { name: 'phan-2.pdf', mimeType: 'application/pdf', base64Data: ok20MbBase64 },
          { name: 'phan-3.pdf', mimeType: 'application/pdf', base64Data: ok20MbBase64 },
        ],
      }),
    (err: unknown) =>
      err instanceof AiExtractionHttpError &&
      err.statusCode === 400 &&
      /50 MB/.test(err.message)
  );
});

test('large binary media (> 14 MB) automatically uses Gemini Files API and always deletes temp files', async () => {
  resetAiExtractorRuntimeStateForTest();

  const largePdfBytes = MAX_INLINE_MEDIA_TOTAL_BYTES + 1024 * 1024; // 15 MB
  const largePdfBase64 = Buffer.alloc(largePdfBytes, 0x25).toString('base64');

  const uploadedNames: string[] = [];
  const deletedNames: string[] = [];
  let sawFileDataPart = false;
  let sawInlineDataPart = false;

  const res = await extractTasksFromDocumentRequest(
    {
      referenceDateIso: '2026-12-12',
      file: {
        name: 'scan-nghi-quyet-15mb.pdf',
        mimeType: 'application/pdf',
        base64Data: largePdfBase64,
      },
    },
    {
      apiKey: 'test-key-123',
      now: () => 1_700_000_000_000,
      uploadFile: async (file) => {
        assert.equal(file.mimeType, 'application/pdf');
        assert.equal(file.displayName, 'scan-nghi-quyet-15mb.pdf');
        assert.equal(file.buffer.byteLength, largePdfBytes);
        const name = 'files/temp-large-pdf-1';
        uploadedNames.push(name);
        return {
          name,
          uri: 'https://generativelanguage.googleapis.com/v1beta/files/temp-large-pdf-1',
          mimeType: 'application/pdf',
        };
      },
      deleteFile: async (name) => {
        deletedNames.push(name);
      },
      generateContent: async (input) => {
        for (const p of input.contents[0].parts) {
          if ('fileData' in p) {
            sawFileDataPart = true;
            assert.equal(
              p.fileData.fileUri,
              'https://generativelanguage.googleapis.com/v1beta/files/temp-large-pdf-1'
            );
            assert.equal(p.fileData.mimeType, 'application/pdf');
          }
          if ('inlineData' in p) {
            sawInlineDataPart = true;
          }
        }
        return {
          text: makeValidGeminiResponseJson(),
          usageMetadata: {
            promptTokenCount: 1200,
            candidatesTokenCount: 200,
            totalTokenCount: 1400,
          },
        };
      },
    }
  );

  assert.equal(res.tasks.length, 1);
  assert.equal(sawFileDataPart, true);
  assert.equal(sawInlineDataPart, false);
  assert.deepEqual(uploadedNames, ['files/temp-large-pdf-1']);
  assert.deepEqual(deletedNames, ['files/temp-large-pdf-1']);

  // Also verify cleanup runs in finally even when generateContent throws
  resetAiExtractorRuntimeStateForTest();
  const cleanupOnErrorDeleted: string[] = [];
  await assert.rejects(
    () =>
      extractTasksFromDocumentRequest(
        {
          referenceDateIso: '2026-12-12',
          file: {
            name: 'scan-error-15mb.pdf',
            mimeType: 'application/pdf',
            base64Data: largePdfBase64,
          },
        },
        {
          apiKey: 'test-key-123',
          now: () => 1_700_000_000_000,
          uploadFile: async () => ({
            name: 'files/temp-cleanup-on-error',
            uri: 'https://generativelanguage.googleapis.com/v1beta/files/temp-cleanup-on-error',
            mimeType: 'application/pdf',
          }),
          deleteFile: async (name) => {
            cleanupOnErrorDeleted.push(name);
          },
          generateContent: async () => {
            throw new Error('Upstream failure');
          },
        }
      ),
    AiExtractionHttpError
  );
  assert.deepEqual(cleanupOnErrorDeleted, ['files/temp-cleanup-on-error']);
});

test('getDetailedAiUsageReport tracks breakdown, recentCalls, clearAiExtractionCache, and resetAiUsageStats', async () => {
  resetAiExtractorRuntimeStateForTest();
  let nowMs = 1_700_000_000_000;

  const deps: Parameters<typeof extractTasksFromDocumentRequest>[1] = {
    apiKey: 'test-key-123',
    now: () => nowMs,
    generateContent: async () => {
      nowMs += 120;
      return {
        text: makeValidGeminiResponseJson(),
        usageMetadata: {
          promptTokenCount: 250,
          candidatesTokenCount: 150,
          totalTokenCount: 400,
        },
      };
    },
  };

  // 1) Full task extraction (live)
  await extractTasksFromDocumentRequest(
    { text: 'Giao nhiệm vụ phát triển kinh tế xã hội quý I.', referenceDateIso: '2026-12-12' },
    deps
  );

  // 2) Same request (cache hit -> saves 400 tokens)
  await extractTasksFromDocumentRequest(
    { text: 'Giao nhiệm vụ phát triển kinh tế xã hội quý I.', referenceDateIso: '2026-12-12' },
    deps
  );

  // 3) Targets-only extraction (live)
  await extractTasksFromDocumentRequest(
    {
      extractionMode: 'targets_only',
      text: 'Báo cáo chỉ tiêu thu ngân sách năm 2026.',
      referenceDateIso: '2026-12-12',
    },
    deps
  );

  const report = getDetailedAiUsageReport('test-key-123', nowMs);
  assert.equal(report.session.totalRequests, 3);
  assert.equal(report.session.liveGeminiCalls, 2);
  assert.equal(report.cache.entries, 2);
  assert.equal(report.cache.hits, 1);
  assert.equal(report.breakdown.tasksRequests, 2);
  assert.equal(report.breakdown.targetsRequests, 1);
  assert.equal(report.breakdown.savedTokensEstimated, 400);
  assert.equal(report.breakdown.cacheHitRatePercent, 33.3);
  assert.equal(report.recentCalls.length, 3);
  assert.equal(report.recentCalls[0].mode, 'targets_only');
  assert.equal(report.recentCalls[1].cacheHit, true);

  // Clear cache keeps session totals intact but empties cache entries
  const clearResult = clearAiExtractionCache();
  assert.equal(clearResult.clearedEntries, 2);
  const afterClear = getDetailedAiUsageReport('test-key-123', nowMs);
  assert.equal(afterClear.cache.entries, 0);
  assert.equal(afterClear.session.totalRequests, 3);

  // Reset stats zeroes counters and recentCalls
  resetAiUsageStats();
  const afterReset = getDetailedAiUsageReport('test-key-123', nowMs);
  assert.equal(afterReset.session.totalRequests, 0);
  assert.equal(afterReset.session.totalTokens, 0);
  assert.equal(afterReset.breakdown.tasksRequests, 0);
  assert.equal(afterReset.breakdown.targetsRequests, 0);
  assert.equal(afterReset.recentCalls.length, 0);
});

test('resolveGeminiApiKey, resolveGeminiModelInfo, and supportsThinkingLevel handle env overrides safely', () => {
  assert.equal(resolveGeminiApiKey(undefined, { GEMINI_API_KEY: 'MY_GEMINI_API_KEY' }), '');
  assert.equal(resolveGeminiApiKey(undefined, { GOOGLE_API_KEY: 'AIza-test-fallback' }), 'AIza-test-fallback');
  assert.equal(resolveGeminiApiKey(undefined, { GEMINI_API_KEY: 'AIza-primary', GOOGLE_API_KEY: 'AIza-fallback' }), 'AIza-primary');

  assert.deepEqual(resolveGeminiModelInfo(undefined, {}), {
    model: GEMINI_MODEL_NAME,
    source: 'default',
  });
  assert.deepEqual(resolveGeminiModelInfo(undefined, { GEMINI_MODEL: 'gemini-2.5-flash' }), {
    model: 'gemini-2.5-flash',
    source: 'env',
  });
  assert.deepEqual(resolveGeminiModelInfo(undefined, { GEMINI_MODEL: 'invalid model with spaces!' }), {
    model: GEMINI_MODEL_NAME,
    source: 'default',
  });
  assert.equal(resolveGeminiModelName('gemini-2.5-pro', { GEMINI_MODEL: 'gemini-2.5-flash' }), 'gemini-2.5-pro');

  assert.equal(supportsThinkingLevel('gemini-4-hydrogen'), true);
  assert.equal(supportsThinkingLevel('gemini-3.1-pro-preview'), true);
  assert.equal(supportsThinkingLevel('gemini-2.5-flash'), false);
});

test('extractTasksFromDocumentRequest omits thinkingConfig for Gemini 2.5 models when overridden via GEMINI_MODEL', async () => {
  resetAiExtractorRuntimeStateForTest();
  let capturedConfig: Record<string, unknown> | undefined;
  let capturedModel = '';

  const res = await extractTasksFromDocumentRequest(
    { text: 'Giao UBND xã triển khai nhiệm vụ giải ngân tháng 12.', referenceDateIso: '2026-12-12' },
    {
      apiKey: 'test-key-123',
      env: { GEMINI_MODEL: 'gemini-2.5-flash' },
      now: () => 1_700_000_000_000,
      generateContent: async (input) => {
        capturedModel = input.model;
        capturedConfig = input.config as Record<string, unknown>;
        return {
          text: makeValidGeminiResponseJson(),
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50, totalTokenCount: 150 },
        };
      },
    }
  );

  assert.equal(capturedModel, 'gemini-2.5-flash');
  assert.equal(res.meta.modelUsed, 'gemini-2.5-flash');
  assert.equal(capturedConfig?.thinkingConfig, undefined);
});

test('diagnoseGeminiConnection reports missing_key, ok, invalid_key, model_not_found, and quota_exceeded accurately', async () => {
  const missing = await diagnoseGeminiConnection({ apiKey: '', env: {}, runtime: 'vercel-serverless' });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'missing_key');
  assert.equal(missing.keyConfigured, false);
  assert.equal(missing.statusCode, 503);
  assert.equal(missing.runtime, 'vercel-serverless');

  let t = 1_700_000_000_000;
  const ok = await diagnoseGeminiConnection({
    apiKey: 'valid-test-key',
    env: { GEMINI_MODEL: 'gemini-2.5-flash' },
    runtime: 'netlify-functions',
    now: () => {
      t += 45;
      return t;
    },
    generateContent: async () => ({
      text: '{"ok": true, "service": "gemini"}',
    }),
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.code, 'ok');
  assert.equal(ok.model, 'gemini-2.5-flash');
  assert.equal(ok.modelSource, 'env');
  assert.equal(ok.latencyMs, 45);
  assert.equal(ok.runtime, 'netlify-functions');

  const badModel = await diagnoseGeminiConnection({
    apiKey: 'valid-test-key',
    model: 'gemini-nonexistent',
    generateContent: async () => {
      throw Object.assign(new Error('404 NOT_FOUND: models/gemini-nonexistent is not found for API version'), { status: 404 });
    },
  });
  assert.equal(badModel.ok, false);
  assert.equal(badModel.code, 'model_not_found');
  assert.equal(badModel.statusCode, 502);

  const invalidKey = classifyGeminiUpstreamError(
    Object.assign(new Error('400 API_KEY_INVALID: API key not valid'), { status: 400 }),
    'gemini-2.5-flash'
  );
  assert.equal(invalidKey.code, 'invalid_key');
  assert.equal(invalidKey.statusCode, 503);

  const quota = classifyGeminiUpstreamError(
    Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 }),
    'gemini-2.5-flash'
  );
  assert.equal(quota.code, 'quota_exceeded');
  assert.equal(quota.statusCode, 429);

  const deadlineExceeded = classifyGeminiUpstreamError(
    Object.assign(new Error('504 DEADLINE_EXCEEDED'), { status: 504 }),
    'gemini-4-hydrogen'
  );
  assert.equal(deadlineExceeded.code, 'network_error');
  assert.equal(deadlineExceeded.statusCode, 504);

  const internalErr = classifyGeminiUpstreamError(
    Object.assign(new Error('500 INTERNAL'), { status: 500 }),
    'gemini-4-hydrogen'
  );
  assert.equal(internalErr.code, 'service_unavailable');
  assert.equal(internalErr.statusCode, 503);
});

test('handleAiApiRequest routes health, status, CORS allowlist, and blocks unauthenticated diagnose', async () => {
  const allowedCors = buildCorsHeaders('https://app.example.vn', {
    ALLOWED_ORIGINS: 'https://app.example.vn, https://admin.example.vn',
  });
  assert.equal(allowedCors['Access-Control-Allow-Origin'], 'https://app.example.vn');
  assert.equal(allowedCors.Vary, 'Origin');

  const deniedCors = buildCorsHeaders('https://evil.example.com', {
    ALLOWED_ORIGINS: 'https://app.example.vn',
  });
  assert.equal(deniedCors['Access-Control-Allow-Origin'], undefined);

  const healthRes = await handleAiApiRequest({
    method: 'GET',
    action: '/api/health',
    runtime: 'vercel-function',
    env: { GEMINI_API_KEY: 'AIza-demo', GEMINI_MODEL: 'gemini-2.5-flash' },
  });
  assert.equal(healthRes.status, 200);
  assert.equal((healthRes.body as { ok: boolean }).ok, true);
  assert.equal((healthRes.body as { runtime: string }).runtime, 'vercel-function');
  assert.equal((healthRes.body as { activeModel: string }).activeModel, 'gemini-2.5-flash');

  const statusRes = await handleAiApiRequest({
    method: 'GET',
    action: '/api/ai/status',
    runtime: 'netlify-function',
    env: { GEMINI_API_KEY: '', GEMINI_MODEL: 'gemini-2.5-flash' },
  });
  assert.equal(statusRes.status, 200);
  assert.equal((statusRes.body as { configured: boolean }).configured, false);
  assert.equal((statusRes.body as { activeModel: string }).activeModel, 'gemini-2.5-flash');

  const unauthDiagnose = await handleAiApiRequest({
    method: 'POST',
    action: '/api/ai/diagnose',
    runtime: 'vercel-function',
    authorization: '',
    env: {},
  });
  assert.equal(unauthDiagnose.status, 401);
});

test('autoConfigureFreeGemini verifies primary free model and falls back to flash-lite on 429', async () => {
  resetAiExtractorRuntimeStateForTest();

  // Case 1: Primary free model succeeds immediately
  const primaryOk = await autoConfigureFreeGemini({
    apiKey: 'AIza-demo-free',
    generateContent: async (input) => {
      assert.equal(input.model, 'gemini-4-hydrogen');
      return { text: '{"ok": true, "service": "gemini"}' };
    },
  });
  assert.equal(primaryOk.ok, true);
  assert.equal(primaryOk.configured, true);
  assert.equal(primaryOk.activeModel, 'gemini-4-hydrogen');
  assert.equal(primaryOk.fallbackModel, 'gemini-3.5-flash-lite');
  assert.deepEqual(primaryOk.attemptedModels, ['gemini-4-hydrogen']);

  // Case 2: Primary hits 429 RESOURCE_EXHAUSTED -> automatically falls back to gemini-3.5-flash-lite
  resetAiExtractorRuntimeStateForTest();
  const attempted: string[] = [];
  const fallbackOk = await autoConfigureFreeGemini({
    apiKey: 'AIza-demo-free',
    generateContent: async (input) => {
      attempted.push(input.model);
      if (input.model === 'gemini-4-hydrogen') {
        const err = new Error('429 RESOURCE_EXHAUSTED');
        (err as { status?: number }).status = 429;
        throw err;
      }
      return { text: '{"ok": true, "service": "gemini"}' };
    },
  });
  assert.equal(fallbackOk.ok, true);
  assert.equal(fallbackOk.activeModel, 'gemini-3.5-flash-lite');
  assert.deepEqual(attempted, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
  assert.equal(fallbackOk.statusSnapshot.activeModel, 'gemini-3.5-flash-lite');

  // Case 3: Missing key returns structured missing_key state
  resetAiExtractorRuntimeStateForTest();
  const missing = await autoConfigureFreeGemini({
    apiKey: '',
    env: {},
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.configured, false);
  assert.equal(missing.code, 'missing_key');
});

test('extractTasksFromDocumentRequest falls back to alternate free model on 404 and reuses verifiedFreeModel', async () => {
  resetAiExtractorRuntimeStateForTest();
  const triedModels: string[] = [];

  const result = await extractTasksFromDocumentRequest(
    {
      text: 'Công văn số 265-TB/ĐU ngày 12/12/2026 giao UBND xã hoàn thành rà soát hộ nghèo trước ngày 25/12/2026.',
      referenceDateIso: '2026-12-14',
      preferredModel: 'gemini-4-hydrogen',
    },
    {
      apiKey: 'AIza-demo-free',
      generateContent: async (input) => {
        triedModels.push(input.model);
        if (input.model === 'gemini-4-hydrogen') {
          const err = new Error('404 NOT_FOUND');
          (err as { status?: number }).status = 404;
          throw err;
        }
        return {
          text: makeValidGeminiResponseJson(),
          usageMetadata: {
            promptTokenCount: 150,
            candidatesTokenCount: 90,
            totalTokenCount: 240,
          },
        };
      },
    }
  );

  assert.deepEqual(triedModels, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
  assert.equal(result.meta.modelUsed, 'gemini-3.5-flash-lite');
  assert.equal(result.meta.fallbackFrom, 'gemini-4-hydrogen');
  assert.ok(result.tasks.length >= 1);

  const statusAfter = getAiStatusSnapshot('AIza-demo-free');
  assert.equal(statusAfter.activeModel, 'gemini-3.5-flash-lite');
  resetAiExtractorRuntimeStateForTest();
});

test('extractTasksFromDocumentRequest parses fenced markdown JSON and retries without thinkingConfig if 400 rejects thinking', async () => {
  resetAiExtractorRuntimeStateForTest();
  let calls = 0;
  let lastHadThinkingConfig = true;

  const result = await extractTasksFromDocumentRequest(
    {
      text: 'Công văn kiểm tra xử lý thinkingConfig và JSON markdown.',
      referenceDateIso: '2026-12-14',
      preferredModel: 'gemini-4-hydrogen',
    },
    {
      apiKey: 'AIza-demo-free',
      generateContent: async (input) => {
        calls += 1;
        lastHadThinkingConfig = Boolean(input.config.thinkingConfig);
        if (calls === 1) {
          const err = new Error('400 INVALID_ARGUMENT: thinkingConfig is not supported for this model');
          (err as { status?: number }).status = 400;
          throw err;
        }
        return {
          text: `\`\`\`json\n${makeValidGeminiResponseJson()}\n\`\`\``,
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 60, totalTokenCount: 160 },
        };
      },
    }
  );

  assert.equal(calls, 2);
  assert.equal(lastHadThinkingConfig, false);
  assert.equal(result.tasks.length, 1);

  const invalidArg = classifyGeminiUpstreamError(
    Object.assign(new Error('400 INVALID_ARGUMENT: Unable to process input image'), { status: 400 }),
    'gemini-4-hydrogen'
  );
  assert.equal(invalidArg.code, 'invalid_argument');
  assert.equal(invalidArg.statusCode, 400);

  const statusViaQuery = await handleAiApiRequest({
    method: 'GET',
    action: '/api/ai/status?model=gemini-3.5-flash-lite',
    runtime: 'express-node',
    env: { GEMINI_API_KEY: 'AIza-demo' },
  });
  assert.equal(statusViaQuery.status, 200);
  assert.equal((statusViaQuery.body as { activeModel: string }).activeModel, 'gemini-3.5-flash-lite');
  resetAiExtractorRuntimeStateForTest();
});

test('extractTasksFromDocumentRequest aborts stalled primary model and auto-falls back to Flash Lite', async () => {
  resetAiExtractorRuntimeStateForTest();
  const attemptedModels: string[] = [];

  const result = await extractTasksFromDocumentRequest(
    {
      preferredModel: 'auto',
      files: [
        {
          name: 'nghi-quyet.pdf',
          mimeType: 'application/pdf',
          base64Data: Buffer.from('%PDF-1.4\n%%EOF').toString('base64'),
        },
      ],
      text: '',
      referenceDateIso: '2026-12-14',
    },
    {
      apiKey: 'AIza-demo-free',
      modelTimeoutMs: 25,
      generateContent: async (input) => {
        attemptedModels.push(input.model);
        if (input.model === 'gemini-4-hydrogen') {
          await new Promise((resolve) => setTimeout(resolve, 120));
        }
        return {
          text: makeValidGeminiResponseJson(),
          usageMetadata: { promptTokenCount: 220, candidatesTokenCount: 80, totalTokenCount: 300 },
        };
      },
    }
  );

  assert.deepEqual(attemptedModels, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
  assert.equal(result.meta.modelUsed, 'gemini-3.5-flash-lite');
  assert.equal(result.meta.fallbackFrom, 'gemini-4-hydrogen');
  assert.equal(result.tasks.length, 1);
  resetAiExtractorRuntimeStateForTest();
});

test('diagnoseGeminiConnection normalizes "auto" model safely and preserves free_lite_auto routing after autoConfigureFreeGemini', async () => {
  resetAiExtractorRuntimeStateForTest();

  // 1) Diagnose with "auto" must never send literal "auto" to Gemini API
  let diagnosedModel = '';
  const diagAuto = await diagnoseGeminiConnection({
    apiKey: 'AIza-demo-free',
    model: 'auto',
    generateContent: async (input) => {
      diagnosedModel = input.model;
      return { text: '{"ok": true, "service": "gemini"}' };
    },
  });
  assert.equal(diagAuto.ok, true);
  assert.equal(diagnosedModel, 'gemini-4-hydrogen');
  assert.equal(diagAuto.model, 'gemini-4-hydrogen');

  // 2) Auto-configure verifies gemini-4-hydrogen, yet short text in auto mode still routes to Flash Lite
  await autoConfigureFreeGemini({
    apiKey: 'AIza-demo-free',
    generateContent: async () => ({ text: '{"ok": true, "service": "gemini"}' }),
  });

  let actualCalledModel = '';
  const shortTextRes = await extractTasksFromDocumentRequest(
    {
      preferredModel: 'auto',
      text: 'Giao Phòng Kinh tế rà soát tiến độ giải ngân trước 25/12/2026.',
      referenceDateIso: '2026-12-14',
    },
    {
      apiKey: 'AIza-demo-free',
      generateContent: async (input) => {
        actualCalledModel = input.model;
        return {
          text: makeValidGeminiResponseJson(),
          usageMetadata: { promptTokenCount: 110, candidatesTokenCount: 55, totalTokenCount: 165 },
        };
      },
    }
  );
  assert.equal(actualCalledModel, 'gemini-3.5-flash-lite');
  assert.equal(shortTextRes.meta.modelUsed, 'gemini-3.5-flash-lite');
  assert.equal(shortTextRes.meta.assignmentSource, 'free_lite_auto');

  // 3) Diagnose timeout aborts hung probe cleanly
  const timedOut = await diagnoseGeminiConnection({
    apiKey: 'AIza-demo-free',
    model: 'gemini-4-hydrogen',
    timeoutMs: 250,
    generateContent: async () => {
      await new Promise((resolve) => setTimeout(resolve, 320));
      return { text: '{"ok": true}' };
    },
  });
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.code, 'network_error');

  resetAiExtractorRuntimeStateForTest();
});

test('extractTasksFromDocumentRequest remembers 429 cooldown fallback and routes next PDF directly to Flash Lite', async () => {
  resetAiExtractorRuntimeStateForTest();
  const firstCalls: string[] = [];

  const first = await extractTasksFromDocumentRequest(
    {
      preferredModel: 'auto',
      files: [
        {
          name: 'ke-hoach-1.pdf',
          mimeType: 'application/pdf',
          base64Data: Buffer.from('%PDF-1.4\n%1\n%%EOF').toString('base64'),
        },
      ],
      text: '',
      referenceDateIso: '2026-12-14',
    },
    {
      apiKey: 'AIza-demo-free',
      now: () => 1_700_000_000_000,
      generateContent: async (input) => {
        firstCalls.push(input.model);
        if (input.model === 'gemini-4-hydrogen') {
          const err = new Error('429 RESOURCE_EXHAUSTED');
          (err as { status?: number }).status = 429;
          throw err;
        }
        return {
          text: makeValidGeminiResponseJson(),
          usageMetadata: { promptTokenCount: 140, candidatesTokenCount: 60, totalTokenCount: 200 },
        };
      },
    }
  );
  assert.deepEqual(firstCalls, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
  assert.equal(first.meta.modelUsed, 'gemini-3.5-flash-lite');
  assert.equal(first.meta.fallbackFrom, 'gemini-4-hydrogen');

  const secondCalls: string[] = [];
  const second = await extractTasksFromDocumentRequest(
    {
      preferredModel: 'auto',
      files: [
        {
          name: 'ke-hoach-2.pdf',
          mimeType: 'application/pdf',
          base64Data: Buffer.from('%PDF-1.4\n%2\n%%EOF').toString('base64'),
        },
      ],
      text: '',
      referenceDateIso: '2026-12-14',
    },
    {
      apiKey: 'AIza-demo-free',
      now: () => 1_700_000_060_000,
      generateContent: async (input) => {
        secondCalls.push(input.model);
        return {
          text: makeValidGeminiResponseJson(),
          usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 70, totalTokenCount: 220 },
        };
      },
    }
  );
  assert.deepEqual(secondCalls, ['gemini-3.5-flash-lite']);
  assert.equal(second.meta.modelUsed, 'gemini-3.5-flash-lite');

  resetAiExtractorRuntimeStateForTest();
});

