import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AuthenticationService } from '../../../auth/service/auth.service';
import { importProvidersFrom } from '@angular/core';
import { NgIdleModule } from '@ng-idle/core';
import { provideStore } from '@ngrx/store';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';

import { provideHighcharts } from 'highcharts-angular';
import { of } from 'rxjs';

import { ResultsService } from '../../services/results.service';
import { EditResultsComponent } from './edit-results.component';

describe('EditResultsComponent', () => {
  let component: EditResultsComponent;
  let fixture: ComponentFixture<EditResultsComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [EditResultsComponent],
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

    fixture = TestBed.createComponent(EditResultsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});

describe('EditResultsComponent: who may type a score', () => {
  /** A result sent to the coordinator is still a DRAFT until they approve it. */
  async function openDraft(
    role: string,
    hasBeenSent: boolean
  ): Promise<HTMLElement> {
    const student = {
      _id: 'entry-1',
      registrationNumber: '2020/1',
      fullName: 'Ada Obi',
      test: 20,
      lab: null,
      exam: 50,
      total: 70,
      grade: 'A',
      status: 'PASS',
    };
    const results = {
      getResult: () =>
        of({
          status: true,
          data: { _id: 'result-1', status: 'DRAFT', hasBeenSent, course: {} },
        }),
      getResultEntries: () =>
        of({ status: true, data: { analytics: {}, entries: [student] } }),
    };
    const query = convertToParamMap({ resultId: 'result-1', status: 'DRAFT' });

    await TestBed.configureTestingModule({
      imports: [EditResultsComponent],
      providers: [
        {
          provide: AuthenticationService,
          useValue: {
            activeAccount: signal({ id: 'user-1', role }),
            accounts: signal([]),
            getToken: 'test-token',
          },
        },
        { provide: ResultsService, useValue: results },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { queryParamMap: query },
            queryParamMap: of(query),
          },
        },
        provideStore({}),
        importProvidersFrom(NgIdleModule.forRoot()),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideHighcharts(),
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(EditResultsComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const scoreBoxes = (page: HTMLElement) =>
    page.querySelectorAll('input[data-col]').length;

  it('gives a Course Coordinator the scores to read and no box to type in', async () => {
    for (const hasBeenSent of [true, false]) {
      TestBed.resetTestingModule();
      const page = await openDraft('COURSE_COORDINATOR', hasBeenSent);
      expect(page.textContent).toContain('Ada Obi');
      expect(scoreBoxes(page)).toBe(0);
      expect(page.querySelector('.row-menu')).toBeNull();
      expect(page.textContent).toContain(
        'View only — scores are changed through Result Correction'
      );
    }
  });

  it('leaves a lecturer the boxes on their own draft', async () => {
    const page = await openDraft('LECTURER', false);
    expect(scoreBoxes(page)).toBeGreaterThan(0);
  });
});
