import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AuthenticationService } from '../../../../../auth/service/auth.service';
import { importProvidersFrom } from '@angular/core';
import { NgIdleModule } from '@ng-idle/core';
import { provideStore } from '@ngrx/store';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';

import { ToastService } from '../../../../../../@core/utility/toast.service';
import { CreateCourseComponent } from './create-course.component';

describe('CreateCourseComponent', () => {
  let component: CreateCourseComponent;
  let fixture: ComponentFixture<CreateCourseComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CreateCourseComponent],
      providers: [
        // Most components read the signed-in account during construction or
        // ngOnInit and cannot survive it being null. The stub signs the test
        // in as somebody rather than each component growing a null guard that
        // only exists to satisfy a test.
        {
          provide: AuthenticationService,
          useValue: {
            activeAccount: signal({
              id: 'user-1',
              role: 'LECTURER',
              school: { _id: 'school-1' },
              faculty: { _id: 'faculty-1' },
              department: { _id: 'dept-1' },
            }),
            accounts: signal([]),
            getToken: 'test-token',
          },
        },

        // CLI stub specs configure no providers, so any component that injects
        // a service dies on DI rather than testing anything. These four cover
        // what standalone components in this app actually reach for.
        provideStore({}),
        importProvidersFrom(NgIdleModule.forRoot()),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
      ],
    })
    .compileComponents();

    fixture = TestBed.createComponent(CreateCourseComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  /** Adding a course for one of the department's options (2026-12-29). */
  describe('the department options', () => {
    const MINING = { _id: 'option-mining', name: 'Mining Geology' };
    const PETROLEUM = { _id: 'option-petroleum', name: 'Petroleum Geology' };
    let http: HttpTestingController;

    const request = (path: string) =>
      http.expectOne((req) => req.url.endsWith(path));
    const field = () =>
      (fixture.nativeElement as HTMLElement).querySelector(
        'mat-select[formControlName="options"]'
      );
    const text = () =>
      (fixture.nativeElement as HTMLElement).textContent ?? '';
    const answerOptions = (data: unknown[]) => {
      request('/curriculum/options').flush({ status: true, data });
      fixture.detectChanges();
    };

    beforeEach(() => {
      http = TestBed.inject(HttpTestingController);
    });

    it('offers every student or the options, where the department has some', () => {
      answerOptions([MINING, PETROLEUM]);
      expect(field()).not.toBeNull();
      expect(field()?.textContent).toContain('Every student');
      expect(component.form.controls.options.value).toEqual([]);
    });

    it('leaves the form as it was where the department has none', () => {
      answerOptions([]);
      expect(field()).toBeNull();
      expect(text()).not.toContain('Reload the page to choose an option');
      expect(text()).toContain('Every student at this level takes it.');
    });

    it('says so when the options could not be loaded', () => {
      request('/curriculum/options').flush(null, {
        status: 500,
        statusText: 'Server Error',
      });
      fixture.detectChanges();
      expect(field()).toBeNull();
      expect(text()).toContain('Reload the page to choose an option');
    });

    it('says who a compulsory course is for once an option is chosen', () => {
      answerOptions([MINING, PETROLEUM]);
      component.form.controls.options.setValue([MINING._id]);
      fixture.detectChanges();
      expect(text()).toContain('Every student in the chosen option takes it.');
      component.form.controls.options.setValue([MINING._id, PETROLEUM._id]);
      fixture.detectChanges();
      expect(text()).toContain('Every student in the chosen options takes it.');
    });

    it('sends the option with the check and with the saved course', () => {
      const toast = spyOn(TestBed.inject(ToastService), 'showNotification');
      spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
      answerOptions([MINING, PETROLEUM]);
      component.form.patchValue({
        courseCode: 'GLY 401',
        courseTitle: 'Ore Deposits',
        level: '400',
        options: [MINING._id],
      });

      component.submit();
      const check = request('/curriculum/entry/check');
      expect(check.request.body.options).toEqual([MINING._id]);
      check.flush({ status: true, data: { raiseNeeded: false, code: null } });

      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/courses'))
        .flush({ status: true, data: { _id: 'course-1' } });

      const entry = request('/curriculum/entry');
      expect(entry.request.body.courseId).toBe('course-1');
      expect(entry.request.body.options).toEqual([MINING._id]);
      entry.flush({ status: true, data: { saved: true, blockIssues: [] } });
      expect(toast).toHaveBeenCalledWith(
        'success',
        'Course Created',
        'Course created and classified as COMPULSORY for Mining Geology.'
      );
    });
  });
});
