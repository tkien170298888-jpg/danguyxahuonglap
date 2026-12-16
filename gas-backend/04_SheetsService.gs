/**
 * 04_SheetsService.gs - Batch Read/Write, CacheService, Audit Columns & Soft Delete
 */

function getCachePrefix() {
  return 'CS_V2_' + getConfiguredSpreadsheetId() + '_';
}

function invalidateSheetCache(sheetName) {
  try {
    var cache = CacheService.getScriptCache();
    if (sheetName) {
      cache.remove(getCachePrefix() + sheetName);
    }
    cache.remove(getCachePrefix() + 'OVERVIEW');
  } catch (_ignored) {}
}

function readSheetObjects(ss, sheetName, useCache) {
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) return [];

  var cacheKey = getCachePrefix() + sheetName;
  if (useCache) {
    try {
      var cached = CacheService.getScriptCache().get(cacheKey);
      if (cached) return JSON.parse(cached);
    } catch (_ignored) {}
  }

  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];

  var values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  var headers = values[0].map(function (h) { return String(h || '').trim(); });
  var records = [];

  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var hasAny = false;
    var obj = { _rowIndex: r + 1 };
    for (var c = 0; c < headers.length; c++) {
      var key = headers[c];
      if (!key) continue;
      var val = row[c];
      if (val !== '' && val !== null && val !== undefined) hasAny = true;
      obj[key] = val;
    }
    if (hasAny) records.push(obj);
  }

  if (useCache) {
    try {
      var serialized = JSON.stringify(records);
      if (serialized.length < 95000) {
        CacheService.getScriptCache().put(cacheKey, serialized, APP_CONFIG.CACHE_TTL_SECONDS);
      }
    } catch (_ignored) {}
  }

  return records;
}

function appendObjectRow(ss, sheetName, obj) {
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) throw new Error('Không tìm thấy trang tính: ' + sheetName);
  var lastCol = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var row = headers.map(function (h) {
    var key = String(h || '').trim();
    return obj[key] !== undefined ? obj[key] : '';
  });
  sheet.appendRow(row);
  invalidateSheetCache(sheetName);
  return obj;
}

function updateObjectRowById(ss, sheetName, id, updates) {
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) throw new Error('Không tìm thấy trang tính: ' + sheetName);
  var rows = readSheetObjects(ss, sheetName, false);
  var target = null;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].id) === String(id)) {
      target = rows[i];
      break;
    }
  }
  if (!target) return null;

  var lastCol = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var merged = {};
  Object.keys(target).forEach(function (k) {
    if (k !== '_rowIndex') merged[k] = target[k];
  });
  Object.keys(updates).forEach(function (k) {
    merged[k] = updates[k];
  });

  var rowValues = headers.map(function (h) {
    var key = String(h || '').trim();
    return merged[key] !== undefined ? merged[key] : '';
  });
  sheet.getRange(target._rowIndex, 1, 1, lastCol).setValues([rowValues]);
  invalidateSheetCache(sheetName);
  return merged;
}

function softDeleteRowById(ss, sheetName, id, actorEmail) {
  return updateObjectRowById(ss, sheetName, id, {
    status: 'DELETED',
    updated_at: new Date().toISOString(),
    updated_by: actorEmail || 'system'
  });
}

function querySheetTable(sheetName, options) {
  var ss = getCentralSpreadsheet();
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) throw new Error('Không tìm thấy trang tính: ' + sheetName);
  var opts = options || {};
  var limit = Math.min(200, Math.max(1, Number(opts.limit || 50)));
  var offset = Math.max(0, Number(opts.offset || 0));
  var search = String(opts.search || '').trim().toLowerCase();
  var includeDeleted = Boolean(opts.includeDeleted);

  var allRows = readSheetObjects(ss, sheetName, false);
  var filtered = allRows.filter(function (row) {
    if (!includeDeleted && String(row.status || '').toUpperCase() === 'DELETED') {
      return false;
    }
    if (!search) return true;
    return JSON.stringify(row).toLowerCase().indexOf(search) !== -1;
  });

  var headers = sheet.getLastColumn() > 0
    ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String)
    : [];

  return {
    ok: true,
    sheetName: sheetName,
    headers: headers,
    total: filtered.length,
    rows: filtered.slice(offset, offset + limit).map(function (r) {
      var copy = {};
      Object.keys(r).forEach(function (k) {
        if (k !== '_rowIndex' && k !== 'password_hash') copy[k] = r[k];
      });
      return copy;
    })
  };
}
