import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AuthenticationService } from '../../service/auth.service';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';

import {
  PasswordValidityComponent,
  passwordRules,
  passwordStrength,
} from './password-validity.component';

describe('PasswordValidityComponent', () => {
  let component: PasswordValidityComponent;
  let fixture: ComponentFixture<PasswordValidityComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PasswordValidityComponent],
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
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
      ],
    })
    .compileComponents();

    fixture = TestBed.createComponent(PasswordValidityComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('fills the bars as the password meets the rules', () => {
    fixture.componentRef.setInput('password', 'Abcdefg1!');
    fixture.detectChanges();
    // A component fixture's nativeElement is typed `any`; in a browser test it is the host element.
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.pv__bar--on').length).toBe(3);
    expect(el.textContent).toContain('Secure password');
  });
});

// The server's rule is IsStrongPassword's defaults. A password this meter
// calls secure must be one the server accepts (2026-12-08).
describe('passwordRules / passwordStrength', () => {
  it('asks for the five things the server asks for', () => {
    expect(passwordRules('').map((rule) => rule.valid)).toEqual([
      false, false, false, false, false,
    ]);
    expect(passwordRules('Abcdefg1!').every((rule) => rule.valid)).toBeTrue();
  });

  it('does not call a password secure without a symbol or a small letter', () => {
    expect(passwordStrength('Password1')).toBe('ALMOST');
    expect(passwordStrength('PASSWORD1!')).toBe('ALMOST');
    expect(passwordStrength('Password1!')).toBe('SECURE');
  });

  it('counts only the symbols the server counts', () => {
    expect(passwordStrength('Passwordé1')).toBe('ALMOST');
    expect(passwordStrength('Password 1')).toBe('SECURE');
  });

  it('is empty, then weak, then almost there', () => {
    expect(passwordStrength(null)).toBe('EMPTY');
    expect(passwordStrength('a')).toBe('WEAK');
    expect(passwordStrength('abc1')).toBe('WEAK');
    expect(passwordStrength('Abc1')).toBe('ALMOST');
  });
});
