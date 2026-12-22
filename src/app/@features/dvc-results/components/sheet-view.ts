import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { ISheet, ISignature, ISignOff } from '../models/dvc-result.model';
import {
  formatDate,
  gpa,
  gradeCell,
  hasMissingMarks,
  MISSING_MARK_NOTE,
  pageCode,
  totalsCells,
} from '../utils/sheet-format';

/**
 * The sheet as the user's paper lays it out (2026-11-13): the FUTO header,
 * DEPT / YEAR on the left and SEMESTER / SESSION on the right, course codes
 * standing on end above their units, then CURRENT / PREVIOUS / CUMMULATIVE
 * and REMARK — or, for a Degree Result, each year's TGP and TNU, the total,
 * CGPA and class — or, for a Corrected Result, each corrected score's old
 * and new grade, GPA and CGPA side by side, with the reason. Three sign
 * lines — HOD, Dean and DVC; the Course Advisor prepares the sheet but does
 * not sign it (2026-12-09) — carry who signed, and when; once the DVC approves, an
 * APPROVED watermark lies across the sheet. A result not out yet is a blank
 * cell.
 *
 * Hand-kept copy of acheva-management-WEB-UI's; change one, change both.
 */
@Component({
  selector: 'app-sheet-view',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let s = sheet();
    <article class="paper" [attr.aria-label]="s.header.title">
      @if (official()) {
        <span class="paper__watermark" aria-hidden="true">APPROVED</span>
      }
      @if (code()) {
        <p class="paper__ig">{{ code() }}</p>
      }
      <p class="paper__inst">{{ s.header.institution }}</p>
      <p class="paper__fac">{{ s.header.faculty }}</p>
      <p class="paper__title">{{ s.header.title }}</p>
      <div class="paper__meta">
        <div>
          <p>DEPT: {{ s.header.department }}</p>
          <p>YEAR: {{ s.header.year }}</p>
        </div>
        <div>
          <p>SEMESTER: {{ s.header.semester }}</p>
          <p>SESSION: {{ s.header.session }}</p>
        </div>
      </div>

      <div class="paper__scroll" tabindex="0">
        @if (isDegree()) {
          <table class="sheet-table">
            <thead>
              <tr>
                <th colspan="3"></th>
                @for (column of s.degreeColumns; track column.session) {
                  <th colspan="2">
                    {{ column.label }}<br />{{ column.session }}
                  </th>
                }
                <th colspan="2" class="sheet-table__bottom">TOTAL</th>
                <th rowspan="2" class="sheet-table__bottom">CGPA</th>
                <th rowspan="2" class="sheet-table__bottom">CLASS OF DEGREE</th>
              </tr>
              <tr>
                <th>S/N</th>
                <th>REG. NO.</th>
                <th class="sheet-table__name">NAMES OF STUDENT</th>
                @for (column of s.degreeColumns; track column.session) {
                  <th>TGP</th>
                  <th>TNU</th>
                }
                <th>TGP</th>
                <th>TNU</th>
              </tr>
            </thead>
            <tbody>
              @for (row of s.degreeRows; track row.studentId) {
                <tr>
                  <td>{{ row.sn }}</td>
                  <td>{{ row.registrationNumber }}</td>
                  <td class="sheet-table__name">{{ row.fullName }}</td>
                  @for (column of s.degreeColumns; track column.session) {
                    <td>{{ row.years[column.session]?.tgp ?? '' }}</td>
                    <td>{{ row.years[column.session]?.tnu ?? '' }}</td>
                  }
                  <td>{{ row.total.tgp }}</td>
                  <td>{{ row.total.tnu }}</td>
                  <td>{{ gpa(row.cgpa) }}</td>
                  <td class="sheet-table__name">{{ row.classOfDegree }}</td>
                </tr>
              }
            </tbody>
          </table>
        } @else if (isCorrected()) {
          <table class="sheet-table">
            <thead>
              <tr>
                <th rowspan="2" class="sheet-table__bottom">SN</th>
                <th rowspan="2" class="sheet-table__bottom">REG. NO.</th>
                <th rowspan="2" class="sheet-table__bottom sheet-table__name">
                  NAMES OF STUDENTS
                </th>
                <th rowspan="2" class="sheet-table__bottom">COURSE</th>
                <th rowspan="2" class="sheet-table__bottom">UNITS</th>
                <th colspan="2">SCORE</th>
                <th colspan="2">GRADE</th>
                <th colspan="2">GPA</th>
                <th colspan="2">CGPA</th>
                @if (hasCurrentCgpa()) {
                  <th colspan="2">CGPA TODAY</th>
                }
                <th rowspan="2" class="sheet-table__bottom sheet-table__reason">
                  REASON
                </th>
              </tr>
              <tr>
                @for (block of correctionBlocks(); track $index) {
                  <th>WAS</th>
                  <th>NOW</th>
                }
              </tr>
            </thead>
            <tbody>
              @for (row of s.correctionRows ?? []; track row.correctionId) {
                <tr>
                  <td>{{ row.sn }}</td>
                  <td>{{ row.registrationNumber }}</td>
                  <td class="sheet-table__name">{{ row.name }}</td>
                  <td>{{ row.code }}</td>
                  <td>{{ row.units ?? '' }}</td>
                  <td>{{ row.score.before ?? '' }}</td>
                  <td>{{ row.score.after ?? '' }}</td>
                  <td>{{ row.grade.before ?? '' }}</td>
                  <td>{{ row.grade.after ?? '' }}</td>
                  <td>{{ gpa(row.gpa.before) }}</td>
                  <td>{{ gpa(row.gpa.after) }}</td>
                  <td>{{ gpa(row.cgpa.before) }}</td>
                  <td>{{ gpa(row.cgpa.after) }}</td>
                  @if (hasCurrentCgpa()) {
                    <td>{{ gpa(row.currentCgpa?.before) }}</td>
                    <td>{{ gpa(row.currentCgpa?.after) }}</td>
                  }
                  <td class="sheet-table__reason">{{ row.reason }}</td>
                </tr>
              }
            </tbody>
          </table>
        } @else {
          <table class="sheet-table">
            <thead>
              <tr>
                <th rowspan="3" class="sheet-table__bottom">SN</th>
                <th rowspan="3" class="sheet-table__bottom">REG. NO.</th>
                <th rowspan="3" class="sheet-table__bottom sheet-table__name">
                  NAMES OF STUDENTS
                </th>
                <th [attr.colspan]="s.columns.length || 1">
                  COURSES AND UNITS OFFERED
                </th>
                <th rowspan="2" colspan="3" class="sheet-table__bottom">
                  CURRENT
                </th>
                <th rowspan="2" colspan="3" class="sheet-table__bottom">
                  PREVIOUS
                </th>
                <th rowspan="2" colspan="3" class="sheet-table__bottom">
                  CUMMULATIVE
                </th>
                <th rowspan="2" class="sheet-table__bottom">REMARK</th>
              </tr>
              <tr>
                @for (column of s.columns; track column.courseId) {
                  <th class="sheet-table__code">
                    <span>{{ column.code }}</span>
                  </th>
                }
              </tr>
              <tr>
                @for (column of s.columns; track column.courseId) {
                  <th>{{ column.units ?? '' }}</th>
                }
                @for (block of blocks; track $index) {
                  <th>TGP</th>
                  <th>TNU</th>
                  <th>GPA</th>
                }
                <th></th>
              </tr>
            </thead>
            <tbody>
              @for (row of s.rows; track row.studentId) {
                <tr>
                  <td>{{ row.sn }}</td>
                  <td>{{ row.registrationNumber }}</td>
                  <td class="sheet-table__name">{{ row.name }}</td>
                  @for (column of s.columns; track column.courseId) {
                    <td>{{ grade(row, column.courseId) }}</td>
                  }
                  @for (cell of cells(row.current); track $index) {
                    <td>{{ cell }}</td>
                  }
                  @for (cell of cells(row.previous); track $index) {
                    <td>{{ cell }}</td>
                  }
                  @for (cell of cells(row.cumulative); track $index) {
                    <td>{{ cell }}</td>
                  }
                  <td>{{ row.remark }}</td>
                </tr>
              }
            </tbody>
          </table>
        }
      </div>

      @if (hasMissing(s.rows)) {
        <p class="paper__reason paper__missing">{{ missingNote }}</p>
      }
      @if (s.reason) {
        <p class="paper__reason">REASON: {{ s.reason }}</p>
      }

      <div class="paper__signs">
        @for (line of signLines(); track line.label) {
          <div class="paper__sign">
            <p>
              {{ line.label }}: <span>{{ line.name }}</span>
            </p>
            <p>
              DATE: <span>{{ line.date }}</span>
            </p>
          </div>
        }
      </div>
      @if (official()) {
        <p class="paper__official">
          Approved by the DVC (Acad) — this sheet is the official record of
          these results.
        </p>
      }
    </article>
  `,
  styles: `
    :host {
      display: block;
    }
    .paper {
      position: relative;
      overflow: hidden;
      background: #fff;
      color: #111;
      padding: 24px;
      border: 1px solid #e5e7eb;
      border-radius: 12px;
      font-size: 13px;
    }
    .paper__watermark {
      position: absolute;
      top: 50%;
      left: 50%;
      z-index: 1;
      transform: translate(-50%, -50%) rotate(-24deg);
      color: var(--brand-primary);
      opacity: 0.1;
      font-size: clamp(64px, 12vw, 160px);
      font-weight: 500;
      letter-spacing: 0.08em;
      white-space: nowrap;
      pointer-events: none;
      user-select: none;
    }
    .paper p.paper__official {
      margin-top: 12px;
      color: var(--brand-primary);
      font-size: 12px;
    }
    .paper p {
      margin: 0;
    }
    .paper__ig {
      text-align: right;
    }
    .paper__inst,
    .paper__fac,
    .paper__title {
      text-align: center;
      font-weight: 500;
      letter-spacing: 0.01em;
    }
    .paper__inst {
      font-size: 16px;
    }
    .paper p.paper__fac {
      font-size: 15px;
      margin-bottom: 16px;
    }
    .paper p.paper__title {
      margin-bottom: 8px;
    }
    .paper__meta {
      display: flex;
      justify-content: space-between;
      gap: 24px;
      margin-bottom: 4px;
    }
    .paper__meta > div:last-child {
      text-align: right;
    }
    .paper__scroll {
      overflow-x: auto;
    }
    .sheet-table {
      border-collapse: collapse;
      width: max-content;
      min-width: 100%;
    }
    .sheet-table th,
    .sheet-table td {
      border: 1.5px solid #111;
      padding: 3px 6px;
      text-align: center;
      white-space: nowrap;
    }
    .sheet-table th {
      font-weight: 500;
      font-size: 12px;
    }
    .sheet-table__bottom {
      vertical-align: bottom;
    }
    .sheet-table .sheet-table__name {
      text-align: left;
      min-width: 160px;
    }
    .sheet-table .sheet-table__code {
      vertical-align: bottom;
      padding: 6px 2px;
    }
    .sheet-table .sheet-table__reason {
      min-width: 240px;
      max-width: 360px;
      text-align: left;
      white-space: normal;
    }
    .sheet-table__code span {
      writing-mode: vertical-rl;
      transform: rotate(180deg);
      display: inline-block;
    }
    .paper p.paper__reason {
      margin: 20px 0 0 96px;
    }
    .paper__signs {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 16px 24px;
      margin-top: 28px;
    }
    .paper__sign p {
      font-weight: 500;
    }
    .paper__sign p + p {
      margin-top: 4px;
    }
    .paper__signs span {
      color: var(--brand-primary);
      font-weight: 400;
    }
    @media (width <= 999px) {
      .paper__signs {
        grid-template-columns: minmax(0, 1fr);
      }
    }
  `,
})
export class SheetView {
  readonly sheet = input.required<ISheet>();
  readonly pageNumber = input<number | null>(null);
  readonly signOff = input<ISignOff | null>(null);
  /** Approved by the DVC: the watermark goes on. */
  readonly official = input(false);

  readonly blocks = [0, 1, 2];
  /** A Corrected Result: each row one corrected score, old and new side by side. */
  readonly isCorrected = computed(
    () =>
      !!this.sheet().correctionRows?.length ||
      this.sheet().header.title === 'CORRECTED RESULT'
  );
  /** "CGPA TODAY" only when a student has sat semesters since. */
  readonly hasCurrentCgpa = computed(() =>
    (this.sheet().correctionRows ?? []).some((row) => !!row.currentCgpa)
  );
  readonly correctionBlocks = computed(() =>
    Array.from({ length: this.hasCurrentCgpa() ? 5 : 4 })
  );
  readonly isDegree = computed(
    () =>
      this.sheet().degreeRows.length > 0 ||
      this.sheet().header.title === 'DEGREE RESULT'
  );
  readonly code = computed(() => pageCode(this.pageNumber()));

  /** HOD · DEAN, <faculty> · DVC — each with a date, or the dotted line. */
  readonly signLines = computed(() => {
    const sign = this.signOff();
    const line = (label: string, signature: ISignature | null | undefined) => ({
      label,
      name: signature?.name ?? DOTS,
      date: signature ? formatDate(signature.at) : DOTS,
    });
    return [
      line('HOD', sign?.hod),
      line(`DEAN, ${this.sheet().header.facultyCode}`, sign?.dean),
      line('DVC (Acad)', sign?.dvc),
    ];
  });

  readonly cells = totalsCells;
  readonly grade = gradeCell;
  readonly hasMissing = hasMissingMarks;
  readonly missingNote = MISSING_MARK_NOTE;
  readonly gpa = gpa;
}

const DOTS = '……………………………';
