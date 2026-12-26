import { NgClass } from '@angular/common';
import {
  Component,
  ElementRef,
  effect,
  input,
  output,
  viewChild,
} from '@angular/core';
import { RoleAccessDirective } from '../../../@core/directives/role-access.directive';
import { LevelsEnum } from '../../../@core/models/school.model';
import { RoleEnum } from '../../../@features/auth/model/auth.model';

export interface ISegmentSwitcher {
  label: string;
  value:
    | 'DRAFT'
    | 'PENDING'
    | 'UNVERIFIED'
    | 'VERIFIED'
    | 'APPROVED'
    | 'COMPLETE'
    | 'PUBLISHED'
    | 'IMPORTED'
    | 'REGULAR'
    | 'UNREGISTERED'
    | 'REFERENCE'
    | LevelsEnum;
  accessRole?: RoleEnum[];
}

@Component({
  selector: 'app-segment-switcher',
  imports: [NgClass, RoleAccessDirective],
  templateUrl: './segment-switcher.component.html',
  styleUrl: './segment-switcher.component.scss',
})
export class SegmentSwitcherComponent {
  activeSegment = input<ISegmentSwitcher>();
  segments = input<ISegmentSwitcher[]>([]);

  switchEvent = output<ISegmentSwitcher['value']>();

  private strip = viewChild<ElementRef<HTMLElement>>('strip');

  constructor() {
    // On a phone the strip scrolls sideways; keep the active tab in view
    // without moving the page itself.
    effect(() => {
      const active = this.activeSegment()?.value;
      const strip = this.strip()?.nativeElement;
      if (!active || !strip) return;
      setTimeout(() => {
        const btn = strip.querySelector<HTMLElement>('[data-active="true"]');
        if (!btn || strip.scrollWidth <= strip.clientWidth) return;
        const left = btn.offsetLeft - (strip.clientWidth - btn.offsetWidth) / 2;
        strip.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
      });
    });
  }

  switchSegment(value: ISegmentSwitcher['value']) {
    this.switchEvent.emit(value);
  }
}
