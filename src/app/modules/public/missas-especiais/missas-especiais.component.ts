import { ChangeDetectorRef, Component, DestroyRef, OnInit, PLATFORM_ID, inject } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Select } from 'primeng/select';
import { ChurchesService } from '../../../core/services/churches.service';
import { ErroGeolocalizacao, GeolocationService } from '../../../core/services/geolocation.service';
import { STATES } from '../../../core/constants/states';
import { ChurchResultCardComponent } from '../../../shared/components/church-result-card/church-result-card.component';
import { ProximaMissaCard } from '../../../shared/utils/proxima-missa-card.utils';
import { formatarHora } from '../../../shared/utils/recorrencia-missa';
import { normalizarTexto } from '../../../shared/utils/busca.utils';
import {
  DataEvento, EVENTO_NATAL, EventoEspecial, dataConsultavel, dataIsoDoEvento, dataPadrao,
  descricaoTipoIgreja, missasEspeciaisNaData,
} from '../../../shared/utils/missas-especiais';

/** Acima disso, uma igreja não é "perto de você" (regra: não mostrar outra cidade como próxima). */
export const RAIO_PERTO_KM = 30;
const PAGE_SIZE = 50;

type Modo = 'perto' | 'cidade';
type Estado = 'inicial' | 'carregando' | 'ok' | 'vazio' | 'erro' | 'encerrada' | 'localizando';

interface Item {
  igreja: any;
  proxima: ProximaMissaCard;
  subtitulo: string;
  rotulo: string;
}

/**
 * Página de Missas especiais (MVP: Natal 2026). Só mostra missas de data específica
 * (API: `Data` + `SomenteEspeciais=true`) — horário regular nunca entra. Tudo que depende
 * de data e de dados vive no navegador: o prerender é só a casca estável.
 */
@Component({
  selector: 'app-missas-especiais',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule, Select, ChurchResultCardComponent],
  templateUrl: './missas-especiais.component.html',
  styleUrl: './missas-especiais.component.scss',
})
export class MissasEspeciaisComponent implements OnInit {
  private _church = inject(ChurchesService);
  private _geo = inject(GeolocationService);
  private _route = inject(ActivatedRoute);
  private _router = inject(Router);
  private _cdr = inject(ChangeDetectorRef);
  private _destroyRef = inject(DestroyRef);
  readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  readonly evento: EventoEspecial = EVENTO_NATAL;
  readonly raioKm = RAIO_PERTO_KM;
  agora = new Date();

  dataSel: DataEvento = this.evento.datas[0];
  modo: Modo = 'cidade';
  estado: Estado = 'inicial';
  itens: Item[] = [];
  /** Igrejas com missa especial, mas fora do raio (modo perto). */
  foraDoRaio = 0;

  ufs: { label: string; value: string }[] = STATES
    .map(s => ({ label: s.nome, value: s.sigla }))
    .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
  cidades: { label: string; value: string }[] = [];
  uf: string | null = null;
  cidade: string | null = null;
  private _enderecos: Record<string, Record<string, unknown>> | null = null;

  lat: number | null = null;
  lng: number | null = null;
  mensagemGeo = '';
  private _geracao = 0;

  ngOnInit(): void {
    if (!this.isBrowser) return; // o servidor assa só a casca: datas e dados são do navegador

    this._church.addressRange().pipe(takeUntilDestroyed(this._destroyRef)).subscribe({
      next: ({ data }: any) => { this._enderecos = data; this._atualizarCidades(); this._cdr.markForCheck(); },
      error: () => {},
    });

    const q = this._route.snapshot.queryParamMap;
    const pedida = this.evento.datas.find(d => d.chave === q.get('data'));
    this.dataSel = pedida ?? dataPadrao(this.evento, this.agora);
    this.uf = (q.get('uf') ?? '').toUpperCase() || null;
    this.cidade = q.get('cidade');
    if (q.get('perto') === '1') {
      this.usarLocalizacao();
    } else if (this.uf) {
      this.modo = 'cidade';
      this._atualizarCidades();
      this.buscar();
    }
  }

  get isoSel(): string { return dataIsoDoEvento(this.evento, this.dataSel.chave, this.agora); }
  get encerrada(): boolean { return !dataConsultavel(this.isoSel, this.agora); }

  dataPassou(d: DataEvento): boolean {
    return !dataConsultavel(dataIsoDoEvento(this.evento, d.chave, this.agora), this.agora);
  }

  tituloData(d: DataEvento): string {
    const iso = dataIsoDoEvento(this.evento, d.chave, this.agora);
    const dt = new Date(`${iso}T12:00:00`);
    return dt.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  }

  escolherData(d: DataEvento): void {
    this.dataSel = d;
    this._sincronizarUrl();
    if (this.modo === 'perto' && this.lat != null) this.buscar();
    else if (this.modo === 'cidade' && this.uf) this.buscar();
    else this.estado = this.encerrada ? 'encerrada' : 'inicial';
  }

  escolherModo(m: Modo): void {
    this.modo = m;
    if (m === 'perto' && this.lat == null) this.usarLocalizacao();
  }

  onUf(): void { this.cidade = null; this._atualizarCidades(); this.buscar(); }
  onCidade(): void { this.buscar(); }

  usarLocalizacao(): void {
    this.modo = 'perto';
    this.estado = 'localizando';
    this.mensagemGeo = '';
    const geracao = ++this._geracao;
    this._geo.obterPosicaoAtual()
      .then(async ({ lat, lng }) => {
        if (geracao !== this._geracao) return;
        this.lat = lat; this.lng = lng;
        const addr: any = await this._geo.reverseGeocode(lat, lng).catch(() => null);
        if (geracao !== this._geracao) return;
        const uf = resolverUf(addr);
        if (!uf) {
          this.estado = 'erro';
          this.mensagemGeo = 'Não conseguimos identificar seu estado. Escolha o estado e a cidade.';
          this.modo = 'cidade';
        } else {
          this.uf = uf;
          this.cidade = null;
          this.buscar();
        }
        this._cdr.markForCheck();
      })
      .catch((e: unknown) => {
        if (geracao !== this._geracao) return;
        this.modo = 'cidade';
        this.estado = 'inicial';
        this.mensagemGeo = e instanceof ErroGeolocalizacao && e.motivo === 'negada'
          ? 'A localização foi bloqueada. Escolha o estado e a cidade abaixo.'
          : 'Não foi possível obter sua localização. Escolha o estado e a cidade abaixo.';
        this._cdr.markForCheck();
      });
  }

  buscar(): void {
    this._sincronizarUrl();
    if (this.encerrada) { this.estado = 'encerrada'; this.itens = []; return; }
    if (!this.uf) { this.estado = 'inicial'; return; }
    const perto = this.modo === 'perto' && this.lat != null && this.lng != null;
    const iso = this.isoSel;
    const geracao = ++this._geracao;
    this.estado = 'carregando';
    this._church.searchByFilters({
      Uf: this.uf,
      Localidade: perto ? undefined : this.cidade ?? undefined,
      Data: iso,
      SomenteEspeciais: true,
      Ordenacao: perto ? 2 : 0,
      Lat: perto ? this.lat! : undefined,
      Lng: perto ? this.lng! : undefined,
      'Paginacao.PageIndex': 1,
      'Paginacao.PageSize': PAGE_SIZE,
    } as any).subscribe({
      next: (res: any) => {
        if (geracao !== this._geracao) return;
        const igrejas: any[] = res?.data?.items ?? [];
        let itens = igrejas.map(ig => this._montar(ig, iso)).filter((x): x is Item => !!x);
        this.foraDoRaio = 0;
        if (perto) {
          const dentro = itens.filter(x => {
            const km = distanciaKm(this.lat!, this.lng!, x.igreja.endereco?.latitude, x.igreja.endereco?.longitude);
            return km != null && km <= RAIO_PERTO_KM;
          });
          this.foraDoRaio = itens.length - dentro.length;
          itens = dentro;
        }
        this.itens = itens;
        this.estado = itens.length ? 'ok' : 'vazio';
        this._cdr.markForCheck();
      },
      error: () => {
        if (geracao !== this._geracao) return;
        this.estado = 'erro';
        this._cdr.markForCheck();
      },
    });
  }

  nomeUf(): string { return STATES.find(s => s.sigla === this.uf)?.nome ?? this.uf ?? ''; }

  async compartilhar(): Promise<void> {
    const url = location.href;
    const texto = `${this.evento.titulo} — ${this.dataSel.titulo} (${this.dataSel.rotuloCurto})`;
    try {
      if (navigator.share) await navigator.share({ title: texto, url });
      else { await navigator.clipboard.writeText(url); this.copiado = true; setTimeout(() => { this.copiado = false; this._cdr.markForCheck(); }, 2500); }
    } catch { /* cancelado */ }
  }
  copiado = false;

  trackItem = (_: number, x: Item) => x.igreja.id;

  private _montar(igreja: any, iso: string): Item | null {
    const especiais = missasEspeciaisNaData(igreja.missas, iso);
    if (!especiais.length) return null; // defesa: nunca mostra regular como especial
    const [primeira, ...outras] = especiais;
    const [h, m] = (primeira.horario ?? '00:00').split(':').map(Number);
    const inicio = new Date(`${iso}T00:00:00`);
    inicio.setHours(h, m, 0, 0);
    return {
      igreja,
      rotulo: primeira.nome?.trim() || this.dataSel.titulo,
      subtitulo: descricaoTipoIgreja(igreja.tipoIgreja, igreja.igrejaPaiNome),
      proxima: {
        missa: primeira,
        inicio,
        outrosHorarios: outras.map(o => formatarHora(o.horario)),
        estado: 'com-proxima',
        validoAte: inicio,
      },
    };
  }

  private _atualizarCidades(): void {
    const doUf = this.uf ? this._enderecos?.[this.uf] : null;
    this.cidades = Object.keys(doUf ?? {})
      .map(c => ({ label: c, value: c }))
      .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
  }

  private _sincronizarUrl(): void {
    if (!this.isBrowser) return;
    const perto = this.modo === 'perto';
    this._router.navigate([], {
      relativeTo: this._route,
      replaceUrl: true,
      queryParams: {
        data: this.dataSel.chave,
        // A posição exata do usuário nunca vai para a URL: só "perto=1".
        perto: perto ? '1' : null,
        uf: perto ? null : this.uf,
        cidade: perto ? null : this.cidade,
      },
    });
  }
}

function resolverUf(addr: any): string | null {
  const iso = String(addr?.['ISO3166-2-lvl4'] ?? '');
  const daIso = iso.startsWith('BR-') ? iso.slice(3).toUpperCase() : '';
  if (STATES.some(s => s.sigla === daIso)) return daIso;
  const nome = normalizarTexto(addr?.state ?? '');
  return nome ? STATES.find(s => normalizarTexto(s.nome) === nome)?.sigla ?? null : null;
}

export function distanciaKm(lat1: number, lng1: number, lat2: unknown, lng2: unknown): number | null {
  const a2 = Number(lat2), b2 = Number(lng2);
  if (lat2 == null || lng2 == null || !isFinite(a2) || !isFinite(b2)) return null;
  const R = 6371, rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(a2 - lat1), dLng = rad(b2 - lng1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(a2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
