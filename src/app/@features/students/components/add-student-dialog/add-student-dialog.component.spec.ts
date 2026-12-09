import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AuthenticationService } from '../../../auth/service/auth.service';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';

import { AddStudentDialogComponent } from './add-student-dialog.component';

describe('AddStudentDialogComponent', () => {
  let component: AddStudentDialogComponent;
  let fixture: ComponentFixture<AddStudentDialogComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AddStudentDialogComponent],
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
        // A dialog component cannot be constructed outside a dialog, so the
        // two things the CDK would normally hand it are stubbed.
        { provide: MatDialogRef, useValue: { close: () => undefined } },
        { provide: MAT_DIALOG_DATA, useValue: {} },
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
      ],
    })
    .compileComponents();

    fixture = TestBed.createComponent(AddStudentDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  // The university's registration-number rule (2026-12-08).
  describe('the registration-number rule', () => {
    const FUTO = {
      _id: 'school-1',
      name: 'Federal University of Technology, Owerri',
      acronym: 'FUTO',
      registrationNumberFormat: {
        characters: 'DIGITS',
        minLength: 11,
        maxLength: 11,
        example: '20171048835',
      },
    };

    const answerSchool = (school: object) => {
      const http = TestBed.inject(HttpTestingController);
      http
        .expectOne((req) => req.url.endsWith('/schools/school-1'))
        .flush({ status: true, data: school });
      fixture.detectChanges();
    };

    it('shows the school\'s rule under the box', () => {
      answerSchool(FUTO);
      expect(component.regNoHint()).toBe(
        'FUTO registration numbers are 11 digits, e.g. 20171048835.'
      );
      expect(component.regNoPlaceholder()).toBe('e.g. 20171048835');
    });

    it('will not add a number that cannot be one of the school\'s', () => {
      answerSchool(FUTO);
      component.form.setValue({ fullName: 'Ada Obi', registrationNumber: '2017104883' });
      expect(component.form.invalid).toBeTrue();

      component.form.controls.registrationNumber.setValue('2017 1048 835');
      expect(component.form.valid).toBeTrue();
    });

    it('waits for the advisor to finish before calling a number short', () => {
      answerSchool(FUTO);
      component.form.controls.registrationNumber.setValue('2017');
      expect(component.regNoProblem()).toBeNull();

      component.regNoLeft.set(true);
      expect(component.regNoProblem()).toBe(
        '2017 is 4 digits long. FUTO registration numbers are 11 digits, e.g. 20171048835.'
      );
    });

    it('says a wrong character at once', () => {
      answerSchool(FUTO);
      component.form.controls.registrationNumber.setValue('2017/');
      expect(component.regNoProblem()).toContain('has something other than numbers');
    });

    it('checks nothing where Acheva has set no rule', () => {
      answerSchool({ _id: 'school-1', name: 'Federal University of Technology, Owerri' });
      component.form.setValue({ fullName: 'Ada Obi', registrationNumber: 'ANY/thing-1' });
      expect(component.form.valid).toBeTrue();
      expect(component.regNoHint()).toBeNull();
    });
  });
});
