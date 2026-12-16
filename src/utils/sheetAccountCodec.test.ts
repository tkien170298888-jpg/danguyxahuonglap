import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeAccountsFromSheetRows,
  encodeAccountsToSheetRows,
  formatAccountStatusCell,
  formatRolesCell,
  isValidAccountIdentifier,
  isValidAppsScriptWebAppUrl,
  parseAccountStatusCell,
  parseRolesCell,
  type SheetAccountRecord,
} from './sheetAccountCodec.ts';

test('parseRolesCell and formatRolesCell round-trip multiple roles accurately', () => {
  const formatted = formatRolesCell(['leader', 'unit_leader', 'admin']);
  assert.ok(formatted.includes('Quản trị viên'));
  assert.ok(formatted.includes('Lãnh đạo Đảng ủy'));
  assert.ok(formatted.includes('Lãnh đạo đơn vị'));

  const parsed = parseRolesCell(formatted);
  assert.deepEqual(parsed, ['admin', 'leader', 'unit_leader']);

  assert.deepEqual(parseRolesCell('unit_leader, member'), ['unit_leader', 'member']);
  assert.deepEqual(parseRolesCell(''), ['member']);
});

test('parseAccountStatusCell parses active, pending, and locked Vietnamese/English states', () => {
  assert.deepEqual(parseAccountStatusCell('Hoạt động'), { status: 'active', active: true });
  assert.deepEqual(parseAccountStatusCell('Chờ cấp quyền'), { status: 'pending', active: false });
  assert.deepEqual(parseAccountStatusCell('Tạm khóa'), { status: 'locked', active: false });
  assert.deepEqual(parseAccountStatusCell(''), { status: 'pending', active: false });
  assert.equal(formatAccountStatusCell('active'), 'Hoạt động');
  assert.equal(formatAccountStatusCell('pending'), 'Chờ cấp quyền');
  assert.equal(formatAccountStatusCell('locked'), 'Tạm khóa');
});

test('encodeAccountsToSheetRows and decodeAccountsFromSheetRows preserve scrypt hashes and root admin status', () => {
  const sample: SheetAccountRecord[] = [
    {
      uid: 'acc_root_1',
      email: 'quantri@huonglap.gov.vn',
      displayName: 'Nguyễn Văn Quản Trị',
      unitId: 'unit_xa_03',
      unitName: 'Văn phòng Đảng ủy',
      jobTitle: 'Chánh Văn phòng',
      role: 'admin',
      roles: ['admin', 'unit_leader'],
      status: 'active',
      active: true,
      passwordHash: 'scrypt$0011223344556677$aabbccddeeff00112233445566778899',
      isRootAdmin: true,
      note: 'Quản trị gốc',
      createdAtIso: '2026-12-01T00:00:00.000Z',
      updatedAtIso: '2026-12-01T00:00:00.000Z',
    },
    {
      uid: 'acc_pending_2',
      email: 'canbo@huonglap.gov.vn',
      displayName: 'Trần Thị Cán Bộ',
      unitId: 'unit_xa_05',
      unitName: 'Phòng Kinh tế',
      jobTitle: 'Chuyên viên',
      role: 'member',
      roles: ['member'],
      status: 'pending',
      active: false,
      passwordHash: 'scrypt$9988776655443322$ffeeddccbbaa99887766554433221100',
      isRootAdmin: false,
      note: '',
      createdAtIso: '2026-12-02T00:00:00.000Z',
      updatedAtIso: '2026-12-02T00:00:00.000Z',
    },
  ];

  const rows = encodeAccountsToSheetRows(sample);
  assert.equal(rows.length, 3);
  const decoded = decodeAccountsFromSheetRows(rows, sample);
  assert.equal(decoded.length, 2);
  assert.equal(decoded[0].email, 'quantri@huonglap.gov.vn');
  assert.deepEqual(decoded[0].roles, ['admin', 'unit_leader']);
  assert.equal(decoded[0].passwordHash, sample[0].passwordHash);
  assert.equal(decoded[0].isRootAdmin, true);

  assert.equal(decoded[1].email, 'canbo@huonglap.gov.vn');
  assert.equal(decoded[1].status, 'pending');
  assert.equal(decoded[1].active, false);
});

test('isValidAppsScriptWebAppUrl strictly allows HTTPS Google Apps Script hosts only', () => {
  assert.equal(
    isValidAppsScriptWebAppUrl('https://script.google.com/macros/s/AKfycbx123/exec'),
    true
  );
  assert.equal(
    isValidAppsScriptWebAppUrl('https://script.googleusercontent.com/macros/echo?user=1'),
    true
  );
  assert.equal(isValidAppsScriptWebAppUrl('http://script.google.com/macros/s/abc/exec'), false);
  assert.equal(isValidAppsScriptWebAppUrl('https://127.0.0.1/macros/s/abc/exec'), false);
  assert.equal(isValidAppsScriptWebAppUrl('https://evil.example.com/script.google.com'), false);
});

test('isValidAccountIdentifier validates email and safe internal usernames', () => {
  assert.equal(isValidAccountIdentifier('canbo@huonglap.vn'), true);
  assert.equal(isValidAccountIdentifier('vanphong.danguy'), true);
  assert.equal(isValidAccountIdentifier('ab'), false);
  assert.equal(isValidAccountIdentifier('user name with spaces'), false);
});
