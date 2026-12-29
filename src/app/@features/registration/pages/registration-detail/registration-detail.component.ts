import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { DatePipe, TitleCasePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription, finalize } from 'rxjs';
import { keepFresh } from '../../../../@core/live-data';
import { ToastService } from '../../../../@core/utility/toast.service';
import { AuthenticationService } from '../../../auth/service/auth.service';
import { ConfirmationComponent } from '../../../../@shared/components/confirmation/confirmation.component';
import { ButtonComponent } from '../../../../@shared/components/forms/button/button.component';
import { SkeletonComponent } from '../../../../@shared/components/skeleton/skeleton.component';
import {
  ICourseRegistration,
  ICurriculumEntry,
  IOutstandingCarryOver,
  IOutstandingExcusedCourse,
  IRegistrationEntry,
  IRegistrationStudent,
  IStudentCgpa,
  RegistrationEntryStatus,
  RegistrationEntryType,
  RegistrationStatus,
} from '../../models/registration.model';
import { RegistrationService } from '../../services/registration.service';

interface IAddCandidate {
  courseId: string;
  label: string;
  kind: 'CURRICULUM' | 'CARRYOVER';
}

/**
 * One student's registration: load meter, entries with drop controls,
 * unplaced carry-overs with the engine's suggestions, add-course panel,
 * overload approval, CGPA context and the full decision trace.
 */
@Component({
  selector: 'app-registration-detail',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    TitleCasePipe,
    ReactiveFormsModule,
    MatFormFieldModule,
    MatSelectModule,
    ButtonComponent,
    SkeletonComponent,
  ],
  templateUrl: './registration-detail.component.html',
  styleUrl: './registration-detail.component.scss',
})
export class RegistrationDetailComponent implements OnInit {
  private readonly registrationService = inject(RegistrationService);
  private readonly authService = inject(AuthenticationService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);

  readonly RegistrationStatus = RegistrationStatus;
  readonly EntryStatus = RegistrationEntryStatus;

  loading = signal(true);
  acting = signal(false);
  registration = signal<ICourseRegistration | null>(null);
  cgpa = signal<IStudentCgpa | null>(null);
  ledger = signal<IOutstandingCarryOver[]>([]);
  /** Excused courses still owed — outstanding, but never carry-overs. */
  excusedCourses = signal<IOutstandingExcusedCourse[]>([]);
  curriculum = signal<ICurriculumEntry[]>([]);
  showTrace = signal(false);

  addCtrl = new FormControl<string>('');

  readonly student = computed<IRegistrationStudent | null>(() => {
    const reg = this.registration();
    return reg && typeof reg.student === 'object' ? reg.student : null;
  });

  readonly activeEntries = computed(() =>
    (this.registration()?.entries ?? []).filter(
      (e) => e.status === RegistrationEntryStatus.REGISTERED
    )
  );

  readonly droppedEntries = computed(() =>
    (this.registration()?.entries ?? []).filter(
      (e) => e.status === RegistrationEntryStatus.DROPPED
    )
  );

  readonly siwesUnits = computed(() => {
    const reg = this.registration();
    return reg ? reg.totalUnits - reg.nonSiwesUnits : 0;
  });

  /** Non-SIWES cap for the meter: 24, or 27 when 400L+. */
  readonly unitCap = computed(() => {
    const level = Number(this.registration()?.level ?? 0);
    return level >= 400 ? 27 : 24;
  });

  readonly addCandidates = computed<IAddCandidate[]>(() => {
    const reg = this.registration();
    if (!reg) return [];
    const registered = new Set(
      this.activeEntries().map((e) => String(e.course))
    );
    const dropped = new Set(this.droppedEntries().map((e) => String(e.course)));
    const fromCurriculum: IAddCandidate[] = this.curriculum()
      .filter(
        (c) =>
          !registered.has(c.course._id) &&
          // One they were already registered for can be put back.
          (this.isForStudent(c) || dropped.has(c.course._id))
      )
      .map((c) => ({
        courseId: c.course._id,
        label: `${c.course.courseCode} · ${c.units}u · ${c.courseType}${c.electiveGroup ? ` (${c.electiveGroup})` : ''}${c.optionNames?.length ? ` · ${c.optionNames.join(', ')}` : ''}`,
        kind: 'CURRICULUM',
      }));
    const fromLedger: IAddCandidate[] = this.ledger()
      .filter(
        (c) => !registered.has(c.courseId) && c.courseSemester === reg.semester
      )
      .map((c) => ({
        courseId: c.courseId,
        label: `${c.courseCode} · ${c.units}u · CARRY-OVER (failed ${c.failedInSession})`,
        kind: 'CARRYOVER',
      }));
    return [...fromLedger, ...fromCurriculum];
  });

  /**
   * Another option's course is not theirs to take, and the API refuses it. A
   * student who has not chosen an option yet sees them all, named.
   */
  private isForStudent(row: ICurriculumEntry): boolean {
    const chosen = this.student()?.programmeOptionId;
    return !chosen || !row.options?.length || row.options.includes(chosen);
  }

  private request?: Subscription;

  constructor() {
    keepFresh(() => {
      const reg = this.registration();
      if (!reg || this.acting()) return;
      this.fetch(reg._id, true);
      this.loadContext(reg);
    });
  }

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      this.loading.set(false);
      return;
    }
    this.fetch(id);
  }

  private fetch(id: string, quiet = false): void {
    const loud = !quiet || this.loading();
    this.request?.unsubscribe();
    if (loud) this.loading.set(true);
    this.request = this.registrationService
      .findOne(id)
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (resp) => {
          // An action sent meanwhile brings its own answer.
          if (this.acting()) return;
          this.registration.set(resp.data);
          if (loud) this.loadContext(resp.data);
        },
        error: () => {
          if (!loud) return;
          this.toast.showNotification(
            'error',
            'Not found',
            'Could not load this registration.'
          );
        },
      });
  }

  private loadContext(reg: ICourseRegistration): void {
    const studentId =
      typeof reg.student === 'object' ? reg.student._id : reg.student;
    this.registrationService.cgpa(studentId).subscribe({
      next: (resp) => this.cgpa.set(resp.data),
    });
    this.registrationService.carryOvers(studentId).subscribe({
      next: (resp) => this.ledger.set(resp.data ?? []),
    });
    this.registrationService.excusedCourses(studentId).subscribe({
      next: (resp) => this.excusedCourses.set(resp.data ?? []),
    });
    const departmentId = this.authService.activeAccount()?.department?._id;
    if (departmentId) {
      this.registrationService
        .curriculum(departmentId, reg.level, reg.semester)
        .subscribe({ next: (resp) => this.curriculum.set(resp.data ?? []) });
    }
  }

  goBack(): void {
    void this.router.navigate(['/registration']);
  }

  resetRegistration(): void {
    const reg = this.registration();
    if (!reg) return;
    const ref = this.dialog.open(ConfirmationComponent, {
      data: {
        message: 'Reset this registration?',
        subTitle:
          'It is deleted and regenerated from scratch the next time you run ' +
          'auto-registration. Manual edits on it are lost.',
      },
    });
    ref.afterClosed().subscribe((confirmed: boolean) => {
      if (!confirmed) return;
      this.acting.set(true);
      this.registrationService
        .reset(reg._id)
        .pipe(finalize(() => this.acting.set(false)))
        .subscribe({
          next: () => {
            this.toast.showNotification(
              'success',
              'Registration reset',
              'Run auto-registration again to regenerate it.'
            );
            void this.router.navigate(['/registration']);
          },
          error: (err: { error?: { message?: string } }) =>
            this.toast.showNotification(
              'error',
              'Reset failed',
              err?.error?.message ?? 'Could not reset this registration.'
            ),
        });
    });
  }

  approveOverload(): void {
    const reg = this.registration();
    if (!reg) return;
    const ref = this.dialog.open(ConfirmationComponent, {
      data: {
        message: 'Approve this overload?',
        subTitle:
          `${reg.nonSiwesUnits} units exceeds the normal 24-unit cap. ` +
          `Approving effects the registration as proposed.`,
      },
    });
    ref.afterClosed().subscribe((confirmed: boolean) => {
      if (!confirmed) return;
      this.mutate(this.registrationService.approveOverload(reg._id));
    });
  }

  dropEntry(entry: IRegistrationEntry): void {
    const reg = this.registration();
    if (!reg) return;
    const ref = this.dialog.open(ConfirmationComponent, {
      data: {
        message: `Drop ${entry.courseCode}?`,
        subTitle:
          entry.type === RegistrationEntryType.COMPULSORY
            ? 'This is a COMPULSORY course — dropping defers it to a future session.'
            : 'The course is removed from this registration (kept in the audit trail).',
      },
    });
    ref.afterClosed().subscribe((confirmed: boolean) => {
      if (!confirmed) return;
      this.mutate(
        this.registrationService.editEntries(reg._id, {
          drop: [{ courseId: String(entry.course) }],
        })
      );
    });
  }

  /**
   * The student was excused from sitting this exam by the school.
   *
   * Distinct from a plain drop: no grade is recorded, the CGPA is untouched,
   * and the course stays OUTSTANDING — re-registered in a later session as a
   * fresh registration, never a carry-over. If the CA does not do this, the
   * student must sit the exam and failing to do so is an ordinary F.
   */
  excuseEntry(entry: IRegistrationEntry): void {
    const reg = this.registration();
    if (!reg) return;
    const ref = this.dialog.open(ConfirmationComponent, {
      data: {
        message: `Excuse ${entry.courseCode} from this semester?`,
        subTitle:
          'Use this only when the school approved the student missing the ' +
          'exam. No grade is recorded and their CGPA is not affected, but ' +
          `${entry.courseCode} stays outstanding and will be registered ` +
          'again in a later session as a fresh registration — not a ' +
          'carry-over. Fully audited.',
      },
    });
    ref.afterClosed().subscribe((confirmed: boolean) => {
      if (!confirmed) return;
      this.mutate(
        this.registrationService.excuseCourse(reg._id, String(entry.course))
      );
    });
  }

  addSelected(): void {
    const reg = this.registration();
    const courseId = this.addCtrl.value;
    if (!reg || !courseId) return;
    this.mutate(
      this.registrationService.editEntries(reg._id, {
        add: [{ courseId }],
      })
    );
    this.addCtrl.setValue('');
  }

  private mutate(
    call: ReturnType<RegistrationService['approveOverload']>
  ): void {
    this.acting.set(true);
    call.pipe(finalize(() => this.acting.set(false))).subscribe({
      next: (resp) => {
        this.registration.set(resp.data);
        // An excusal changes the outstanding list, so refresh it here rather
        // than leaving the panel stale until the next page load.
        this.loadContext(resp.data);
        this.toast.showNotification(
          'success',
          'Updated',
          'Registration updated.'
        );
      },
      error: (err: { error?: { message?: string } }) =>
        this.toast.showNotification(
          'error',
          'Action failed',
          err?.error?.message ?? 'Could not update the registration.'
        ),
    });
  }

  entryTypeClass(type: RegistrationEntryType): string {
    return `reg-type reg-type--${type.toLowerCase()}`;
  }

  statusLabel(status: RegistrationStatus): string {
    switch (status) {
      case RegistrationStatus.ACTIVE:
        return 'Registered';
      case RegistrationStatus.PENDING_CA_APPROVAL:
        return 'Awaiting your approval';
      case RegistrationStatus.NEEDS_ATTENTION:
        return 'Needs attention';
    }
  }

  toggleTrace(): void {
    this.showTrace.update((v) => !v);
  }

  trackEntry(_index: number, entry: IRegistrationEntry): string {
    return entry._id;
  }

  trackIndex(index: number): number {
    return index;
  }
}
