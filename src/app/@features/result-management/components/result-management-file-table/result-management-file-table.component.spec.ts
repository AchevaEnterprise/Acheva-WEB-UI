import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AuthenticationService } from '../../../auth/service/auth.service';
import { importProvidersFrom } from '@angular/core';
import { NgIdleModule } from '@ng-idle/core';
import { provideStore } from '@ngrx/store';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';

import { ResultManagementFileTableComponent } from './result-management-file-table.component';
import { IResult } from '../../models/results.model';

describe('ResultManagementFileTableComponent', () => {
  let component: ResultManagementFileTableComponent;
  let fixture: ComponentFixture<ResultManagementFileTableComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ResultManagementFileTableComponent],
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

    fixture = TestBed.createComponent(ResultManagementFileTableComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('keeps the same rows ticked when the list is read again', () => {
    const row = (_id: string, status: string) =>
      ({ _id, status }) as unknown as IResult;
    const [stays, movesOn, goes] = [
      row('stays', 'DRAFT'),
      row('moves-on', 'DRAFT'),
      row('goes', 'DRAFT'),
    ];
    component.selection.select(stays, movesOn, goes);
    component.activeRow.set(stays);
    const tracked: (IResult | null)[] = [];
    component.trackResultEvent.subscribe((result) => tracked.push(result));

    const again = row('stays', 'DRAFT');
    component.carryOver([
      again,
      row('moves-on', 'PENDING'),
      row('new', 'DRAFT'),
    ]);

    expect(component.selection.selected).toEqual([again]);
    expect(component.selection.isSelected(again)).toBeTrue();
    expect(component.activeRow()).toBe(again);
    expect(tracked).toEqual([again]);
  });
});
