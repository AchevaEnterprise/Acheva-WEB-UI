import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  catchError,
  concatMap,
  from,
  map,
  Observable,
  of,
  switchMap,
  throwError,
  toArray,
} from 'rxjs';

import { keepFresh } from '../../../../@core/live-data';
import { missingMarksLabel } from '../../../../@core/utility/missing-marks';
import { ToastService } from '../../../../@core/utility/toast.service';
import { EmptyStateComponent } from '../../../../@shared/components/empty-state/empty-state.component';
import { SvgComponent } from '../../../../@shared/components/svg/svg.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import {
  StatusBadgeComponent,
  StatusBadgeTone,
} from '../../../../@shared/components/status-badge/status-badge.component';
import { MessagingService } from '../../../messaging/services/messaging.service';
import {
  CorrectionDialogComponent,
  CorrectionDialogResult,
  ICorrectionDialogData,
} from '../../components/correction-dialog.component';
import {
  CorrectionKind,
  ICorrectionDetail,
  ICorrectionRouteStep,
  ICorrectionScores,
  ICorrectionScript,
} from '../../models/result-correction.model';
import { ResultCorrectionsBadgeService } from '../../services/result-corrections-badge.service';
import { ResultCorrectionsService } from '../../services/result-corrections.service';
import {
  DESCRIPTION_MAX,
  DESCRIPTION_MIN,
  eventLabel,
  fileSize,
  formatDateTime,
  gradePreview,
  IGradedPreview,
  KIND_LABELS,
  MAX_SCRIPT_BYTES,
  MAX_SCRIPTS,
  messageOf,
  officeLabel,
  SCRIPT_ACCEPT,
  SCRIPT_TYPES,
  semesterLabel,
  statusLabel,
  titleCase,
} from '../../utils/correction-format';
import { confirmFirst } from '../../../../@shared/components/confirmation/confirmation.component';

type Part = 'test' | 'lab' | 'exam';
type Busy =
  | 'save'
  | 'send'
  | 'cancel'
  | 'approve'
  | 'return'
  | 'publish'
  | 'upload';

/** What the page shows about the score, whether the correction exists yet or not. */
interface IScoreContext {
  readonly resultId: string;
  readonly entryId: string;
  readonly courseCode: string;
  readonly courseTitle: string;
  readonly session: string;
  readonly semester: string;
  readonly level: string | null;
  readonly assessmentShape: string | null;
  readonly studentName: string;
  readonly registrationNumber: string;
  readonly original: ICorrectionScores;
}

/** A file picked before the correction's first save, sent once it exists. */
interface IQueuedScript {
  readonly key: string;
  readonly file: File;
}

const PART_NAMES: Readonly<Record<Part, string>> = {
  test: 'Test',
  lab: 'Lab',
  exam: 'Exam',
};

/**
 * One correction (the user, 2026-12-09): where the lecturer or the course
 * coordinator writes it — the kind (Missing or Other), a description every
 * office reads, the new scores graded as they type, and the student's
 * marked answer script as optional proof — and where each office along the
 * chain approves it, returns it with a reason, or (the Course Advisor)
 * publishes it.
 *
 * `/result-corrections/new?result=&entry=` starts one; `/result-corrections/:id`
 * opens one. The same page, editable only while the draft is its author's.
 */
@Component({
  selector: 'app-correction-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    EmptyStateComponent,
    SkeletonTableComponent,
    StatusBadgeComponent,
    SvgComponent,
  ],
  templateUrl: './correction-editor.component.html',
  styleUrl: './correction-editor.component.scss',
})
export class CorrectionEditorComponent implements OnInit {
  private readonly api = inject(ResultCorrectionsService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly toast = inject(ToastService);
  private readonly badge = inject(ResultCorrectionsBadgeService);
  private readonly messaging = inject(MessagingService);
  private readonly destroyRef = inject(DestroyRef);

  readonly id = signal<string | null>(null);
  readonly detail = signal<ICorrectionDetail | null>(null);
  readonly context = signal<IScoreContext | null>(null);
  readonly failure = signal<string | null>(null);

  // The form.
  readonly kind = signal<CorrectionKind | null>(null);
  readonly description = signal('');
  readonly scores = signal<Readonly<Record<Part, string>>>({
    test: '',
    lab: '',
    exam: '',
  });
  readonly queued = signal<readonly IQueuedScript[]>([]);
  /** Problems show once the lecturer has tried to save, not while they type. */
  readonly attempted = signal(false);
  readonly busy = signal<Busy | null>(null);
  readonly dragOver = signal(false);

  readonly isNew = computed(() => this.id() === null);
  readonly editable = computed(
    () => this.isNew() || !!this.detail()?.actions.includes('EDIT')
  );
  readonly practicalOnly = computed(
    () => this.context()?.assessmentShape === 'PRACTICAL_ONLY'
  );
  readonly parts = computed<readonly Part[]>(() =>
    this.practicalOnly() ? ['lab'] : ['test', 'lab', 'exam']
  );

  /** Each box as a number; NaN when it is empty or not a number. */
  private readonly numbers = computed(() => {
    const raw = this.scores();
    const read = (value: string) =>
      value.trim() === '' ? Number.NaN : Number(value);
    return { test: read(raw.test), lab: read(raw.lab), exam: read(raw.exam) };
  });

  readonly emptyPart = computed<Part | null>(
    () =>
      this.parts().find((part) => Number.isNaN(this.numbers()[part])) ?? null
  );

  readonly preview = computed<IGradedPreview | null>(() => {
    const context = this.context();
    if (!context || this.emptyPart()) return null;
    return gradePreview(
      this.numbers(),
      context.assessmentShape,
      context.original
    );
  });

  readonly kindProblem = computed(() =>
    this.kind()
      ? null
      : 'Choose whether a missing script or score was found, or a mistake is being corrected.'
  );
  readonly descriptionProblem = computed(() => {
    const length = this.description().trim().length;
    if (length < DESCRIPTION_MIN) {
      return `Describe the correction in at least ${DESCRIPTION_MIN} characters — every office reads it before approving.`;
    }
    return length > DESCRIPTION_MAX
      ? `Keep the description under ${DESCRIPTION_MAX.toLocaleString('en-GB')} characters.`
      : null;
  });
  readonly scoresProblem = computed(() => {
    const empty = this.emptyPart();
    if (empty) return `Enter the ${empty} score — 0 if there is none.`;
    return this.preview()?.problem ?? null;
  });
  readonly problems = computed(() =>
    [
      this.kindProblem(),
      this.descriptionProblem(),
      this.scoresProblem(),
    ].filter((problem): problem is string => !!problem)
  );

  /** What has changed since the last save — nothing to save means nothing is sent. */
  readonly dirty = computed(() => {
    const detail = this.detail();
    if (!detail) return true;
    const numbers = this.numbers();
    return (
      this.kind() !== detail.kind ||
      this.description().trim() !== detail.description ||
      this.parts().some((part) => numbers[part] !== detail.corrected[part])
    );
  });

  readonly scriptCount = computed(
    () => (this.detail()?.scripts.length ?? 0) + this.queued().length
  );
  readonly canAddScript = computed(
    () => this.editable() && this.scriptCount() < MAX_SCRIPTS
  );

  readonly kindLabels = KIND_LABELS;
  readonly partNames = PART_NAMES;
  readonly descriptionMax = DESCRIPTION_MAX;
  readonly maxScripts = MAX_SCRIPTS;
  readonly scriptAccept = SCRIPT_ACCEPT;
  readonly statusLabel = statusLabel;
  readonly semesterLabel = semesterLabel;
  readonly titleCase = titleCase;
  readonly fileSize = fileSize;
  readonly formatDateTime = formatDateTime;
  readonly eventLabel = eventLabel;
  readonly missingMarksLabel = missingMarksLabel;

  constructor() {
    // Another office acting on this correction while it is open shows at
    // once — unless the author is mid-edit, whose typing it would wipe.
    this.messaging.correctionsChanged$
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.refresh());
    keepFresh(() => this.refresh());
  }

  ngOnInit(): void {
    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        const id = params.get('id');
        if (id) {
          this.id.set(id);
          this.load(id);
        } else {
          this.id.set(null);
          this.start();
        }
      });
  }

  // ── Reading ──────────────────────────────────────────────────────────────

  stepLabel(step: ICorrectionRouteStep): string {
    return officeLabel(step.status, step.office);
  }

  tone(): StatusBadgeTone {
    const detail = this.detail();
    return detail?.mine || detail?.status === 'PUBLISHED' ? 'brand' : 'neutral';
  }

  partChanged(part: Part): boolean {
    const detail = this.detail();
    return !!detail && detail.corrected[part] !== detail.original[part];
  }

  wasMissing(part: Part): boolean {
    return (this.context()?.original.missingMarks ?? []).includes(
      part.toUpperCase()
    );
  }

  // ── The form ─────────────────────────────────────────────────────────────

  setScore(part: Part, value: string): void {
    this.scores.update((scores) => ({ ...scores, [part]: value }));
  }

  onPick(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.addFiles(Array.from(input.files ?? []));
    input.value = '';
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragOver.set(false);
    if (!this.canAddScript()) return;
    this.addFiles(Array.from(event.dataTransfer?.files ?? []));
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    if (this.canAddScript()) this.dragOver.set(true);
  }

  removeQueued(item: IQueuedScript): void {
    this.queued.update((queued) =>
      queued.filter((each) => each.key !== item.key)
    );
  }

  removeScript(script: ICorrectionScript): void {
    const id = this.id();
    if (!id || this.busy()) return;
    confirmFirst(this.dialog, { message: 'Remove this script?', subTitle: 'The uploaded file comes off this correction. You can upload it again', confirmLabel: 'Remove', destructive: true }).subscribe(() => {
      this.busy.set('upload');
      this.api
        .removeScript(id, script._id)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (detail) => {
            this.busy.set(null);
            this.detail.set(detail);
          },
          error: (err) => {
            this.busy.set(null);
            this.toast.showNotification(
              'error',
              'Not removed',
              messageOf(err, 'The file could not be removed.')
            );
          },
        });
    });
  }

  /** Opened through the API — only the offices that hold it may read it. */
  viewScript(script: ICorrectionScript): void {
    const id = this.id();
    if (!id) return;
    // Opened now, filled when the file arrives: a window opened after an
    // await is a popup the browser blocks.
    const tab = window.open('', '_blank');
    this.api
      .script(id, script._id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (blob) => this.show(blob, tab),
        error: () => {
          tab?.close();
          this.toast.showNotification(
            'error',
            'Not opened',
            'The script could not be opened.'
          );
        },
      });
  }

  viewQueued(item: IQueuedScript): void {
    this.show(item.file, window.open('', '_blank'));
  }

  // ── Saving and sending ───────────────────────────────────────────────────

  save(): void {
    this.attempted.set(true);
    if (this.problems().length || this.busy()) return;
    this.busy.set('save');
    this.persist()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (detail) => {
          this.busy.set(null);
          this.toast.showNotification(
            'success',
            'Saved',
            'Your correction is saved as a draft. Send it for approval when it is ready.'
          );
          this.landOn(detail);
        },
        error: (err) =>
          this.failed(err, 'Not saved', 'The correction could not be saved.'),
      });
  }

  send(): void {
    this.attempted.set(true);
    if (this.problems().length || this.busy()) return;
    const next = this.detail()?.route.find((step) => step.state === 'next');
    this.confirm({
      title: 'Send for approval?',
      message: next
        ? `It goes to the ${this.stepLabel(next).toLowerCase()} first, then up the chain a result climbs. You cannot change it unless it is returned to you.`
        : 'It goes up the chain a result climbs, and the student’s Course Advisor publishes it. You cannot change it unless it is returned to you.',
      confirmLabel: 'Send for approval',
    }).subscribe((ok) => {
      if (ok === null) return;
      this.busy.set('send');
      this.persist()
        .pipe(
          switchMap((detail) => this.api.send(detail._id)),
          takeUntilDestroyed(this.destroyRef)
        )
        .subscribe({
          next: (detail) => {
            this.busy.set(null);
            this.toast.showNotification(
              'success',
              'Sent for approval',
              detail.holder?.name
                ? `It is with ${detail.holder.name} now.`
                : 'It is on its way.'
            );
            this.landOn(detail);
            this.badge.refresh();
          },
          error: (err) => {
            this.failed(err, 'Not sent', 'The correction could not be sent.');
            const id = this.id();
            if (id) this.reload(id);
          },
        });
    });
  }

  withdraw(): void {
    const id = this.id();
    if (!id || this.busy()) return;
    this.confirm({
      title: 'Withdraw this correction?',
      message:
        'The published score stays as it is. You can start a new correction for it later.',
      confirmLabel: 'Withdraw',
    }).subscribe((ok) => {
      if (ok === null) return;
      this.act(
        'cancel',
        this.api.cancel(id),
        'Withdrawn',
        'The correction is withdrawn.'
      );
    });
  }

  approve(): void {
    const id = this.id();
    if (!id || this.busy()) return;
    const next = this.detail()?.route.find((step) => step.state === 'next');
    this.confirm({
      title: 'Approve this correction?',
      message: next
        ? `It goes on to the ${this.stepLabel(next).toLowerCase()}.`
        : 'It goes on to the next desk.',
      confirmLabel: 'Approve',
    }).subscribe((ok) => {
      if (ok === null) return;
      this.act(
        'approve',
        this.api.approve([id]).pipe(switchMap(() => this.api.detail(id))),
        'Approved',
        'The correction has gone on to the next desk.'
      );
    });
  }

  returnIt(): void {
    const id = this.id();
    if (!id || this.busy()) return;
    this.confirm({
      title: 'Return this correction?',
      message: 'It goes one step back, with your reason.',
      confirmLabel: 'Return',
      reasonLabel: 'Why are you returning it?',
      placeholder: 'For example: the script shows 46 for the exam, not 48.',
    }).subscribe((reason) => {
      if (!reason) return;
      this.act(
        'return',
        this.api.returnOne(id, reason),
        'Returned',
        'The correction went back one step with your reason.'
      );
    });
  }

  publish(): void {
    const id = this.id();
    const detail = this.detail();
    if (!id || !detail || this.busy()) return;
    this.confirm({
      title: 'Publish this correction?',
      message: `${detail.student.name}'s ${detail.courseCode} score becomes ${detail.after.total} (${detail.after.grade}) on their record, and their GPA and CGPA are worked out again at once. The student is told.`,
      confirmLabel: 'Publish',
    }).subscribe((ok) => {
      if (ok === null) return;
      this.act(
        'publish',
        this.api.publish([id]).pipe(switchMap(() => this.api.detail(id))),
        'Published',
        'The corrected score is on the student’s record. If the class’s sheet has gone to the DVC (Acad), send a Corrected Result from Semester Results.'
      );
    });
  }

  // ── Plumbing ─────────────────────────────────────────────────────────────

  /** Creates or updates the draft, then sends any files picked before it existed. */
  private persist(): Observable<ICorrectionDetail> {
    const context = this.context();
    const kind = this.kind();
    if (!context || !kind) {
      return throwError(
        () => new Error('Choose the kind of correction first.')
      );
    }
    const numbers = this.numbers();
    const scores = this.practicalOnly()
      ? { lab: numbers.lab }
      : { test: numbers.test, lab: numbers.lab, exam: numbers.exam };
    const body = { kind, description: this.description().trim(), ...scores };
    const id = this.id();
    const current = this.detail();
    const saved$ = !id
      ? this.api.create({ entryId: context.entryId, ...body })
      : current && !this.dirty()
        ? of(current)
        : this.api.update(id, body);
    return saved$.pipe(
      switchMap((detail) => {
        // Saved: a failed upload from here on must not lose the draft.
        this.detail.set(detail);
        return this.upload(detail);
      })
    );
  }

  private upload(detail: ICorrectionDetail): Observable<ICorrectionDetail> {
    const queued = this.queued();
    if (!queued.length) return of(detail);
    return from(queued).pipe(
      concatMap((item) =>
        this.api.addScript(detail._id, item.file).pipe(
          map((next) => {
            this.queued.update((list) =>
              list.filter((each) => each.key !== item.key)
            );
            return next;
          }),
          catchError((err) => {
            this.toast.showNotification(
              'error',
              `${item.file.name} not attached`,
              messageOf(err, 'The file could not be attached.')
            );
            return of(null);
          })
        )
      ),
      toArray(),
      map(
        (all) =>
          all.filter((each): each is ICorrectionDetail => !!each).pop() ??
          detail
      )
    );
  }

  /** Checked here so a wrong file is refused before it leaves the browser; the server checks the bytes again. */
  private addFiles(files: readonly File[]): void {
    const room = MAX_SCRIPTS - this.scriptCount();
    if (files.length > room) {
      this.toast.showNotification(
        'error',
        'Too many files',
        `A correction carries at most ${MAX_SCRIPTS} files.`
      );
    }
    const accepted: File[] = [];
    for (const file of files.slice(0, Math.max(0, room))) {
      if (!SCRIPT_TYPES.includes(file.type)) {
        this.toast.showNotification(
          'error',
          `${file.name} not added`,
          'Add the script as a photo (JPEG, PNG or WebP) or a PDF.'
        );
      } else if (file.size > MAX_SCRIPT_BYTES) {
        this.toast.showNotification(
          'error',
          `${file.name} not added`,
          'A script must be 5 MB or smaller.'
        );
      } else if (file.size === 0) {
        this.toast.showNotification(
          'error',
          `${file.name} not added`,
          'That file is empty.'
        );
      } else {
        accepted.push(file);
      }
    }
    if (!accepted.length) return;
    const stamp = Date.now();
    this.queued.update((queued) => [
      ...queued,
      ...accepted.map((file, index) => ({
        key: `${stamp}-${index}-${file.name}`,
        file,
      })),
    ]);
    // A saved draft takes the files at once; a new one takes them on its first save.
    const detail = this.detail();
    if (detail && this.editable()) {
      this.busy.set('upload');
      this.upload(detail)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (next) => {
            this.busy.set(null);
            this.detail.set(next);
          },
          error: () => this.busy.set(null),
        });
    }
  }

  private show(blob: Blob, tab: Window | null): void {
    const url = URL.createObjectURL(blob);
    if (tab) tab.location.href = url;
    else window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  private act(
    busy: Busy,
    request: Observable<ICorrectionDetail>,
    title: string,
    message: string
  ): void {
    this.busy.set(busy);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (detail) => {
        this.busy.set(null);
        this.toast.showNotification('success', title, message);
        this.hydrate(detail);
        this.badge.refresh();
      },
      error: (err) => {
        this.failed(
          err,
          `Not ${title.toLowerCase()}`,
          'That did not go through.'
        );
        const id = this.id();
        if (id) this.reload(id);
      },
    });
  }

  private confirm(
    data: ICorrectionDialogData
  ): Observable<CorrectionDialogResult> {
    return this.dialog
      .open<
        CorrectionDialogComponent,
        ICorrectionDialogData,
        CorrectionDialogResult
      >(CorrectionDialogComponent, { width: '32rem', maxWidth: '95vw', data })
      .afterClosed()
      .pipe(map((result) => result ?? null));
  }

  private failed(err: unknown, title: string, fallback: string): void {
    this.busy.set(null);
    this.toast.showNotification('error', title, messageOf(err, fallback));
  }

  /** A first save moves the address to the correction's own, so a reload finds it. */
  private landOn(detail: ICorrectionDetail): void {
    if (this.isNew()) {
      void this.router.navigate(['/result-corrections', detail._id], {
        replaceUrl: true,
      });
      return;
    }
    this.hydrate(detail);
  }

  /** A new correction: the score it starts from, from the result's class list. */
  private start(): void {
    const query = this.route.snapshot.queryParamMap;
    const resultId = query.get('result') ?? '';
    const entryId = query.get('entry') ?? '';
    if (!resultId || !entryId) {
      this.failure.set('Choose the result and the student first.');
      return;
    }
    this.api
      .resultStudents(resultId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          const student = data.students.find(
            (each) => each.entryId === entryId
          );
          if (!student) {
            this.failure.set('That score is not on this result.');
            return;
          }
          if (student.openCorrection) {
            void this.router.navigate(
              ['/result-corrections', student.openCorrection._id],
              { replaceUrl: true }
            );
            return;
          }
          if (student.blocked) {
            this.failure.set(student.blocked);
            return;
          }
          this.context.set({
            resultId,
            entryId,
            courseCode: data.result.courseCode,
            courseTitle: data.result.courseTitle,
            session: data.result.session,
            semester: data.result.semester,
            level: data.result.level,
            assessmentShape: data.result.assessmentShape,
            studentName: titleCase(student.fullName),
            registrationNumber: student.registrationNumber,
            original: {
              test: student.test,
              lab: student.lab,
              exam: student.exam,
              total: student.total,
              grade: student.grade,
              status: student.status,
              missingMarks: student.missingMarks,
            },
          });
          // The published scores to start from: change only what is wrong.
          this.scores.set({
            test: String(student.test),
            lab: String(student.lab),
            exam: String(student.exam),
          });
          this.kind.set(student.missingMarks.length ? 'MISSING' : null);
        },
        error: (err) =>
          this.failure.set(messageOf(err, 'This result could not be opened.')),
      });
  }

  private load(id: string): void {
    this.detail.set(null);
    this.failure.set(null);
    this.reload(id);
  }

  /** Saving, or typing that a refresh would wipe. */
  private midEdit(): boolean {
    return !!this.busy() || (this.editable() && this.dirty());
  }

  /** The correction again, without the skeleton, unless its author is mid-edit. */
  private refresh(): void {
    const id = this.id();
    if (!id || !this.detail() || this.midEdit()) return;
    this.api
      .detail(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (detail) => {
          if (id === this.id() && !this.midEdit()) this.hydrate(detail);
        },
        error: () => undefined,
      });
  }

  private reload(id: string): void {
    this.api
      .detail(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (detail) => this.hydrate(detail),
        error: (err) =>
          this.failure.set(
            messageOf(err, 'This correction could not be opened.')
          ),
      });
  }

  private hydrate(detail: ICorrectionDetail): void {
    this.detail.set(detail);
    this.context.set({
      resultId: detail.result,
      entryId: detail.entry,
      courseCode: detail.courseCode,
      courseTitle: detail.courseTitle,
      session: detail.session,
      semester: detail.semester,
      level: detail.level,
      assessmentShape: detail.assessmentShape,
      studentName: detail.student.name,
      registrationNumber: detail.student.registrationNumber,
      original: detail.original,
    });
    this.kind.set(detail.kind);
    this.description.set(detail.description);
    this.scores.set({
      test: String(detail.corrected.test),
      lab: String(detail.corrected.lab),
      exam: String(detail.corrected.exam),
    });
    this.attempted.set(false);
  }
}
