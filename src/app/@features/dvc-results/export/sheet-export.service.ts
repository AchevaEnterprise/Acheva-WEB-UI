import { Injectable } from '@angular/core';
import { qrDataUrl } from '../../../@core/utility/qr-code';
import {
  ISheet,
  ISheetIssue,
  ISheetVerification,
  ISignOff,
} from '../models/dvc-result.model';
import { buildSheetPdf, sheetFileName } from './sheet-pdf';

interface PdfMakeStatic {
  addVirtualFileSystem(vfs: unknown): void;
  createPdf(definition: Record<string, unknown>): {
    download(fileName: string): void;
    getBlob(): Promise<Blob>;
  };
}

export interface ISheetForPdf {
  sheet: ISheet;
  pageNumber?: number | null;
  signOff?: ISignOff | null;
  /** Approved by the DVC: watermarked APPROVED. */
  official?: boolean;
  /** The Course Advisor's sheet, never sent: watermarked DRAFT. */
  draft?: boolean;
  /** Printed with its QR on every page. */
  verification?: ISheetVerification | null;
}

/**
 * Downloads a DVC sheet as the PDF Exams & Records file (2026-11-13):
 * twenty students to a page, each page with its QR and serial (2026-12-09).
 * pdfmake loads on first use — the fonts are ~1 MB and most visits never
 * print anything. Hand-kept copy of acheva-management-WEB-UI's.
 */
@Injectable({ providedIn: 'root' })
export class SheetExportService {
  private pdfMake?: Promise<PdfMakeStatic>;
  private readonly images = new Map<string, string>();

  /** The copy the server recorded under its serial, exactly as it was recorded. */
  async downloadIssued(issued: ISheetIssue): Promise<void> {
    await this.download({
      sheet: issued.sheet,
      pageNumber: issued.pageNumber,
      signOff: issued.signOff,
      official: issued.official,
      draft: issued.status === null,
      verification: issued.verification,
    });
  }

  async download(input: ISheetForPdf): Promise<void> {
    const [pdfMake, qr] = await Promise.all([
      this.load(),
      input.verification
        ? qrDataUrl(input.verification.verifyUrl)
        : Promise.resolve(null),
    ]);
    const verification =
      input.verification && qr
        ? {
            serial: input.verification.serial,
            verifyUrl: input.verification.verifyUrl,
            qrDataUrl: qr,
          }
        : null;
    pdfMake
      .createPdf(
        buildSheetPdf({ ...input, verification }, (code) =>
          this.codeImage(code)
        ) as Record<string, unknown>
      )
      .download(`${sheetFileName(input.sheet, input.pageNumber)}.pdf`);
  }

  /**
   * A course code written bottom-to-top, as a PNG: pdfmake cannot rotate
   * text, and the paper stands each code on end above its units. Drawn at
   * four times the printed size so it stays crisp.
   */
  private codeImage(code: string): string {
    const cached = this.images.get(code);
    if (cached) return cached;
    const scale = 4;
    const canvas = document.createElement('canvas');
    canvas.width = 8 * scale;
    canvas.height = 46 * scale;
    const context = canvas.getContext('2d');
    if (!context) return '';
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.translate(canvas.width / 2, canvas.height);
    context.rotate(-Math.PI / 2);
    context.fillStyle = '#000000';
    context.font = `bold ${7 * scale}px Helvetica, Arial, sans-serif`;
    context.textBaseline = 'middle';
    context.fillText(code, 2 * scale, 0, canvas.height - 4 * scale);
    const url = canvas.toDataURL('image/png');
    this.images.set(code, url);
    return url;
  }

  private load(): Promise<PdfMakeStatic> {
    this.pdfMake ??= (async () => {
      const [pdfMakeModule, vfsModule] = await Promise.all([
        import('pdfmake/build/pdfmake'),
        import('pdfmake/build/vfs_fonts'),
      ]);
      const pdfMake = ((pdfMakeModule as { default?: unknown }).default ??
        pdfMakeModule) as PdfMakeStatic;
      const vfs = (vfsModule as { default?: unknown }).default ?? vfsModule;
      pdfMake.addVirtualFileSystem(vfs);
      return pdfMake;
    })();
    return this.pdfMake;
  }
}
