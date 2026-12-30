import { TitleCasePipe } from '@angular/common';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatTableModule } from '@angular/material/table';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { catchError, finalize, forkJoin, of, Subscription } from 'rxjs';
import { keepFresh } from '../../../../@core/live-data';
import { IAPIResponse } from '../../../../@core/models/api-response.model';
import { ToastService } from '../../../../@core/utility/toast.service';
import { EmptyStateComponent } from '../../../../@shared/components/empty-state/empty-state.component';
import { ButtonComponent } from '../../../../@shared/components/forms/button/button.component';
import { SearchInputComponent } from '../../../../@shared/components/forms/search-input/search-input.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import { ConfirmationComponent } from '../../../../@shared/components/confirmation/confirmation.component';
import { UploadDialogComponent } from '../../../../@shared/components/upload-dialog/upload-dialog.component';
import { AuthenticationService } from '../../../auth/service/auth.service';
import { LecturersService } from '../../../user-settings/service/lecturer.service';
import { AddStudentDialogComponent } from '../../components/add-student-dialog/add-student-dialog.component';
import {
  IStudent,
  IStudentAcademicFlags,
  IStudentImportSummary,
} from '../../models/student.model';
import { StudentService } from '../../services/student.service';

/** The levels a class of students can be at (the API's `Level`). */
const STUDENT_LEVELS: ReadonlySet<string> = new Set([
  '100',
  '200',
  '300',
  '400',
  '500',
  '600',
  'EXCEPTION',
]);

@Component({
  selector: 'app-students',
  imports: [
    RouterLink,
    SearchInputComponent,
    ButtonComponent,
    MatTableModule,
    MatTooltipModule,
    SkeletonTableComponent,
    EmptyStateComponent,
    TitleCasePipe,
  ],
  templateUrl: './students.component.html',
  styleUrl: './students.component.scss',
})
export class StudentsComponent implements OnInit {
  private readonly authService = inject(AuthenticationService);
  private readonly studentService = inject(StudentService);
  private readonly lecturerService = inject(LecturersService);
  private readonly dialog = inject(MatDialog);
  private readonly toastService = inject(ToastService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  displayedColumns: string[] = [
    'sn',
    'issues',
    'registrationNumber',
    'fullName',
    'actions',
  ];
  /** Table rows — the current view (filtered when a search term is active). */
  dataSource = signal<IStudent[]>([]);
  /** Immutable master list; the search always filters from here. */
  students = signal<IStudent[]>([]);
  /** Students with at least one failed course on a published result. */
  studentsWithIssues = signal<ReadonlySet<string>>(new Set());
  /** The active, trimmed search term (drives the "no matches" empty state). */
  searchTerm = signal('');
  /** Empty-state copy shown when a search returns no rows. */
  readonly noMatchesMessage = computed(
    () => `No students match "${this.searchTerm()}"`
  );

  /**
   * Students are added to the class an advisor holds. Between sets (level
   * NONE) there is none: the finished sets' students are on Extra Year and
   * Advised Sets, to read and print (the user, 2026-12-13). The API refuses
   * an add or an import as well.
   */
  readonly holdsAClass = computed(() => {
    const level = this.authService.activeAccount()?.assignedLevel;
    return !!level && STUDENT_LEVELS.has(level);
  });

  loading = signal(false);
  uploading = signal(false);
  /** The list request in flight, dropped when a newer one goes out. */
  private request?: Subscription;

  constructor() {
    keepFresh(() => this.getStudents(true));
  }

  ngOnInit(): void {
    this.getStudents();
  }

  /**
   * Filters the list by student name OR registration number. The debounce
   * lives in `SearchInputComponent`, which emits the term via `searchEvent`.
   */
  onStudentSearch(search: string): void {
    const term = (search ?? '').toLowerCase().trim();
    this.searchTerm.set(term);

    if (!term) {
      this.dataSource.set(this.students());
      return;
    }

    this.dataSource.set(
      this.students().filter(
        (student) =>
          student.fullName.toLowerCase().includes(term) ||
          student.registrationNumber.toLowerCase().includes(term)
      )
    );
  }

  getStudents(quiet = false) {
    const loud = !quiet || this.loading();
    this.request?.unsubscribe();
    if (loud) this.loading.set(true);
    const { school, department, assignedLevel } =
      this.authService.activeAccount()!;

    const query = {
      school: school?._id,
      department: department?._id,
      level: assignedLevel ?? undefined,
    };

    this.request = forkJoin({
      list: this.studentService.getStudents(query),
      flags: this.studentService.getAcademicIssueFlags(query).pipe(
        catchError(() =>
          of<IAPIResponse<IStudentAcademicFlags>>({
            status: false,
            statusCode: '',
            data: { studentIdsWithFailedCourses: [] },
            message: '',
          })
        )
      ),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ list, flags }) => {
          const sortedStudents = list.data.sort((a, b) =>
            (a.fullName ?? '').localeCompare(b.fullName ?? '')
          );

          this.students.set(sortedStudents);
          // Re-apply any active search term so a reload (upload/add) keeps
          // the current filter in sync with the search box.
          this.onStudentSearch(this.searchTerm());
          this.studentsWithIssues.set(
            new Set(flags.data.studentIdsWithFailedCourses ?? [])
          );
        },
        error: () => undefined,
      });
  }

  hasAcademicIssues(studentId: string | undefined): boolean {
    if (!studentId) return false;
    return this.studentsWithIssues().has(String(studentId));
  }

  uploadFile() {
    this.dialog
      .open(UploadDialogComponent, {
        width: '600px',
        data: {
          title: 'Upload Student List',
          description: 'Upload students list. Supported formats: .xlsx, .csv',
        },
      })
      .afterClosed()
      .subscribe({
        next: (file: File) => {
          if (file) this.uploadStudentsFile(file);
        },
      });
  }

  uploadStudentsFile(file: File) {
    this.uploading.set(true);

    this.lecturerService
      .importStudentDocument(file)
      .pipe(finalize(() => this.uploading.set(false)))
      .subscribe({
        next: (resp) => {
          if (!resp.status) return;
          // Say what the file actually did — "uploaded successfully" for a
          // file that added nobody sent advisors looking for students who
          // were never created.
          // The service types this response loosely (`IAPIResponse<any>`);
          // every field is read optionally below, so a missing one is safe.
          const summary = (resp.data ?? {}) as Partial<IStudentImportSummary>;
          const added = summary.newStudentsCount ?? 0;
          const updated = summary.updatedStudentsCount ?? 0;
          const conflicts = summary.conflicts ?? [];
          const skipped = (summary.skippedCount ?? 0) + conflicts.length;
          const parts = [`${added} added`, `${updated} updated`];
          if (skipped > 0) parts.push(`${skipped} skipped`);
          const detail =
            conflicts[0]?.reason ??
            (skipped > 0
              ? 'Rows without a name or registration number were skipped.'
              : '');

          this.toastService.showNotification(
            added + updated > 0 ? 'success' : 'warning',
            added + updated > 0 ? 'Student list uploaded' : 'No students added',
            `${parts.join(', ')}.${detail ? ` ${detail}` : ''}`
          );

          this.getStudents();
        },
      });
  }

  addStudent() {
    this.dialog
      .open(AddStudentDialogComponent, {
        width: '600px',
      })
      .afterClosed()
      .subscribe({
        next: (result) => {
          if (result) this.getStudents();
        },
      });
  }

  viewStudentProfile(regNo: string) {
    this.router.navigate([regNo], { relativeTo: this.route });
  }

  /** Deactivate/reactivate a student (withdrawn/suspended) — never deletes. */
  toggleActivateDeactivate(student: IStudent) {
    const deactivating = (student as { isActive?: boolean }).isActive !== false;
    const ref = this.dialog.open(ConfirmationComponent, {
      data: {
        message: deactivating
          ? `Deactivate ${student.fullName}?`
          : `Reactivate ${student.fullName}?`,
        subTitle: deactivating
          ? 'They keep read access to results published before today, are ' +
            'skipped by auto-registration, and receive nothing published afterwards.'
          : 'They resume as a normal active student.',
      },
    });
    ref.afterClosed().subscribe((confirmed: boolean) => {
      if (!confirmed) return;
      this.studentService
        .setStudentStatus(student._id, !deactivating)
        .subscribe({
          next: () => {
            this.toastService.showNotification(
              'success',
              deactivating ? 'Student deactivated' : 'Student reactivated',
              student.fullName ?? ''
            );
            this.getStudents();
          },
          error: (err: { error?: { message?: string } }) =>
            this.toastService.showNotification(
              'error',
              'Update failed',
              err?.error?.message ?? 'Could not update the student.'
            ),
        });
    });
  }
}
