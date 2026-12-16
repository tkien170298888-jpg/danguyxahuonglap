export type QuickDeadlinePreset = '3d' | '7d' | '15d' | 'eom';

export interface DeadlineDeltaInfo {
  label: string;
  tone: 'overdue' | 'soon' | 'normal' | 'none';
  daysRemaining: number | null;
}

export const TASK_PRIORITY_OPTIONS: ReadonlyArray<{
  weight: 1 | 2 | 3;
  label: string;
  shortNote: string;
  multiplier: string;
}> = [
  { weight: 1, label: 'Thường xuyên', shortNote: 'Tiêu chuẩn', multiplier: '×1' },
  { weight: 2, label: 'Trọng tâm', shortNote: 'Ưu tiên cao', multiplier: '×2' },
  { weight: 3, label: 'Đột xuất / Khẩn', shortNote: 'Xử lý gấp', multiplier: '×3' },
];

export const QUICK_DEADLINE_PRESETS: ReadonlyArray<{
  id: QuickDeadlinePreset;
  label: string;
}> = [
  { id: '3d', label: '+3 ngày' },
  { id: '7d', label: '+7 ngày' },
  { id: '15d', label: '+15 ngày' },
  { id: 'eom', label: 'Cuối tháng' },
];

const SOURCE_CODE_PREFIX_RULES: ReadonlyArray<{ match: RegExp; prefix: string }> = [
  { match: /ban thường vụ tỉnh ủy/i, prefix: 'NV-BTVTU' },
  { match: /ban thường vụ đảng ủy/i, prefix: 'NV-BTV' },
  { match: /thường trực tỉnh ủy/i, prefix: 'NV-TTTU' },
  { match: /thường trực đảng ủy/i, prefix: 'NV-TT' },
  { match: /phó bí thư/i, prefix: 'NV-PBT' },
  { match: /bí thư tỉnh ủy/i, prefix: 'NV-BTTU' },
  { match: /bí thư đảng ủy/i, prefix: 'NV-BT' },
  { match: /ban chấp hành/i, prefix: 'NV-BCH' },
  { match: /ban tổ chức/i, prefix: 'NV-BTC' },
  { match: /văn phòng tỉnh ủy/i, prefix: 'NV-VPTU' },
  { match: /ban nội chính/i, prefix: 'NV-BNC' },
];

export function resolveTaskCodePrefix(source: string): string {
  const normalized = String(source || '').trim();
  for (const rule of SOURCE_CODE_PREFIX_RULES) {
    if (rule.match.test(normalized)) {
      return rule.prefix;
    }
  }
  return 'NV-DU';
}

export function suggestNextTaskCode(
  source: string,
  existingCodes: readonly string[]
): string {
  const prefix = resolveTaskCodePrefix(source);
  const matcher = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)$`, 'i');
  let maxNumber = 0;

  for (const raw of existingCodes) {
    const match = String(raw || '').trim().match(matcher);
    if (!match) continue;
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed > maxNumber) {
      maxNumber = parsed;
    }
  }

  return `${prefix}-${String(maxNumber + 1).padStart(2, '0')}`;
}

function parseIsoDateParts(isoDate: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (!match) return null;
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

function formatUtcDateIso(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function computeQuickDeadlineIso(
  referenceDateIso: string,
  preset: QuickDeadlinePreset
): string {
  const parsed = parseIsoDateParts(referenceDateIso);
  const base = parsed
    ? new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day))
    : new Date();

  if (preset === '3d' || preset === '7d' || preset === '15d') {
    const deltaDays = preset === '3d' ? 3 : preset === '7d' ? 7 : 15;
    base.setUTCDate(base.getUTCDate() + deltaDays);
    return formatUtcDateIso(base);
  }

  // End of current month; if already on the last day of the month, advance to end of next month
  const endOfCurrentMonth = new Date(
    Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0)
  );
  if (endOfCurrentMonth.getUTCDate() === base.getUTCDate()) {
    const endOfNextMonth = new Date(
      Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 2, 0)
    );
    return formatUtcDateIso(endOfNextMonth);
  }
  return formatUtcDateIso(endOfCurrentMonth);
}

export function describeDeadlineDelta(
  deadlineIso: string,
  referenceDateIso: string
): DeadlineDeltaInfo {
  const deadlineParts = parseIsoDateParts(deadlineIso);
  const refParts = parseIsoDateParts(referenceDateIso);
  if (!deadlineParts || !refParts) {
    return { label: 'Chưa thiết lập hạn hoàn thành', tone: 'none', daysRemaining: null };
  }

  const deadlineMs = Date.UTC(
    deadlineParts.year,
    deadlineParts.month - 1,
    deadlineParts.day
  );
  const refMs = Date.UTC(refParts.year, refParts.month - 1, refParts.day);
  const diffDays = Math.round((deadlineMs - refMs) / 86_400_000);

  if (diffDays < 0) {
    return {
      label: `Đã quá hạn ${Math.abs(diffDays)} ngày`,
      tone: 'overdue',
      daysRemaining: diffDays,
    };
  }
  if (diffDays === 0) {
    return {
      label: 'Hạn cuối là hôm nay',
      tone: 'soon',
      daysRemaining: 0,
    };
  }
  if (diffDays <= 3) {
    return {
      label: `Còn ${diffDays} ngày (Sắp đến hạn)`,
      tone: 'soon',
      daysRemaining: diffDays,
    };
  }
  return {
    label: `Còn ${diffDays} ngày để thực hiện`,
    tone: 'normal',
    daysRemaining: diffDays,
  };
}
