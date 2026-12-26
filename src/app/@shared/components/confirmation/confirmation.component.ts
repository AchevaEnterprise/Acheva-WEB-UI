import { Component, inject } from '@angular/core';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { filter, Observable } from 'rxjs';
import { ButtonComponent } from '../forms/button/button.component';

/** `message` is the question, `subTitle` what happens if they say yes. */
export interface IConfirmationData {
  message: string;
  subTitle?: string;
  confirmLabel?: string;
  destructive?: boolean;
}

@Component({
  selector: 'app-confirmation',
  imports: [MatDialogModule, ButtonComponent],
  templateUrl: './confirmation.component.html',
  styleUrl: './confirmation.component.scss',
})
export class ConfirmationComponent {
  private readonly dialogRef = inject(MatDialogRef<ConfirmationComponent>);
  public readonly data = inject<IConfirmationData>(MAT_DIALOG_DATA);

  /** The subtitle, closed with a full stop only if the caller didn't — callers
   *  pass both bare phrases and whole sentences, and "later.." reads as a typo. */
  readonly subTitleText = this.data.subTitle
    ? /[.!?]$/.test(this.data.subTitle.trim())
      ? this.data.subTitle.trim()
      : `${this.data.subTitle.trim()}.`
    : '';

  /** A short question reads as the title; a long statement (some callers
   *  pass a paragraph) goes in the body under a plain "Please confirm". */
  readonly isLong = this.data.message.length > 90;

  /** "Kindly confirm this action" adds nothing under a "Please confirm" title. */
  readonly showSub =
    !!this.subTitleText &&
    !/^kindly confirm this action\.?$/i.test(this.subTitleText);

  cancel() {
    this.dialogRef.close(false);
  }

  confrim() {
    this.dialogRef.close(true);
  }
}

/** Opens the confirmation sheet and emits once, only if the user confirms. */
export function confirmFirst(
  dialog: MatDialog,
  data: IConfirmationData
): Observable<true> {
  return dialog
    .open<ConfirmationComponent, IConfirmationData, boolean>(
      ConfirmationComponent,
      { data, autoFocus: false }
    )
    .afterClosed()
    .pipe(filter((yes): yes is true => yes === true));
}
