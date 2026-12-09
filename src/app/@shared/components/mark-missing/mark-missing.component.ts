import { TitleCasePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { MatCheckboxModule } from '@angular/material/checkbox';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';

import {
  cleanMissingMarks,
  componentsFor,
  MARK_NAMES,
  MarkComponent,
  missingMarksEffect,
} from '../../../@core/utility/missing-marks';
import { ButtonComponent } from '../forms/button/button.component';

export interface IMarkMissingData {
  readonly fullName: string;
  readonly registrationNumber: string;
  /** THEORY or PRACTICAL_ONLY — decides which parts can be missing. */
  readonly shape: string;
  readonly current: readonly MarkComponent[];
}

/**
 * Tick the parts of a student's score that are missing — a lost exam script,
 * test or lab score (the user, 2026-12-09: "tick the ones that are missing …
 * auto fill those scores as zero"). No note: the tag says it all. Closes with
 * the ticked parts (possibly none), or undefined on Cancel.
 */
@Component({
  selector: 'app-mark-missing',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, MatCheckboxModule, ButtonComponent, TitleCasePipe],
  templateUrl: './mark-missing.component.html',
  styleUrl: './mark-missing.component.scss',
})
export class MarkMissingComponent {
  private readonly dialogRef = inject(
    MatDialogRef<MarkMissingComponent, MarkComponent[]>
  );
  readonly data = inject<IMarkMissingData>(MAT_DIALOG_DATA);

  readonly parts = componentsFor(this.data.shape);
  readonly names = MARK_NAMES;
  readonly ticked = signal<readonly MarkComponent[]>(
    cleanMissingMarks(this.data.current, this.data.shape)
  );
  readonly effect = computed(() => missingMarksEffect(this.ticked()));
  readonly changed = computed(() => {
    const before = cleanMissingMarks(this.data.current, this.data.shape);
    const after = this.ticked();
    return (
      before.length !== after.length ||
      before.some((part, index) => part !== after[index])
    );
  });

  isTicked(part: MarkComponent): boolean {
    return this.ticked().includes(part);
  }

  toggle(part: MarkComponent, checked: boolean): void {
    const next = new Set(this.ticked());
    if (checked) next.add(part);
    else next.delete(part);
    this.ticked.set(cleanMissingMarks([...next], this.data.shape));
  }

  cancel(): void {
    this.dialogRef.close();
  }

  save(): void {
    this.dialogRef.close([...this.ticked()]);
  }
}
