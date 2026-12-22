import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';

import { IMissingMarksSummary } from '../../../@core/models/entry-notes.model';

const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

/**
 * "This result has missing marks" — above the score tables on every desk the
 * result passes (2026-12-09), so a fail from a lost script is never read as a
 * fail the student earned. Each row carries its own Missing tag.
 */
@Component({
  selector: 'app-missing-marks-banner',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (summary(); as s) {
      @if (s.students > 0) {
        <div class="mmb" role="status">
          <span class="score-tag score-tag--missing mmb-tag">Missing</span>
          <p class="acva-para-1 mmb-text">
            {{ headline() }}
            @if (parts()) {
              <span class="mmb-parts">— {{ parts() }}.</span>
            }
            Each missing part counts as 0; a missing exam is graded F. Click a
            row's Missing tag for details.
          </p>
        </div>
      }
    }
  `,
  styles: `
    .mmb {
      display: flex;
      align-items: flex-start;
      gap: 12px;
      padding: 12px 16px;
      margin-bottom: 16px;
      border-radius: 8px;
      border: 1px solid var(--brand-secondary);
      background: color-mix(in srgb, var(--brand-primary) 5.5%, #fff);
    }

    .mmb-tag {
      cursor: default;
      flex-shrink: 0;
      margin-top: 2px;
    }

    .mmb-text {
      margin: 0;
      color: #1f2937;
    }

    .mmb-parts {
      color: color-mix(in srgb, var(--brand-primary) 76.5%, #000);
    }
  `,
})
export class MissingMarksBannerComponent {
  readonly summary = input<IMissingMarksSummary | null>(null);

  readonly headline = computed(() => {
    const count = this.summary()?.students ?? 0;
    return `${plural(count, 'student has', 'students have')} missing marks on this result`;
  });

  /** "1 missing exam script, 2 missing test scores". */
  readonly parts = computed(() => {
    const s = this.summary();
    if (!s) return '';
    return [
      s.exam
        ? plural(s.exam, 'missing exam script', 'missing exam scripts')
        : '',
      s.test ? plural(s.test, 'missing test score', 'missing test scores') : '',
      s.lab ? plural(s.lab, 'missing lab score', 'missing lab scores') : '',
    ]
      .filter(Boolean)
      .join(', ');
  });
}
