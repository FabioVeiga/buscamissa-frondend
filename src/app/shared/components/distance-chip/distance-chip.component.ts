import { Component, Input, OnChanges } from '@angular/core';
import { formatDistancePrecisao, PrecisaoDistancia } from '../../utils/mass-time.utils';

@Component({
  selector: 'app-distance-chip',
  standalone: true,
  imports: [],
  templateUrl: './distance-chip.component.html',
  styleUrl: './distance-chip.component.scss',
})
export class DistanceChipComponent implements OnChanges {
  @Input() meters?: number | null;
  /** exata (padrão), aproximada ("~2 km") ou cidade ("na sua cidade"). */
  @Input() precisao?: PrecisaoDistancia | null;

  formatted = '';

  ngOnChanges(): void {
    this.formatted = this.meters != null ? formatDistancePrecisao(this.meters, this.precisao) : '';
  }
}
