import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { of, throwError } from 'rxjs';
import { RegistrationService } from '../../../registration/services/registration.service';
import { StudentService } from '../../services/student.service';
import { StudentCoursesComponent } from './student-courses.component';

const entry = (courseCode: string, more: object = {}) => ({
  _id: courseCode,
  courseCode,
  courseTitle: `${courseCode} title`,
  units: 3,
  type: 'COMPULSORY',
  status: 'REGISTERED',
  carriedFromSession: null,
  droppedReason: null,
  ...more,
});

const registrations = [
  {
    _id: 'r2',
    session: '2025/2026',
    semester: '1ST SEMESTER',
    level: 'EXCEPTION',
    status: 'PENDING_CA_APPROVAL',
    totalUnits: 6,
    entries: [
      entry('MTH 101', { type: 'CARRYOVER', carriedFromSession: '2021/2022' }),
      entry('BIO 201', { type: 'ELECTIVE' }),
    ],
  },
  {
    _id: 'r1',
    session: '2024/2025',
    semester: '2ND SEMESTER',
    level: '400',
    status: 'ACTIVE',
    totalUnits: 3,
    entries: [
      entry('MTH 402'),
      entry('MTH 404', { status: 'DROPPED', excused: true }),
      entry('MTH 406', {
        status: 'DROPPED',
        deferred: true,
        deferredToSession: '2025/2026',
      }),
    ],
  },
];

describe('StudentCoursesComponent', () => {
  let forStudent: jasmine.Spy;
  let getStudentByRegNo: jasmine.Spy;
  let navigate: jasmine.Spy;

  const open = (): ComponentFixture<StudentCoursesComponent> => {
    const fixture = TestBed.createComponent(StudentCoursesComponent);
    fixture.detectChanges();
    return fixture;
  };
  const text = (fixture: ComponentFixture<StudentCoursesComponent>): string =>
    (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, ' ') ??
    '';

  beforeEach(() => {
    getStudentByRegNo = jasmine.createSpy().and.returnValue(
      of({
        data: {
          _id: 's1',
          fullName: 'ADA OBI',
          registrationNumber: '20171048826',
        },
      })
    );
    forStudent = jasmine.createSpy().and.returnValue(of({ data: registrations }));
    navigate = jasmine.createSpy();
    TestBed.configureTestingModule({
      imports: [StudentCoursesComponent],
      providers: [
        // The shared button's icon asks for it.
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        { provide: StudentService, useValue: { getStudentByRegNo } },
        { provide: RegistrationService, useValue: { forStudent } },
        { provide: Router, useValue: { navigate } },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { paramMap: convertToParamMap({ regNo: '20171048826' }) },
          },
        },
      ],
    });
  });

  it('lists every semester the student registered, the newest one open', () => {
    const fixture = open();
    expect(forStudent).toHaveBeenCalledOnceWith('s1');
    const blocks = (
      fixture.nativeElement as HTMLElement
    ).querySelectorAll('details');
    expect(Array.from(blocks, (block) => block.open)).toEqual([true, false]);
    expect(text(fixture)).toContain('2025/2026 · 1st Semester');
    expect(text(fixture)).toContain('Extra year · 2 courses · 6 units');
    expect(text(fixture)).toContain('400 Level · 1 course · 3 units');
  });

  it('says what each course is and keeps dropped ones apart', () => {
    const [extraYear, final] = open().componentInstance.semesters();
    expect(extraYear.status).toBe('Awaiting approval');
    expect(extraYear.registered.map((row) => [row.type, row.note])).toEqual([
      ['Carryover', 'Carried over from 2021/2022'],
      ['Borrowed', ''],
    ]);
    expect(final.registered.map((row) => row.code)).toEqual(['MTH 402']);
    expect(final.dropped.map((row) => row.note)).toEqual([
      'Excused from the exam',
      'Moved to 2025/2026',
    ]);
  });

  it('labels the units and the type on a phone card', () => {
    const cells = (
      open().nativeElement as HTMLElement
    ).querySelectorAll<HTMLElement>('tbody tr:first-child td[data-label]');
    expect(Array.from(cells, (cell) => cell.dataset['label'])).toContain(
      'Units'
    );
    expect(Array.from(cells, (cell) => cell.dataset['label'])).toContain(
      'Type'
    );
  });

  it('says when nothing has been registered', () => {
    forStudent.and.returnValue(of({ data: [] }));
    expect(text(open())).toContain('has not registered any courses yet');
  });

  it('offers another try when the courses do not load', () => {
    forStudent.and.returnValue(throwError(() => ({ status: 500 })));
    const fixture = open();
    expect(text(fixture)).toContain('could not load');
    forStudent.and.returnValue(of({ data: registrations }));
    fixture.componentInstance.loadCourses();
    fixture.detectChanges();
    expect(text(fixture)).toContain('MTH 101');
  });

  it('shows why a student cannot be opened, and asks for no courses', () => {
    getStudentByRegNo.and.returnValue(
      throwError(() => ({ status: 404, error: { message: 'Not on your list.' } }))
    );
    expect(text(open())).toContain('Not on your list.');
    expect(forStudent).not.toHaveBeenCalled();
  });

  it('goes back to the profile', () => {
    open().componentInstance.backToProfile();
    expect(navigate).toHaveBeenCalledOnceWith(['/students', '20171048826']);
  });
});
