import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { of } from 'rxjs';

import { ToastService } from '../../../../../../@core/utility/toast.service';
import {
  ICourseEdit,
  ICourseEditInfo,
  ICourseOptions,
} from '../../../../../courses/models/course.model';
import { CoursesService } from '../../../../../courses/services/courses.service';
import { CourseEditDialogComponent } from './course-edit-dialog.component';

/** A Head sees and changes a course's option (the user, 2026-12-29). */
const MINING = { id: 'mining', name: 'Mining' };
const PETROLEUM = { id: 'petroleum', name: 'Petroleum Geology' };

const infoWith = (options: ICourseOptions | null): ICourseEditInfo => ({
  course: {
    id: 'c1',
    courseCode: 'GEO 401',
    courseTitle: 'Mine Design',
    courseLoad: 3,
    level: '400',
    semester: '1ST SEMESTER',
    assessmentShape: 'THEORY',
    department: { id: 'd1', name: 'Geology' },
  },
  resultCount: 0,
  registrations: 0,
  archive: 0,
  assessmentLocked: null,
  curricula: [],
  options,
  deletable: true,
  deleteRefusal: null,
  history: [],
});

describe('CourseEditDialogComponent — the option', () => {
  let fixture: ComponentFixture<CourseEditDialogComponent>;
  let component: CourseEditDialogComponent;
  let saved: ICourseEdit[];

  async function setup(options: ICourseOptions | null) {
    saved = [];
    await TestBed.configureTestingModule({
      imports: [CourseEditDialogComponent],
      providers: [
        provideNoopAnimations(),
        {
          provide: MAT_DIALOG_DATA,
          useValue: { courseId: 'c1', courseCode: 'GEO 401' },
        },
        { provide: MatDialogRef, useValue: { close: () => undefined } },
        {
          provide: ToastService,
          useValue: { showNotification: () => undefined },
        },
        {
          provide: CoursesService,
          useValue: {
            getCourseEditInfo: () => of({ data: infoWith(options) }),
            editCourse: (_id: string, edit: ICourseEdit) => {
              saved.push(edit);
              return of({
                data: {
                  ...infoWith(options),
                  changed: true,
                  resultsKept: 0,
                  minimumsRaised: [],
                },
              });
            },
          },
        },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(CourseEditDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const field = () =>
    (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="options"]'
    );

  it('shows the option the course has', async () => {
    await setup({ selected: [MINING], choices: [MINING, PETROLEUM] });

    expect(field()?.textContent).toContain('Mining');
    expect(component.changed()).toBeFalse();
  });

  it('sends the option alone when only it changed', async () => {
    await setup({ selected: [MINING], choices: [MINING, PETROLEUM] });

    component.setOptions(['petroleum']);
    component.save();

    expect(saved).toEqual([{ options: ['petroleum'] }]);
  });

  it('gives the course back to every student with none chosen', async () => {
    await setup({ selected: [MINING], choices: [MINING, PETROLEUM] });

    component.setOptions([]);
    component.save();

    expect(saved).toEqual([{ options: [] }]);
  });

  it('counts the same options in another order as no change', async () => {
    await setup({
      selected: [MINING, PETROLEUM],
      choices: [MINING, PETROLEUM],
    });

    component.setOptions(['petroleum', 'mining']);

    expect(component.changed()).toBeFalse();
  });

  it('leaves the form as it was where there is no option to choose', async () => {
    await setup(null);

    expect(field()).toBeNull();
    component.setTitle('Mine Design II');
    expect(component.edit()).toEqual({ courseTitle: 'Mine Design II' });
  });
});
