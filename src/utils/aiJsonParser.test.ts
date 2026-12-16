import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAiExtractionJsonText } from './aiJsonParser';

test('parseAiExtractionJsonText parses fenced markdown JSON with surrounding prose', () => {
  const raw = `Dưới đây là kết quả bóc tách văn bản theo mẫu bạn yêu cầu:

\`\`\`json
{
  "documentRef": "286-TB/ĐU",
  "documentSummary": "Kết luận hội nghị tháng 12",
  "source": "Ban Thường vụ Đảng ủy",
  "tasks": [
    {
      "title": "Rà soát hộ nghèo, cận nghèo cuối năm 2026",
      "leadUnit": "UBND xã",
      "deadline": "2026-12-25",
      "weight": 2
    },
  ],
  "targets": [],
}
\`\`\`

Chúc bạn làm việc hiệu quả!`;

  const parsed = parseAiExtractionJsonText(raw);
  assert.equal(parsed.documentRef, '286-TB/ĐU');
  assert.ok(Array.isArray(parsed.tasks));
  assert.equal((parsed.tasks as Array<{ title: string }>)[0].title, 'Rà soát hộ nghèo, cận nghèo cuối năm 2026');
});

test('parseAiExtractionJsonText extracts balanced JSON object inside prose without code fences', () => {
  const raw =
    'Kết quả phân tích: {"documentRef":"12-CV/ĐU","tasks":[{"title":"Báo cáo tổng kết quý IV, năm 2026"}]} Hết nội dung.';
  const parsed = parseAiExtractionJsonText(raw);
  assert.equal(parsed.documentRef, '12-CV/ĐU');
  assert.equal((parsed.tasks as Array<{ title: string }>).length, 1);
});

test('parseAiExtractionJsonText wraps top-level array into tasks or targets cleanly', () => {
  const rawTargets = '[{"category":"kt_xh","name":"Tỷ lệ che phủ rừng","planNumeric":68}]';
  const parsedTargets = parseAiExtractionJsonText(rawTargets);
  assert.equal((parsedTargets.targets as unknown[]).length, 1);
  assert.equal((parsedTargets.tasks as unknown[]).length, 0);

  const rawTasks = '[{"title":"Triển khai chuyển đổi số toàn xã"}]';
  const parsedTasks = parseAiExtractionJsonText(rawTasks);
  assert.equal((parsedTasks.tasks as unknown[]).length, 1);
  assert.equal((parsedTasks.targets as unknown[]).length, 0);
});

test('parseAiExtractionJsonText rejects empty or invalid input with clear error', () => {
  assert.throws(() => parseAiExtractionJsonText('   '), /trống/i);
  assert.throws(() => parseAiExtractionJsonText('Đây chỉ là chữ thường không có JSON.'), /JSON/i);
});
