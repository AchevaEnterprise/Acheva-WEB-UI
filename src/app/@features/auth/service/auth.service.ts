import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { JwtHelperService } from '@auth0/angular-jwt';
import { Idle } from '@ng-idle/core';
import { Store } from '@ngrx/store';
import { filter, Observable, tap } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { IAPIResponse } from '../../../@core/models/api-response.model';
import { STORAGE_KEYS } from '../../../@core/models/storage.model';
import { AppState } from '../../../@core/store/app.state';
import {
  clearStorageKeepingDevice,
  deviceKey,
  IDeviceCodeRequired,
  IDeviceCodeResent,
  isDeviceCodeRequired,
} from '../../../@core/security/device-sign-in';
import { saveProfile } from '../../../@core/store/profile/profile.action';
import {
  IAccessRefreshToken,
  IAccount,
  IAuthProfile,
  IChangePassword,
  ICompleteProfile,
  IHeldSignIn,
  ISignInOutcome,
  isHeldSignIn,
  ILogIn,
  IResetPassword,
  ISignUp,
  RoleEnum,
  IOccupiedLeadershipRoles,
} from '../model/auth.model';

const HELD_SIGN_IN_KEY = 'acheva-held-sign-in';

@Injectable({
  providedIn: 'root',
})
export class AuthenticationService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly store = inject(Store<AppState>);
  private readonly idle = inject(Idle);
  private readonly jwtHelper: JwtHelperService = new JwtHelperService();

  private readonly authUrl = `${environment.BASE_URL}/auth`;
  private readonly baseUrl = `${environment.BASE_URL}`;

  accounts = signal<Partial<IAccount>[]>([]);
  activeAccount = signal<Partial<IAccount> | null>(null);

  /**
   * Bumped whenever THIS tab changes the account itself — sign-in, switching
   * role, switching account. `refreshAccount` compares it before applying a
   * response, so a background re-read that left before a role switch cannot
   * land after it and put the old role back.
   */
  private accountRevision = 0;

  /** Changes when this tab signs in, switches accounts or signs out. */
  get sessionRevision(): number {
    return this.accountRevision;
  }

  /**
   * A sign-in the server held for the holder's details (2026-12-08). Kept in
   * session storage too, so reloading the details page does not lose it; it
   * is not a session — its token only finishes the sign-in.
   */
  readonly heldSignIn = signal<IHeldSignIn | null>(this.readHeld());

  private readHeld(): IHeldSignIn | null {
    try {
      const raw = sessionStorage.getItem(HELD_SIGN_IN_KEY);
      return raw ? (JSON.parse(raw) as IHeldSignIn) : null;
    } catch {
      return null;
    }
  }

  private holdSignIn(held: IHeldSignIn | null): void {
    this.heldSignIn.set(held);
    if (held) sessionStorage.setItem(HELD_SIGN_IN_KEY, JSON.stringify(held));
    else sessionStorage.removeItem(HELD_SIGN_IN_KEY);
  }

  /** Store a session the server issued, exactly as sign-in always has. */
  private adoptSession(data: IAuthProfile): void {
    const { accessToken, refreshToken, ...rest } = data;
    this.setToken(accessToken);
    this.setRefreshToken(refreshToken);
    this.accountRevision += 1;
    this.activeAccount.set(rest);
    localStorage.setItem(
      STORAGE_KEYS.ACTIVE_ACCOUNT,
      JSON.stringify(this.activeAccount())
    );
  }

  /**
   * Give the details a held sign-in asked for; answers with the session it
   * withheld, which is stored like any sign-in.
   */
  completeProfile(
    payload: ICompleteProfile
  ): Observable<IAPIResponse<IAuthProfile>> {
    return this.http
      .post<
        IAPIResponse<IAuthProfile>
      >(`${this.authUrl}/lecturers/complete-profile`, payload, { headers: { 'X-Silent-Error': 'true' } })
      .pipe(
        tap((resp) => {
          this.adoptSession(resp.data);
          this.holdSignIn(null);
          this.store.dispatch(saveProfile({ profile: resp.data }));
        })
      );
  }

  /** Change one's own password; other devices are signed out. */
  changePassword(
    payload: Omit<IChangePassword, 'refreshToken'>
  ): Observable<IAPIResponse<{ message: string }>> {
    return this.http.patch<IAPIResponse<{ message: string }>>(
      `${this.authUrl}/lecturers/password`,
      { ...payload, refreshToken: this.getRefreshToken ?? undefined },
      { headers: { 'X-Silent-Error': 'true' } }
    );
  }

  setToken(token: string) {
    localStorage.setItem(STORAGE_KEYS.TOKEN, token);
  }

  get getToken() {
    return localStorage.getItem(STORAGE_KEYS.TOKEN);
  }

  setRefreshToken(refreshToken: string) {
    localStorage.setItem(STORAGE_KEYS.REFRESH_TOKEN, refreshToken);
  }

  get getRefreshToken() {
    return localStorage.getItem(STORAGE_KEYS.REFRESH_TOKEN);
  }

  public get isAuthenticated(): boolean {
    const token = this.getToken;
    if (!token) return false;

    // A token that is not a JWT at all (edited, truncated) makes the helper
    // THROW, which failed the route guard mid-navigation and left a blank
    // page at "/" instead of the login screen. Unreadable means signed out.
    try {
      return !this.jwtHelper.isTokenExpired(token);
    } catch {
      return false;
    }
  }

  /**
   * Sign in. A browser this account has not remembered gets no session yet:
   * the answer says a code went to their email (2026-12-20), and
   * `verifyDeviceCode` finishes the sign-in.
   */
  public signIn(
    payload: ILogIn
  ): Observable<IAPIResponse<ISignInOutcome | IDeviceCodeRequired>> {
    return this.http
      .post<IAPIResponse<ISignInOutcome | IDeviceCodeRequired>>(
        `${this.authUrl}/lecturers/signin`,
        { ...payload, deviceKey: deviceKey() },
        {
          // The login page explains its own failures (see authErrorText).
          headers: { 'X-Silent-Error': 'true' },
        }
      )
      .pipe(
        tap((resp) => {
          if (isDeviceCodeRequired(resp.data)) return;
          this.finishSignIn(resp.data);
        })
      );
  }

  /** The code from the email: the session sign-in withheld (2026-12-20). */
  public verifyDeviceCode(
    challengeId: string,
    code: string,
    rememberDevice: boolean
  ): Observable<IAPIResponse<ISignInOutcome>> {
    return this.http
      .post<
        IAPIResponse<ISignInOutcome>
      >(`${this.authUrl}/device-code/verify`, { challengeId, code, rememberDevice, deviceKey: deviceKey() }, { headers: { 'X-Silent-Error': 'true' } })
      .pipe(tap((resp) => this.finishSignIn(resp.data)));
  }

  /** A new code, at most once a minute. */
  public resendDeviceCode(
    challengeId: string
  ): Observable<IAPIResponse<IDeviceCodeResent>> {
    return this.http.post<IAPIResponse<IDeviceCodeResent>>(
      `${this.authUrl}/device-code/resend`,
      { challengeId, deviceKey: deviceKey() },
      { headers: { 'X-Silent-Error': 'true' } }
    );
  }

  /** A session, or a sign-in held for the holder's details (2026-12-08). */
  private finishSignIn(data: ISignInOutcome): void {
    if (isHeldSignIn(data)) {
      this.holdSignIn(data);
      return;
    }
    this.holdSignIn(null);
    this.adoptSession(data);
  }

  public signUp(payload: ISignUp): Observable<IAPIResponse<any>> {
    return this.http.post<IAPIResponse<any>>(
      `${this.authUrl}/lecturers/register`,
      payload
    );
  }

  public getProfile() {
    const userId = this.activeAccount()?.id;
    return this.http
      .get<IAPIResponse<IAuthProfile>>(`${this.baseUrl}/lecturers/${userId}`)
      .pipe(
        tap((resp) => {
          if (resp.status) {
            this.activeAccount.set(resp.data);
            localStorage.setItem(
              STORAGE_KEYS.ACTIVE_ACCOUNT,
              JSON.stringify(this.activeAccount())
            );
          }
        })
      );
  }

  /**
   * Re-read the signed-in account from the server and replace the stored one.
   *
   * The account in local storage is a snapshot from sign-in. When a Head
   * hands a cohort over, the incoming advisor's snapshot still says they
   * advise nothing and the outgoing one's still says they do — so the menu,
   * the role switcher and the Students page all followed the stale copy.
   * The server already acts on the live office (its auth guard re-reads it
   * per request); this keeps the screen in step with it.
   *
   * Same shape as sign-in minus the tokens, so nothing that reads
   * `activeAccount()` — `id` included — has to change.
   */
  refreshAccount(): Observable<
    IAPIResponse<Omit<IAuthProfile, 'accessToken' | 'refreshToken'>>
  > {
    const revisionAtRequest = this.accountRevision;
    return this.http
      .get<IAPIResponse<Omit<IAuthProfile, 'accessToken' | 'refreshToken'>>>(
        `${this.authUrl}/lecturers/me`,
        // Background housekeeping: a failure leaves the old snapshot in
        // place, which is no worse than before, and is not worth a toast.
        { headers: { 'X-Silent-Error': 'true' } }
      )
      .pipe(
        tap((resp) => {
          if (!resp.status || !resp.data) return;
          // The tab switched role (or account) while this was in flight: that
          // response is newer than this one, so this one is discarded.
          // Found by the end-to-end run, which switches role straight after
          // signing in and was being put back into the old role.
          if (this.accountRevision !== revisionAtRequest) return;
          this.activeAccount.set(resp.data);
          localStorage.setItem(
            STORAGE_KEYS.ACTIVE_ACCOUNT,
            JSON.stringify(this.activeAccount())
          );
        })
      );
  }

  loadInitialSession() {
    const account = localStorage.getItem(STORAGE_KEYS.ACTIVE_ACCOUNT);
    if (account) this.activeAccount.set(JSON.parse(account));
  }

  getLinkedAccounts(): Observable<IAPIResponse<IAccount[]>> {
    return this.http.get<IAPIResponse<IAccount[]>>(
      `${this.authUrl}/lecturers/linked-accounts`
    );
  }

  switchAccount(accountId: string): Observable<IAPIResponse<IAuthProfile>> {
    return this.http
      .post<
        IAPIResponse<ISignInOutcome>
      >(`${this.authUrl}/lecturers/switch-account`, { accountId })
      .pipe(
        tap((res) => {
          // The office being switched into still needs its holder's details:
          // finish them on the details page, then that office opens.
          if (res.status && isHeldSignIn(res.data)) {
            this.holdSignIn(res.data);
            void this.router.navigate(['/auth/complete-profile']);
            return;
          }
          if (res.status && !isHeldSignIn(res.data)) {
            this.adoptSession(res.data);
            this.store.dispatch(
              saveProfile({
                profile: res.data,
              })
            );
          }
        }),
        // A held switch went to the details page above; callers only ever
        // see a real session.
        filter(
          (res): res is IAPIResponse<IAuthProfile> => !isHeldSignIn(res.data)
        )
      );
  }

  switchRole(role: RoleEnum): Observable<IAPIResponse<IAuthProfile>> {
    return this.http
      .patch<
        IAPIResponse<any>
      >(`${this.authUrl}/lecturers/switch-role`, { role })
      .pipe(
        tap((res) => {
          if (res.status) {
            const { accessToken, refreshToken, ...rest } = res.data;
            this.setToken(accessToken);
            if (refreshToken) this.setRefreshToken(refreshToken);

            this.accountRevision += 1;
            this.activeAccount.set(rest);
            localStorage.setItem(
              STORAGE_KEYS.ACTIVE_ACCOUNT,
              JSON.stringify(this.activeAccount())
            );
          }
        })
      );
  }

  forgotPassword(email: string): Observable<IAPIResponse<any>> {
    return this.http.post<IAPIResponse<any>>(
      `${this.authUrl}/forgot-password`,
      { email },
      { params: { accountType: 'LECTURER' } }
    );
  }

  resendEmailVerification(email: string): Observable<IAPIResponse<any>> {
    return this.http.post<IAPIResponse<any>>(
      `${this.authUrl}/resend-email-verification`,
      { email },
      { params: { accountType: 'LECTURER' } }
    );
  }

  confirmCode(
    accountId: string,
    token: string
  ): Observable<IAPIResponse<{ token: string }>> {
    return this.http.patch<IAPIResponse<{ token: string }>>(
      `${this.authUrl}/verify-email/${accountId}`,
      // The browser that proves the mailbox is remembered (2026-12-20).
      { token, deviceKey: deviceKey() },
      { headers: { 'X-Silent-Error': 'true' } }
    );
  }

  /**
   * The `requestId` travels in the BODY, not the path.
   *
   * It used to be the account id in the URL, which `forgot-password` had to
   * disclose in order to put it there — and an id in a path parameter ends
   * up in browser history, referrer headers and access logs. The request id
   * is opaque and single-use.
   */
  resetPassword(
    payload: IResetPassword,
    requestId: string
  ): Observable<IAPIResponse<any>> {
    return this.http.patch<IAPIResponse<any>>(
      `${this.authUrl}/reset-password`,
      {
        ...payload,
        requestId,
        // A reset forgets every device but this one (2026-12-20).
        deviceKey: deviceKey(),
      },
      { headers: { 'X-Silent-Error': 'true' } }
    );
  }

  refreshToken(
    refreshToken: string
  ): Observable<IAPIResponse<IAccessRefreshToken>> {
    return this.http.post<IAPIResponse<IAccessRefreshToken>>(
      `${this.authUrl}/lecturers/refresh-token`,
      { refreshToken }
    );
  }

  /**
   * Ends the session on the server as well as locally.
   *
   * Local state is cleared FIRST and unconditionally: a logout that waits on
   * the network could be refused, and leaving someone signed in because a
   * request failed is the worse outcome. The server call is best-effort —
   * it revokes the refresh token so a captured one cannot outlive the session.
   */
  logOut() {
    this.accountRevision += 1;
    this.idle.stop();
    this.idle.clearInterrupts();

    const refreshToken = this.getRefreshToken;
    const token = this.getToken;

    // The browser's device key stays: signing out does not forget the device.
    clearStorageKeepingDevice();
    this.router.navigate(['auth']);

    if (!token) return;

    this.http
      .post(
        `${this.authUrl}/logout`,
        { refreshToken },
        {
          headers: {
            Authorization: `Bearer ${token}`,
            // Nothing useful to say if this fails: the user is already signed
            // out locally and on their way to the login page.
            'X-Silent-Error': 'true',
          },
        }
      )
      .subscribe({ error: () => undefined });
  }

  /**
   * Departments that already have a Head and faculties that already have a
   * Dean, for one school. Used to disable — not hide — those options during
   * sign-up.
   */
  getOccupiedLeadershipRoles(
    school: string
  ): Observable<IAPIResponse<IOccupiedLeadershipRoles>> {
    return this.http.get<IAPIResponse<IOccupiedLeadershipRoles>>(
      `${this.authUrl}/lecturers/leadership-roles`,
      { params: { school } }
    );
  }
}
