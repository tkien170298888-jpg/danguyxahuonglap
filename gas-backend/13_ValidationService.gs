/**
 * 13_ValidationService.gs - Sanitization, Policy Lookup & Safe Checksums
 */

function sanitizeGasFileName(rawName) {
  return String(rawName || 'file')
    .trim()
    .replace(/[/\\:*?"<>|\x00-\x1f]+/g, '_')
    .replace(/\.\.+/g, '.')
    .slice(0, 140) || 'file';
}

function extractFileExtension(fileName) {
  var idx = String(fileName || '').lastIndexOf('.');
  if (idx < 0 || idx === fileName.length - 1) return '';
  return fileName.slice(idx + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function computeBytesSha256(bytes) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes);
  return digest.map(function (b) {
    var v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
}

function getActiveFilePolicy() {
  try {
    var ss = getCentralSpreadsheet();
    var rows = readSheetObjects(ss, CORE_SHEETS.SYSTEM_CONFIG, true);
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].config_key) === 'FILE_POLICY') {
        var parsed = JSON.parse(String(rows[i].config_value || '{}'));
        return Object.assign({}, DEFAULT_FILE_POLICY, parsed);
      }
    }
  } catch (_ignored) {}
  return DEFAULT_FILE_POLICY;
}
