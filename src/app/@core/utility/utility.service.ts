import { Injectable, signal } from '@angular/core';
import { IStudentGrade } from '../../@features/students/models/student.model';

@Injectable({
  providedIn: 'root',
})
export class UtilityService {
  loadingGlobal = signal<boolean>(false);

  showLoader() {
    this.loadingGlobal.set(true);
  }

  hideLoader() {
    this.loadingGlobal.set(false);
  }

  formatCount(count: number) {
    return count > 10 ? '10+' : count.toString();
  }

  /**
   * The spreadsheet library loads here, when a file is actually exported
   * (2026-11-30). A static import in this app-wide service put all 422 kB of
   * it in the first download of every page — on a phone, before the sign-in
   * screen could show.
   */
  async exportToExcel(jsonData: any[], fileName: string): Promise<void> {
    const [XLSX, { saveAs }] = await Promise.all([
      import('xlsx'),
      import('file-saver'),
    ]);
    const worksheet = XLSX.utils.json_to_sheet(jsonData);

    const workbook = {
      Sheets: { data: worksheet },
      SheetNames: ['data'],
    };

    const excelBuffer: ArrayBuffer = XLSX.write(workbook, {
      bookType: 'xlsx',
      type: 'array',
    }) as ArrayBuffer;

    const blob: Blob = new Blob([excelBuffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    saveAs(blob, `${fileName}.xlsx`);
  }

  generateSchoolSessions() {
    const currentYear = new Date().getFullYear();
    const startYear = 2000;
    const sessions = [];

    for (let year = startYear; year <= currentYear; year++) {
      const session = `${year}/${year + 1}`;
      sessions.push(session);
    }

    return sessions.reverse();
  }

  generateAdmissionYear() {
    const currentYear = new Date().getFullYear();
    const startYear = 2000;
    const admissionYear = [];

    for (let year = startYear; year <= currentYear; year++) {
      const session = `${year}`;
      admissionYear.push(session);
    }

    return admissionYear.reverse();
  }

  convertExcelToJson<T = Record<string, unknown>>(
    file: File
  ): Promise<{ columns: string[]; records: T[] }> {
    return new Promise((resolve, reject) => {
      const worker = new Worker(
        new URL('../workers/excel.worker', import.meta.url)
      );

      const reader = new FileReader();
      reader.onload = (e) => {
        const binary = e.target?.result;
        if (typeof binary !== 'string') {
          reject(new Error('Invalid file data'));
          return;
        }

        worker.postMessage({ binary });
      };

      reader.readAsBinaryString(file);

      worker.onmessage = ({ data }) => {
        if (data.error) reject(data.error);
        else resolve(data);
        worker.terminate();
      };

      worker.onerror = (err) => {
        reject(err.message);
        worker.terminate();
      };
    });
  }

  cleanUpResult(results: IStudentGrade[]): Promise<IStudentGrade[]> {
    return new Promise((resolve, reject) => {
      const worker = new Worker(
        new URL('../workers/result.worker', import.meta.url)
      );

      worker.postMessage(results);

      worker.onmessage = ({ data }) => {
        if (data.error) reject(data.error);
        else resolve(data);
        worker.terminate();
      };

      worker.onerror = (err) => {
        reject(err.message);
        worker.terminate();
      };
    });
  }
}
