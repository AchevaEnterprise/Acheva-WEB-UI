import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  inject,
} from '@angular/core';

import { AcademicTermService } from '../../../@core/services/academic-term.service';
import { SkeletonComponent } from '../skeleton/skeleton.component';
import { BrandService } from '../../../@core/brand/brand.service';

/**
 * "2026/2027 session · First semester" — on every dashboard, so nobody has
 * to ask what term it is. Sits beside the greeting; wraps under it on a
 * phone.
 */
@Component({
  selector: 'app-academic-term',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SkeletonComponent],
  templateUrl: './academic-term.component.html',
  styleUrl: './academic-term.component.scss',
})
export class AcademicTermComponent implements OnInit {
  protected readonly brand = inject(BrandService);
  private readonly academicTerm = inject(AcademicTermService);
  readonly term = this.academicTerm.term;

  ngOnInit(): void {
    this.academicTerm.load();
  }
}
