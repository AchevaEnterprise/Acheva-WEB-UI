import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Component, signal } from '@angular/core';
import { AuthenticationService } from '../../@features/auth/service/auth.service';
import { importProvidersFrom } from '@angular/core';
import { NgIdleModule } from '@ng-idle/core';
import { provideStore } from '@ngrx/store';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';

import { ToolBarComponent } from './tool-bar.component';

@Component({ template: '' })
class PageStubComponent {}

describe('ToolBarComponent', () => {
  let component: ToolBarComponent;
  let fixture: ComponentFixture<ToolBarComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ToolBarComponent],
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
        provideRouter([
          { path: 'students/:regNo', component: PageStubComponent },
          {
            path: 'students/:regNo/courses',
            component: PageStubComponent,
            data: {
              breadcrumbs: [
                { label: 'Students', link: '/students' },
                { label: 'Profile', link: '/students/:regNo' },
                { label: 'Registered Courses' },
              ],
            },
          },
        ]),
        provideNoopAnimations(),
      ],
    })
    .compileComponents();

    fixture = TestBed.createComponent(ToolBarComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  // Opened straight from a link there is no page before it, so the arrow must
  // know the student's profile on its own.
  it('goes back from a student page to that student, slashes and all', async () => {
    const router = TestBed.inject(Router);
    await router.navigate(['/students', '2017/1048826', 'courses']);
    expect(component.backLink()).toBe('/students/2017%2F1048826');
    component.goBack();
    await fixture.whenStable();
    expect(router.url).toBe('/students/2017%2F1048826');
  });
});
