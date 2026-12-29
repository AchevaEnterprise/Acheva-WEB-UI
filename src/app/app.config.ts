import {
  ApplicationConfig,
  importProvidersFrom,
  inject,
  isDevMode,
  provideAppInitializer,
  provideZoneChangeDetection,
} from '@angular/core';
import {
  PreloadAllModules,
  provideRouter,
  withPreloading,
} from '@angular/router';

import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { payloadInterceptor } from './@core/security/payload.interceptor';
import { provideNativeDateAdapter } from '@angular/material/core';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { NgIdleModule } from '@ng-idle/core';
import { NgIdleKeepaliveModule } from '@ng-idle/keepalive';
import { provideEffects } from '@ngrx/effects';
import { provideStore } from '@ngrx/store';
import { provideStoreDevtools } from '@ngrx/store-devtools';
import { provideHighcharts } from 'highcharts-angular';
import { BrandService } from './@core/brand/brand.service';
import { authInterceptor } from './@core/interceptors/auth.interceptor';
import { errorHandlerInterceptor } from './@core/interceptors/error-handler.interceptor';
import { liveInterceptor } from './@core/interceptors/live.interceptor';
import { retryInterceptor } from './@core/interceptors/retry.interceptor';
import { NotificationEffects } from './@core/store/notification/notification.effect';
import { notificationReducer } from './@core/store/notification/notification.reducer';
import { ProfileEffects } from './@core/store/profile/profile.effect';
import { profileReducer } from './@core/store/profile/profile.reducer';
import { SchoolEffects } from './@core/store/school/school.effect';
import { schoolReducer } from './@core/store/school/school.reducer';
import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    importProvidersFrom(
      NgIdleModule.forRoot(),
      NgIdleKeepaliveModule.forRoot()
    ),
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(routes, withPreloading(PreloadAllModules)),
    provideHttpClient(
      withInterceptors([
        // First, so a save is reported once, after any retry or renewed session.
        liveInterceptor,
        errorHandlerInterceptor,
        retryInterceptor,
        authInterceptor,
        // Last, nearest the network: everything above sees plain bodies.
        payloadInterceptor,
      ])
    ),
    provideAnimationsAsync(),
    provideStore({
      profile: profileReducer,
      school: schoolReducer,
      notification: notificationReducer,
    }),
    provideEffects([ProfileEffects, SchoolEffects, NotificationEffects]),
    provideStoreDevtools({ maxAge: 25, logOnly: !isDevMode() }),
    provideHighcharts(),
    provideNativeDateAdapter(),
    // The brand of the address the app was opened on, before anything shows.
    provideAppInitializer(() => inject(BrandService).load()),
  ],
};
