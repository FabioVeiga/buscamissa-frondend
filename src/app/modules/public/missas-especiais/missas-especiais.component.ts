import { ChangeDetectorRef, Component, DestroyRef, ElementRef, NgZone, OnInit, PLATFORM_ID, ViewChild, inject } from '@angular/core';
import { NgTemplateOutlet, isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { Observable, catchError, forkJoin, map, of, switchMap, throwError } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Select } from 'primeng/select';
import { ChurchesService } from '../../../core/services/churches.service';
import { ErroGeolocalizacao, GeolocationService } from '../../../core/services/geolocation.service';
import { STATES } from '../../../core/constants/states';
import { normalizarTexto } from '../../../shared/utils/busca.utils';
import { distanciaMetrosAte } from '../../../shared/utils/distance.utils';
import { resolverUf } from '../../../shared/utils/localizacao.utils';
import {
  DataEvento, EVENTO_NATAL, EventoEspecial, dataIsoDoEvento, situacaoData, termoBuscaNome
} from '../../../shared/utils/missas-especiais';
import {
  Celebracao, DiaDaAgenda, Opcao, agrupar, celebracoesDaApi, celebracoesDaLista, opcoes, ordenar, relogioDaUf, soFuturas
} from './agenda-especiais';
import { ListaNatal } from './natal-lista';
import { NatalListaComponent } from './natal-lista.component';

/** Acima disso, uma igreja não é "perto de você" (regra: não mostrar outra cidade como próxima). */
export const RAIO_PERTO_KM = 30;
/** Celebrações por página. */
export const PAGE_SIZE = 30;
/** Máximo aceito pela API (PaginacaoRequest.MaxPageSize). */
const API_PAGE_SIZE = 50;
/** Páginas da API por data: cobre com folga a maior cidade (São Paulo usa 3) sem pesar na API. */
const API_MAX_PAGINAS = 8;
/** Em "perto de mim" a API ordena por distância: as 100 igrejas mais próximas bastam. */
const API_MAX_PAGINAS_PERTO = 2;
/** Letras mínimas para buscar só pelo nome, no país todo (regra da API: TamanhoMinimoNomeSemUf). */
export const NOME_MIN_SEM_UF = 3;
/** Espera depois da última tecla antes de buscar por nome. */
export const ESPERA_NOME_MS = 400;
/** De quanto em quanto tempo a página aberta tira o que já começou. */
export const RELOGIO_MS = 60_000;

type Modo = 'perto' | 'cidade';
type Estado = 'inicial' | 'carregando' | 'ok' | 'vazio' | 'erro' | 'encerrada' | 'futura' | 'localizando' | 'refinar';

/** A busca tem mais páginas do que a página aceita pedir à API. */
class BuscaAmplaDemais extends Error {}

interface DataDaPagina extends DataEvento { iso: string; }

/**
 * Agenda de Missas especiais (Natal e Ano-Novo): cada celebração é uma linha, por data e hora.
 * Só entram missas de data específica; horário regular nunca aparece aqui.
 *
 * De onde vêm os dados:
 * - opções de estado e cidade, e as buscas por estado ou só por nome: a lista pronta da página
 *   (natal-lista.json, do último build), sem pedir nada à API;
 * - cidade escolhida e "perto de mim": a API, sempre atual.
 * O prerender é só a casca: tudo que depende de data e hora é do navegador.
 */
@Component({
  selector: 'app-missas-especiais',
  standalone: true,
  imports: [RouterModule, NgTemplateOutlet, FormsModule, Select, NatalListaComponent],
  templateUrl: './missas-especiais.component.html',
  styleUrl: './missas-especiais.component.scss',
})
export class MissasEspeciaisComponent implements OnInit {
  private _church = inject(ChurchesService);
  private _geo = inject(GeolocationService);
  private _route = inject(ActivatedRoute);
  private _router = inject(Router);
  private _cdr = inject(ChangeDetectorRef);
  private _zone = inject(NgZone);
  private _destroyRef = inject(DestroyRef);
  readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  @ViewChild('inicioLista') private _inicioLista?: ElementRef<HTMLElement>;

  readonly evento: EventoEspecial = EVENTO_NATAL;
  readonly raioKm = RAIO_PERTO_KM;
  /** "19:00" → "19h00" (a hora da celebração já chega validada). */
  readonly formatarHora = (hora: string) => hora.replace(':', 'h');
  agora = new Date();

  /** Datas do evento que ainda têm o que mostrar. */
  datas: DataDaPagina[] = [];
  /** null: todas as próximas datas. */
  dataSel: DataEvento | null = null;
  modo: Modo = 'cidade';
  estado: Estado = 'inicial';

  /** Celebrações futuras que atendem aos filtros, em ordem cronológica. */
  celebracoes: Celebracao[] = [];
  /** A página atual, agrupada por data e hora. */
  dias: DiaDaAgenda[] = [];
  pagina = 1;
  /** Modo perto: há celebrações no estado, mas fora do raio. */
  haForaDoRaio = false;

  ufs: Opcao[] = [];
  cidades: Opcao[] = [];
  /** Só bairros com celebração (exige cidade). */
  bairros: Opcao[] = [];
  uf: string | null = null;
  cidade: string | null = null;
  bairro: string | null = null;
  nome = '';
  mensagemGeo = '';
  copiado = false;

  /** undefined: ainda carregando; null: indisponível (a página passa a usar só a API). */
  private _lista: Celebracao[] | null | undefined;
  /** Reserva para as cidades quando a lista não está disponível. */
  private _enderecos: Record<string, Record<string, unknown>> | null = null;
  /** Tudo o que foi carregado para o local atual, antes dos filtros. */
  private _base: Celebracao[] = [];
  private _chaveBase = '';
  private _esperaNome: ReturnType<typeof setTimeout> | null = null;
  private _posicao: { lat: number; lng: number; uf: string } | null = null;
  private _geracao = 0;

  ngOnInit(): void {
    if (!this.isBrowser) return; // o servidor assa só a casca: datas e dados são do navegador

    const q = this._route.snapshot.queryParamMap;
    this.dataSel = this.evento.datas.find(d => d.chave === q.get('data')) ?? null;
    this.uf = (q.get('uf') ?? '').toUpperCase() || null;
    this.cidade = this.uf ? q.get('cidade') : null;
    this.bairro = this.cidade ? q.get('bairro') : null;
    this.nome = q.get('nome') ?? '';
    const pedida = Number(q.get('pagina'));
    const pagina = Number.isInteger(pedida) && pedida > 1 ? pedida : 1;
    this._destroyRef.onDestroy(() => this._cancelarEsperaNome());
    this._acompanharRelogio();
    if (q.get('perto') === '1') this.usarLocalizacao(pagina);
    else this.buscar(pagina);
  }

  // ── Datas ──────────────────────────────────────────────────────────────────

  private get _ufAtual(): string | null { return this.modo === 'perto' ? this.ufPerto : this.uf; }

  private _atualizarDatas(): void {
    this.agora = new Date();
    const relogio = relogioDaUf(this._ufAtual, this.agora);
    this.datas = this.evento.datas
      .map(d => ({ ...d, iso: dataIsoDoEvento(this.evento, d.chave, relogio) }))
      .filter(d => situacaoData(d.iso, relogio) === 'disponivel');
  }

  /** Por que a data escolhida não tem o que consultar, ou null. */
  private _estadoSemConsulta(): Estado | null {
    if (!this.dataSel) return this.datas.length ? null : 'futura';
    if (this.datas.some(d => d.chave === this.dataSel!.chave)) return null;
    const relogio = relogioDaUf(this._ufAtual, this.agora);
    return situacaoData(dataIsoDoEvento(this.evento, this.dataSel.chave, relogio), relogio) === 'passada' ? 'encerrada' : 'futura';
  }

  /** Nenhuma celebração da lista ainda vai acontecer na data escolhida. */
  private get _tudoPassou(): boolean {
    const daData = this._lista?.filter(this._naDataEscolhida) ?? [];
    return !!daData.length && !soFuturas(daData, this.agora).length;
  }

  /** "As Missas de 31/12 em Manaus já aconteceram." */
  get textoEncerrada(): string {
    const quais = this.dataSel ? `de ${this.dataSel.rotuloCurto}` : 'especiais';
    const onde = this.modo === 'perto' || this.uf ? ` ${this.local}` : '';
    const nome = this.nome.trim() ? ` com “${this.nome.trim()}”` : '';
    return `As Missas ${quais}${onde}${nome} já aconteceram.`;
  }

  /** Há outra data para oferecer além da escolhida. */
  get temOutraData(): boolean { return !!this.dataSel && this.datas.some(d => d.chave !== this.dataSel!.chave); }

  private _naDataEscolhida = (c: Celebracao): boolean =>
    this.dataSel ? c.data.endsWith(this.dataSel.chave) : this.datas.some(d => d.iso === c.data);

  tituloDoDia(iso: string): string { return this.evento.datas.find(d => iso.endsWith(d.chave))?.titulo ?? ''; }

  /** "quinta-feira, 31 de dezembro" / "sexta-feira, 1º de janeiro" */
  porExtenso(iso: string): string {
    return new Date(`${iso}T12:00:00`)
      .toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })
      .replace(/, 1 de/, ', 1º de');
  }

  diaDaSemana(iso: string): string {
    return new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'long' }).replace('-feira', '');
  }

  // ── Filtros ────────────────────────────────────────────────────────────────

  escolherData(d: DataEvento | null): void { this.dataSel = d; this.buscar(); }

  onUf(): void { this.modo = 'cidade'; this.cidade = null; this.bairro = null; this.buscar(); }
  onCidade(): void { this.modo = 'cidade'; this.bairro = null; this.buscar(); }

  /** Digitação no campo de nome: busca sozinha depois de uma pausa. */
  onNome(): void {
    this._cancelarEsperaNome();
    this._esperaNome = setTimeout(() => this.buscar(), ESPERA_NOME_MS);
  }

  /** Basta o estado ou, sem ele, um nome com letras suficientes (busca no país todo). */
  get podeBuscar(): boolean {
    return !!this.uf || termoBuscaNome(this.nome).length >= NOME_MIN_SEM_UF;
  }

  get temFiltro(): boolean { return !!this.nome.trim() || (this.modo === 'cidade' && !!this.bairro); }

  limparFiltros(): void { this.nome = ''; this.bairro = null; this.buscar(); }

  get carregandoLista(): boolean { return this.isBrowser && this._lista === undefined; }

  onLista(lista: ListaNatal | null): void {
    const celebracoes = lista ? celebracoesDaLista(lista) : [];
    // Lista vazia ou só com datas de outro ano (site sem publicação recente) não serve para os filtros.
    const serve = celebracoes.some(c => !this.datas.length || this.datas.some(d => d.iso === c.data));
    this._lista = serve ? celebracoes : null;
    if (!this._lista) {
      this._church.addressRange().pipe(takeUntilDestroyed(this._destroyRef)).subscribe({
        next: ({ data }: any) => { this._enderecos = data; this._atualizarOpcoes(); this._cdr.markForCheck(); },
        error: () => {},
      });
    }
    this._atualizarOpcoes();
    // A busca por estado ou por nome estava esperando a lista.
    if (['carregando', 'inicial'].includes(this.estado) && this.modo === 'cidade' && !this.cidade) this.buscar(this.pagina);
    this._cdr.markForCheck();
  }

  /** Só o que tem celebração por vir na data escolhida. */
  private _atualizarOpcoes(): void {
    let siglas: string[];
    if (this._lista) {
      const futuras = soFuturas(this._lista, this.agora).filter(this._naDataEscolhida);
      siglas = [...new Set(futuras.map(c => c.uf))];
      this.cidades = opcoes(futuras.filter(c => c.uf === this.uf).map(c => c.cidade));
    } else {
      siglas = this._lista === null ? STATES.map(s => s.sigla) : [];
      this.cidades = opcoes(Object.keys((this.uf && this._enderecos?.[this.uf]) || {}));
    }
    // A escolha atual (link compartilhado, troca de data) nunca some do campo.
    if (this.uf && !siglas.includes(this.uf)) siglas.push(this.uf);
    if (this.cidade) {
      const atual = this.cidades.find(c => normalizarTexto(c.value) === normalizarTexto(this.cidade));
      if (atual) this.cidade = atual.value;
      else this.cidades = opcoes([...this.cidades.map(c => c.value), this.cidade]);
    }
    this.ufs = STATES.filter(s => siglas.includes(s.sigla))
      .map(s => ({ label: s.nome, value: s.sigla }))
      .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
  }

  nomeUf(uf = this.uf): string { return STATES.find(s => s.sigla === uf)?.nome ?? uf ?? ''; }

  get local(): string {
    if (this.modo === 'perto') return 'perto de você';
    if (this.cidade) return `em ${this.bairro ? this.bairro + ', ' : ''}${this.cidade}`;
    return this.uf ? `em ${this.nomeUf()}` : 'no Brasil';
  }

  get ufPerto(): string | null { return this._posicao?.uf ?? null; }

  // ── Localização ────────────────────────────────────────────────────────────

  alternarPerto(): void {
    if (this.modo === 'perto') { this.modo = 'cidade'; this.buscar(); } else this.usarLocalizacao();
  }

  usarLocalizacao(pagina = 1): void {
    this.modo = 'perto';
    this.mensagemGeo = '';
    if (this._posicao) { this.buscar(pagina); return; }
    this._atualizarDatas();
    this.estado = 'localizando';
    this.dias = [];
    const geracao = ++this._geracao;
    this._geo.obterPosicaoAtual()
      .then(async ({ lat, lng }) => {
        const addr: any = await this._geo.reverseGeocode(lat, lng).catch(() => null);
        if (geracao !== this._geracao) return;
        const uf = resolverUf(addr);
        if (uf) { this._posicao = { lat, lng, uf }; this.buscar(pagina); this._cdr.markForCheck(); }
        else this._semLocalizacao('Não conseguimos identificar seu estado. Escolha o estado e a cidade.');
      })
      .catch((e: unknown) => {
        if (geracao !== this._geracao) return;
        this._semLocalizacao(e instanceof ErroGeolocalizacao && e.motivo === 'negada'
          ? 'A localização foi bloqueada. Escolha o estado e a cidade.'
          : 'Não foi possível obter sua localização. Escolha o estado e a cidade.');
      });
  }

  private _semLocalizacao(mensagem: string): void {
    this.modo = 'cidade';
    this.mensagemGeo = mensagem;
    this.buscar(); // nome ou estado já preenchidos: não deixar a tela vazia
    this._cdr.markForCheck();
  }

  // ── Busca ──────────────────────────────────────────────────────────────────

  buscar(pagina = 1): void {
    this._cancelarEsperaNome();
    this.pagina = pagina;
    this._atualizarDatas();
    if (this.modo === 'perto' && !this._posicao) return; // localizando: a busca vem quando a posição chegar
    const geracao = ++this._geracao; // descarta respostas de buscas anteriores
    if (this.modo === 'perto') this.uf = this.cidade = this.bairro = null; // os campos não valem para esta busca
    this._atualizarOpcoes();

    const semConsulta = this._estadoSemConsulta();
    if (semConsulta) { this._semResultado(semConsulta); return; }

    if (this.modo === 'perto') {
      const nome = termoBuscaNome(this.nome);
      this._usarApi(geracao, `perto|${nome}`, () => this._carregarPerto(nome));
      return;
    }
    if (!this.podeBuscar) { this._semResultado(this._tudoPassou ? 'encerrada' : 'inicial'); return; }
    if (this.cidade) {
      const { uf, cidade } = this;
      this._usarApi(geracao, `${uf}|${cidade}`, () => this._pelaApi({ Uf: uf!, Localidade: cidade! }));
      return;
    }
    if (this._lista) {
      this._chaveBase = '';
      this._base = this.uf ? this._lista.filter(c => c.uf === this.uf) : this._lista;
      this._mostrar();
    } else if (this._lista === undefined) {
      this._carregando(); // onLista refaz a busca
    } else {
      const { uf } = this;
      const nome = termoBuscaNome(this.nome);
      this._usarApi(geracao, `${uf}||${nome}`, () => this._pelaApi({ Uf: uf ?? undefined, Nome: nome || undefined }));
    }
  }

  private _semResultado(estado: Estado): void {
    this._base = [];
    this._chaveBase = '';
    this.celebracoes = [];
    this.dias = [];
    this.bairros = [];
    this.estado = estado;
    this._sincronizarUrl();
  }

  private _carregando(): void {
    this.dias = [];
    this.estado = 'carregando';
    this._sincronizarUrl();
  }

  /** As datas todas vêm juntas: trocar de data, bairro, nome ou página não volta à API. */
  private _usarApi(geracao: number, local: string, carregar: () => Observable<Celebracao[]>): void {
    const chave = `${local}|${this.datas.map(d => d.iso)}`;
    if (chave === this._chaveBase) { this._mostrar(); return; }
    this._chaveBase = '';
    this._carregando();
    carregar().pipe(takeUntilDestroyed(this._destroyRef)).subscribe({
      next: base => {
        if (geracao !== this._geracao) return;
        this._base = base;
        this._chaveBase = chave;
        this._mostrar();
        this._cdr.markForCheck();
      },
      error: (e: unknown) => {
        if (geracao !== this._geracao) return;
        this._semResultado(e instanceof BuscaAmplaDemais ? 'refinar' : 'erro');
        this._cdr.markForCheck();
      },
    });
  }

  private _pelaApi(filtro: Record<string, unknown>): Observable<Celebracao[]> {
    const isos = this.datas.map(d => d.iso);
    return forkJoin(isos.map(iso => this._paginasDaApi({ ...filtro, Data: iso }, API_MAX_PAGINAS, true)))
      .pipe(map(porData => celebracoesDaApi(unirPorId(porData.flat()), isos)));
  }

  private _carregarPerto(nome: string): Observable<Celebracao[]> {
    const { lat, lng, uf } = this._posicao!;
    const isos = this.datas.map(d => d.iso);
    const km = (ig: any) => {
      const metros = distanciaMetrosAte(lat, lng, ig.endereco?.latitude, ig.endereco?.longitude);
      return metros == null ? null : metros / 1000;
    };
    return forkJoin(isos.map(iso => this._paginasDaApi(
      { Uf: uf, Nome: nome || undefined, Data: iso, Ordenacao: 2, Lat: lat, Lng: lng }, API_MAX_PAGINAS_PERTO, false)))
      .pipe(map(porData => {
        const todas = celebracoesDaApi(unirPorId(porData.flat()), isos, km);
        const dentro = todas.filter(c => c.km != null && c.km <= RAIO_PERTO_KM);
        this.haForaDoRaio = todas.length > dentro.length;
        return dentro;
      }));
  }

  /** A primeira página diz o total; as outras vão juntas, para não somar as esperas. */
  private _paginasDaApi(filtro: Record<string, unknown>, maximo: number, exigirTudo: boolean): Observable<any[]> {
    const pagina = (n: number) => this._church.searchByFilters({
      Ordenacao: 0, ...filtro, SomenteEspeciais: true, 'Paginacao.PageIndex': n, 'Paginacao.PageSize': API_PAGE_SIZE,
    } as any).pipe(
      // buscar-por-filtro responde 404 quando não há resultado: é lista vazia, não falha.
      catchError((e: any) => e?.status === 404 ? of(null) : throwError(() => e)),
    ) as Observable<any>;
    return pagina(1).pipe(switchMap(res => {
      const primeira: any[] = res?.data?.items ?? [];
      const total = primeira.length ? Math.ceil((res.data.totalItems ?? 0) / API_PAGE_SIZE) : 1;
      if (exigirTudo && total > maximo) return throwError(() => new BuscaAmplaDemais());
      if (total <= 1) return of(primeira);
      return forkJoin(Array.from({ length: Math.min(total, maximo) - 1 }, (_, i) => pagina(i + 2)))
        .pipe(map(outras => primeira.concat(...outras.map(r => r?.data?.items ?? []))));
    }));
  }

  // ── Exibição ───────────────────────────────────────────────────────────────

  get total(): string { return this.celebracoes.length.toLocaleString('pt-BR'); }
  get totalPaginas(): number { return Math.max(1, Math.ceil(this.celebracoes.length / PAGE_SIZE)); }

  /** Filtra, ordena e agrupa o que já está carregado. */
  private _mostrar(): void {
    const daData = this._base.filter(this._naDataEscolhida);
    const naData = soFuturas(daData, this.agora);
    this.bairros = this.modo === 'cidade' && this.cidade ? opcoes(naData.map(c => c.bairro)) : [];
    if (this.bairro) {
      // Bairro sem celebração (link antigo, troca de data) sai do filtro, em vez de dar em lista vazia.
      this.bairro = this.bairros.find(b => normalizarTexto(b.value) === normalizarTexto(this.bairro))?.value ?? null;
    }
    const nome = normalizarTexto(termoBuscaNome(this.nome));
    const bairro = normalizarTexto(this.bairro);
    const atende = (c: Celebracao) =>
      (!nome || normalizarTexto(c.igreja).includes(nome)) && (!bairro || normalizarTexto(c.bairro) === bairro);
    this.celebracoes = ordenar(naData.filter(atende));
    if (this.pagina > this.totalPaginas) this.pagina = 1; // link antigo além do fim
    this._paginar();
    // Já ter acontecido não é o mesmo que não ter horário cadastrado.
    this.estado = this.celebracoes.length ? 'ok' : daData.some(atende) ? 'encerrada' : 'vazio';
    this._sincronizarUrl();
  }

  private _paginar(): void {
    const totais = new Map<string, number>();
    for (const c of this.celebracoes) totais.set(c.data, (totais.get(c.data) ?? 0) + 1);
    this.dias = agrupar(this.celebracoes.slice((this.pagina - 1) * PAGE_SIZE, this.pagina * PAGE_SIZE), totais);
  }

  irParaPagina(pagina: number): void {
    if (pagina < 1 || pagina > this.totalPaginas) return;
    if (this._esperaNome != null) { this.buscar(); return; } // nome mudou: não misturar páginas de buscas diferentes
    this.pagina = pagina;
    this._paginar();
    // Depois da navegação a página nova já está desenhada: rola para o começo dela.
    void this._sincronizarUrl()?.then(() => this._inicioLista?.nativeElement.scrollIntoView({ block: 'start' }));
  }

  /** Página aberta por horas não pode continuar mostrando o que já começou. */
  private _acompanharRelogio(): void {
    const conferir = () => {
      if (this.estado !== 'ok' || document.hidden) return;
      const agora = new Date();
      if (soFuturas(this.celebracoes, agora).length === this.celebracoes.length) return;
      this._zone.run(() => { this.buscar(this.pagina); this._cdr.markForCheck(); });
    };
    // Fora da zona: um timer dentro dela impediria a página de ficar estável (hidratação).
    this._zone.runOutsideAngular(() => {
      const timer = setInterval(conferir, RELOGIO_MS);
      document.addEventListener('visibilitychange', conferir);
      this._destroyRef.onDestroy(() => {
        clearInterval(timer);
        document.removeEventListener('visibilitychange', conferir);
      });
    });
  }

  /** Nome da missa só quando diz algo além do título do dia. */
  detalhe(c: Celebracao): string {
    const titulo = normalizarTexto(c.titulo) === normalizarTexto(this.tituloDoDia(c.data)) ? '' : c.titulo;
    return [titulo, c.nota].filter(Boolean).join(' · ');
  }

  /** Bairro; a cidade só aparece quando a busca cobre mais de uma. */
  onde(c: Celebracao): string {
    const cidade = this.modo === 'cidade' && this.cidade ? '' : `${c.cidade}/${c.uf}`;
    return [c.bairro, cidade].filter(Boolean).join(' · ');
  }

  distancia(km: number): string {
    return km < 1 ? `${Math.round(km * 10) * 100 || 100} m` : `${km.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km`;
  }

  async compartilhar(): Promise<void> {
    const url = location.href;
    const texto = this.dataSel ? `${this.evento.titulo}: ${this.dataSel.titulo} (${this.dataSel.rotuloCurto})` : this.evento.titulo;
    try {
      if (navigator.share) await navigator.share({ title: texto, url });
      else { await navigator.clipboard.writeText(url); this.copiado = true; setTimeout(() => { this.copiado = false; this._cdr.markForCheck(); }, 2500); }
    } catch { /* cancelado */ }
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
        data: this.dataSel?.chave ?? null,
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

/** A mesma igreja volta em cada data consultada, sempre com todas as missas dela. */
function unirPorId(igrejas: any[]): any[] {
  return [...new Map(igrejas.map(ig => [ig.id, ig])).values()];
}
