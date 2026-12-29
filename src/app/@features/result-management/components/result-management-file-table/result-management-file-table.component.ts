import { SelectionModel } from '@angular/cdk/collections';
import { DatePipe } from '@angular/common';
import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  OnDestroy,
  OnInit,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import {
  MatCheckboxChange,
  MatCheckboxModule,
} from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatMenuModule } from '@angular/material/menu';
import { PageEvent } from '@angular/material/paginator';
import { MatSelectChange, MatSelectModule } from '@angular/material/select';
import { MatTableModule } from '@angular/material/table';
import { Store } from '@ngrx/store';
import { IPaginator } from '../../../../@core/models/paginator.model';
import { IDepartment, IFaculty } from '../../../../@core/models/school.model';
import { ResultApprovedForMePipe } from '../../../../@core/pipes/result-approved-for-me.pipe';
import { AppState } from '../../../../@core/store/app.state';
import {
  loadDepartments,
  loadFaculties,
} from '../../../../@core/store/school/school.action';
import {
  departmentsSelector,
  facultiesSelector,
} from '../../../../@core/store/school/school.selector';
import { EmptyStateComponent } from '../../../../@shared/components/empty-state/empty-state.component';
import { ButtonComponent } from '../../../../@shared/components/forms/button/button.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import { PaginatorComponent } from '../../../../@shared/components/paginator/paginator.component';
import { RoleEnum } from '../../../auth/model/auth.model';
import { AuthenticationService } from '../../../auth/service/auth.service';
import { IResult, ResultStatusEnum } from '../../models/results.model';
import { isResultReadonlyForLecturer } from '../../utils/workflow';

/** Empty means "no filter" — what Clear sends so the table shows everything again. */
export interface FileTableFilter {
  faculty?: string;
  department?: string;
}

@Component({
  selector: 'app-result-management-file-table',
  imports: [
    DatePipe,
    MatTableModule,
    PaginatorComponent,
    MatCheckboxModule,
    MatSelectModule,
    MatFormFieldModule,
    MatMenuModule,
    EmptyStateComponent,
    SkeletonTableComponent,
    ButtonComponent,
    ReactiveFormsModule,
    ResultApprovedForMePipe,
  ],
  templateUrl: './result-management-file-table.component.html',
  styleUrl: './result-management-file-table.component.scss',
})
export class ResultManagementFileTableComponent implements OnInit, OnDestroy {
  private readonly authService = inject(AuthenticationService);
  private readonly store = inject(Store<AppState>);
  // private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  faculties = signal<IFaculty[]>([]);
  departments = signal<IDepartment[]>([]);
  selectedResultId = signal<string | null>(null);
  activeRow = signal<IResult | null>(null);

  userRole = this.authService.activeAccount()?.role as RoleEnum;

  loading = input<boolean>(false);
  expand = input<boolean>(false);
  results = input<IResult[]>([]);
  pagination = input<IPaginator>();

  viewResultEvent = output<IResult>();
  trackResultEvent = output<IResult | null>();
  deleteResultEvent = output<IResult>();
  filterEvent = output<FileTableFilter>();
  pageEvent = output<PageEvent>();

  displayedColumns: string[] = [
    'select',
    'courseCode',
    'courseTitle',
    'semester',
    'department',
    'faculty',
    'uploadedBy',
    'createdAt',
    'updatedAt',
  ];
  dataSource = signal<IResult[]>([]);
  selection = new SelectionModel<IResult>(true, []);

  RoleEnum = RoleEnum;

  // A faculty alone is a filter; the department narrows it further. Both
  // used to be required, so the button stayed disabled until a department
  // was picked too.
  filterForm = new FormGroup({
    faculty: new FormControl<IFaculty | null>(null, Validators.required),
    department: new FormControl<IDepartment | null>(null),
  });

  /** Signal mirrors of the form — a `computed` cannot read a FormControl. */
  readonly facultyChosen = signal(false);
  /** Whether the table is showing a filtered list, so Clear can undo it. */
  private readonly filterApplied = signal(false);
  readonly showClear = computed(
    () => this.facultyChosen() || this.filterApplied()
  );

  constructor() {
    effect(() => {
      if (this.results()) this.dataSource.set(this.results());
    });
  }

  ngOnInit(): void {
    this.loadUserSchool();
    this.filterForm.controls.faculty.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((faculty) => this.facultyChosen.set(!!faculty));
  }

  loadUserSchool() {
    const currentUser = this.authService.activeAccount();
    if (currentUser) {
      const schoolId = currentUser.school!._id;
      this.getFaculties(schoolId);
    }
  }

  getFaculties(schoolId: string): void {
    if (!schoolId) return;

    this.store.dispatch(loadFaculties({ schoolId }));
    this.store
      .select(facultiesSelector)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (faculties) => {
          this.faculties.set(faculties);
        },
      });
  }

  getDepartments(event: MatSelectChange | string): void {
    const facultyId =
      typeof event === 'string' ? event : (event.value as IFaculty)._id;
    // A department from the faculty just left would make a filter that
    // matches nothing.
    this.filterForm.controls.department.reset();

    this.store.dispatch(loadDepartments({ facultyId }));
    this.store
      .select(departmentsSelector)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (departments) => this.departments.set(departments),
      });
  }

  /** Whether the number of selected elements matches the total number of rows. */
  isAllSelected() {
    const numSelected = this.selection.selected.length;
    const numRows = this.dataSource().length;
    return numSelected === numRows;
  }

  //** Whether the lecturer may select this row for an action (send/resend). */
  isRowDisabled(result: IResult): boolean {
    // A Head or Dean sees results they already passed on (an external result
    // now with the students' department HOD, one the Dean returned to the
    // HOD). Those can be opened, but only a result on their own desk can be
    // selected for an action — the API refuses the rest anyway.
    // A Course Advisor may publish only a COMPLETE result sent to them. Their
    // own unsent import drafts carry no handler yet, so only COMPLETE rows are
    // held to it.
    const handlerGated =
      this.userRole === RoleEnum.HOD ||
      this.userRole === RoleEnum.DEAN ||
      (this.userRole === RoleEnum.COURSE_ADVISOR &&
        result.status === ResultStatusEnum.COMPLETE);
    if (handlerGated) {
      const myId = this.authService.activeAccount()?.id;
      // Lists send the id; a populated handler would carry it as `_id`.
      const handler: unknown = result.receivingHandler;
      const handlerId =
        handler && typeof handler === 'object' && '_id' in handler
          ? String((handler as { _id: unknown })._id)
          : String(handler ?? '');
      return !!myId && handlerId !== myId;
    }
    return (
      this.userRole === RoleEnum.LECTURER && isResultReadonlyForLecturer(result)
    );
  }

  /**
   * A Dean copied on a result sent to a department in their faculty. It is
   * here to be followed, not acted on — the row says so.
   */
  isCopiedToMe(result: IResult): boolean {
    const myId = this.authService.activeAccount()?.id;
    return (
      this.userRole === RoleEnum.DEAN &&
      !!myId &&
      (result.copiedDeans ?? []).some((dean) => String(dean) === myId)
    );
  }

  /**
   * Rows we still grey out + blur. A lecturer can now open a result that has
   * left their custody (read-only), so they are no longer blurred — only the
   * Course Coordinator's not-yet-received results stay blurred.
   */
  isBlurred(result: IResult): boolean {
    return this.userRole === RoleEnum.COURSE_COORDINATOR && !result.hasBeenSent;
  }

  /** Whether the number of selected enabled elements matches the total number of enabled rows. */
  isAllEnabledSelected() {
    const enabledResults = this.dataSource().filter(
      (r) => !this.isRowDisabled(r)
    );
    const numSelected = this.selection.selected.filter(
      (r) => !this.isRowDisabled(r)
    ).length;
    return numSelected === enabledResults.length && enabledResults.length > 0;
  }

  /** Selects all enabled rows if they are not all selected; otherwise clear selection. */
  toggleAllRows() {
    if (this.isAllEnabledSelected()) {
      this.selection.clear();
      return;
    }

    const enabledResults = this.dataSource().filter(
      (r) => !this.isRowDisabled(r)
    );
    this.selection.select(...enabledResults);
  }

  /** The label for the checkbox on the passed row */
  checkboxLabel(row?: IResult): string {
    if (!row) {
      return `${this.isAllEnabledSelected() ? 'deselect' : 'select'} all`;
    }

    return `${this.selection.isSelected(row) ? 'deselect' : 'select'} row ${row._id}`;
  }

  onCheckboxChange(event: MatCheckboxChange, result: IResult) {
    const checked = event.checked;

    if (checked) {
      this.selection.select(result);
      this.activeRow.set(result);
    } else {
      this.selection.deselect(result);
      this.activeRow.set(null);
    }

    if (this.selection.isSelected(result)) {
      this.selectedResultId.set(result._id);
      this.trackResultEvent.emit(result);
    } else {
      if (this.selectedResultId() === result._id) {
        this.selectedResultId.set(null);
      }
      this.trackResultEvent.emit(null);
    }
  }

  /**
   * The list was read again behind the scenes: the same rows stay ticked and
   * highlighted. A ticked row that has moved on, or is no longer this
   * person's to act on, is let go.
   */
  carryOver(fresh: IResult[]): void {
    const byId = new Map(fresh.map((result) => [result._id, result]));
    const ticked = this.selection.selected.flatMap((was) => {
      const now = byId.get(was._id);
      return now && now.status === was.status && !this.isRowDisabled(now)
        ? [now]
        : [];
    });
    this.selection.clear();
    this.selection.select(...ticked);

    const active = byId.get(this.activeRow()?._id ?? '');
    if (active) {
      this.activeRow.set(active);
      this.trackResultEvent.emit(active);
    }
  }

  viewResult(result: IResult) {
    // A lecturer may open a result that has left their custody — the
    // edit-results page renders it read-only.
    this.viewResultEvent.emit(result);
  }

  trackResult(result: IResult) {
    if (this.isRowDisabled(result) && this.activeRow() !== result) {
      this.activeRow.set(result);
      this.trackResultEvent.emit(result);
    } else if (this.isRowDisabled(result) && this.activeRow() === result) {
      this.activeRow.set(null);
      this.trackResultEvent.emit(null);
    } else if (this.activeRow() === result) {
      this.selection.deselect(result);
      this.activeRow.set(null);
      this.trackResultEvent.emit(null);
    } else {
      this.selection.select(result);
      this.activeRow.set(result);
      this.trackResultEvent.emit(result);
    }
  }

  paginate(page: PageEvent) {
    this.pageEvent.emit(page);
  }

  deleteResult(result: IResult) {
    this.deleteResultEvent.emit(result);
  }

  filter() {
    const { faculty, department } = this.filterForm.value;
    if (!faculty) return;
    this.filterEvent.emit({
      faculty: faculty._id,
      ...(department ? { department: department._id } : {}),
    });
    this.filterApplied.set(true);
  }

  /**
   * Empty the boxes AND show everything again. It used to reset only the
   * boxes, leaving the table filtered with nothing on screen saying so.
   */
  clearFilter() {
    this.filterForm.reset();
    this.departments.set([]);
    if (this.filterApplied()) this.filterEvent.emit({});
    this.filterApplied.set(false);
  }

  isApprovedForMe(rejectedBy: string[]) {
    const userId = this.authService.activeAccount()?.id;
    return rejectedBy.includes(userId!);
  }

  ngOnDestroy(): void {
    this.selectedResultId.set(null);
  }
}
