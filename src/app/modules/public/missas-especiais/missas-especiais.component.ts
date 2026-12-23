import { ChangeDetectorRef, Component, DestroyRef, ElementRef, OnInit, PLATFORM_ID, ViewChild, inject } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { Observable, forkJoin, map, of, switchMap } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Select } from 'primeng/select';
import { ChurchesService } from '../../../core/services/churches.service';
import { ErroGeolocalizacao, GeolocationService } from '../../../core/services/geolocation.service';
import { STATES } from '../../../core/constants/states';
import { NatalListaComponent } from './natal-lista.component';
import { ChurchResultCardComponent } from '../../../shared/components/church-result-card/church-result-card.component';
import { ProximaMissaCard } from '../../../shared/utils/proxima-missa-card.utils';
import { formatarHora } from '../../../shared/utils/recorrencia-missa';
import { normalizarTexto } from '../../../shared/utils/busca.utils';
import {
  DataEvento, EVENTO_NATAL, EventoEspecial, dataIsoDoEvento, dataPadrao,
  missasEspeciaisNaData, situacaoData, SituacaoData, termoBuscaNome
} from '../../../shared/utils/missas-especiais';

/** Acima disso, uma igreja não é "perto de você" (regra: não mostrar outra cidade como próxima). */
export const RAIO_PERTO_KM = 30;
/** Igrejas por página. */
export const PAGE_SIZE = 20;
/** Máximo aceito pela API (PaginacaoRequest.MaxPageSize): usado para trazer a cidade inteira. */
const PAGE_SIZE_MAX = 50;
/** Letras mínimas para buscar só pelo nome, no país todo (regra da API: TamanhoMinimoNomeSemUf). */
export const NOME_MIN_SEM_UF = 3;
/** Espera depois da última tecla antes de buscar por nome. */
export const ESPERA_NOME_MS = 400;

type Modo = 'perto' | 'cidade';
type Estado = 'inicial' | 'carregando' | 'ok' | 'vazio' | 'erro' | 'encerrada' | 'futura' | 'localizando';

interface Item {
  igreja: any;
  proxima: ProximaMissaCard;
  rotulo: string;
  /** A missa em destaque já começou (não há outra depois dela no dia). */
  passou: boolean;
}

/**
 * Página de Missas especiais (MVP: Natal 2026). Só mostra missas de data específica
 * (API: `Data` + `SomenteEspeciais=true`) — horário regular nunca entra. Tudo que depende
 * de data e de dados vive no navegador: o prerender é só a casca estável.
 */
@Component({
  selector: 'app-missas-especiais',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule, Select, ChurchResultCardComponent, NatalListaComponent],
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

  @ViewChild('inicioLista') private _inicioLista?: ElementRef<HTMLElement>;

  readonly evento: EventoEspecial = EVENTO_NATAL;
  readonly raioKm = RAIO_PERTO_KM;
  agora = new Date();

  dataSel: DataEvento = this.evento.datas[0];
  modo: Modo = 'cidade';
  estado: Estado = 'inicial';
  itens: Item[] = [];
  /** Igrejas com missa especial, mas fora do raio (modo perto). */
  foraDoRaio = 0;
  /** Total de igrejas da busca (no modo perto, inclui as de fora do raio). */
  totalApi = 0;
  pagina = 1;
  /** Modo perto: não há mais igrejas dentro do raio depois desta página. */
  private _alemDoRaio = false;
  mudandoPagina = false;
  erroPagina = false;

  ufs: { label: string; value: string }[] = STATES
    .map(s => ({ label: s.nome, value: s.sigla }))
    .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
  cidades: { label: string; value: string }[] = [];
  uf: string | null = null;
  cidade: string | null = null;

  nome = '';
  bairro: string | null = null;
  /** Só bairros com celebração na data escolhida (exige cidade). */
  bairros: { label: string; value: string }[] = [];
  /**
   * Com cidade escolhida, todas as igrejas dela vêm de uma vez (São Paulo, a maior, são 3 pedidos):
   * é o que permite ordenar por horário, e os filtros e a troca de página não voltam à API.
   */
  private _cidadeToda: any[] = [];
  private _chaveCidade = '';
  /** Igrejas da cidade depois dos filtros, já em ordem; `itens` mostra a página atual. */
  private _ordenadas: Item[] = [];
  private _esperaNome: ReturnType<typeof setTimeout> | null = null;
  private _enderecos: Record<string, Record<string, unknown>> | null = null;

  lat: number | null = null;
  lng: number | null = null;
  mensagemGeo = '';
  private _geracao = 0;
  /** Página pedida na URL: vale só para a primeira busca. */
  private _paginaInicial = 1;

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
    this.bairro = this.cidade ? q.get('bairro') : null;
    this.nome = q.get('nome') ?? '';
    const pagina = Number(q.get('pagina'));
    this._paginaInicial = Number.isInteger(pagina) && pagina > 1 ? pagina : 1;
    this._destroyRef.onDestroy(() => this._cancelarEsperaNome());
    if (q.get('perto') === '1') {
      this.usarLocalizacao();
    } else if (this.podeBuscar) {
      this.modo = 'cidade';
      this._atualizarCidades();
      this.buscar(this._paginaInicial);
      this._paginaInicial = 1;
    }
  }

  get isoSel(): string { return dataIsoDoEvento(this.evento, this.dataSel.chave, this.agora); }
  get situacaoSel(): SituacaoData { return situacaoData(this.isoSel, this.agora); }
  /** Estado sem consulta para a data escolhida (passada ou ainda fora do limite da API), ou null. */
  get estadoSemConsulta(): Estado | null {
    const s = this.situacaoSel;
    return s === 'passada' ? 'encerrada' : s === 'futura' ? 'futura' : null;
  }

  dataPassou(d: DataEvento): boolean {
    return situacaoData(dataIsoDoEvento(this.evento, d.chave, this.agora), this.agora) === 'passada';
  }

  get totalPaginas(): number { return Math.max(1, Math.ceil(this.totalApi / PAGE_SIZE)); }
  get temProxima(): boolean {
    return this.pagina < this.totalPaginas && !(this.modo === 'perto' && this._alemDoRaio);
  }
  /** Posição da primeira igreja da página na busca inteira. */
  get primeiraDaPagina(): number { return (this.pagina - 1) * PAGE_SIZE + 1; }

  tituloData(d: DataEvento): string {
    const iso = dataIsoDoEvento(this.evento, d.chave, this.agora);
    const dt = new Date(`${iso}T12:00:00`);
    return dt.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  }

  escolherData(d: DataEvento): void {
    this.dataSel = d;
    this._sincronizarUrl();
    if (this.modo === 'perto' && this.lat != null) this.buscar();
    else if (this.modo === 'cidade' && this.podeBuscar) this.buscar();
    else this.estado = this.estadoSemConsulta ?? 'inicial';
  }

  escolherModo(m: Modo): void {
    if (m === this.modo && this.estado !== 'inicial') return;
    this.modo = m;
    if (m === 'perto' && this.lat == null) { this.usarLocalizacao(); return; }
    this._geracao++; // descarta localização ou busca do outro modo ainda em andamento
    this._atualizarCidades();
    this.buscar();
  }

  onUf(): void { this.cidade = null; this.bairro = null; this._atualizarCidades(); this.buscar(); }
  onCidade(): void { this.bairro = null; this.buscar(); }

  /** Digitação no campo de nome: busca sozinha depois de uma pausa. */
  onNome(): void {
    this._cancelarEsperaNome();
    this._esperaNome = setTimeout(() => this.buscar(), ESPERA_NOME_MS);
  }

  /** Basta o estado ou, sem ele, um nome com letras suficientes (busca no país todo). */
  get podeBuscar(): boolean {
    return !!this.uf || termoBuscaNome(this.nome).length >= NOME_MIN_SEM_UF;
  }

  get temFiltro(): boolean {
    return !!this.nome.trim() || (this.modo === 'cidade' && !!this.bairro);
  }

  limparFiltros(): void {
    this.nome = '';
    this.bairro = null;
    this.buscar();
  }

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
          this.buscar(this._paginaInicial);
          this._paginaInicial = 1;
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
        if (this.podeBuscar) this.buscar(); // nome ou estado já preenchidos: não deixar a tela vazia
        this._cdr.markForCheck();
      });
  }

  /** Nova busca. Só a abertura da página (link ou voltar do navegador) começa fora da página 1. */
  buscar(pagina = 1): void {
    this._cancelarEsperaNome();
    this.agora = new Date(); // página aberta há horas não pode tratar missa que já começou como próxima
    this.pagina = pagina;
    this._sincronizarUrl();
    const semConsulta = this.estadoSemConsulta;
    if (semConsulta) { this.estado = semConsulta; this.itens = []; return; }
    if (this.modo === 'perto' && this.lat == null) return; // ainda localizando: a busca vem quando a posição chegar
    if (!this.podeBuscar) {
      this._geracao++; // descarta resposta de uma busca anterior
      this._esquecerCidade();
      this.itens = [];
      this.estado = 'inicial';
      return;
    }
    this.itens = [];
    this.foraDoRaio = 0;
    this.totalApi = 0;
    this._alemDoRaio = false;
    this.estado = 'carregando';
    this.mudandoPagina = false;
    this.erroPagina = false;
    const geracao = ++this._geracao;
    if (this.modo === 'cidade' && this.cidade) this._carregarCidade(geracao);
    else { this._esquecerCidade(); this._carregarPagina(geracao, pagina); }
  }

  irParaPagina(pagina: number): void {
    if (this.mudandoPagina || pagina < 1) return;
    if (this._esperaNome != null) { this.buscar(); return; } // nome mudou: não misturar páginas de buscas diferentes
    this.erroPagina = false;
    if (this.modo === 'cidade' && this.cidade) {
      this.pagina = pagina;
      this._mostrar();
      this._paginaTrocada();
      return;
    }
    this.mudandoPagina = true; // a página atual fica na tela até a outra chegar
    this._carregarPagina(this._geracao, pagina);
  }

  private _paginaTrocada(): void {
    // Depois da navegação a página nova já está desenhada: rola para o começo dela.
    void this._sincronizarUrl()?.then(() => this._inicioLista?.nativeElement.scrollIntoView({ block: 'start' }));
  }

  private _carregarPagina(geracao: number, pagina: number): void {
    const perto = this.modo === 'perto' && this.lat != null && this.lng != null;
    const iso = this.isoSel;
    this._church.searchByFilters({
      Uf: this.uf ?? undefined,
      Nome: termoBuscaNome(this.nome) || undefined,
      Data: iso,
      SomenteEspeciais: true,
      Ordenacao: perto ? 2 : 0,
      Lat: perto ? this.lat! : undefined,
      Lng: perto ? this.lng! : undefined,
      'Paginacao.PageIndex': pagina,
      'Paginacao.PageSize': PAGE_SIZE,
    } as any).subscribe({
      next: (res: any) => {
        if (geracao !== this._geracao) return;
        const igrejas: any[] = res?.data?.items ?? [];
        this.totalApi = res?.data?.totalItems ?? igrejas.length;
        let itens = igrejas.map(ig => this._montar(ig, iso)).filter((x): x is Item => !!x);
        if (perto) {
          const comKm = itens.map(x => ({ x, km: distanciaKm(this.lat!, this.lng!, x.igreja.endereco?.latitude, x.igreja.endereco?.longitude) }));
          const dentro = comKm.filter(c => c.km != null && c.km <= RAIO_PERTO_KM).map(c => c.x);
          this.foraDoRaio = itens.length - dentro.length;
          // A API ordena por distância, com as igrejas sem coordenada no fim: se a última da página
          // está fora do raio ou não tem coordenada, nenhuma das próximas entra.
          const ultima = comKm[comKm.length - 1];
          this._alemDoRaio = !!ultima && (ultima.km == null || ultima.km > RAIO_PERTO_KM);
          itens = dentro;
        }
        if (!itens.length && pagina > 1) { this._paginaVazia(); return; }
        const trocou = this.mudandoPagina;
        this.mudandoPagina = false;
        this.pagina = pagina;
        this.itens = itens;
        this.estado = itens.length ? 'ok' : 'vazio';
        this._cdr.markForCheck();
        if (trocou) this._paginaTrocada();
      },
      error: (err: any) => {
        if (geracao !== this._geracao) return;
        // buscar-por-filtro responde 404 quando não há resultado: é lista vazia, não falha.
        if (err?.status === 404) {
          if (pagina > 1) { this._paginaVazia(); return; }
          this.estado = 'vazio';
        } else if (this.mudandoPagina) { this.mudandoPagina = false; this.erroPagina = true; } else { this.estado = 'erro'; }
        this._cdr.markForCheck();
      },
    });
  }

  /** Página depois da última: quem navegava fica onde estava; link antigo volta ao começo. */
  private _paginaVazia(): void {
    if (!this.mudandoPagina) { this.buscar(); return; }
    this.mudandoPagina = false;
    if (this.modo === 'perto') this._alemDoRaio = true;
    else this.totalApi = this.pagina * PAGE_SIZE;
    this._cdr.markForCheck();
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

  irParaLista(): void { document.getElementById('lista-natal')?.scrollIntoView({ block: 'start' }); }

  trackItem = (_: number, x: Item) => x.igreja.id;

  private _montar(igreja: any, iso: string): Item | null {
    const especiais = missasEspeciaisNaData(igreja.missas, iso);
    if (!especiais.length) return null; // defesa: nunca mostra regular como especial
    const hhmm = (m: { horario?: string | null }) => (m.horario ?? '').slice(0, 5);
    const inicioDe = (m: { horario?: string | null }) => new Date(`${iso}T${hhmm(m) || '00:00'}:00`);
    const jaComecou = (m: { horario?: string | null }) => inicioDe(m) < this.agora;
    // No próprio dia, a missa em destaque é a próxima; só mostra uma que já começou se não houver outra.
    const primeira = especiais.find(m => !jaComecou(m)) ?? especiais[0];
    const passou = jaComecou(primeira);
    const outras = especiais.filter(m => m !== primeira && (passou || !jaComecou(m)));
    const inicio = inicioDe(primeira);
    return {
      igreja,
      passou,
      rotulo: passou ? 'Já começou' : primeira.nome?.trim() || this.dataSel.titulo,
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

  /** Traz todas as igrejas da cidade na data (uma vez só) e aplica os filtros aqui. */
  private _carregarCidade(geracao: number): void {
    const chave = `${this.uf}|${this.cidade}|${this.isoSel}`;
    if (chave === this._chaveCidade) { this._filtrarCidade(); return; }
    this._esquecerCidade();
    const pagina = (n: number): Observable<any> => this._church.searchByFilters({
      Uf: this.uf!, Localidade: this.cidade!, Data: this.isoSel, SomenteEspeciais: true, Ordenacao: 0,
      'Paginacao.PageIndex': n, 'Paginacao.PageSize': PAGE_SIZE_MAX,
    } as any);
    pagina(1).pipe(
      // A primeira página diz o total; as outras vão juntas, para não somar as esperas.
      switchMap((res: any) => {
        const primeira: any[] = res?.data?.items ?? [];
        const paginas = primeira.length ? Math.ceil((res.data.totalItems ?? 0) / PAGE_SIZE_MAX) : 1;
        if (paginas <= 1) return of(primeira);
        return forkJoin(Array.from({ length: paginas - 1 }, (_, i) => pagina(i + 2)))
          .pipe(map(outras => primeira.concat(...outras.map((r: any) => r?.data?.items ?? []))));
      }),
      takeUntilDestroyed(this._destroyRef),
    ).subscribe({
      next: todas => { if (geracao === this._geracao) this._guardarCidade(chave, todas); },
      error: (err: any) => {
        if (geracao !== this._geracao) return;
        // buscar-por-filtro responde 404 quando não há resultado: é lista vazia, não falha.
        if (err?.status === 404) { this._guardarCidade(chave, []); return; }
        this.estado = 'erro';
        this._cdr.markForCheck();
      },
    });
  }

  private _guardarCidade(chave: string, igrejas: any[]): void {
    this._chaveCidade = chave;
    this._cidadeToda = igrejas;
    this._definirBairros(igrejas.map(ig => ig.endereco?.bairro ?? ''));
    this._filtrarCidade();
  }

  private _esquecerCidade(): void {
    this._chaveCidade = '';
    this._cidadeToda = [];
    this._ordenadas = [];
    this._definirBairros([]);
  }

  private _filtrarCidade(): void {
    const iso = this.isoSel;
    const nome = normalizarTexto(termoBuscaNome(this.nome));
    const bairro = normalizarTexto(this.bairro ?? '').trim();
    this._ordenadas = this._cidadeToda
      .filter(ig => (!nome || normalizarTexto(ig.nome ?? '').includes(nome))
        && (!bairro || normalizarTexto(ig.endereco?.bairro ?? '').trim() === bairro))
      .map(ig => this._montar(ig, iso))
      .filter((x): x is Item => !!x)
      // Horário da missa em destaque; as que já começaram vão para o fim; empate por nome.
      .sort((a, b) => Number(a.passou) - Number(b.passou)
        || a.proxima.inicio!.getTime() - b.proxima.inicio!.getTime()
        || a.igreja.nome.localeCompare(b.igreja.nome, 'pt-BR'));
    this._mostrar();
  }

  private _mostrar(): void {
    this.totalApi = this._ordenadas.length;
    if (this.pagina > this.totalPaginas) { this.pagina = 1; this._sincronizarUrl(); } // link antigo além do fim
    this.itens = this._ordenadas.slice((this.pagina - 1) * PAGE_SIZE, this.pagina * PAGE_SIZE);
    this.estado = this.itens.length ? 'ok' : 'vazio';
    this._cdr.markForCheck();
  }

  private _definirBairros(nomes: string[]): void {
    const unicos = new Map<string, string>();
    // O bairro já escolhido (link compartilhado, troca de data) nunca some da lista.
    for (const n of [...(this.bairro ? [this.bairro] : []), ...nomes]) {
      const chave = normalizarTexto(n ?? '').trim();
      if (chave && !unicos.has(chave)) unicos.set(chave, n);
    }
    this.bairros = [...unicos.values()]
      .map(b => ({ label: b.trim(), value: b }))
      .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
  }

  private _cancelarEsperaNome(): void {
    if (this._esperaNome != null) clearTimeout(this._esperaNome);
    this._esperaNome = null;
  }

  private _sincronizarUrl(): Promise<boolean> | undefined {
    if (!this.isBrowser) return undefined;
    const perto = this.modo === 'perto';
    return this._router.navigate([], {
      relativeTo: this._route,
      replaceUrl: true,
      queryParams: {
        data: this.dataSel.chave,
        // A posição exata do usuário nunca vai para a URL: só "perto=1".
        perto: perto ? '1' : null,
        uf: perto ? null : this.uf,
        cidade: perto ? null : this.cidade,
        bairro: perto ? null : this.bairro,
        nome: this.nome.trim() || null,
        pagina: this.pagina > 1 ? this.pagina : null,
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
