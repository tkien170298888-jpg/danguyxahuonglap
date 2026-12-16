import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBulkEditToSelectedDrafts,
  buildTargetPayloadFromDraft,
  buildTaskPayloadFromDraft,
  findPotentialDuplicateTargets,
  findPotentialDuplicateTasks,
  generateNextTaskCodes,
  isImageFileCandidate,
  normalizeExtractedTargetsResponse,
  normalizeExtractedTasksResponse,
  resolveUnitMatch,
  resolveUploadMimeType,
  validateDraftList,
  validateTargetDraftList,
  validateUploadCandidate,
} from './aiTaskParser.ts';
import type {
  TargetItem,
  TaskItem,
  UnitConfig,
  UserProfileRecord,
} from '../types/domain.ts';
import {
  AiExtractionHttpError,
  validateAndPrepareRequest,
} from '../../server/aiTaskExtractor.ts';

const SEED_UNITS: UnitConfig[] = [
  {
    id: 'unit_xa_01',
    code: 'DV-01',
    name: 'Ủy ban nhân dân xã',
    category: 'commune',
    isFocalAgency: false,
    headName: 'Test Head 1',
    headTitle: 'Thủ trưởng đơn vị',
    sortOrder: 1,
    active: true,
    ownerId: 'test',
    createdAtIso: '2026-11-01T08:00:00.000Z',
    updatedAtIso: '2026-12-01T08:00:00.000Z',
  },
  {
    id: 'unit_xa_02',
    code: 'DV-02',
    name: 'Công an xã',
    category: 'commune',
    isFocalAgency: true,
    headName: 'Test Head 2',
    headTitle: 'Trưởng đơn vị',
    sortOrder: 2,
    active: true,
    ownerId: 'test',
    createdAtIso: '2026-11-01T08:00:00.000Z',
    updatedAtIso: '2026-12-01T08:00:00.000Z',
  },
  {
    id: 'unit_xa_03',
    code: 'DV-03',
    name: 'Văn phòng Đảng ủy',
    category: 'commune',
    isFocalAgency: true,
    headName: 'Test Head 3',
    headTitle: 'Trưởng đơn vị',
    sortOrder: 3,
    active: true,
    ownerId: 'test',
    createdAtIso: '2026-11-01T08:00:00.000Z',
    updatedAtIso: '2026-12-01T08:00:00.000Z',
  },
  {
    id: 'unit_xa_05',
    code: 'DV-05',
    name: 'Phòng Kinh tế',
    category: 'commune',
    isFocalAgency: false,
    headName: 'Test Head 5',
    headTitle: 'Trưởng đơn vị',
    sortOrder: 5,
    active: true,
    ownerId: 'test',
    createdAtIso: '2026-11-01T08:00:00.000Z',
    updatedAtIso: '2026-12-01T08:00:00.000Z',
  },
  {
    id: 'unit_xa_13',
    code: 'DV-13',
    name: 'Ban Xây dựng Đảng',
    category: 'commune',
    isFocalAgency: true,
    headName: '',
    headTitle: 'Trưởng đơn vị',
    sortOrder: 13,
    active: true,
    ownerId: 'test',
    createdAtIso: '2026-11-01T08:00:00.000Z',
    updatedAtIso: '2026-12-01T08:00:00.000Z',
  },
  {
    id: 'unit_cb_04',
    code: 'CB-04',
    name: 'Chi bộ Thôn Cù Bai',
    category: 'party_cell',
    isFocalAgency: false,
    headName: '',
    headTitle: 'Bí thư Chi bộ',
    sortOrder: 19,
    active: true,
    ownerId: 'test',
    createdAtIso: '2026-11-01T08:00:00.000Z',
    updatedAtIso: '2026-12-01T08:00:00.000Z',
  },
];

const SEED_USERS: UserProfileRecord[] = [
  {
    uid: 'test_admin',
    displayName: 'Test Admin',
    email: 'admin@example.test',
    department: 'Văn phòng Đảng ủy',
    unitId: 'unit_xa_03',
    unitName: 'Văn phòng Đảng ủy',
    jobTitle: 'Chánh Văn phòng',
    role: 'admin',
    active: true,
    createdAtIso: '2026-11-01T08:00:00.000Z',
    updatedAtIso: '2026-12-01T08:00:00.000Z',
  },
  {
    uid: 'test_congan',
    displayName: 'Test Officer',
    email: 'congan@example.test',
    department: 'Công an xã',
    unitId: 'unit_xa_02',
    unitName: 'Công an xã',
    jobTitle: 'Trưởng Công an xã',
    role: 'member',
    active: true,
    createdAtIso: '2026-11-01T08:00:00.000Z',
    updatedAtIso: '2026-12-01T08:00:00.000Z',
  },
];

const SEED_TASKS: TaskItem[] = [
  {
    id: 'nv-test-01',
    code: 'NV-BTV-01',
    title:
      'Tổng hợp báo cáo định kỳ tháng về tình hình kinh tế - xã hội, tiến độ giải ngân vốn đầu tư công và rà soát công trình trường phổ thông nội trú liên cấp trên địa bàn xã.',
    source: 'Ban Thường vụ Đảng ủy',
    documentRef: '248-CV/ĐU ngày 29/10/2026',
    attachmentName: 'CV-248.pdf',
    field: 'Kinh tế - xã hội',
    unitId: 'unit_xa_01',
    leadUnit: 'Ủy ban nhân dân xã',
    unitCategory: 'commune',
    assigneeUid: '',
    assigneeName: '',
    coordinatingUnits: 'Phòng Kinh tế',
    focalAgency: 'Văn phòng Đảng ủy',
    primaryLeader: 'Bí thư Đảng ủy',
    leaderRole: 'Chỉ đạo trực tiếp',
    secondaryLeaders: '',
    weight: 2,
    deadline: '2026-12-17',
    completedDate: '',
    status: 'in_progress',
    progress: 45,
    resultSummary: '',
    ownerId: 'test',
    createdAtIso: '2026-12-01T08:15:00.000Z',
    updatedAtIso: '2026-12-09T01:14:00.000Z',
  },
];

const SEED_TARGETS: TargetItem[] = [
  {
    id: 'tg-test-term-1',
    category: 'kt_xh',
    periodType: 'term',
    periodLabel: 'Nhiệm kỳ 2025-2030',
    sourceDocument: 'NQ Đại hội',
    orderIndex: 1,
    name: 'Tốc độ tăng trưởng tổng giá trị sản phẩm bình quân giai đoạn 2025–2030',
    unit: '%/năm',
    planValue: '10,5%',
    actualValue: '9,8%',
    planNumeric: 10.5,
    actualNumeric: 9.8,
    unitId: 'unit_xa_01',
    leadUnit: 'Ủy ban nhân dân xã',
    note: '',
    ownerId: 'test',
    createdAtIso: '2026-11-01T08:00:00.000Z',
    updatedAtIso: '2026-12-09T09:31:00.000Z',
  },
  {
    id: 'tg-test-annual-1',
    category: 'kt_xh',
    periodType: 'annual',
    periodLabel: 'Năm 2026',
    sourceDocument: 'NQ 12-NQ/ĐU',
    orderIndex: 2,
    name: 'Tổng giá trị sản phẩm trên địa bàn',
    unit: 'Tỷ đồng',
    planValue: '240,887',
    actualValue: '198,420',
    planNumeric: 240.887,
    actualNumeric: 198.42,
    unitId: 'unit_xa_05',
    leadUnit: 'Phòng Kinh tế',
    note: '',
    ownerId: 'test',
    createdAtIso: '2026-11-01T08:00:00.000Z',
    updatedAtIso: '2026-12-09T09:31:00.000Z',
  },
];

test('validateUploadCandidate enforces supported file types and 25MB limit', () => {
  assert.equal(
    validateUploadCandidate({ name: 'cong-van-248.pdf', size: 2048, type: 'application/pdf' }).valid,
    true
  );
  assert.equal(
    validateUploadCandidate({ name: 'ke-hoach.docx', size: 4096 }).valid,
    true
  );
  assert.equal(
    validateUploadCandidate({ name: 'anh-chup.jpg', size: 1024, type: 'image/jpeg' }).valid,
    true
  );
  assert.equal(
    validateUploadCandidate({ name: 'bao-cao-lon.pdf', size: 24 * 1024 * 1024, type: 'application/pdf' }).valid,
    true
  );
  assert.equal(
    validateUploadCandidate({ name: 'bao-cao-max.pdf', size: 25 * 1024 * 1024, type: 'application/pdf' }).valid,
    true
  );

  const legacyDoc = validateUploadCandidate({
    name: 'van-ban-cu.doc',
    size: 1024,
    type: 'application/msword',
  });
  assert.equal(legacyDoc.valid, false);
  assert.match(legacyDoc.error || '', /\.doc/);

  const badExt = validateUploadCandidate({ name: 'script.exe', size: 512 });
  assert.equal(badExt.valid, false);

  const oversized = validateUploadCandidate({
    name: 'huge.pdf',
    size: 26 * 1024 * 1024,
  });
  assert.equal(oversized.valid, false);
  assert.match(oversized.error || '', /25 MB/);
});

test('isImageFileCandidate distinguishes page images from document files', () => {
  assert.equal(isImageFileCandidate({ name: 'trang1.jpg', type: 'image/jpeg' }), true);
  assert.equal(isImageFileCandidate({ name: 'trang2.PNG' }), true);
  assert.equal(isImageFileCandidate({ name: 'congvan.pdf', type: 'application/pdf' }), false);
  assert.equal(isImageFileCandidate({ name: 'baocao.docx' }), false);
});

test('generateNextTaskCodes avoids collisions with existing codes', () => {
  const codes = generateNextTaskCodes(
    ['NV-VB-01', 'NV-VB-03', 'NV-BTV-01'],
    3,
    'NV-VB'
  );
  assert.deepEqual(codes, ['NV-VB-04', 'NV-VB-05', 'NV-VB-06']);
});

test('resolveUnitMatch matches commune units and party cells accurately', () => {
  const exactCommune = resolveUnitMatch('Công an xã', SEED_UNITS);
  assert.equal(exactCommune.leadUnit, 'Công an xã');
  assert.equal(exactCommune.unitCategory, 'commune');
  assert.ok(exactCommune.unitId);

  const partialPartyCell = resolveUnitMatch('Chi bộ Thôn Cù Bai', SEED_UNITS);
  assert.equal(partialPartyCell.leadUnit, 'Chi bộ Thôn Cù Bai');
  assert.equal(partialPartyCell.unitCategory, 'party_cell');
});

test('normalizeExtractedTasksResponse maps catalogs, codes, and unit assignees cleanly', () => {
  const drafts = normalizeExtractedTasksResponse(
    {
      documentRef: '312-CV/ĐU ngày 12/11/2026',
      documentSummary: 'Đẩy mạnh chuyển đổi số và đảm bảo an ninh cơ sở.',
      source: 'Ban Thường vụ Đảng ủy',
      tasks: [
        {
          title: 'Triển khai số hóa hồ sơ đảng viên và cập nhật sổ tay điện tử',
          leadUnit: 'Ban Xây dựng Đảng',
          coordinatingUnits: 'Văn phòng Đảng ủy',
          focalAgency: 'Văn phòng Đảng ủy',
          primaryLeader: 'Phó Bí thư Thường trực',
          field: 'Chuyển đổi số - CCHC',
          deadline: '2026-12-20',
          weight: 2,
          resultSummary: 'Hoàn thành cập nhật 100% hồ sơ',
        },
        {
          title: 'Tuần tra bảo đảm an ninh trật tự dịp lễ cuối năm',
          leadUnit: 'Công an xã',
          coordinatingUnits: 'Ban Chỉ huy Quân sự xã',
          focalAgency: 'Công an xã',
          primaryLeader: 'Bí thư Đảng ủy',
          field: 'Quốc phòng - An ninh',
          deadline: 'invalid-date',
          weight: 3,
          resultSummary: '',
        },
      ],
    },
    {
      existingCodes: ['NV-VB-01'],
      units: SEED_UNITS,
      users: SEED_USERS,
      attachmentName: 'CV-312.pdf',
    }
  );

  assert.equal(drafts.length, 2);
  assert.equal(drafts[0].code, 'NV-VB-02');
  assert.equal(drafts[0].documentRef, '312-CV/ĐU ngày 12/11/2026');
  assert.equal(drafts[0].attachmentName, 'CV-312.pdf');
  assert.equal(drafts[0].weight, 2);
  assert.equal(drafts[0].deadline, '2026-12-20');

  assert.equal(drafts[1].code, 'NV-VB-03');
  assert.equal(drafts[1].leadUnit, 'Công an xã');
  assert.equal(drafts[1].deadline, '');
  assert.equal(drafts[1].weight, 3);

  const validationErrors = validateDraftList(drafts, ['NV-VB-01']);
  assert.deepEqual(validationErrors, {});

  const payload = buildTaskPayloadFromDraft(drafts[0]);
  assert.equal(payload.status, 'in_progress');
  assert.equal(payload.progress, 0);
  assert.equal(payload.code, 'NV-VB-02');
});

test('normalizeExtractedTargetsResponse and validateTargetDraftList build valid target payloads', () => {
  const targets = normalizeExtractedTargetsResponse(
    {
      documentRef: '265-TB/ĐU',
      documentSummary: 'Tóm tắt',
      source: 'Ban Thường vụ Đảng ủy',
      tasks: [],
      targets: [
        {
          category: 'ket_nap',
          name: 'Kết nạp đảng viên mới năm 2026',
          unit: 'Đảng viên',
          planValue: '12 đảng viên',
          actualValue: '10 đảng viên',
          planNumeric: 12,
          actualNumeric: 10,
          leadUnit: 'Ban Xây dựng Đảng',
          note: 'Đợt cuối năm',
        },
      ],
    },
    { units: SEED_UNITS, attachmentName: 'TB-265.pdf' }
  );

  assert.equal(targets.length, 1);
  assert.equal(targets[0].category, 'ket_nap');
  assert.equal(targets[0].leadUnit, 'Ban Xây dựng Đảng');
  assert.deepEqual(validateTargetDraftList(targets), {});

  const payload = buildTargetPayloadFromDraft(targets[0], 19);
  assert.equal(payload.orderIndex, 19);
  assert.equal(payload.planNumeric, 12);
  assert.equal(payload.actualNumeric, 10);
});

test('findPotentialDuplicateTasks and findPotentialDuplicateTargets detect existing records accurately', () => {
  const sampleTask = SEED_TASKS[0];
  const taskMatches = findPotentialDuplicateTasks(
    {
      title: sampleTask.title,
      documentRef: sampleTask.documentRef,
      leadUnit: sampleTask.leadUnit,
    },
    SEED_TASKS
  );
  assert.ok(taskMatches.length >= 1);
  assert.equal(taskMatches[0].code, sampleTask.code);
  assert.ok(taskMatches[0].similarity >= 90);

  const unrelatedTaskMatches = findPotentialDuplicateTasks(
    {
      title: 'Tổ chức giải bóng chuyền chào mừng ngày thành lập đoàn thanh niên xã',
      documentRef: '999-CV/ĐTN',
      leadUnit: 'Đoàn Thanh niên xã',
    },
    SEED_TASKS
  );
  assert.equal(unrelatedTaskMatches.length, 0);

  const sampleTarget = SEED_TARGETS[0];
  const targetMatches = findPotentialDuplicateTargets(
    { name: sampleTarget.name, leadUnit: sampleTarget.leadUnit },
    SEED_TARGETS
  );
  assert.ok(targetMatches.length >= 1);
  assert.equal(targetMatches[0].targetId, sampleTarget.id);
});

test('applyBulkEditToSelectedDrafts updates only selected drafts and syncs default unit assignee', () => {
  const drafts = normalizeExtractedTasksResponse(
    {
      documentRef: '265-TB/ĐU',
      documentSummary: 'Kết luận',
      source: 'Ban Thường vụ Đảng ủy',
      tasks: [
        {
          title: 'Nhiệm vụ 1 rà soát hồ sơ',
          leadUnit: 'Văn phòng Đảng ủy',
          coordinatingUnits: '',
          focalAgency: 'Văn phòng Đảng ủy',
          primaryLeader: 'Bí thư Đảng ủy',
          field: 'Kinh tế - xã hội',
          deadline: '',
          weight: 1,
          resultSummary: '',
        },
        {
          title: 'Nhiệm vụ 2 không được chọn',
          leadUnit: 'Văn phòng Đảng ủy',
          coordinatingUnits: '',
          focalAgency: 'Văn phòng Đảng ủy',
          primaryLeader: 'Bí thư Đảng ủy',
          field: 'Kinh tế - xã hội',
          deadline: '',
          weight: 1,
          resultSummary: '',
        },
      ],
    },
    { existingCodes: [], units: SEED_UNITS, users: SEED_USERS }
  );

  drafts[1].selected = false;
  const congAnUnit = SEED_UNITS.find((u) => u.name === 'Công an xã');
  assert.ok(congAnUnit);

  const updated = applyBulkEditToSelectedDrafts(
    drafts,
    {
      unitId: congAnUnit.id,
      primaryLeader: 'Phó Bí thư, Chủ tịch UBND xã',
      deadline: '2026-12-28',
      weight: 3,
    },
    SEED_UNITS,
    SEED_USERS
  );

  assert.equal(updated[0].leadUnit, 'Công an xã');
  assert.equal(updated[0].primaryLeader, 'Phó Bí thư, Chủ tịch UBND xã');
  assert.equal(updated[0].deadline, '2026-12-28');
  assert.equal(updated[0].weight, 3);
  assert.ok(updated[0].assigneeName);

  // Unselected item remains untouched
  assert.equal(updated[1].leadUnit, 'Văn phòng Đảng ủy');
  assert.equal(updated[1].weight, 1);
});

test('validateDraftList flags duplicate and conflicting codes on selected items', () => {
  const drafts = normalizeExtractedTasksResponse(
    {
      documentRef: '100-KH/ĐU',
      documentSummary: 'Kế hoạch',
      source: 'Thường trực Đảng ủy',
      tasks: [
        {
          title: 'Nhiệm vụ A đủ độ dài hợp lệ',
          leadUnit: 'Văn phòng Đảng ủy',
          coordinatingUnits: '',
          focalAgency: 'Văn phòng Đảng ủy',
          primaryLeader: 'Bí thư Đảng ủy',
          field: 'Kinh tế - xã hội',
          deadline: '2026-12-15',
          weight: 1,
          resultSummary: '',
        },
        {
          title: 'Nhiệm vụ B đủ độ dài hợp lệ',
          leadUnit: 'Phòng Kinh tế',
          coordinatingUnits: '',
          focalAgency: 'Văn phòng Đảng ủy',
          primaryLeader: 'Bí thư Đảng ủy',
          field: 'Kinh tế - xã hội',
          deadline: '2026-12-16',
          weight: 1,
          resultSummary: '',
        },
      ],
    },
    { existingCodes: [], units: SEED_UNITS, users: SEED_USERS }
  );

  drafts[0].code = 'NV-EXIST';
  drafts[1].code = 'NV-EXIST';
  const errors = validateDraftList(drafts, ['NV-EXIST']);
  assert.ok(errors[drafts[0].draftId]?.code);
  assert.ok(errors[drafts[1].draftId]?.code);
});

test('server validateAndPrepareRequest handles multi-page files array and rejects >8 files or bad mime', () => {
  assert.throws(() => validateAndPrepareRequest({}), AiExtractionHttpError);

  assert.throws(
    () =>
      validateAndPrepareRequest({
        file: {
          name: 'bad.zip',
          mimeType: 'application/zip',
          base64Data: Buffer.from('hello').toString('base64'),
        },
      }),
    (err: unknown) =>
      err instanceof AiExtractionHttpError && err.statusCode === 400
  );

  const validMulti = validateAndPrepareRequest({
    files: [
      {
        name: 'trang-1.png',
        mimeType: 'image/png',
        base64Data: Buffer.from('page1').toString('base64'),
      },
      {
        name: 'trang-2.jpg',
        mimeType: 'image/jpeg',
        base64Data: Buffer.from('page2').toString('base64'),
      },
    ],
    includeTargets: true,
    referenceDateIso: '2026-12-10',
  });
  assert.equal(validMulti.files.length, 2);
  assert.equal(validMulti.includeTargets, true);

  assert.throws(
    () =>
      validateAndPrepareRequest({
        files: Array.from({ length: 9 }, (_, i) => ({
          name: `trang-${i + 1}.png`,
          mimeType: 'image/png',
          base64Data: Buffer.from('p').toString('base64'),
        })),
      }),
    (err: unknown) =>
      err instanceof AiExtractionHttpError && err.statusCode === 400
  );

  const prepared = validateAndPrepareRequest({
    text: 'Giao Phòng Kinh tế rà soát tiến độ giải ngân vốn đầu tư công trước ngày 25/12/2026.',
    referenceDateIso: '2026-12-10',
    unitNames: ['Phòng Kinh tế'],
  });
  assert.equal(prepared.referenceDateIso, '2026-12-10');
  assert.equal(prepared.fileBuffer, null);
  assert.ok(prepared.rawText.includes('Phòng Kinh tế'));
});

test('validateUploadCandidate and resolveUploadMimeType accept Excel (.xlsx, .xls) and CSV files', () => {
  assert.equal(
    validateUploadCandidate({ name: 'chi-tieu-2026.xlsx', size: 8192 }).valid,
    true
  );
  assert.equal(
    validateUploadCandidate({ name: 'bao-cao.xls', size: 4096 }).valid,
    true
  );
  assert.equal(
    validateUploadCandidate({ name: 'bang-chi-tieu.csv', size: 2048 }).valid,
    true
  );

  assert.equal(
    resolveUploadMimeType({ name: 'chi-tieu-2026.xlsx' }),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  assert.equal(
    resolveUploadMimeType({ name: 'bao-cao.xls' }),
    'application/vnd.ms-excel'
  );
  assert.equal(
    resolveUploadMimeType({ name: 'bang-chi-tieu.csv' }),
    'text/csv'
  );
});

test('findPotentialDuplicateTargets prevents cross-period and cross-year false merges', () => {
  const annualTarget = SEED_TARGETS.find(
    (t) => t.periodType === 'annual' && t.periodLabel === 'Năm 2026'
  );
  assert.ok(annualTarget);

  const samePeriodMatches = findPotentialDuplicateTargets(
    {
      name: annualTarget.name,
      leadUnit: annualTarget.leadUnit,
      category: annualTarget.category,
      periodType: 'annual',
      periodLabel: 'Năm 2026',
    },
    SEED_TARGETS
  );
  assert.ok(samePeriodMatches.length >= 1);
  assert.equal(samePeriodMatches[0].targetId, annualTarget.id);
  assert.ok(samePeriodMatches[0].similarity >= 65);

  const crossPeriodMatches = findPotentialDuplicateTargets(
    {
      name: annualTarget.name,
      leadUnit: annualTarget.leadUnit,
      category: annualTarget.category,
      periodType: 'term',
      periodLabel: 'Nhiệm kỳ 2025-2030',
    },
    SEED_TARGETS
  );
  assert.equal(
    crossPeriodMatches.some((m) => m.targetId === annualTarget.id),
    false
  );

  const crossYearMatches = findPotentialDuplicateTargets(
    {
      name: annualTarget.name,
      leadUnit: annualTarget.leadUnit,
      category: annualTarget.category,
      periodType: 'annual',
      periodLabel: 'Năm 2027',
    },
    SEED_TARGETS
  );
  assert.equal(
    crossYearMatches.some((m) => m.targetId === annualTarget.id),
    false
  );
});

test('normalizeExtractedTargetsResponse auto-matches existing target for update and preserves existing plan when omitted', () => {
  const existing = SEED_TARGETS.find(
    (t) => t.periodType === 'annual' && t.planNumeric > 0
  );
  assert.ok(existing);

  const drafts = normalizeExtractedTargetsResponse(
    {
      documentRef: '118-BC/UBND ngày 10/12/2026',
      documentSummary: 'Báo cáo kết quả thực hiện chỉ tiêu cuối năm.',
      source: 'UBND xã',
      tasks: [],
      targets: [
        {
          category: existing.category,
          periodType: existing.periodType,
          periodLabel: existing.periodLabel,
          sourceDocument: '118-BC/UBND',
          name: existing.name,
          unit: '',
          planValue: '',
          actualValue: `${existing.planNumeric + 5} ${existing.unit}`.trim(),
          planNumeric: 0,
          actualNumeric: existing.planNumeric + 5,
          leadUnit: existing.leadUnit,
          note: 'Cập nhật từ báo cáo tháng 12',
        },
        {
          category: 'nq_57',
          periodType: 'adhoc',
          periodLabel: 'Đợt cao điểm Q1/2027',
          sourceDocument: '118-BC/UBND',
          name: 'Tỷ lệ định danh điện tử mức độ 2 cho hộ sản xuất kinh doanh mới',
          unit: '%',
          planValue: '100%',
          actualValue: '45%',
          planNumeric: 100,
          actualNumeric: 45,
          leadUnit: 'Công an xã',
          note: 'Chỉ tiêu giao bổ sung',
        },
      ],
    },
    {
      units: SEED_UNITS,
      existingTargets: SEED_TARGETS,
      attachmentName: 'BC-118.xlsx',
    }
  );

  assert.equal(drafts.length, 2);
  assert.equal(drafts[0].actionMode, 'update');
  assert.equal(drafts[0].matchedTargetId, existing.id);
  assert.ok(drafts[0].matchSimilarity >= 65);
  assert.equal(drafts[0].planValue, existing.planValue);
  assert.equal(Number(drafts[0].planNumeric), existing.planNumeric);
  assert.equal(drafts[0].unit, existing.unit);
  assert.equal(Number(drafts[0].actualNumeric), existing.planNumeric + 5);

  assert.equal(drafts[1].actionMode, 'create');
  assert.equal(drafts[1].matchedTargetId, '');
  assert.equal(drafts[1].periodType, 'adhoc');
  assert.equal(drafts[1].periodLabel, 'Đợt cao điểm Q1/2027');
});
