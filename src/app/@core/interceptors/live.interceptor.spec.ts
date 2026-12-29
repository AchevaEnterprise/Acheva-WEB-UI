import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Subscription } from 'rxjs';

import { LiveData } from '../live-data';
import { ToastService } from '../utility/toast.service';
import { liveInterceptor } from './live.interceptor';

describe('live interceptor', () => {
  let http: HttpClient;
  let server: HttpTestingController;
  let changed: jasmine.Spy;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([liveInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    server = TestBed.inject(HttpTestingController);
    changed = spyOn(TestBed.inject(LiveData), 'changed');
  });

  afterEach(() => server.verify());

  it('reports each kind of save, and only once it has gone through', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      changed.calls.reset();
      http.request(method, '/api/devices/1').subscribe();
      expect(changed).not.toHaveBeenCalled();
      server.expectOne('/api/devices/1').flush({});
      expect(changed).toHaveBeenCalledTimes(1);
    }
  });

  it('stays quiet for a read and for a save that was refused', () => {
    http.get('/api/devices').subscribe();
    server.expectOne('/api/devices').flush({});

    http.post('/api/devices', {}).subscribe({ error: () => undefined });
    server.expectOne('/api/devices').flush({}, { status: 409, statusText: 'Conflict' });
    expect(changed).not.toHaveBeenCalled();
  });

  it('stays quiet for writes that change nothing on screen', () => {
    for (const url of [
      '/api/auth/lecturers/signin',
      '/api/auth/lecturers/refresh-token',
      '/api/auth/device-code/verify',
      '/api/auth/logout',
      '/api/messaging/conversations/1/messages',
      '/api/notifications/1/read',
      '/api/dvc-results/preview',
      '/api/dvc-results/preview/issue',
      '/api/results/1/sheet/issue',
      '/api/earlier-results/sheets/scan',
      '/api/curriculum/entry/check',
      '/api/dues/accounts/resolve',
      // Scores, saved as they are typed.
      '/api/results/entries',
      '/api/results/entries/bulk',
      '/api/results/1/entries',
      '/api/results/entries/import/1',
    ]) {
      http.post(url, {}).subscribe();
      server.expectOne(url).flush({});
    }
    expect(changed).not.toHaveBeenCalled();
  });

  it('reports the saves staff make', () => {
    const saves = [
      ['PATCH', '/api/results/1/approve'],
      ['PATCH', '/api/results/1/publish'],
      ['POST', '/api/result-corrections/approve'],
      ['PATCH', '/api/moderations/1/dean/approve'],
      ['POST', '/api/courses'],
      ['PATCH', '/api/registrations/1/entries'],
      ['PATCH', '/api/transfers/1/submit'],
      ['DELETE', '/api/earlier-results/sheets/1'],
    ];
    for (const [method, url] of saves) {
      http.request(method, url, { body: {} }).subscribe();
      server.expectOne(url).flush({});
    }
    expect(changed).toHaveBeenCalledTimes(saves.length);
  });

  describe('reading a page again', () => {
    let live: LiveData;
    let told: jasmine.Spy;
    /** What the open page shows. */
    let shown: unknown[];

    beforeEach(() => {
      jasmine.clock().install();
      jasmine.clock().mockDate(new Date());
      spyOnProperty(document, 'visibilityState').and.returnValue('visible');
      live = TestBed.inject(LiveData);
      changed.and.callThrough();
      told = spyOn(TestBed.inject(ToastService), 'showNotification');
      shown = [];
      let request: Subscription | undefined;
      live.refresh$.subscribe(() => {
        request?.unsubscribe();
        request = http
          .get('/api/page')
          .subscribe({ next: (page) => shown.push(page), error: () => undefined });
      });
    });

    afterEach(() => jasmine.clock().uninstall());

    const fail = (status = 500) =>
      server.expectOne('/api/page').flush({}, { status, statusText: 'Failed' });

    it('tries again when it fails', () => {
      live.changed();
      jasmine.clock().tick(50);
      fail();
      jasmine.clock().tick(5_000);
      server.expectOne('/api/page').flush('new');
      expect(shown).toEqual(['new']);
      expect(told).not.toHaveBeenCalled();
    });

    it('says once that a save went through when the page still cannot be read', () => {
      live.changed();
      jasmine.clock().tick(50);
      for (let tries = 0; tries < 2; tries++) {
        fail();
        jasmine.clock().tick(5_000);
      }
      expect(told).toHaveBeenCalledTimes(1);
    });

    it('still says so when another refresh took over from the one that was failing', () => {
      live.changed();
      jasmine.clock().tick(50);
      fail();
      live.heard();
      jasmine.clock().tick(60_000);
      for (const request of server.match('/api/page')) {
        if (!request.cancelled) request.flush({}, { status: 500, statusText: 'Failed' });
      }
      for (let tries = 1; tries < 2; tries++) {
        jasmine.clock().tick(5_000);
        fail();
      }
      expect(told).toHaveBeenCalledTimes(1);
    });

    it('says nothing when nobody here saved anything', () => {
      live.heard();
      jasmine.clock().tick(60_000);
      for (let tries = 0; tries < 2; tries++) {
        fail();
        jasmine.clock().tick(5_000);
      }
      expect(told).not.toHaveBeenCalled();
    });

    it('takes a refusal as the answer', () => {
      live.changed();
      jasmine.clock().tick(50);
      fail(404);
      jasmine.clock().tick(5_000);
      server.expectNone('/api/page');
      expect(told).not.toHaveBeenCalled();
    });
  });
});
