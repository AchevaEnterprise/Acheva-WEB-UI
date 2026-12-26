import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';

import { ToastService } from '../../../@core/utility/toast.service';
import { ViewportService } from '../../../@core/utility/viewport.service';
import {
  downloadTemplate,
  fileSize,
  messageOf,
} from '../earlier-results-format';
import {
  EarlierSemester,
  EarlierSheetKind,
  IClassLevel,
  IEarlierSheet,
  KIND_LABELS,
  SEMESTERS,
  semesterLabel,
} from '../models/earlier-results.model';
import {
  EarlierResultsService,
  IScanEarlierSheet,
} from '../services/earlier-results.service';
import {
  CAMERA_DIALOG,
  CameraDialog,
  fitPhoto,
} from './camera-dialog.component';
import {
  IScanReviewData,
  IScanReviewResult,
  SCAN_REVIEW_DIALOG,
  ScanReviewDialog,
} from './scan-review-dialog.component';

export interface IEarlierUploadData {
  /** "2023": the class's admission year. */
  intake: string;
  /** 100 Level up to the level the class is on now: never a level above it. */
  levels: IClassLevel[];
  level?: number;
  semester?: EarlierSemester;
}

const ACCEPT = '.xlsx,.xls,.csv';
const MAX_BYTES = 5 * 1024 * 1024;
/** A photo of the paper: what the reader can open, and its limit. */
const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp';
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
/** The API reads at most this many photos, one per page. */
const MAX_PAGES = 6;
const COURSE_CODE = /^[A-Za-z]{2,4}[\s-]?\d{3}[A-Za-z]?$/;

type UploadMethod = 'FILE' | 'PHOTO';

/**
 * A Course Advisor uploads one sheet of their class's earlier results
 * (2026-12-26), as the management portal's old results do: a spreadsheet,
 * or for a grade report photos of the paper, read by the same OCR. Only the
 * class's levels so far are offered (the user: "from 100 level to their
 * current level and never their future levels"); the API holds that too.
 * What is read becomes a draft the advisor checks before it goes to the Head.
 */
@Component({
  selector: 'app-earlier-upload-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatFormFieldModule, MatSelectModule],
  template: `
    <form class="er-dialog" (submit)="$event.preventDefault(); upload()">
      <h2>Upload results · {{ data.intake }} class</h2>
      <p>
        @if (photoMode()) {
          A clear photo of each page of the paper grade report, taken straight
          on, with the table and its heading row in view. You check what was
          read against the photos before the draft is made. The photos are not
          kept.
        } @else {
          A spreadsheet (.xlsx, .xls or .csv) with the column names in one row.
          Each student is matched to your list, and you check the sheet before
          it goes to your Head.
        }
      </p>

      <div class="fields">
        <div class="er-field er-field--select">
          <span class="er-field__label" id="er-kind-label">Sheet</span>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-select
              aria-labelledby="er-kind-label"
              data-testid="upload-kind"
              [value]="kind()"
              (selectionChange)="setKind($event.value)"
            >
              @for (option of kinds; track option) {
                <mat-option [value]="option">{{
                  kindLabels[option]
                }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        </div>
        <div class="er-field er-field--select">
          <span class="er-field__label" id="er-level-label">Level</span>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-select
              aria-labelledby="er-level-label"
              data-testid="upload-level"
              [value]="level()"
              (selectionChange)="level.set($event.value)"
            >
              @for (entry of data.levels; track entry.level) {
                <mat-option [value]="entry.level"
                  >{{ entry.label }} · {{ entry.session }}</mat-option
                >
              }
            </mat-select>
          </mat-form-field>
        </div>
        <div class="er-field er-field--select">
          <span class="er-field__label" id="er-semester-label">Semester</span>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-select
              aria-labelledby="er-semester-label"
              data-testid="upload-semester"
              [value]="semester()"
              (selectionChange)="semester.set($event.value)"
            >
              @for (option of semesters; track option) {
                <mat-option [value]="option">{{
                  semesterLabel(option)
                }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        </div>
      </div>
      <p class="er-hint">
        Your class is at {{ topLevel() }} Level, so results go up to
        {{ topLevel() }} Level. Higher levels open once the class moves up.
      </p>

      @if (kind() === 'GRADE_REPORT') {
        <div class="fields">
          <label class="er-field">
            <span class="er-field__label">Course code</span>
            <input
              class="er-input"
              placeholder="e.g. MTH 101"
              maxlength="12"
              data-testid="upload-course"
              [value]="courseCode()"
              (input)="courseCode.set($any($event.target).value)"
            />
          </label>
          <label class="er-field">
            <span class="er-field__label">Units (optional)</span>
            <input
              class="er-input"
              inputmode="numeric"
              maxlength="2"
              data-testid="upload-units"
              [value]="units()"
              (input)="units.set($any($event.target).value)"
            />
          </label>
        </div>
        <p class="er-hint">
          A course in the catalogue takes its title and units from there.
        </p>

        <div class="methods" role="group" aria-label="How the sheet comes in">
          <button
            type="button"
            class="er-tab"
            data-testid="upload-method-file"
            [class.er-tab--on]="method() === 'FILE'"
            [attr.aria-pressed]="method() === 'FILE'"
            (click)="setMethod('FILE')"
          >
            Spreadsheet
          </button>
          <button
            type="button"
            class="er-tab"
            data-testid="upload-method-photo"
            [class.er-tab--on]="method() === 'PHOTO'"
            [attr.aria-pressed]="method() === 'PHOTO'"
            (click)="setMethod('PHOTO')"
          >
            Photo of the paper
          </button>
        </div>
      } @else {
        <p class="er-hint">
          Head each course column with its code and units, e.g. “MTH 101 (3)”,
          or put the units in a row under the codes.
        </p>
      }

      @if (photoMode()) {
        @if (photos().length > 0) {
          <ol
            #pageList
            class="pages"
            tabindex="0"
            aria-label="Pages of the grade report"
          >
            @for (photo of photos(); track $index) {
              <li class="page">
                <span class="page__name"
                  >Page {{ $index + 1 }} · {{ photo.name }} ·
                  {{ size(photo.size) }}</span
                >
                <span class="page__actions">
                  <button
                    type="button"
                    class="er-link"
                    [disabled]="$index === 0 || busy()"
                    [attr.aria-label]="'Move page ' + ($index + 1) + ' up'"
                    (click)="movePhoto($index, -1)"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    class="er-link"
                    [disabled]="busy()"
                    [attr.aria-label]="'Remove page ' + ($index + 1)"
                    (click)="removePhoto($index)"
                  >
                    Remove
                  </button>
                </span>
              </li>
            }
          </ol>
        }
        @if (photos().length < maxPages) {
          <label class="file" [class.file--chosen]="photos().length > 0">
            <input
              type="file"
              multiple
              [accept]="photoAccept"
              data-testid="upload-file"
              [disabled]="busy()"
              (change)="pickPhotos($event)"
            />
            <span>{{
              photos().length ? 'Add the next page' : 'Choose the photos'
            }}</span>
            <span class="er-hint"
              >One photo per page, JPEG or PNG, up to {{ maxPages }} pages</span
            >
          </label>
          <!-- A phone opens its own camera app (sharper than a video frame); a computer, its webcam. -->
          <input
            #cameraInput
            type="file"
            class="camera-input"
            accept="image/*"
            capture="environment"
            tabindex="-1"
            aria-hidden="true"
            (change)="pickPhotos($event)"
          />
          <div class="capture">
            <span class="er-hint">or</span>
            <button
              type="button"
              class="er-btn er-btn--outline"
              data-testid="upload-take-photo"
              [disabled]="busy()"
              (click)="takePhoto(cameraInput)"
            >
              {{ photos().length ? 'Take the next page' : 'Take a photo' }}
            </button>
          </div>
        }
        <p class="er-hint">Each page takes about half a minute to read.</p>
      } @else {
        <label class="file" [class.file--chosen]="file()">
          <input
            type="file"
            [accept]="accept"
            data-testid="upload-file"
            (change)="pick($event)"
          />
          @if (file(); as chosen) {
            <span>{{ chosen.name }} · {{ size(chosen.size) }}</span>
            <span class="er-hint">Choose another to replace it.</span>
          } @else {
            <span>Choose the spreadsheet</span>
            <span class="er-hint">.xlsx, .xls or .csv, up to 5 MB</span>
          }
        </label>
        <p class="er-hint">
          Start from a template:
          <button
            type="button"
            class="er-link"
            (click)="template('GRADE_REPORT')"
          >
            Grade report
          </button>
          <button
            type="button"
            class="er-link"
            (click)="template('SEMESTER_RESULT')"
          >
            Semester result
          </button>
        </p>
      }

      @if (problem(); as problem) {
        <p class="er-hint" data-testid="upload-problem">{{ problem }}</p>
      }

      <div class="er-dialog__actions">
        <button
          type="button"
          class="er-btn er-btn--outline"
          (click)="ref.close(null)"
        >
          Cancel
        </button>
        <button
          type="submit"
          class="er-btn"
          data-testid="upload-submit"
          [disabled]="busy() || !ready()"
        >
          {{
            busy()
              ? photoMode()
                ? readingLabel()
                : 'Reading…'
              : photoMode()
                ? 'Scan and check'
                : 'Upload and check'
          }}
        </button>
      </div>
    </form>
  `,
  styles: `
    .fields {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
      gap: 12px;
    }
    .file {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
      padding: 20px;
      border: 1px dashed var(--brand-secondary);
      border-radius: 10px;
      background: color-mix(in srgb, var(--brand-secondary) 8%, transparent);
      color: color-mix(in srgb, var(--brand-primary) 55%, #000);
      font-size: 0.875rem;
      text-align: center;
      cursor: pointer;
    }
    .file input {
      position: absolute;
      width: 1px;
      height: 1px;
      opacity: 0;
    }
    .file:focus-within {
      outline: 2px solid
        color-mix(in srgb, var(--brand-primary) 35%, transparent);
    }
    .file--chosen {
      border-style: solid;
    }
    .methods {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .capture {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
    }
    .camera-input {
      position: absolute;
      width: 1px;
      height: 1px;
      opacity: 0;
      pointer-events: none;
    }
    .pages {
      display: flex;
      flex-direction: column;
      gap: 6px;
      max-height: 196px;
      margin: 0;
      padding: 0 4px 0 0;
      overflow-y: auto;
      overscroll-behavior: contain;
      list-style: none;
    }
    .page {
      display: flex;
      flex: none;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 8px 12px;
      border: 1px solid #e5e7eb;
      border-radius: 8px;
      font-size: 0.875rem;
    }
    .page__name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .page__actions {
      display: flex;
      flex: none;
      gap: 6px;
    }
    .page__actions .er-link {
      padding: 2px 10px;
      font-size: 0.8125rem;
    }
    .er-hint .er-link {
      margin: 4px 4px 0 0;
      padding: 4px 10px;
    }
  `,
})
export class EarlierUploadDialogComponent {
  readonly ref = inject(
    MatDialogRef<EarlierUploadDialogComponent, IEarlierSheet | null>
  );
  readonly data = inject<IEarlierUploadData>(MAT_DIALOG_DATA);
  private readonly api = inject(EarlierResultsService);
  private readonly toast = inject(ToastService);
  private readonly dialog = inject(MatDialog);
  private readonly viewport = inject(ViewportService);

  readonly kinds: EarlierSheetKind[] = ['GRADE_REPORT', 'SEMESTER_RESULT'];
  readonly kindLabels = KIND_LABELS;
  readonly semesters = SEMESTERS;
  readonly semesterLabel = semesterLabel;
  readonly accept = ACCEPT;
  readonly photoAccept = PHOTO_ACCEPT;
  readonly maxPages = MAX_PAGES;
  readonly size = fileSize;

  readonly kind = signal<EarlierSheetKind>('GRADE_REPORT');
  readonly level = signal<number>(
    this.data.level ??
      this.data.levels[this.data.levels.length - 1]?.level ??
      100
  );
  readonly semester = signal<EarlierSemester>(
    this.data.semester ?? '1ST SEMESTER'
  );
  readonly courseCode = signal('');
  readonly units = signal('');
  readonly file = signal<File | null>(null);
  /** A photo per page of a grade report, in page order. */
  readonly photos = signal<File[]>([]);
  private readonly pageList =
    viewChild<ElementRef<HTMLOListElement>>('pageList');
  readonly method = signal<UploadMethod>('FILE');
  /** Only a grade report can be a photo: the reader knows its columns. */
  readonly photoMode = computed(
    () => this.kind() === 'GRADE_REPORT' && this.method() === 'PHOTO'
  );
  readonly busy = signal(false);

  readonly topLevel = computed(
    () => this.data.levels[this.data.levels.length - 1]?.level ?? 100
  );

  readonly readingLabel = computed(() => {
    const pages = this.photos().length;
    return pages > 1 ? `Reading ${pages} pages…` : 'Reading…';
  });

  readonly problem = computed<string | null>(() => {
    const file = this.file();
    if (this.photoMode()) {
      const photos = this.photos();
      const big = photos.findIndex((photo) => photo.size > MAX_PHOTO_BYTES);
      if (big >= 0) return `Page ${big + 1} is over 8 MB.`;
      const wrong = photos.findIndex(
        (photo) => !PHOTO_TYPES.includes(photo.type)
      );
      if (wrong >= 0) {
        return `Page ${wrong + 1} is not a photo: choose a JPEG or PNG.`;
      }
    } else {
      if (file && file.size > MAX_BYTES) return 'That file is over 5 MB.';
      if (file && !/\.(xlsx|xls|csv)$/i.test(file.name)) {
        return 'Choose a spreadsheet: .xlsx, .xls or .csv.';
      }
    }
    if (this.kind() === 'GRADE_REPORT') {
      const code = this.courseCode().trim();
      if (code && !COURSE_CODE.test(code)) {
        return 'Write the course code like MTH 101.';
      }
      const units = this.units().trim();
      if (
        units &&
        (!/^\d{1,2}$/.test(units) || Number(units) < 1 || Number(units) > 12)
      ) {
        return 'Units are a whole number from 1 to 12.';
      }
    }
    return null;
  });

  readonly ready = computed(
    () =>
      (this.photoMode() ? this.photos().length > 0 : !!this.file()) &&
      this.data.levels.some((entry) => entry.level === this.level()) &&
      !this.problem() &&
      (this.kind() === 'SEMESTER_RESULT' ||
        COURSE_CODE.test(this.courseCode().trim()))
  );

  setKind(kind: EarlierSheetKind): void {
    this.kind.set(kind);
    if (kind === 'SEMESTER_RESULT') this.setMethod('FILE');
  }

  pick(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.file.set(input.files?.[0] ?? null);
    // The same file can be picked again after a refusal.
    input.value = '';
  }

  /** Photos added as the next pages, in the order chosen. */
  pickPhotos(event: Event): void {
    const input = event.target as HTMLInputElement;
    const chosen = Array.from(input.files ?? []);
    input.value = '';
    void this.addPhotos(chosen);
  }

  private async addPhotos(chosen: File[]): Promise<void> {
    if (!chosen.length) return;
    const room = MAX_PAGES - this.photos().length;
    if (chosen.length > room) {
      this.toast.showNotification(
        'error',
        'Too many photos',
        `A grade report can be scanned in at most ${MAX_PAGES} photos.`
      );
      chosen = chosen.slice(0, Math.max(0, room));
    }
    // A phone's photo can be over the reader's 8 MB: made smaller, not refused.
    const fitted = await Promise.all(chosen.map((photo) => fitPhoto(photo)));
    this.photos.update((photos) => [...photos, ...fitted].slice(0, MAX_PAGES));
    setTimeout(() => {
      const list = this.pageList()?.nativeElement;
      list?.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
    });
  }

  removePhoto(index: number): void {
    this.photos.update((photos) => photos.filter((_, at) => at !== index));
  }

  movePhoto(index: number, by: -1 | 1): void {
    this.photos.update((photos) => {
      const to = index + by;
      if (to < 0 || to >= photos.length) return photos;
      const next = [...photos];
      [next[index], next[to]] = [next[to], next[index]];
      return next;
    });
  }

  /** A phone or tablet opens its camera app; a computer, `CameraDialog`. */
  takePhoto(cameraInput: HTMLInputElement): void {
    const touch =
      this.viewport.isMobile() ||
      window.matchMedia('(pointer: coarse)').matches;
    if (touch) {
      cameraInput.click();
      return;
    }
    this.dialog
      .open<CameraDialog, void, File | null>(CameraDialog, CAMERA_DIALOG)
      .afterClosed()
      .subscribe((photo) => {
        if (photo) void this.addPhotos([photo]);
      });
  }

  setMethod(method: UploadMethod): void {
    if (method === this.method()) return;
    this.method.set(method);
    this.file.set(null);
    this.photos.set([]);
  }

  template(kind: EarlierSheetKind): void {
    downloadTemplate(kind);
  }

  upload(): void {
    if (!this.ready() || this.busy()) return;
    if (this.photoMode()) {
      this.scan([...this.photos()]);
      return;
    }
    const file = this.file();
    if (!file) return;
    this.busy.set(true);
    this.api
      .upload({
        kind: this.kind(),
        level: this.level(),
        semester: this.semester(),
        ...(this.kind() === 'GRADE_REPORT'
          ? {
              courseCode: this.courseCode().trim().toUpperCase(),
              units: this.units().trim() ? Number(this.units()) : null,
            }
          : {}),
        file,
      })
      .subscribe({
        next: (sheet) => this.ref.close(sheet),
        error: (err) => {
          this.busy.set(false);
          this.fail(
            'Not read',
            messageOf(err, 'That sheet could not be read.')
          );
        },
      });
  }

  /**
   * Read the pages, have every unsure cell checked against its page, then
   * make the draft from the checked rows alone. No photo is kept.
   */
  private scan(photos: File[]): void {
    const request: IScanEarlierSheet = {
      level: this.level(),
      semester: this.semester(),
      courseCode: this.courseCode().trim().toUpperCase(),
      units: this.units().trim() ? Number(this.units()) : null,
      photos,
    };
    this.busy.set(true);
    this.api.scan(request).subscribe({
      next: (scan) => {
        const data: IScanReviewData = {
          scan,
          photos,
          courseCode: request.courseCode,
        };
        this.dialog
          .open<ScanReviewDialog, IScanReviewData, IScanReviewResult | null>(
            ScanReviewDialog,
            { ...SCAN_REVIEW_DIALOG, data }
          )
          .afterClosed()
          .subscribe((rows) => {
            if (!rows) {
              this.busy.set(false);
              return;
            }
            this.api.createFromPhoto(request, rows).subscribe({
              next: (sheet) => this.ref.close(sheet),
              error: (err) => {
                this.busy.set(false);
                this.fail(
                  'No draft made',
                  messageOf(err, 'The draft could not be made.')
                );
              },
            });
          });
      },
      error: (err) => {
        this.busy.set(false);
        this.fail('Not read', messageOf(err, 'The photos could not be read.'));
      },
    });
  }

  private fail(title: string, message: string): void {
    this.toast.showNotification('error', title, message);
  }
}
