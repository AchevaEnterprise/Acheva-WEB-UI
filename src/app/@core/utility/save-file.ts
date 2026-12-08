/**
 * Save a Blob as a file the person downloads.
 *
 * `file-saver` is CommonJS, like `qrcode` (see `qr-code.ts`): the production
 * bundle gives back only `default` — the save function itself — so a
 * destructured `saveAs` was undefined there and no spreadsheet ever
 * downloaded from a deployed portal, though `ng serve` was fine (found
 * 2026-12-04). Every download goes through here.
 */
export async function saveFile(blob: Blob, fileName: string): Promise<void> {
  const loaded = await import('file-saver');
  const saveAs = loaded.default ?? loaded.saveAs;
  saveAs(blob, fileName);
}
