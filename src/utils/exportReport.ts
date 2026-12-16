import { TARGET_PERIOD_META, TargetItem, TaskItem } from '../types/domain';
import { computeTargetRate, formatVnDate, getDerivedTaskStatus, getStatusLabel } from './taskLogic';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportTasksToWord(tasks: TaskItem[], referenceDateIso: string): void {
  const rowsHtml = tasks
    .map((task, idx) => {
      const derived = getDerivedTaskStatus(task, referenceDateIso);
      return [
        '<tr>',
        `<td style="text-align:center;">${idx + 1}</td>`,
        `<td><strong>${escapeHtml(task.code)}</strong></td>`,
        `<td><div>${escapeHtml(task.title)}</div><div style="font-size:11px;color:#555;">VB: ${escapeHtml(task.documentRef || '—')} · ${escapeHtml(task.field)}</div></td>`,
        `<td>${escapeHtml(task.leadUnit)}</td>`,
        `<td>${escapeHtml(task.primaryLeader)}</td>`,
        `<td style="text-align:center;">${escapeHtml(formatVnDate(task.deadline))}</td>`,
        `<td style="text-align:center;">${task.progress}%</td>`,
        `<td>${escapeHtml(getStatusLabel(derived))}</td>`,
        '</tr>',
      ].join('');
    })
    .join('');

  const html = [
    '<!doctype html>',
    '<html lang="vi"><head><meta charset="utf-8" />',
    '<title>Báo cáo theo dõi nhiệm vụ Đảng ủy xã Hướng Lập</title>',
    '<style>body{font-family:Georgia,serif;font-size:13pt;line-height:1.45;}table{width:100%;border-collapse:collapse;margin-top:14px;}th,td{border:1px solid #333;padding:6px 8px;vertical-align:top;font-size:11pt;}th{background:#f3ece8;font-weight:bold;}</style>',
    '</head><body>',
    '<div style="display:flex;justify-content:space-between;text-align:center;margin-bottom:14px;">',
    '<div><div>ĐẢNG BỘ TỈNH QUẢNG TRỊ</div><div><strong>ĐẢNG ỦY XÃ HƯỚNG LẬP</strong></div></div>',
    `<div><div><strong>BÁO CÁO TỔNG HỢP NHIỆM VỤ</strong></div><div><em>Ngày ${escapeHtml(formatVnDate(referenceDateIso))}</em></div></div>`,
    '</div>',
    `<p>Tổng số nhiệm vụ trong danh sách xuất: <strong>${tasks.length}</strong></p>`,
    '<table><thead><tr><th>STT</th><th>Mã NV</th><th>Nội dung nhiệm vụ</th><th>Đơn vị chủ trì</th><th>Thường trực phụ trách</th><th>Hạn hoàn thành</th><th>Tiến độ</th><th>Tình trạng</th></tr></thead>',
    `<tbody>${rowsHtml}</tbody></table></body></html>`,
  ].join('');

  const blob = new Blob(['\ufeff', html], { type: 'application/msword;charset=utf-8' });
  triggerDownload(blob, `bao-cao-nhiem-vu-huong-lap-${referenceDateIso}.doc`);
}

export function exportTasksToCsv(tasks: TaskItem[], referenceDateIso: string): void {
  const headers = [
    'Mã NV',
    'Nội dung nhiệm vụ',
    'Nguồn giao',
    'Văn bản giao',
    'Lĩnh vực',
    'Đơn vị chủ trì',
    'Cơ quan đầu mối',
    'Thường trực phụ trách',
    'Hạn hoàn thành',
    'Tiến độ (%)',
    'Tình trạng',
    'Kết quả thực hiện',
  ];

  const escapeCsv = (val: string | number) => {
    const str = String(val ?? '');
    if (/[",\n]/.test(str)) {
      return `"${str.replaceAll('"', '""')}"`;
    }
    return str;
  };

  const lines = [
    headers.map(escapeCsv).join(','),
    ...tasks.map((task) =>
      [
        task.code,
        task.title,
        task.source,
        task.documentRef,
        task.field,
        task.leadUnit,
        task.focalAgency,
        task.primaryLeader,
        formatVnDate(task.deadline),
        task.progress,
        getStatusLabel(getDerivedTaskStatus(task, referenceDateIso)),
        task.resultSummary,
      ]
        .map(escapeCsv)
        .join(',')
    ),
  ];

  const blob = new Blob(['\ufeff', lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  triggerDownload(blob, `danh-sach-nhiem-vu-huong-lap-${referenceDateIso}.csv`);
}

export function exportTargetsToWord(
  title: string,
  targets: TargetItem[],
  referenceDateIso: string
): void {
  const rowsHtml = targets
    .map((item) => {
      const rate = computeTargetRate(item);
      const periodMeta = TARGET_PERIOD_META[item.periodType]?.shortLabel ?? 'Năm';
      const periodText = item.periodLabel || periodMeta;
      return [
        '<tr>',
        `<td style="text-align:center;">${item.orderIndex}</td>`,
        `<td><strong>${escapeHtml(item.name)}</strong>${item.sourceDocument ? `<div style="font-size:10pt;color:#555;">Căn cứ: ${escapeHtml(item.sourceDocument)}</div>` : ''}</td>`,
        `<td><div>${escapeHtml(periodMeta)}</div><div style="font-size:10pt;color:#555;">${escapeHtml(periodText)}</div></td>`,
        `<td>${escapeHtml(item.unit || '—')}</td>`,
        `<td>${escapeHtml(item.planValue || '—')}</td>`,
        `<td>${escapeHtml(item.actualValue || '—')}</td>`,
        `<td style="text-align:center;">${rate !== null ? `${rate}%` : '—'}</td>`,
        `<td>${escapeHtml(item.note || '—')}</td>`,
        '</tr>',
      ].join('');
    })
    .join('');

  const html = [
    '<!doctype html>',
    '<html lang="vi"><head><meta charset="utf-8" />',
    `<title>${escapeHtml(title)}</title>`,
    '<style>body{font-family:Georgia,serif;font-size:13pt;}table{width:100%;border-collapse:collapse;margin-top:14px;}th,td{border:1px solid #333;padding:6px 8px;font-size:11pt;vertical-align:top;}th{background:#f3ece8;font-weight:bold;}</style>',
    '</head><body>',
    `<h2 style="text-align:center;">${escapeHtml(title.toUpperCase())}</h2>`,
    `<p style="text-align:center;"><em>Đảng ủy xã Hướng Lập · Số liệu ngày ${escapeHtml(formatVnDate(referenceDateIso))}</em></p>`,
    '<table><thead><tr><th>STT</th><th>Chỉ tiêu</th><th>Kỳ / Mốc</th><th>Đơn vị tính</th><th>Kế hoạch</th><th>Hoàn thành</th><th>Tỷ lệ đạt</th><th>Ghi chú</th></tr></thead>',
    `<tbody>${rowsHtml}</tbody></table></body></html>`,
  ].join('');

  const blob = new Blob(['\ufeff', html], { type: 'application/msword;charset=utf-8' });
  triggerDownload(blob, `bao-cao-chi-tieu-huong-lap-${referenceDateIso}.doc`);
}

export function exportExtractedReviewToWord(params: {
  documentRef: string;
  documentSummary: string;
  source: string;
  referenceDateIso: string;
  tasks: Array<{
    code: string;
    title: string;
    leadUnit: string;
    primaryLeader: string;
    deadline: string;
    field: string;
    resultSummary?: string;
  }>;
  targets?: Array<{
    categoryLabel: string;
    name: string;
    unit: string;
    planValue: string;
    actualValue: string;
    leadUnit: string;
  }>;
}): void {
  const taskRows = params.tasks
    .map(
      (t, idx) =>
        `<tr><td style="text-align:center;">${idx + 1}</td><td><strong>${escapeHtml(t.code)}</strong></td><td><div>${escapeHtml(t.title)}</div>${t.resultSummary ? `<div style="font-size:10.5pt;color:#444;">Sản phẩm/Ghi chú: ${escapeHtml(t.resultSummary)}</div>` : ''}</td><td>${escapeHtml(t.leadUnit)}</td><td>${escapeHtml(t.primaryLeader)}</td><td style="text-align:center;">${escapeHtml(t.deadline ? formatVnDate(t.deadline) : 'Chưa đặt')}</td></tr>`
    )
    .join('');

  const targetsHtml =
    params.targets && params.targets.length > 0
      ? `<h3>II. Danh sách chỉ tiêu phát triển trích xuất (${params.targets.length})</h3><table><thead><tr><th>STT</th><th>Nhóm</th><th>Tên chỉ tiêu</th><th>Đơn vị tính</th><th>Kế hoạch</th><th>Hiện đạt</th><th>Đơn vị phụ trách</th></tr></thead><tbody>${params.targets
          .map(
            (tg, idx) =>
              `<tr><td style="text-align:center;">${idx + 1}</td><td>${escapeHtml(tg.categoryLabel)}</td><td><strong>${escapeHtml(tg.name)}</strong></td><td>${escapeHtml(tg.unit || '—')}</td><td>${escapeHtml(tg.planValue || '—')}</td><td>${escapeHtml(tg.actualValue || '—')}</td><td>${escapeHtml(tg.leadUnit || '—')}</td></tr>`
          )
          .join('')}</tbody></table>`
      : '';

  const html = [
    '<!doctype html>',
    '<html lang="vi"><head><meta charset="utf-8" />',
    '<title>Biên bản bóc tách văn bản AI - Đảng ủy xã Hướng Lập</title>',
    '<style>body{font-family:Georgia,serif;font-size:12.5pt;line-height:1.45;}h2,h3{margin-top:14px;margin-bottom:6px;}table{width:100%;border-collapse:collapse;margin-top:8px;margin-bottom:14px;}th,td{border:1px solid #333;padding:6px 8px;vertical-align:top;font-size:11pt;}th{background:#f3ece8;font-weight:bold;}</style>',
    '</head><body>',
    '<div style="display:flex;justify-content:space-between;text-align:center;margin-bottom:12px;">',
    '<div><div>ĐẢNG BỘ TỈNH QUẢNG TRỊ</div><div><strong>ĐẢNG ỦY XÃ HƯỚNG LẬP</strong></div></div>',
    `<div><div><strong>BẢNG RÀ SOÁT NHIỆM VỤ BÓC TÁCH TỪ VĂN BẢN</strong></div><div><em>Ngày ${escapeHtml(formatVnDate(params.referenceDateIso))}</em></div></div>`,
    '</div>',
    `<p><strong>Số ký hiệu văn bản:</strong> ${escapeHtml(params.documentRef || 'Chưa xác định')} · <strong>Nguồn giao:</strong> ${escapeHtml(params.source || '—')}</p>`,
    params.documentSummary
      ? `<p><strong>Tóm tắt nội dung:</strong> ${escapeHtml(params.documentSummary)}</p>`
      : '',
    `<h3>I. Danh sách nhiệm vụ hành chính (${params.tasks.length})</h3>`,
    '<table><thead><tr><th>STT</th><th>Mã NV</th><th>Nội dung nhiệm vụ</th><th>Đơn vị chủ trì</th><th>Thường trực phụ trách</th><th>Hạn hoàn thành</th></tr></thead>',
    `<tbody>${taskRows || '<tr><td colspan="6" style="text-align:center;">Không có nhiệm vụ nào được chọn.</td></tr>'}</tbody></table>`,
    targetsHtml,
    '</body></html>',
  ].join('');

  const blob = new Blob(['\ufeff', html], { type: 'application/msword;charset=utf-8' });
  const safeRef = (params.documentRef || 'van-ban')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  triggerDownload(
    blob,
    `boc-tach-${safeRef || 'van-ban'}-${params.referenceDateIso}.doc`
  );
}
