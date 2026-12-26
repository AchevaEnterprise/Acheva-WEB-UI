import { saveFile } from '../../@core/utility/save-file';
import { EarlierSheetKind } from './models/earlier-results.model';

/** The API's sentence for a refusal, or a fallback. */
export function messageOf(err: unknown, fallback: string): string {
  const message = (err as { error?: { message?: unknown } })?.error?.message;
  if (Array.isArray(message)) return String(message[0]);
  return typeof message === 'string' && message ? message : fallback;
}

/** "12 KB", "1.4 MB". */
export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** A number cell's text: blank for null. */
export function numberText(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : String(value);
}

/** What was typed into a number cell: blank is null, anything unreadable stays null. */
export function readNumberInput(text: string): number | null {
  const trimmed = text.trim().replace(/,/g, '');
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

export function plural(count: number, word: string, many?: string): string {
  return `${count} ${count === 1 ? word : (many ?? word + 's')}`;
}

/**
 * The column names the reader looks for, as a spreadsheet to start from:
 * the same templates the management portal offers for old results.
 */
const TEMPLATES: Record<EarlierSheetKind, { file: string; rows: string[][] }> =
  {
    GRADE_REPORT: {
      file: 'official-grade-report-template.csv',
      rows: [
        [
          'SN',
          'NAMES',
          'REG. NO.',
          'TEST',
          'LAB',
          'EXAM',
          'TOTAL',
          'GRADE',
          'REMARK',
        ],
      ],
    },
    SEMESTER_RESULT: {
      file: 'semester-result-template.csv',
      rows: [
        [
          'SN',
          'REG. NO.',
          'NAMES',
          'MTH 101 (3)',
          'MTH 103 (3)',
          'PHY 101 (4)',
          'TNU',
          'TGP',
          'GPA',
          'CTNU',
          'CTGP',
          'CGPA',
          'REMARK',
        ],
      ],
    },
  };

export function downloadTemplate(kind: EarlierSheetKind): void {
  const { file, rows } = TEMPLATES[kind];
  const csv = rows
    .map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(','))
    .join('\r\n');
  void saveFile(new Blob([csv + '\r\n'], { type: 'text/csv' }), file);
}
