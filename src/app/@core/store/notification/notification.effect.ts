import { inject, Injectable } from '@angular/core';
import { Actions, createEffect, ofType } from '@ngrx/effects';
import { of } from 'rxjs';
import { catchError, map, switchMap, takeUntil } from 'rxjs/operators';
import { INotification } from '../../../@features/notifications/models/notification.model';
import { NotificationService } from '../../../@features/notifications/service/notification.service';
import {
  clearNotification,
  loadNotification,
  saveNotification,
  saveNotificationError,
} from './notification.action';

type RawNotification = Omit<INotification, 'id'> & { _id: string };

@Injectable()
export class NotificationEffects {
  private readonly actions$ = inject(Actions);
  private readonly notificationService = inject(NotificationService);

  getNotifications$ = createEffect(() => {
    return this.actions$.pipe(
      ofType(loadNotification),
      switchMap(() =>
        this.notificationService.getNotifications().pipe(
          map((resp) => {
            if (resp.status) {
              // Normalize MongoDB _id → id so all consumers can use notification.id
              const notifications: INotification[] = (
                resp.data as unknown as RawNotification[]
              ).map((n) => ({
                ...n,
                id: n._id,
              }));
              return saveNotification({ notifications });
            }
            return saveNotificationError({ error: resp.message });
          }),
          catchError((error) =>
            of(saveNotificationError({ error: error.message as string }))
          ),
          takeUntil(this.actions$.pipe(ofType(clearNotification)))
        )
      )
    );
  });
}
