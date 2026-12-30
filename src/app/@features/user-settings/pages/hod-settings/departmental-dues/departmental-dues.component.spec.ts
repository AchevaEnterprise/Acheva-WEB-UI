import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { of } from 'rxjs';

import { BrandService } from '../../../../../@core/brand/brand.service';
import { LiveData } from '../../../../../@core/live-data';
import { ToastService } from '../../../../../@core/utility/toast.service';
import { IDuesConfig, IDuesPage, IUpsertDues } from '../../../models/dues.model';
import { DuesService } from '../../../service/dues.service';
import { DepartmentalDuesComponent } from './departmental-dues.component';

const on = (day: number, month: number) =>
  new Date(2027, month - 1, day).toISOString();

const planOf = (
  dueDates: readonly string[],
  updatedAt: string
): IDuesConfig => ({
  id: 'dues-1',
  session: '2026/2027',
  title: 'Departmental Dues',
  description: null,
  totalAmount: 1_000_000,
  instalments: dueDates.map((dueDate, index) => ({
    position: index + 1,
    amount: 1_000_000 / dueDates.length,
    dueDate,
    note: null,
  })),
  status: 'DRAFT',
  publishedAt: null,
  collectionStarted: false,
  closedAt: null,
  updatedAt,
  amountHistory: [],
});

describe('DepartmentalDuesComponent', () => {
  let fixture: ComponentFixture<DepartmentalDuesComponent>;
  let live: LiveData;
  /** The plan as the server holds it. */
  let page: IDuesPage;
  let sent: IUpsertDues[];

  const serverHas = (dueDates: readonly string[], updatedAt: string) => {
    page = { ...page, config: planOf(dueDates, updatedAt) };
  };
  const boxes = () =>
    Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>(
        '.instalment input'
      )
    );
  const shown = () => boxes().map((box) => box.value);
  const type = (row: number, date: string) => {
    const box = boxes()[row];
    box.value = date;
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const save = () => {
    fixture.componentInstance.save();
    fixture.detectChanges();
  };
  const sentDates = () =>
    sent[sent.length - 1].instalments.map((instalment) => instalment.dueDate);

  beforeEach(() => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date('2026-12-29T09:00:00Z'));
    spyOnProperty(document, 'visibilityState').and.returnValue('visible');

    sent = [];
    page = {
      session: '2026/2027',
      config: planOf([on(10, 5), on(10, 6), on(10, 7)], 'first'),
      editable: {
        amounts: true,
        paymentCount: true,
        afterPayments: false,
        mostPaidKobo: 0,
        reason: null,
      },
    };
    TestBed.configureTestingModule({
      imports: [DepartmentalDuesComponent],
      providers: [
        provideNoopAnimations(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: BrandService, useValue: { name: () => 'Acheva' } },
        { provide: ToastService, useValue: { showNotification: () => null } },
        {
          provide: DuesService,
          useValue: {
            myDepartment: () => of({ data: page }),
            save: (payload: IUpsertDues) => {
              sent.push(payload);
              const dates = payload.instalments.map((each) => each.dueDate);
              serverHas(dates, `save ${sent.length}`);
              return of({ data: page.config });
            },
          },
        },
      ],
    });
    live = TestBed.inject(LiveData);
    fixture = TestBed.createComponent(DepartmentalDuesComponent);
    fixture.detectChanges();
  });

  afterEach(() => jasmine.clock().uninstall());

  it('sends a date changed after an earlier save', () => {
    type(0, '15/05/2027');
    save();
    expect(sentDates()).toEqual([on(15, 5), on(10, 6), on(10, 7)]);

    // The page reads the plan again after its own save, and fills the boxes.
    serverHas(sentDates(), 'read back');
    live.changed();
    jasmine.clock().tick(50);
    fixture.detectChanges();
    expect(shown()).toEqual(['15/05/2027', '10/06/2027', '10/07/2027']);

    type(0, '20/05/2027');
    save();
    expect(sentDates()).toEqual([on(20, 5), on(10, 6), on(10, 7)]);
  });

  it("sends a date changed after someone else's change came in", () => {
    serverHas([on(1, 6), on(1, 7)], 'another Head');
    live.heard();
    jasmine.clock().tick(5_000);
    fixture.detectChanges();
    expect(shown()).toEqual(['01/06/2027', '01/07/2027']);

    type(1, '09/07/2027');
    save();
    expect(sentDates()).toEqual([on(1, 6), on(9, 7)]);
  });

  it('keeps a date being changed when someone else saves', () => {
    type(0, '15/05/2027');
    serverHas([on(1, 6), on(1, 7)], 'another Head');
    live.heard();
    jasmine.clock().tick(5_000);
    fixture.detectChanges();
    expect(shown()).toEqual(['15/05/2027', '10/06/2027', '10/07/2027']);

    save();
    expect(sentDates()).toEqual([on(15, 5), on(10, 6), on(10, 7)]);
  });

  it('sends the right dates after a payment is removed from the middle', () => {
    fixture.componentInstance.removeInstalment(1);
    fixture.detectChanges();
    expect(shown()).toEqual(['10/05/2027', '10/07/2027']);

    type(1, '12/07/2027');
    save();
    expect(sentDates()).toEqual([on(10, 5), on(12, 7)]);
  });
});
