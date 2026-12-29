import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';

import { ToastService } from '../../../@core/utility/toast.service';
import { AuthenticationService } from '../../auth/service/auth.service';
import { ResultsService } from '../../result-management/services/results.service';
import { ILocalResultEntry } from './models/local-entry.model';
import { ResultEntryStore } from './result-entry-store.service';
import { ResultSyncService } from './result-sync.service';

/** A score typed on this device that has not reached the server. */
const unsent: ILocalResultEntry = {
  key: 'result-1:2020/1',
  resultId: 'result-1',
  category: 'REGULAR',
  registrationNumber: '2020/1',
  fullName: 'Ada Obi',
  test: 20,
  lab: null,
  exam: 50,
  total: 70,
  grade: 'A',
  status: 'PASS',
  syncStatus: 'dirty',
  updatedAt: 1,
};

describe('ResultSyncService', () => {
  let send: jasmine.Spy;

  function openResultAs(role: string): ResultSyncService {
    let pending = [unsent];
    send = jasmine.createSpy('createBulkResultEntries').and.callFake(() => {
      pending = [];
      return of({ status: true, data: [] });
    });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: AuthenticationService,
          useValue: { activeAccount: signal({ id: 'me', role }) },
        },
        {
          provide: ResultsService,
          useValue: { createBulkResultEntries: send },
        },
        { provide: ToastService, useValue: {} },
        {
          provide: ResultEntryStore,
          useValue: {
            getPendingByResult: async () => pending,
            getByResult: async () => pending,
            get: async () => unsent,
            bulkPut: async () => undefined,
          },
        },
      ],
    });
    const sync = TestBed.inject(ResultSyncService);
    sync.setActiveResult('result-1');
    return sync;
  }

  /** Long enough for the store's promises to settle. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  it('sends a lecturer’s unsent scores when they open the result', async () => {
    expect(openResultAs('LECTURER').mayEdit()).toBe(true);
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sends nothing from the Course Coordinator office', async () => {
    const sync = openResultAs('COURSE_COORDINATOR');
    expect(sync.mayEdit()).toBe(false);
    sync.retryNow();
    await settle();
    expect(send).not.toHaveBeenCalled();
  });
});
