/**
 * Safe JSON extraction and sanitization utilities for AI responses
 * (used both for Gemini API responses and pasted Gemini Web outputs).
 */

function stripTrailingCommasOutsideStrings(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === ',') {
      let j = i + 1;
      while (j < input.length && /\s/.test(input[j])) {
        j += 1;
      }
      if (j < input.length && (input[j] === '}' || input[j] === ']')) {
        continue;
      }
    }

    out += ch;
  }

  return out;
}

function findBalancedJsonSpan(text: string, startIndex: number): string | null {
  const openChar = text[startIndex];
  const closeChar = openChar === '{' ? '}' : openChar === '[' ? ']' : '';
  if (!closeChar) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startIndex; i < text.length; i += 1) {
    const ch = text[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === '{' || ch === '[') {
      depth += 1;
    } else if (ch === '}' || ch === ']') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(startIndex, i + 1);
      }
    }
  }

  return null;
}

function tryParseJsonCandidate(candidate: string): unknown | undefined {
  const trimmed = candidate.trim();
  if (!trimmed) return undefined;

  try {
    return JSON.parse(trimmed);
  } catch {
    const cleaned = stripTrailingCommasOutsideStrings(trimmed);
    try {
      return JSON.parse(cleaned);
    } catch {
      return undefined;
    }
  }
}

/**
 * Extracts and parses a JSON object (or array wrapped into { tasks/targets })
 * from raw AI text that may contain markdown ```json fences or surrounding prose.
 */
export function parseAiExtractionJsonText(
  rawText: string
): Record<string, unknown> {
  const source = (rawText || '').replace(/^\uFEFF/, '').trim();
  if (!source) {
    throw new Error('Phản hồi AI đang trống, chưa có dữ liệu JSON.');
  }

  const candidates: string[] = [];

  // 1. Markdown fenced code blocks (prefer ```json first, then any ``` block)
  const fenceRegex = /```(?:json|JSON)?\s*\n?([\s\S]*?)```/g;
  let fenceMatch: RegExpExecArray | null;
  while ((fenceMatch = fenceRegex.exec(source)) !== null) {
    if (fenceMatch[1]?.trim()) {
      candidates.push(fenceMatch[1].trim());
    }
  }

  // 2. Direct trimmed input
  candidates.push(source);

  // 3. First balanced { ... } or [ ... ] span found anywhere in prose
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{' || ch === '[') {
      const span = findBalancedJsonSpan(source, i);
      if (span) {
        candidates.push(span);
        break;
      }
    }
  }

  // Also scan additional { spans in case a leading [note] appeared before the JSON object
  const firstBraceIdx = source.indexOf('{');
  if (firstBraceIdx > 0) {
    const objSpan = findBalancedJsonSpan(source, firstBraceIdx);
    if (objSpan && !candidates.includes(objSpan)) {
      candidates.push(objSpan);
    }
  }

  for (const candidate of candidates) {
    const parsed = tryParseJsonCandidate(candidate);
    if (parsed !== undefined) {
      if (Array.isArray(parsed)) {
        const looksLikeTargets = parsed.some(
          (item) =>
            item &&
            typeof item === 'object' &&
            'name' in item &&
            !('title' in item)
        );
        return looksLikeTargets
          ? { documentRef: '', documentSummary: '', source: '', tasks: [], targets: parsed }
          : { documentRef: '', documentSummary: '', source: '', tasks: parsed, targets: [] };
      }
      if (parsed && typeof parsed === 'object') {
        return parsed as Record<string, unknown>;
      }
    }
  }

  throw new Error(
    'Không đọc được khối JSON hợp lệ từ phản hồi AI. Hãy đảm bảo kết quả có dạng { "tasks": [...], "targets": [...] }.'
  );
}
