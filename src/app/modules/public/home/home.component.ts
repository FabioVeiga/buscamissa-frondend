import { ehSemanal, ocorreNoDia, ocorreNoFimDeSemana } from '../../../shared/utils/recorrencia-missa';
import { calcularProximaMissaCard, compararPorProximaMissa, FiltroMissa, ProximaMissaCard } from '../../../shared/utils/proxima-missa-card.utils';
import { AnuncioComponent } from "../../../shared/components/anuncio/anuncio.component";
import { ConviteAnuncieComponent } from "../../../shared/components/convite-anuncie/convite-anuncie.component";
import { Component, DestroyRef, inject, NgZone, PLATFORM_ID, ViewChild } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { finalize } from "rxjs/operators";
import { firstValueFrom } from "rxjs";
import { CommonModule, DatePipe, isPlatformBrowser } from "@angular/common";
import {
  FormGroup,
  ReactiveFormsModule,
  FormBuilder,
} from "@angular/forms";
import { ChurchesService } from "../../../core/services/churches.service";
import { MessageService } from "primeng/api";
import { Select } from "primeng/select";
import { WEEK_DAYS } from "../../../core/constants/weekdays";
import { PrimeNgModule } from "../../../shared/primeng.module";
import {
  Church,
  FilterSearchChurch,
  GrupoBusca,
  Mass,
  TotaisPorGrupoBusca,
} from "../../../core/interfaces/church.interface";
import { HttpErrorResponse } from "@angular/common/http";
import { ActivatedRoute, Router, RouterModule } from "@angular/router";
import { STATES } from "../../../core/constants/states";
import { ChurchResultCardComponent } from "../../../shared/components/church-result-card/church-result-card.component";
import { MassCardData } from "../../../shared/models/mass-card.model";
import { getMissaAgoraUrgency, getCountdownLabel, getNextOccurrenceMinutes, formatMassTime } from "../../../shared/utils/mass-time.utils";
import { AnalyticsService } from "../../../core/services/analytics.service";
import { FavoritesService, IgrejaFavorita } from "../../../core/services/favorites.service";
import { RedesSociaisService, TipoRedeSocial } from "../../../core/services/redes-sociais.service";
import { getSocialIconFromTipos } from "../../../shared/utils/social-icon.utils";
import { distanciaMetrosAte } from "../../../shared/utils/distance.utils";
import { CIDADES_POPULARES } from "../../../core/constants/cidades-populares";
import { EnderecoCep, GeolocationService, MotivoErroGeo, normalizarCep } from "../../../core/services/geolocation.service";
import { HomeFavoritosComponent } from "./sections/home-favoritos/home-favoritos.component";
import { HomeColaboreComponent } from "./sections/home-colabore/home-colabore.component";
import { HomeCidadesComponent } from "./sections/home-cidades/home-cidades.component";
import { ChipDestaque } from "./sections/home-chips/home-chips.component";
import { HomeMissasMapaComponent } from "./sections/home-missas-mapa/home-missas-mapa.component";
import { linkParoquia } from "../../../shared/utils/church-link.utils";
import { LoggerService } from "../../../core/services/logger.service";
import { linkGoogleMaps } from "../../../shared/utils/navegacao.utils";
import { SeoPaginasService } from "../../../core/services/seo-paginas.service";
import { SeoService } from "../../../core/services/seo.service";
import { MetricasService } from "../../../core/services/metricas.service";
import { BuscaLocalService, IgrejaBusca } from "../../../core/services/busca-local.service";

type StatusGeo = 'idle' | 'loading' | 'found' | 'denied' | 'unavailable' | 'timeout' | 'error';

const STATUS_POR_MOTIVO: Record<MotivoErroGeo, StatusGeo> = {
  negada: 'denied',
  indisponivel: 'unavailable',
  'sem-suporte': 'unavailable',
  timeout: 'timeout',
  inseguro: 'error',
  inesperado: 'error',
};

const MENSAGEM_GEO: Partial<Record<StatusGeo, string>> = {
  denied: 'Não foi possível obter sua localização. Permita o acesso à localização nas configurações do navegador ou informe seu CEP.',
  unavailable: 'Não foi possível obter sua localização. Verifique se a localização do aparelho está ativada ou informe seu CEP.',
  timeout: 'Não foi possível obter sua localização a tempo. Tente novamente ou informe seu CEP.',
  error: 'Não foi possível obter sua localização. Tente novamente ou informe seu CEP.',
};

interface AddressData {
  [uf: string]: {
    [city: string]: string[];
  };
}

import { EVENTOS_ESPECIAIS, EventoEspecial, eventoAtivo } from '../../../shared/utils/missas-especiais';
@Component({
  selector: "app-home",
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    PrimeNgModule,
    RouterModule,
    ChurchResultCardComponent,
    HomeFavoritosComponent,
    HomeColaboreComponent,
    HomeCidadesComponent,
    HomeMissasMapaComponent,
    ConviteAnuncieComponent,
    AnuncioComponent,
  ],
  providers: [MessageService, DatePipe],
  templateUrl: "./home.component.html",
  styleUrls: ["./home.component.scss"],
})
export class HomeComponent {
  private _churchService = inject(ChurchesService);
  private _toast = inject(MessageService);
  private _datePipe = inject(DatePipe);
  private _fb = inject(FormBuilder);
  public _router = inject(Router);
  private _route = inject(ActivatedRoute);
  private _destroyRef = inject(DestroyRef);
  private _analytics = inject(AnalyticsService);
  private _favorites = inject(FavoritesService);
  private _redesSociais = inject(RedesSociaisService);
  private _geo = inject(GeolocationService);
  private _logger = inject(LoggerService);
  private _seo = inject(SeoService);
  private _seoPaginas = inject(SeoPaginasService);
  private _metricas = inject(MetricasService);
  private _buscaLocal = inject(BuscaLocalService);
  tiposRedeSocial: TipoRedeSocial[] = [];

  /**
   * Status do PEDIDO de localização por GPS. `found` só depois de as coordenadas
   * chegarem e serem aplicadas; cada falha tem seu estado, para a tela dizer a coisa certa.
   */
  geoStatus: StatusGeo = 'idle';

  /** De onde vêm as coordenadas em uso (`_userLat/_userLng`). `null` = nenhuma válida. */
  origemLocalizacao: 'gps' | 'cep' | null = null;

  /**
   * CEP consultado na ViaCEP, mesmo quando não foi possível obter coordenadas dele. Com
   * `origemLocalizacao === 'cep'` a distância vem de uma posição APROXIMADA (a do endereço
   * do CEP, não a do usuário); sem coordenadas a busca segue só por cidade/UF.
   */
  enderecoCep: EnderecoCep | null = null;

  /** Aviso (não bloqueante) sobre o CEP: falha de consulta ou distância indisponível. */
  avisoCep: string | null = null;

  /** A cidade do GPS não foi reconhecida (≠ falha de localização: as coordenadas existem). */
  cidadeNaoResolvida = false;

  /** Cidade detectada por geoloc */
  cidadeDetectada: { nome: string; uf: string; slug: string } | null = null;

  /**
   * Cidades da seção "Cidades populares" — sempre a lista curada.
   *
   * Havia uma substituição por geolocalização que não entregava o que prometia:
   * `_loadCidadesProximas()` derivava as cidades do endpoint de MISSAS NAS
   * PRÓXIMAS 2 HORAS, então (a) pedia `RaioKm=100`, que a API rejeita com 400
   * (`[Range(0.1, 50)]`), e (b) mesmo com um raio válido devolvia lista vazia
   * fora do horário de missa. Com ela sempre vazia, sobrava o fallback montado
   * no `_reverseGeocode`: as 7 primeiras cidades do estado em ordem ALFABÉTICA.
   * Quem concedia a localização em São José dos Campos lia, sob o título
   * "Cidades populares": Adolfo, Alumínio, Anhumas, Aparecida, Araçariguama…
   *
   * Ordenar por proximidade real exige coordenada por cidade, que não existe nem
   * no índice estático nem na API — é trabalho à parte. Até lá a lista curada é
   * melhor do que uma lista alfabética, e a personalização continua no card
   * "Sua cidade", que vem do `_reverseGeocode` e funciona.
   */
  readonly cidadesExibidas = CIDADES_POPULARES;

  /** Estado detectado (derivado da mesma geo da cidade) — card "Seu estado". */
  get estadoDetectado(): ChipDestaque | null {
    const uf = this.cidadeDetectada?.uf;
    if (this.geoStatus !== 'found' || !uf) return null;
    const est = STATES.find((e) => e.sigla.toLowerCase() === uf.toLowerCase());
    if (!est) return null;
    return { rotulo: 'Seu estado', nome: est.nome, link: ['/missas', est.sigla.toLowerCase()] };
  }

  get urgencyBadgeText(): string | null {
    if (this.isLoadingProximas || this.geoStatus !== 'found') return null;
    const cards = this.proximasMissasCards;
    if (cards.length === 0) return null;
    const mins = getNextOccurrenceMinutes(
      cards[0].mass.diaSemana!,
      cards[0].mass.horario,
      cards[0].mass
    );
    if (mins <= 90) return `🟢 Próxima missa em ${mins} min`;
    return '📍 Missas encontradas perto de você';
  }

  get missasDeHojeHorarios(): string[] {
    return [...new Set(
      this.proximasMissasCards
        .filter(c => ocorreNoDia(c.mass, 0))
        .map(c => formatMassTime(c.mass.horario))
    )].slice(0, 8);
  }

  /** ── Filtros rápidos (chips do hero) ── */
  quickFilter: 'perto' | 'hoje' | 'amanha' | 'fds' | 'manha' | 'tarde' | 'noite' | null = null;

  setQuickFilter(f: typeof this.quickFilter): void {
    if (f === 'perto') {
      // O chip só fica ativo se a localização de fato chegou: sem ela não há "perto".
      this._solicitarLocalizacao().then((ok) => { if (ok) this.quickFilter = 'perto'; });
      return;
    }
    if (!this.chipsHabilitados) return;
    this.quickFilter = this.quickFilter === f ? null : f;
  }

  /** Há conteúdo para os chips de dia/horário filtrarem? (missas próximas carregadas ou resultados de busca) */
  get chipsHabilitados(): boolean {
    return this.proximasMissasCards.length > 0 || this.churchInfo.length > 0;
  }

  readonly chipsTooltip = 'Busque uma cidade ou ative "Perto de mim" para filtrar por horário';

  private _aplicarQuickFilterCards(cards: MassCardData[]): MassCardData[] {
    const hora = (c: MassCardData) => parseInt((c.mass.horario || '0').split(':')[0], 10);

    switch (this.quickFilter) {
      case 'hoje':  return cards.filter(c => ocorreNoDia(c.mass, 0));
      case 'amanha': return cards.filter(c => ocorreNoDia(c.mass, 1));
      case 'fds':   return cards.filter(c => ocorreNoFimDeSemana(c.mass));
      case 'manha': return cards.filter(c => hora(c) < 12);
      case 'tarde': return cards.filter(c => hora(c) >= 12 && hora(c) < 18);
      case 'noite': return cards.filter(c => hora(c) >= 18);
      default:      return cards;
    }
  }

  // Memo: evita realocar o array a cada ciclo de CD (relevante p/ filhos OnPush — 3.L)
  //
  // A invalidação compara a IDENTIDADE de `proximasMissasCards`, não um resumo dele.
  // A chave anterior era `quickFilter|length|churchId[0]`, que descreve a FORMA da
  // lista e não o conteúdo: recarregar com o mesmo tamanho e a mesma primeira igreja
  // devolvia os cards antigos. Isso ficou visível quando a distância passou a existir
  // só com geolocalização — carga sem geo (São Paulo, sem distância) → o usuário
  // concede a localização → mesma lista de SP, agora com `distanceMeters` — e o chip
  // de distância nunca aparecia. `_loadProximasMissas()` sempre atribui um array novo
  // (é o resultado de um `.map()`), então a comparação por referência é exata.
  private _proximasFiltradasCache: MassCardData[] = [];
  private _proximasFiltradasFonte: MassCardData[] | null = null;
  private _proximasFiltradasQuickFilter: typeof this.quickFilter | undefined;
  get proximasFiltradas(): MassCardData[] {
    if (
      this.proximasMissasCards !== this._proximasFiltradasFonte ||
      this.quickFilter !== this._proximasFiltradasQuickFilter
    ) {
      this._proximasFiltradasFonte = this.proximasMissasCards;
      this._proximasFiltradasQuickFilter = this.quickFilter;
      this._proximasFiltradasCache = this._aplicarQuickFilterCards(this.proximasMissasCards);
    }
    return this._proximasFiltradasCache;
  }

  private _aplicarQuickFilterChurches(igrejas: Church[]): Church[] {
    if (!this.quickFilter) return igrejas;

    const hora = (horario: string) => parseInt((horario || '0').split(':')[0], 10);

    return igrejas.filter(church => {
      const missas = church.missas ?? [];
      if (!missas.length) return false;

      switch (this.quickFilter) {
        case 'hoje':  return missas.some(m => ocorreNoDia(m, 0));
        case 'amanha': return missas.some(m => ocorreNoDia(m, 1));
        case 'fds':   return missas.some(m => ocorreNoFimDeSemana(m));
        case 'manha': return missas.some(m => hora(m.horario) < 12);
        case 'tarde': return missas.some(m => {
          const h = hora(m.horario);
          return h >= 12 && h < 18;
        });
        case 'noite': return missas.some(m => hora(m.horario) >= 18);
        default:      return true;
      }
    });
  }

  get churchInfoFiltrado(): Church[] {
    return this._aplicarQuickFilterChurches(this.churchInfo);
  }

  /**
   * A→Z, Z→A e Mais próximas vêm ordenadas da API em todas as páginas (grupo, nome ou
   * distância estrita), então a página fica como chegou: reordenar aqui desfaria os
   * grupos. Só "Próxima missa" reordena, e só a página atual.
   */
  private _ordenarIgrejas(lista: Church[]): Church[] {
    const copia = [...lista];
    if (this.ordenacaoResultados !== 'proxima-missa') return copia;
    return copia.sort((a, b) => compararPorProximaMissa(
      { ...a, inicio: this.proximaMissaDe(a).inicio, grupo: a.grupoBusca },
      { ...b, inicio: this.proximaMissaDe(b).inicio, grupo: b.grupoBusca },
    ));
  }

  /** Grupos com título, na ordem da API (GrupoBuscaEnum). */
  private static readonly TITULOS_GRUPO: Record<GrupoBusca, string> = {
    1: 'Com próximas missas',
    2: 'Horários sem próxima data',
    3: 'Sem horários informados',
  };

  /**
   * Título antes do card `indice`, quando ele abre um grupo. Só nas ordens por nome, que
   * agrupam, e só se o resultado tem mais de um grupo. O primeiro card da página só ganha
   * título se o grupo começa nele: a página que começa no meio de um grupo não repete o título.
   */
  tituloGrupo(indice: number): string | null {
    const ordemPorNome = this.ordenacaoResultados === 'az' || this.ordenacaoResultados === 'za';
    const filtroDaPagina = this.quickFilter !== null && this.quickFilter !== 'perto';
    const totais = this.totaisPorGrupo;
    if (!this.resultsMode || !ordemPorNome || filtroDaPagina || !totais) return null;

    const porGrupo: Record<GrupoBusca, number> = { 1: totais.comProximaMissa, 2: totais.semProximaData, 3: totais.semHorarios };
    if (Object.values(porGrupo).filter(n => n > 0).length < 2) return null;

    const lista = this.churchInfoOrdenaFiltrado;
    const grupo = lista[indice]?.grupoBusca;
    if (!grupo) return null;

    if (indice > 0) {
      return lista[indice - 1].grupoBusca !== grupo ? HomeComponent.TITULOS_GRUPO[grupo] : null;
    }
    const inicioDoGrupo = ([1, 2, 3] as GrupoBusca[]).filter(g => g < grupo).reduce((s, g) => s + porGrupo[g], 0);
    return (this.pageIndex - 1) * this.pageSize === inicioDoGrupo ? HomeComponent.TITULOS_GRUPO[grupo] : null;
  }

  /** Próxima missa de uma igreja dos resultados: a mesma para o card e para a ordenação. */
  proximaMissaDe(church: Church): ProximaMissaCard {
    this._garantirProximas();
    return this._proximas.get(church)
      ?? calcularProximaMissaCard(church.missas ?? [], this._filtroAplicado, this.agoraResultados);
  }

  /**
   * Roda a cada ciclo de renderização, então só recalcula quando a lista mudou, quando
   * algum resultado venceu (início da missa ou meia-noite) ou quando o relógio voltou.
   */
  private _garantirProximas(): void {
    const agora = this.agoraResultados.getTime();
    if (
      this.churchInfo === this._proximasFonte &&
      agora < this._proximasValidoAte &&
      agora >= this._proximasCalculadoEm
    ) return;

    this._proximasFonte = this.churchInfo;
    this._proximas = new Map(this.churchInfo.map(c => [
      c,
      calcularProximaMissaCard(c.missas ?? [], this._filtroAplicado, this.agoraResultados),
    ]));
    this._proximasCalculadoEm = agora;
    this._proximasValidoAte = Math.min(...[...this._proximas.values()].map(p => p.validoAte.getTime()));
    this._proximasVersao++;
  }

  get churchInfoOrdenaFiltrado(): Church[] {
    this._garantirProximas();
    const chave = [
      this.churchInfo, this.ordenacaoResultados, this.quickFilter,
      this._userLat, this._userLng, this._proximasVersao,
    ];
    if (this._ordenadaChave.length && chave.every((v, i) => v === this._ordenadaChave[i])) {
      return this._ordenadaCache;
    }
    this._ordenadaChave = chave;
    this._ordenadaCache = this._ordenarIgrejas(this.churchInfoFiltrado);
    return this._ordenadaCache;
  }

  /**
   * Um relógio só para os cards. Compara a data absoluta, então a virada de dia, mês e
   * ano e o computador acordando dão o mesmo resultado. Fora da zona pelo mesmo motivo
   * do refresh das próximas missas: um intervalo na zona impede a app de estabilizar.
   */
  private _iniciarRelogioResultados(): void {
    if (!this._isBrowser || !this.resultsMode) return;

    const verificar = () => {
      if (document.visibilityState === 'hidden') return;
      const agora = new Date();
      if (Math.floor(agora.getTime() / 60_000) === Math.floor(this.agoraResultados.getTime() / 60_000)) return;
      this._ngZone.run(() => { this.agoraResultados = agora; });
    };

    const timer = this._ngZone.runOutsideAngular(() => {
      document.addEventListener('visibilitychange', verificar);
      window.addEventListener('pageshow', verificar);
      return setInterval(verificar, HomeComponent.RELOGIO_RESULTADOS_MS);
    });

    this._destroyRef.onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', verificar);
      window.removeEventListener('pageshow', verificar);
    });
  }

  get totalRecordsFiltrado(): number {
    return this.quickFilter ? this.churchInfoFiltrado.length : this.totalRecords;
  }

  /** Ids das favoritas (para o coração dos cards da seção de missas) */
  get favoritasIds(): number[] {
    return this.paroquiasFavoritas.map(f => f.id);
  }

  /** Cards de próximas missas */
  proximasMissasCards: MassCardData[] = [];
  // Nasce `true` de propósito: `_loadProximasMissas()` é browser-only, então com
  // `false` o servidor assava o estado VAZIO ("Nenhuma missa encontrada") no HTML
  // prerenderizado da home — a primeira coisa abaixo do hero desde que a seção subiu,
  // e uma frase negativa entregue ao Google. Com `true` o server assa o skeleton e o
  // cliente nasce no mesmo estado (sem mismatch); o vazio só aparece após a resposta.
  isLoadingProximas = true;
  // "agora", não "hoje": a janela da API é de 2 horas (`Horas = 2` em churches.service).
  tituloProximasMissas = 'Missas acontecendo agora';

  /**
   * De onde as distâncias são medidas. Sem coordenadas do usuário, a API cai no
   * fallback de São Paulo (ProximasMissasService: -23.5505/-46.6333, raio 30km) e
   * devolve distâncias a partir do centro de SP — número errado para quem está fora.
   * `null` no servidor: o rótulo é browser-only para não vazar "São Paulo" para o
   * HTML prerenderizado da home nem causar mismatch de hidratação.
   */
  get origemDistancia(): 'usuario' | 'referencia' | null {
    if (!this._isBrowser) return null;
    return this._userLat != null && this._userLng != null ? 'usuario' : 'referencia';
  }

  // Sprint 3B — Minhas Paróquias (múltiplas)
  paroquiasFavoritas: IgrejaFavorita[] = [];

  /** Flag loading do CTA */
  isLoadingGeoNav = false;

  /** Dia e horário da última busca concluída: edição não aplicada no formulário não vale. */
  private _filtroAplicado: FiltroMissa | null = null;

  /** Instante de referência dos cards de resultado. */
  agoraResultados = new Date();

  private _proximas = new Map<Church, ProximaMissaCard>();
  private _proximasFonte: Church[] | null = null;
  private _proximasValidoAte = Number.POSITIVE_INFINITY;
  private _proximasCalculadoEm = 0;
  private _proximasVersao = 0;
  private _ordenadaChave: unknown[] = [];
  private _ordenadaCache: Church[] = [];
  private static readonly RELOGIO_RESULTADOS_MS = 30_000;

  /** Ordenação dos resultados da busca */
  ordenacaoResultados: 'az' | 'za' | 'proximidade' | 'proxima-missa' = 'az';

  /**
   * Ordem que a API aplicou na busca atual. "Próxima missa" é só da página e não troca
   * isto: a página segue a última ordem da API e é reordenada em cima dela.
   */
  private _ordenacaoServidor: 'az' | 'za' | 'proximidade' = 'az';

  /** Total por grupo da busca atual, para decidir onde entram os títulos dos grupos. */
  totaisPorGrupo: TotaisPorGrupoBusca | null = null;

  /** Coords do usuário (preenchidas após geoloc) */
  private _userLat: number | null = null;
  private _userLng: number | null = null;

  public isLoading = false;
  public isLoadingAddress = false;
  public isLoadingCities = false;
  public isLoadingDistricts = false;
  public showNoChurchCard = false;
  /** Erro de rede/API na busca — mostra estado com "Tentar novamente" (≠ busca sem resultados) */
  public erroBusca = false;

  public totalRecords: any;

  public churchInfo: Church[] = [];
  public weakDays = WEEK_DAYS;

  public statesList: { label: string; value: string }[] = [];
  public citiesList: { label: string; value: string }[] = [];
  public districtsList: { label: string; value: string }[] = [];

  public selectedState: string = "";
  public selectedCity: string = "";
  public selectedDistrict: string = "";

  public fullAddressData: AddressData = {};

  totalItems: number = 0;
  pageSize: number = 10;
  pageIndex: number = 1;

  public form!: FormGroup;

  /** True quando renderizado na rota /buscar (só busca + resultados) */
  resultsMode = false;

  /** ── Busca em abas (redesign) ── */
  searchTab: 'cidade' | 'local' = 'cidade';
  /** Dia/Horário escondidos por padrão na aba cidade */
  mostrarMaisFiltros = false;
  /** Loading do botão da aba "perto de mim" (GPS ou CEP) */
  isLoadingCep = false;
  /** Raio (km) da busca por localização */
  raioCep = 5;

  /** Erro de preenchimento do formulário, mostrado inline sob os campos. */
  erroFormulario: string | null = null;

  /** Select de Estado — para devolver o foco quando o usuário busca sem escolher um. */
  @ViewChild('ufSelect') private _ufSelect?: Select;

  /** ── Busca por NOME de igreja (índice estático local) ────────────────────────
   *
   * Não existe endpoint que ache paróquia por nome no Brasil inteiro
   * (`buscar-por-filtro` exige `Uf`), então o autocomplete vem do índice que o
   * prebuild gera — o mesmo já usado em `/cidades`. Nenhuma API nova.
   *
   * Os dois caminhos convivem no MESMO campo: a lista é o atalho direto para a
   * paróquia (nacional, ou recortada pelo estado/cidade já escolhidos), e o valor
   * digitado também viaja como `Nome` na busca filtrada quando há estado. */

  /** Consulta abaixo disto não sugere nada — 1 ou 2 letras casariam meia base. */
  private static readonly MIN_CONSULTA = 3;

  sugestoesIgrejas: IgrejaBusca[] = [];
  /** Total de paróquias que casaram, antes do corte da lista. */
  totalSugestoes = 0;
  /** Índice do item com foco de teclado; -1 = foco no campo. */
  sugestaoAtiva = -1;

  /**
   * O painel abre porque o usuário está PROCURANDO, não porque o campo tem texto.
   *
   * A diferença aparece ao chegar em `/buscar?nome=catedral`: o valor é restaurado
   * da URL sem ninguém digitar, e o índice — que só é pedido no foco do campo —
   * nunca foi baixado. Sem esta flag o painel abria sozinho e ficava preso em
   * "Carregando a lista de igrejas…", esperando um download que ninguém pediu.
   */
  painelAberto = false;

  /** Já pedimos o índice nesta sessão? (o serviço é idempotente, isto evita ruído) */
  private _indicePedido = false;
  /** O índice chegou (com dados ou vazio) — é o que distingue "carregando" de "não achei". */
  indiceResolvido = false;
  /** O índice resolveu SEM dados: rede caiu, 404, ou HTML no lugar do JSON. */
  indiceIndisponivel = false;

  /**
   * Há uma consulta vinda da URL esperando o índice chegar para ser resolvida.
   * A decisão (navegar ou não) depende de saber quantas paróquias casaram, e isso
   * só se sabe depois do download.
   */
  private _resolverAposIndice = false;

  /**
   * True só no browser. No prerender/SSG (Fase 3) a home é assada no server, onde
   * navigator/document/timers não existem — qualquer acesso trava o render e aborta
   * o build inteiro. Guardamos o caminho de geolocalização/scroll com este flag.
   * Ver city.component.ts / countdown-chip.component.ts (mesmo padrão).
   */
  /** protected (não private): o template usa para não prerenderizar blocos client-only. */
  protected _isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  /** Evento especial em temporada (faixa abaixo do card de busca), ou null. */
  protected faixaEspecial: EventoEspecial | null = EVENTOS_ESPECIAIS.find(e => eventoAtivo(e, new Date())) ?? null;
  private _ngZone = inject(NgZone);

  setSearchTab(tab: 'cidade' | 'local'): void {
    if (this.searchTab === tab) return;
    this.searchTab = tab;
    this._router.navigate([], { queryParams: {}, replaceUrl: true });
    this.churchInfo = [];
    this.showNoChurchCard = false;
    this.erroFormulario = null;
    this.form?.get('Nome')?.setValue(null);
    this.limparSugestoes();
  }

  toggleMaisFiltros(): void {
    this.mostrarMaisFiltros = !this.mostrarMaisFiltros;
  }

  /** Botão "Usar minha localização" (aba localização) */
  usarMinhaLocalizacao(): void {
    this._analytics.searchStarted();
    this._solicitarLocalizacao().then((ok) => {
      if (ok) setTimeout(() => this._scrollToProximas(), 300);
    });
  }

  /** Alimenta o card "Sua cidade": falha de localização ou cidade do GPS não reconhecida. */
  get geoFalhou(): boolean {
    return this.mensagemErroGeo !== null || this.cidadeNaoResolvida;
  }

  /** Mensagem do último pedido de GPS que falhou (`null` se não falhou). */
  get mensagemErroGeo(): string | null {
    return MENSAGEM_GEO[this.geoStatus] ?? null;
  }

  /**
   * O que a tela mostra como "localização usada". `aproximada` só é verdadeiro para CEP COM
   * coordenadas: um CEP identifica uma região, não a posição exata de quem busca. Sem
   * coordenadas válidas não há distância nem ordenação por proximidade, e o texto diz isso.
   */
  get localizacaoUsada(): { tipo: 'gps' | 'cep' | 'cep-sem-coordenadas'; texto: string } | null {
    if (this.origemLocalizacao === 'gps' && this.temGeolocalizacao) {
      return { tipo: 'gps', texto: 'Localização atualizada. Usando a posição do seu aparelho.' };
    }
    const e = this.enderecoCep;
    if (!e) return null;
    const onde = [e.logradouro, e.bairro].filter(Boolean).join(', ');
    const local = `${onde ? onde + ' — ' : ''}${e.localidade}/${e.uf}`;
    const cep = `${e.cep.slice(0, 5)}-${e.cep.slice(5)}`;
    if (this.origemLocalizacao === 'cep' && this.temGeolocalizacao) {
      return { tipo: 'cep', texto: `Usando o CEP ${cep} (${local}). Localização aproximada: o CEP indica a região, não a sua posição exata.` };
    }
    return { tipo: 'cep-sem-coordenadas', texto: `Buscando em ${e.localidade}/${e.uf} pelo CEP ${cep}. Não foi possível calcular distâncias a partir dele.` };
  }

  /**
   * "Alterar" na faixa de localização: descarta a posição em uso (para não deixar
   * distâncias de um lugar que o usuário quer trocar) e leva ao campo de CEP.
   */
  alterarLocalizacao(): void {
    this._limparLocalizacao();
    this.searchTab = 'local';
    if (!this._isBrowser) return;
    setTimeout(() => {
      (document.getElementById('Cep') as HTMLInputElement | null)?.focus();
      this._scrollToProximas();
    }, 0);
  }

  private _limparLocalizacao(): void {
    // "Alterar" invalida qualquer resposta pendente (GPS ou CEP): nada que estava em voo
    // pode reaparecer depois de o usuário descartar a localização.
    this._geracaoLocalizacao++;
    const tinha = this.temGeolocalizacao;
    this._userLat = null;
    this._userLng = null;
    this.origemLocalizacao = null;
    this.enderecoCep = null;
    this.avisoCep = null;
    if (this.geoStatus === 'found' || this.geoStatus === 'loading') this.geoStatus = 'idle';
    // O chip "Perto de mim" só vale com localização: sem ela, não pode ficar ativo.
    if (this.quickFilter === 'perto') this.quickFilter = null;
    if (!tinha) return;
    if (this.ordenacaoResultados === 'proximidade') {
      this.ordenacaoResultados = 'az';
      if (this.resultsMode && this.churchInfo.length) this.searchFilter(true);
    }
    if (!this.resultsMode && this._isBrowser) this._loadProximasMissas();
  }

  /** Busca por CEP → valida na ViaCEP e abre /buscar (a localização é resolvida lá) */
  onCepSearch(): void {
    const cepRaw = normalizarCep(this.form.get('Cep')?.value);
    if (cepRaw.length !== 8) {
      this._toast.add({
        severity: 'warn',
        summary: 'CEP inválido',
        detail: 'Digite um CEP com 8 dígitos.',
      });
      return;
    }
    this.isLoadingCep = true;
    this._analytics.searchStarted();
    this._validarCepENavegar(cepRaw);
  }

  /** Reexecuta a busca com novo raio (chips 2/5/10 km) */
  setRaioCep(km: number): void {
    this.raioCep = km;
    if (this._userLat != null && this._userLng != null) {
      this._loadProximasMissas(this._userLat, this._userLng, km);
    }
  }

  private async _validarCepENavegar(cep: string): Promise<void> {
    // ViaCEP → valida o CEP e obtém cidade/UF; a busca acontece em /buscar (URL própria,
    // com histórico — o "Voltar" do browser e o link p/ home funcionam)
    const res = await this._geo.consultarCepDetalhado(cep);
    this.isLoadingCep = false;
    if (res.status !== 'ok') {
      this._avisarFalhaCep(res.status);
      return;
    }
    this._router.navigate(['/buscar'], {
      queryParams: { uf: res.endereco.uf, cidade: res.endereco.localidade, cep, pagina: 1 },
    });
  }

  /** Cada falha da consulta de CEP tem a sua mensagem — "não encontrado" só para CEP inexistente. */
  private _mensagemFalhaCep(status: 'invalido' | 'inexistente' | 'rede' | 'timeout'): { summary: string; detail: string } {
    switch (status) {
      case 'invalido':
        return { summary: 'CEP inválido', detail: 'Digite um CEP com 8 dígitos.' };
      case 'inexistente':
        return { summary: 'CEP não encontrado', detail: 'Confira o número ou busque por estado e cidade.' };
      case 'timeout':
        return { summary: 'A consulta demorou demais', detail: 'O serviço de CEP não respondeu a tempo. Tente novamente.' };
      default:
        return { summary: 'Sem conexão com o serviço de CEP', detail: 'Verifique sua conexão e tente novamente, ou busque por estado e cidade.' };
    }
  }

  private _avisarFalhaCep(status: 'invalido' | 'inexistente' | 'rede' | 'timeout'): void {
    this._toast.add({ severity: 'warn', ...this._mensagemFalhaCep(status) });
  }

  /** Tempo máximo (consulta do CEP + geocodificação) antes de buscar sem proximidade. */
  private static readonly ESPERA_CEP_MS = 6000;

  /**
   * Resolve a localização por CEP para a API ordenar por proximidade em todas as páginas:
   * valida o CEP na ViaCEP e tenta obter as coordenadas do endereço. Só marca
   * `origemLocalizacao = 'cep'` (e ordena por proximidade) se vierem coordenadas válidas;
   * senão a busca segue por cidade/UF, SEM distância, e `avisoCep` diz por quê. Respostas
   * que chegam depois de ESPERA_CEP_MS são ignoradas (a busca já saiu).
   */
  private _resolverLocalizacaoPorCep(cep: string): Promise<void> {
    // O CEP é a última ação explícita: qualquer GPS (ou CEP) anterior, mesmo em andamento,
    // torna-se obsoleto e suas respostas tardias serão descartadas.
    const geracao = ++this._geracaoLocalizacao;
    const atual = () => geracao === this._geracaoLocalizacao;
    // Um CEP novo substitui qualquer posição anterior: nada de distância do lugar antigo.
    this._userLat = null;
    this._userLng = null;
    this.origemLocalizacao = null;
    this.enderecoCep = null;
    this.avisoCep = null;
    if (this.ordenacaoResultados === 'proximidade') this.ordenacaoResultados = 'az';
    // ...e o que veio do GPS deixa de valer junto: "Sua cidade", selo "perto de você" e o
    // chip "Perto de mim" descreveriam um lugar que não é mais a origem da busca. Um
    // pedido de GPS ainda em 'loading' fica obsoleto (a geração mudou), então o estado
    // também volta a 'idle': a resposta dele será ignorada.
    this.geoStatus = 'idle';
    this.cidadeDetectada = null;
    this.cidadeNaoResolvida = false;
    if (this.quickFilter === 'perto') this.quickFilter = null;

    let expirou = false;
    const resolver = (async () => {
      const res = await this._geo.consultarCepDetalhado(cep);
      if (expirou || !atual()) return;
      if (res.status !== 'ok') {
        const { summary, detail } = this._mensagemFalhaCep(res.status);
        this.avisoCep = `${summary}. ${detail}`;
        return;
      }
      this.enderecoCep = res.endereco;
      const geo = await this._geo.geocodificarCepProvisorio(res.endereco);
      if (expirou || !atual()) return;
      if (geo.status !== 'ok') {
        this.avisoCep = geo.status === 'sem-coordenadas'
          ? 'Não encontramos as coordenadas deste CEP. Mostrando as igrejas da cidade, sem ordenar por distância.'
          : 'Não foi possível calcular a distância a partir do CEP agora. Mostrando as igrejas da cidade, sem ordenar por distância.';
        return;
      }
      this._userLat = geo.coords.lat;
      this._userLng = geo.coords.lng;
      this.origemLocalizacao = 'cep';
      this.ordenacaoResultados = 'proximidade';
    })().catch(() => {
      if (!expirou && atual()) this.avisoCep = 'Não foi possível consultar o CEP agora. Mostrando as igrejas da cidade.';
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limite = new Promise<void>(resolve => {
      timer = setTimeout(() => {
        expirou = true;
        if (atual()) {
          this.avisoCep ??= 'A consulta do CEP demorou demais. Mostrando as igrejas da cidade, sem ordenar por distância.';
        }
        resolve();
      }, HomeComponent.ESPERA_CEP_MS);
    });
    // O timer sai de cena assim que a consulta termina: não fica relógio pendente.
    return Promise.race([resolver, limite]).finally(() => clearTimeout(timer));
  }

  private _scrollToProximas(): void {
    if (!this._isBrowser) return;
    document.getElementById('proximas-section')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /** Contorno temporário no card de busca após "Alterar cidade" (feedback visual). */
  destacarBusca = false;
  /** Mensagem para leitores de tela (região role="status" no hero). */
  avisoBusca = '';
  private _destaqueTimer?: ReturnType<typeof setTimeout>;

  /**
   * "Alterar cidade" (seção Missas acontecendo agora): leva o usuário ao formulário
   * principal e foca o Estado. Não muda a lógica de localização nem a lista de missas.
   * A busca continua terminando em /buscar, como sempre.
   */
  alterarCidade(): void {
    if (!this._isBrowser) return;
    this.setSearchTab('cidade');
    const reduzir = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // Espera o painel da aba "cidade" existir (*ngIf) antes de focar o Estado.
    setTimeout(() => {
      document.querySelector('.search-card')
        ?.scrollIntoView({ behavior: reduzir ? 'auto' : 'smooth', block: 'start' });
      this._ufSelect?.focus();
      this.destacarBusca = true;
      this.avisoBusca = 'Escolha o estado e a cidade para ver outras missas.';
      clearTimeout(this._destaqueTimer);
      this._destaqueTimer = setTimeout(() => {
        this.destacarBusca = false;
        this.avisoBusca = '';
      }, 1800);
    }, 60);
  }

  ngOnInit(): void {
    this._setSeo();
    this._redesSociais.obterTipos().subscribe({
      next: (tipos) => (this.tiposRedeSocial = tipos),
      error: () => { /* silencioso — mantém a lista padrão se a API falhar */ },
    });
    this.resultsMode = !!this._route.snapshot.data['resultsMode'];
    // Só conta como visita à Home a rota /home — /buscar é a mesma tela em
    // modo de resultados e não deve inflar a métrica.
    if (!this.resultsMode) {
      this._metricas.registrarVisualizacaoHome();
    }
    this._iniciarRelogioResultados();

    this.form = this._fb.group({
      // Sem `Validators.required` em `Uf` de propósito: com ele o formulário nasce
      // inválido e o botão principal nasce desabilitado, sem dizer o que falta.
      // A exigência de estado é cobrada em `onBuscarClick()`, com mensagem e foco.
      Uf: [null],
      Localidade: [null],
      Bairro: [null],
      Nome: [null],
      DiaDaSemana: [null],
      Horario: [null],
      HorarioFim: [null],
      Cep: [null],
    });
    // Na página de resultados a aba "cidade" é a mais útil (filtros visíveis)
    // aba padrão sempre "cidade" (inclusive em resultsMode)
    this.searchTab = 'cidade';
    this.getAddress();
    this._loadFavorita();

    // Limpa resultados quando o usuário navega para home sem filtros (ex: clique no logo).
    // Usa a key 'uf' (minúscula) — a mesma gravada por searchFilter — senão o form
    // seria resetado a cada busca/paginação, deixando-o inválido e travando a paginação.
    this._route.queryParams.pipe(takeUntilDestroyed(this._destroyRef)).subscribe(params => {
      // `nome` na guarda porque `/buscar?nome=catedral` é uma busca legítima, sem
      // UF: é o alvo declarado pelo SearchAction do JSON-LD. Sem isto o valor era
      // restaurado da URL e apagado no mesmo tick pelo `form.reset()` abaixo.
      if (!params['uf'] && !params['nome']) {
        this.churchInfo = [];
        this.showNoChurchCard = false;
        this.erroFormulario = null;
        this.form.reset();
      }
    });
  }

  /**
   * Dados estruturados site-wide injetados a partir da home: Organization e
   * WebSite/SearchAction (habilita a sitelinks searchbox do Google).
   * title/description/canonical são aplicados centralmente pelo AppComponent via
   * route.data — não repetir aqui (a home também serve /buscar).
   */
  private _setSeo(): void {
    const base = "https://buscamissa.com.br";

    this._seo.setJsonLd("organization", {
      "@context": "https://schema.org",
      "@type": "Organization",
      name: "BuscaMissa",
      url: base,
      logo: `${base}/android-chrome-512x512.png`,
      sameAs: ["https://www.instagram.com/buscamissa/", "https://www.facebook.com/buscamissa"],
    });

    this._seo.setJsonLd("website", {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: "BuscaMissa",
      url: base,
      potentialAction: {
        "@type": "SearchAction",
        target: {
          "@type": "EntryPoint",
          // `nome`, não `busca`: o app nunca leu um param chamado `busca`, então
          // este alvo levava a uma página de busca vazia desde sempre.
          urlTemplate: `${base}/buscar?nome={search_term_string}`,
        },
        "query-input": "required name=search_term_string",
      },
    });

    // Breadcrumb só na página de resultados (/buscar). Na home limpa qualquer
    // breadcrumb deixado por uma navegação anterior (details/city usam o mesmo id).
    if (this._route.snapshot.data["resultsMode"]) {
      this._seo.setJsonLd("breadcrumb", {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Início", item: `${base}/` },
          { "@type": "ListItem", position: 2, name: "Buscar", item: `${base}/buscar` },
        ],
      });
    } else {
      this._seo.removeJsonLd("breadcrumb");
    }
  }

  setDefaultTimeIfNull() {
    const current = this.form.get("Horario")?.value;
    const d = current ? new Date(current) : new Date();
    const snapped = Math.round(d.getMinutes() / 15) * 15;
    d.setMinutes(snapped % 60, 0, 0);
    if (snapped === 60) d.setHours(d.getHours() + 1);
    this.form.get("Horario")?.setValue(d);
  }

  public getAddress(): void {
    this.isLoadingAddress = true;

    // finalize (não complete): se o addressRange falhar, a continuação PRECISA rodar
    // mesmo assim — senão a busca da URL (/buscar?uf=...) nunca dispara e o usuário
    // vê o vazio enganoso "Nenhuma igreja encontrada" em vez do estado de erro.
    this._churchService.addressRange().pipe(
      finalize(() => {
        this.isLoadingAddress = false;
        this._restoreFromQueryParams();
        // Geolocalização e próximas missas são UPGRADE do cliente: no prerender o
        // server assa o estado default estável (sem geo), o browser preenche ao
        // hidratar. Guardar evita crash no SSR e hydration swap.
        // A localização do aparelho NÃO é pedida aqui: só depois de um clique do usuário
        // (chip "Perto de mim", "Usar minha localização", CTA). Pedir no load gera aviso de
        // permissão sem contexto, que o iOS penaliza e o usuário tende a recusar.
        if (!this.resultsMode && this._isBrowser) {
          this._loadProximasMissas();
          this._agendarRefreshProximas();
        }
      })
    ).subscribe({
      next: ({ data }: { data: AddressData }) => {
        this.fullAddressData = data;
        this.statesList = Object.keys(data).map((sigla) => {
          const estado = STATES.find((s) => s.sigla === sigla);
          return {
            label: estado?.nome || sigla,
            value: sigla,
          };
        }).sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
      },
      error: () => {
        this._toast.add({
          severity: "error",
          summary: "Erro ao carregar dados",
          detail: "Não foi possível carregar as cidades e bairros.",
        });
      },
    });
  }

  /**
   * Geração da localização: sobe a cada AÇÃO explícita que muda a origem (pedir GPS,
   * resolver um CEP, "Alterar"). Toda continuação assíncrona guarda a geração em que
   * nasceu e só mexe no estado se ela ainda for a atual — assim uma resposta antiga
   * (GPS que demorou, CEP lento) nunca sobrescreve a última escolha do usuário.
   */
  private _geracaoLocalizacao = 0;

  /**
   * Ao destruir a Home (ex.: o CEP válido navega para /buscar) a geração sobe: o GPS ou o CEP
   * que ela havia pedido e que responde depois torna-se obsoleto e não dispara reverse
   * geocode, próximas missas nem escreve estado numa instância que já saiu de cena.
   */
  private readonly _invalidarLocalizacaoAoDestruir = this._destroyRef.onDestroy(() => {
    this._geracaoLocalizacao++;
  });

  /**
   * Pedido de GPS em andamento, com a geração em que nasceu. Cliques repetidos
   * compartilham a promessa SÓ enquanto a geração não mudou; se um CEP ou "Alterar"
   * veio depois, o pedido é obsoleto e um novo clique cria um pedido novo.
   */
  private _pedidoGps: { geracao: number; promessa: Promise<boolean> } | null = null;

  /** Registra só o erro técnico e o contexto: nunca coordenadas, CEP ou dado do usuário. */
  private _registrarFalha(erro: unknown, contexto: string): void {
    this._logger.logError(erro instanceof Error ? erro : 'erro não identificado', contexto);
  }

  /**
   * Pede a posição do aparelho (SEMPRE a partir de um clique). Resolve `true` só quando as
   * coordenadas chegaram, foram validadas e aplicadas; `false` em qualquer falha ou quando
   * a resposta ficou obsoleta (outra ação explícita veio depois). O motivo da falha fica em
   * `geoStatus`. Não repete o pedido se já há coordenadas de GPS em uso ou um pedido da
   * geração atual em andamento; depois de uma falha, chamar de novo é a "nova tentativa".
   */
  private _solicitarLocalizacao(): Promise<boolean> {
    if (!this._isBrowser) return Promise.resolve(false);
    if (this._pedidoGps && this._pedidoGps.geracao === this._geracaoLocalizacao) {
      return this._pedidoGps.promessa;
    }
    if (this.origemLocalizacao === 'gps' && this.temGeolocalizacao) {
      this.geoStatus = 'found';
      return Promise.resolve(true);
    }

    const geracao = ++this._geracaoLocalizacao;
    const atual = () => geracao === this._geracaoLocalizacao;
    this.geoStatus = 'loading';
    const promessa: Promise<boolean> = this._geo.obterPosicaoAtual().then(
      ({ lat, lng }) => {
        if (!atual()) return false; // obsoleta: o usuário já fez outra escolha
        this._userLat = lat;
        this._userLng = lng;
        this.origemLocalizacao = 'gps';
        this.enderecoCep = null;
        this.avisoCep = null;
        this.cidadeNaoResolvida = false;
        this.geoStatus = 'found';
        // "Sua cidade" e "Missas acontecendo agora" só existem na home; em /buscar a
        // posição serve à ordenação, e esses dois pedidos seriam trabalho jogado fora.
        // Se um desses efeitos secundários lançar erro síncrono, a posição JÁ foi obtida e
        // aplicada: o erro não pode virar rejeição (que deixaria o estado preso em
        // 'loading'), só degrada a parte secundária da tela.
        if (!this.resultsMode) {
          try {
            this._reverseGeocode(lat, lng);
          } catch (e) {
            this._registrarFalha(e, 'home:geo:reverseGeocode');
            this.cidadeNaoResolvida = true;
          }
          try {
            this._loadProximasMissas(lat, lng);
          } catch (e) {
            this._registrarFalha(e, 'home:geo:proximasMissas');
            this.isLoadingProximas = false;
          }
        }
        return true;
      },
      (err: unknown) => {
        if (!atual()) return false; // falha de um pedido obsoleto não toca o estado atual
        const motivo = (err as { motivo?: MotivoErroGeo } | null)?.motivo ?? 'inesperado';
        this.geoStatus = STATUS_POR_MOTIVO[motivo] ?? 'error';
        return false;
      },
    ).catch(() => {
      // Rede de segurança: qualquer falha não prevista sai de 'loading' em vez de ficar presa.
      if (atual() && this.geoStatus === 'loading') this.geoStatus = 'error';
      return false;
    }).finally(() => {
      // Só limpa o SEU registro: um pedido obsoleto que termina tarde não apaga o do pedido novo.
      if (this._pedidoGps?.promessa === promessa) this._pedidoGps = null;
    });
    this._pedidoGps = { geracao, promessa };
    return promessa;
  }

  /** Args da última carga — usados pelo refresh periódico para repetir a mesma busca. */
  private _ultimaBuscaProximas: { lat?: number | null; lng?: number | null; raioKm: number } | null = null;
  private _ultimaCargaProximasEm = 0;

  /** Número da carga mais recente de "próximas missas": respostas de cargas anteriores são descartadas. */
  private _cargaProximasSeq = 0;

  private _loadProximasMissas(lat?: number | null, lng?: number | null, raioKm = 10, silencioso = false): void {
    this._ultimaBuscaProximas = { lat, lng, raioKm };
    const seq = ++this._cargaProximasSeq;
    const atual = () => seq === this._cargaProximasSeq;
    // No refresh automático não mostramos skeleton: a lista já está na tela e
    // piscar o loading a cada ciclo seria pior que a espera invisível.
    if (!silencioso) this.isLoadingProximas = true;
    this._churchService.proximasMissas(lat, lng, raioKm).subscribe({
      next: (res: any) => {
        // Duas cargas em voo podem terminar fora de ordem (ex.: a do GPS descartado depois
        // de "Alterar"): só a mais recente escreve na tela e controla o loading.
        if (!atual()) return;
        this._ultimaCargaProximasEm = Date.now();
        const items: any[] = res?.data ?? res ?? [];
        this.proximasMissasCards = items.slice(0, 5).map((item: any) => ({
          churchId: item.igrejaId,
          churchName: item.nome,
          slug: item.slug,
          uf: item.uf?.toLowerCase(),
          cidadeSlug: item.cidadeSlug,
          bairro: item.bairro ?? '',
          localidade: item.localidade ?? '',
          logradouro: item.logradouro ?? undefined,
          numero: item.numero ?? undefined,
          imagemUrl: item.imagemUrl,
          mass: {
            id: item.missa?.id,
            diaSemana: item.missa?.diaSemana,
            horario: item.missa?.horario,
            observacao: item.missa?.observacao,
            fontePrincipal: item.missa?.fontePrincipal,
            ultimaValidacao: item.missa?.ultimaValidacao,
            scoreConfianca: item.missa?.scoreConfianca,
            statusConfianca: item.missa?.statusConfianca,
          } as Mass,
          // Só há distância quando a busca levou as coordenadas do usuário. Sem elas
          // a API mede do centro de São Paulo, e "a 20 m" seria mentira para quem
          // está em qualquer outro lugar — melhor chip nenhum (DistanceChipComponent
          // não renderiza nada com `meters` nulo).
          distanceMeters:
            lat != null && lng != null && item.distanciaKm != null
              ? item.distanciaKm * 1000
              : undefined,
          precisaoDistancia: item.precisaoDistancia ?? undefined,
          latitude: item.latitude,
          longitude: item.longitude,
        }));
        this.isLoadingProximas = false;
      },
      error: () => { if (atual()) this.isLoadingProximas = false; /* silencioso — seção simplesmente não aparece */ },
    });
  }

  /**
   * Mantém "próximas missas" coerente com a hora do relógio: a lista vem ordenada
   * por proximidade temporal, então uma aba aberta por muito tempo mostraria missas
   * que já aconteceram. Dois gatilhos, ambos SÓ no browser — um timer pendente no
   * servidor trava o prerender e derruba o build inteiro:
   *  - intervalo fixo, para quem deixa a página aberta;
   *  - volta do foco da aba, que cobre o caso real mais comum (usuário retorna
   *    depois de horas) sem esperar o próximo tick.
   */
  private static readonly REFRESH_PROXIMAS_MS = 5 * 60_000;

  private _agendarRefreshProximas(): void {
    if (!this._isBrowser) return;

    const recarregar = (silencioso = true) => {
      const args = this._ultimaBuscaProximas;
      if (!args || this.resultsMode) return;
      this._loadProximasMissas(args.lat, args.lng, args.raioKm, silencioso);
    };

    // runOutsideAngular é obrigatório, não otimização: um setInterval recorrente
    // dentro da zona mantém ApplicationRef.isStable() em false para sempre, e a
    // hidratação nunca conclui (NG0506) — foi exatamente isso que congelou os
    // blocos @defer desta página. O re-entry na zona acontece no subscribe do
    // HttpClient, então a UI atualiza normalmente.
    const timer = this._ngZone.runOutsideAngular(() =>
      setInterval(() => this._ngZone.run(() => recarregar()), HomeComponent.REFRESH_PROXIMAS_MS)
    );

    // Só revalida na volta do foco se a última carga já envelheceu — alt-tab
    // rápido não deve gerar request.
    const aoVoltarFoco = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - this._ultimaCargaProximasEm < HomeComponent.REFRESH_PROXIMAS_MS) return;
      this._ngZone.run(() => recarregar());
    };
    this._ngZone.runOutsideAngular(() =>
      document.addEventListener('visibilitychange', aoVoltarFoco)
    );

    this._destroyRef.onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', aoVoltarFoco);
    });
  }

  /** CTA "Encontrar missas perto de mim" */
  encontrarMissasPerto(): void {
    if (this.cidadeDetectada) {
      this._router.navigate(['/missas', this.cidadeDetectada.uf.toLowerCase(), this.cidadeDetectada.slug]);
      return;
    }
    if (!this._isBrowser || this.isLoadingGeoNav) return;
    this.isLoadingGeoNav = true;
    this._solicitarLocalizacao().then((ok) => {
      if (!ok) { this.isLoadingGeoNav = false; return; }
      // `_solicitarLocalizacao` já disparou o reverse geocode. Aguarda a cidade ser
      // detectada (máx 5s) e navega.
      const wait = setInterval(() => {
        if (this.cidadeDetectada) {
          clearInterval(wait);
          this.isLoadingGeoNav = false;
          this._router.navigate(['/missas', this.cidadeDetectada.uf.toLowerCase(), this.cidadeDetectada.slug]);
        }
      }, 200);
      setTimeout(() => { clearInterval(wait); this.isLoadingGeoNav = false; }, 5000);
    });
  }

  // Sprint 3B — Minhas Paróquias (localStorage)

  /** Verifica se uma igreja é favorita */
  ehFavorita(churchId: number): boolean {
    return this.paroquiasFavoritas.some(f => f.id === churchId);
  }

  onCtaClick(): void {
    this._analytics.searchStarted();
  }

  onCardClick(card: MassCardData): void {
    this._analytics.resultClicked(card.churchName, card.cidadeSlug, card.uf);
  }

  onResultCardClick(church: any): void {
    this._analytics.resultClicked(
      church?.nome,
      church?.endereco?.localidade ?? "",
      church?.endereco?.uf ?? ""
    );
  }

  onNavigateClick(card: MassCardData): void {
    const url = linkGoogleMaps({
      nome: card.churchName,
      logradouro: card.logradouro,
      numero: card.numero,
      localidade: card.localidade,
      uf: card.uf,
    });
    window.open(url, '_blank', 'noopener');
    this._analytics.getDirections(card.churchName);
  }

  onFavoriteClick(card: MassCardData): void {
    if (this.ehFavorita(card.churchId)) {
      this.removerFavorita(card.churchId);
    } else {
      this.adicionarFavorita(card);
    }
  }

  private adicionarFavorita(card: MassCardData): void {
    const novaFavorita = {
      id: card.churchId,
      nome: card.churchName,
      uf: card.uf,
      cidadeSlug: card.cidadeSlug,
      slug: card.slug,
      diaSemana: card.mass.diaSemana,
      horario: card.mass.horario,
      tipoRecorrencia: card.mass.tipoRecorrencia,
      diaDoMes: card.mass.diaDoMes,
      diasSemanaExcecao: card.mass.diasSemanaExcecao,
      semanasDoMes: card.mass.semanasDoMes,
    };
    this._favorites.adicionar(novaFavorita);
    this._metricas.registrarFavorito(card.churchId);
    this.paroquiasFavoritas = [...this.paroquiasFavoritas, novaFavorita];
    this._analytics.favoriteParishSaved(card.churchName);
  }

  removerFavorita(churchId: number, event?: Event): void {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    this._favorites.remover(churchId);
    this.paroquiasFavoritas = this.paroquiasFavoritas.filter(f => f.id !== churchId);
  }

  private _loadFavorita(): void {
    this.paroquiasFavoritas = this._favorites.listar().map((f) => ({
      ...f,
      proximaMissaLabel: f.diaSemana != null && f.horario ? getCountdownLabel(f.diaSemana, f.horario, f) : undefined,
    }));
  }

  /**
   * Cidades por UF com o `cidadeSlug` REAL do backend (`GET /v2/seo/estados`, a mesma
   * fonte de `/cidades`, `/estados` e do autocomplete de `missa-agora`).
   *
   * Só é buscada no caminho da geolocalização — nunca no load da home — e fica em cache
   * porque `_reverseGeocode()` roda de novo no CTA "Encontrar missas perto de mim".
   * Falha de rede vira mapa vazio: sem slug a gente não navega (ver `_reverseGeocode`).
   */
  private _cidadesPorUf?: Promise<Map<string, { nome: string; slug: string }[]>>;

  private _carregarCidadesPorUf(): Promise<Map<string, { nome: string; slug: string }[]>> {
    this._cidadesPorUf ??= firstValueFrom(this._seoPaginas.getEstados())
      .then((res: unknown) => {
        const lista: any[] = Array.isArray(res) ? res : ((res as any)?.data ?? []);
        const mapa = new Map<string, { nome: string; slug: string }[]>();
        lista.filter((e) => e?.uf).forEach((e) => {
          mapa.set(
            String(e.uf).toUpperCase(),
            (e.cidades ?? []).map((c: any) => ({ nome: c.cidade, slug: c.cidadeSlug })),
          );
        });
        return mapa;
      })
      .catch(() => new Map<string, { nome: string; slug: string }[]>());
    return this._cidadesPorUf;
  }

  /**
   * UF a partir da resposta do Nominatim.
   *
   * Prefere o código ISO 3166-2 (`BR-PR`), que é inequívoco. O fallback por nome faz
   * match EXATO antes de tentar substring: "Paraná" normalizado ("parana") CONTÉM
   * "Pará" ("para"), e como Pará vem antes na lista, a busca por substring devolvia PA
   * para quem estava no Paraná — a home simplesmente nunca detectava a cidade lá.
   */
  private _resolverUf(addr: any): string | null {
    const iso = String(addr?.['ISO3166-2-lvl4'] ?? '');
    const daIso = iso.startsWith('BR-') ? iso.slice(3).toUpperCase() : '';
    if (STATES.some(s => s.sigla === daIso)) return daIso;

    const nomeEstado = this._norm(addr?.state ?? '');
    if (!nomeEstado) return null;
    const exato = STATES.find(s => this._norm(s.nome) === nomeEstado);
    if (exato) return exato.sigla;
    const parcial = STATES.find(s =>
      nomeEstado.includes(this._norm(s.nome)) || this._norm(s.nome).includes(nomeEstado)
    );
    return parcial?.sigla ?? null;
  }

  /**
   * Resolve a cidade do usuário a partir das coordenadas.
   *
   * O slug vem do BACKEND, nunca de um `slugify()` no cliente. O slug real não é
   * derivável do nome: além do apóstrofo ("São João do Pau d'Alho" → `sao-joao-do-pau-d-alho`,
   * não `...-dalho`), há cidades cujo slug é de um distrito ou bairro ("Guaranésia" →
   * `santa-cruz-da-prata-distrito-de-guaranesia`). Como `/missas/*` está fora do
   * `navigationFallback` do `staticwebapp.config.json`, errar o slug é 404 de verdade,
   * não shell CSR — por isso, sem slug conhecido, preferimos não navegar.
   */
  private _reverseGeocode(lat: number, lng: number): void {
    // Resposta de um GPS que já não é a origem (CEP ou "Alterar" vieram depois) não pode
    // reaparecer em "Sua cidade" nem alimentar a navegação para a cidade antiga.
    const geracao = this._geracaoLocalizacao;
    const atual = () => geracao === this._geracaoLocalizacao;
    Promise.all([this._geo.reverseGeocode(lat, lng), this._carregarCidadesPorUf()])
      .then(([addr, cidadesPorUf]) => {
        if (!atual()) return;
        // Falha aqui NÃO é falha de localização: as coordenadas já existem. Só o card
        // "Sua cidade" fica sem cidade (cidadeNaoResolvida), e `geoStatus` segue 'found'.
        if (!addr) { this.cidadeNaoResolvida = true; return; }
        const nomeCidade = addr.city || addr.town || addr.village || addr.municipality || '';
        const uf = this._resolverUf(addr);
        if (!uf || !nomeCidade) { this.cidadeNaoResolvida = true; return; }
        // Só cidades que têm página gerada — o índice de `/v2/seo/estados` é o mesmo
        // conjunto que o prerender publica, então nenhum link daqui aponta para o vazio.
        const cidadesDoEstado = cidadesPorUf.get(uf) ?? [];
        const match = cidadesDoEstado.find(c => this._norm(c.nome) === this._norm(nomeCidade));

        if (!match) { this.cidadeNaoResolvida = true; return; }

        this.cidadeDetectada = { nome: match.nome, uf, slug: match.slug };
      })
      .catch(() => { if (atual()) this.cidadeNaoResolvida = true; });
  }

  private _norm(s: string): string {
    return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  }

  /**
   * Dia da semana do filtro (0 = domingo … 6 = sábado), ou null para "sem filtro".
   * Só aceita o dígito: a opção "Todos" gera `dia=` na URL e `Number('')` é 0, o que
   * a transformaria em domingo.
   */
  private _parseDiaFiltro(valor: unknown): number | null {
    const texto = String(valor ?? '');
    return /^[0-6]$/.test(texto) ? Number(texto) : null;
  }

  private _restoreFromQueryParams(): void {
    const p = this._route.snapshot.queryParams;

    // Sem UF não existe busca de API: `buscar-por-filtro` exige `Uf`. Mas com
    // `nome` ainda existe o índice local — e é exatamente essa a URL que o
    // SearchAction declara ao Google.
    if (!p['uf']) {
      if (p['nome']) this._restaurarBuscaPorNome(String(p['nome']));
      return;
    }

    // Restaura UF e popula cidades
    this.form.get('Uf')?.setValue(p['uf']);
    this.onStateChange({ value: p['uf'] });

    if (p['cidade']) {
      this.form.get('Localidade')?.setValue(p['cidade']);
      this.onCityChange({ value: p['cidade'] });
    }

    if (p['bairro']) this.form.get('Bairro')?.setValue(p['bairro']);
    if (p['nome']) this.form.get('Nome')?.setValue(p['nome']);
    const dia = this._parseDiaFiltro(p['dia']);
    // Em texto: as opções do campo (WEEK_DAYS) têm id "0".."6".
    if (dia !== null) this.form.get('DiaDaSemana')?.setValue(String(dia));
    if (p['horario']) {
      const [h, m] = p['horario'].split(':').map(Number);
      const t = new Date();
      t.setHours(h, m, 0, 0);
      this.form.get('Horario')?.setValue(t);
    }
    if (p['horarioFim']) {
      const [h2, m2] = p['horarioFim'].split(':').map(Number);
      const t2 = new Date();
      t2.setHours(h2, m2, 0, 0);
      this.form.get('HorarioFim')?.setValue(t2);
    }
    if (p['pagina']) this.pageIndex = Number(p['pagina']);

    // Busca veio do CEP: abre a aba de CEP com o valor preenchido (continuidade),
    // preserva o param na URL e espera a geocodificação para a API ordenar por
    // proximidade. Sem coordenadas a tempo, busca na ordem padrão.
    if (p['cep']) {
      this.searchTab = 'local';
      this.form.get('Cep')?.setValue(p['cep']);
      this.isLoading = true;
      this._resolverLocalizacaoPorCep(normalizarCep(p['cep'])).then(() => {
        this.isLoading = false;
        this.searchFilter(false);
      });
      return;
    }

    this.searchFilter(false);
  }

  /**
   * `/buscar?nome=...` sem UF — a URL que o `SearchAction` do JSON-LD declara.
   *
   * Reproduz o que acontece quando a pessoa digita no campo: índice sob demanda,
   * os mesmos estados de lista e a MESMA regra de ambiguidade. Nenhuma chamada de
   * API, porque sem `Uf` não há o que chamar.
   */
  private _restaurarBuscaPorNome(nome: string): void {
    this.form.get('Nome')?.setValue(nome);
    this.painelAberto = true;

    // O índice pode já estar em memória (voltar para cá dentro da mesma sessão).
    if (this.indiceResolvido) {
      this._recalcularSugestoes();
      this._resolverPorNome();
      return;
    }

    this._resolverAposIndice = true;
    this.garantirIndiceIgrejas();
  }

  public onStateChange(event: any): void {
    this.selectedState = event.value;
    // Escolher o estado é a correção do erro — a mensagem some junto.
    if (this.selectedState) this.erroFormulario = null;
    if (this.selectedState) {
      // Guarda: se o addressRange falhou, fullAddressData é undefined — não pode
      // derrubar o fluxo (a busca da URL ainda precisa rodar e mostrar o erro dela)
      const cities = Object.keys(this.fullAddressData?.[this.selectedState] ?? {});
      this.citiesList = cities.map((city) => ({
        label: city,
        value: city,
      })).sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
    } else {
      this.citiesList = [];
    }
    this.districtsList = [];
    this.selectedCity = "";
    this.form.get('Localidade')?.setValue(null);
    this.form.get('Bairro')?.setValue(null);
  }

  public onCityChange(event: any): void {
    this.selectedCity = event.value;
    if (this.selectedState && this.selectedCity) {
      const districts =
        this.fullAddressData?.[this.selectedState]?.[this.selectedCity] ?? [];
      this.districtsList = districts.map((district) => ({
        label: district,
        value: district,
      })).sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
    } else {
      this.districtsList = [];
    }
    this.form.get('Bairro')?.setValue(null);
  }

  /** Extrai valores de filtro do formulário para query params */
  private _buildFilterQueryParams(): {
    uf: string | null;
    cidade: string | null;
    bairro: string | null;
    nome: string | null;
    dia: string | null;
    horario: string | null;
    horarioFim: string | null;
    cep: string | null;
  } {
    const uf = this.form.get("Uf")?.value;
    const localidade = this.form.get("Localidade")?.value;
    const bairro = this.form.get("Bairro")?.value;
    const nome = String(this.form.get("Nome")?.value ?? '').trim();
    const diaDaSemana = this._parseDiaFiltro(this.form.get("DiaDaSemana")?.value);
    const horarioRaw = this.form.value.Horario;
    const horario = horarioRaw ? (typeof horarioRaw === 'string' ? horarioRaw : this._datePipe.transform(horarioRaw, 'HH:mm')) : null;
    const horarioFimRaw = this.form.value.HorarioFim;
    const horarioFim = horarioFimRaw ? (typeof horarioFimRaw === 'string' ? horarioFimRaw : this._datePipe.transform(horarioFimRaw, 'HH:mm')) : null;
    const cepRaw = String(this.form.get('Cep')?.value ?? '').replace(/\D/g, '');

    return {
      uf: uf ?? null,
      cidade: localidade ?? null,
      bairro: bairro ?? null,
      nome: nome || null,
      dia: diaDaSemana === null ? null : String(diaDaSemana),
      horario: horario ?? null,
      horarioFim: horarioFim ?? null,
      cep: cepRaw.length === 8 ? cepRaw : null,
    };
  }

  // ── Autocomplete de nome de igreja ──────────────────────────────────────────

  /** Escopo atual das sugestões: o que o usuário já escolheu no formulário. */
  private get _escopoBusca() {
    return {
      uf: this.form?.get('Uf')?.value ?? null,
      cidade: this.form?.get('Localidade')?.value ?? null,
    };
  }

  private get _consultaNome(): string {
    return String(this.form?.get('Nome')?.value ?? '').trim();
  }

  /**
   * Baixa o índice no FOCO do campo, não no load da página. Quem nunca usa a busca
   * por nome não paga o download — e quem usa já os tem quando termina
   * de digitar as três primeiras letras.
   */
  garantirIndiceIgrejas(): void {
    if (this._indicePedido || !this._isBrowser) return;
    this._indicePedido = true;

    this._buscaLocal
      .carregarIndice()
      .pipe(takeUntilDestroyed(this._destroyRef))
      .subscribe((temIndice) => {
        this.indiceResolvido = true;
        this.indiceIndisponivel = !temIndice;
        // O usuário pode ter digitado enquanto o índice vinha: recalcula.
        this._recalcularSugestoes();

        // Consulta que veio da URL: agora dá para decidir se navega.
        if (this._resolverAposIndice) {
          this._resolverAposIndice = false;
          this._resolverPorNome();
        }
      });
  }

  onNomeInput(): void {
    this.erroFormulario = null;
    this.sugestaoAtiva = -1;
    this.painelAberto = true;
    this.garantirIndiceIgrejas();
    this._recalcularSugestoes();
  }

  private _recalcularSugestoes(): void {
    const consulta = this._consultaNome;
    if (consulta.length < HomeComponent.MIN_CONSULTA) {
      this.sugestoesIgrejas = [];
      this.totalSugestoes = 0;
      return;
    }
    // `buscarIgrejas` e não `buscar`: só igrejas, com bairro e escopo. `buscar()`
    // é o caminho de `/cidades` e continua intocado.
    const r = this._buscaLocal.buscarIgrejas(consulta, this._escopoBusca);
    this.sugestoesIgrejas = r.igrejas;
    this.totalSugestoes = r.total;
  }

  /** Mostrar o painel? Só com consulta útil e algo a dizer. */
  get mostrarSugestoes(): boolean {
    return (
      this.painelAberto &&
      this._consultaNome.length >= HomeComponent.MIN_CONSULTA &&
      (this.sugestoesIgrejas.length > 0 || !this.indiceResolvido || this.indiceIndisponivel || this.buscaSemResultado)
    );
  }

  /** Índice já respondeu, tem dados, e mesmo assim nada casou. */
  get buscaSemResultado(): boolean {
    return (
      this.indiceResolvido &&
      !this.indiceIndisponivel &&
      this._consultaNome.length >= HomeComponent.MIN_CONSULTA &&
      this.sugestoesIgrejas.length === 0
    );
  }

  /** Carregando: o índice ainda não chegou e já há o que buscar com ele. */
  get carregandoSugestoes(): boolean {
    return !this.indiceResolvido && this._consultaNome.length >= HomeComponent.MIN_CONSULTA;
  }

  /** A lista está cortada — quantas ficaram de fora importa para não enganar. */
  get sugestoesCortadas(): boolean {
    return this.totalSugestoes > this.sugestoesIgrejas.length;
  }

  /**
   * Enter no campo de nome. Com um item percorrido pelo teclado, abre esse item;
   * sem item ativo, faz exatamente o que o botão faz — inclusive a recusa de
   * escolher sozinho quando o nome é ambíguo.
   */
  onEnterNome(): void {
    if (this.sugestaoAtiva >= 0 && this.sugestoesIgrejas[this.sugestaoAtiva]) {
      this.abrirSugestao(this.sugestoesIgrejas[this.sugestaoAtiva]);
      return;
    }
    this.onBuscarClick();
  }

  linkIgrejaSugerida(i: IgrejaBusca): string[] {
    // Slugs sempre os do backend, nunca gerados aqui. Mesma montagem de /cidades.
    return ['/paroquia', i.uf, i.cidadeSlug, i.slug];
  }

  abrirSugestao(i: IgrejaBusca): void {
    this.limparSugestoes();
    this._router.navigate(this.linkIgrejaSugerida(i));
  }

  limparSugestoes(): void {
    this.sugestoesIgrejas = [];
    this.totalSugestoes = 0;
    this.sugestaoAtiva = -1;
    this.painelAberto = false;
  }

  /** Seta para baixo/cima percorre a lista; -1 devolve o foco ao campo. */
  moverSugestao(delta: number): void {
    if (!this.sugestoesIgrejas.length) return;
    const ultimo = this.sugestoesIgrejas.length - 1;
    const proximo = this.sugestaoAtiva + delta;
    this.sugestaoAtiva = proximo < 0 ? -1 : Math.min(proximo, ultimo);
  }

  // ── Ação principal ──────────────────────────────────────────────────────────

  /**
   * Clique no botão "Buscar" (e Enter no formulário) — os dois fazem o mesmo.
   *
   * O botão NÃO nasce mais desabilitado. Antes era `[disabled]="form.invalid"` com
   * `Uf` obrigatório, mas pintado como primário cheio (laranja 100%, opacidade 1,
   * cursor pointer): clicar não fazia nada e não dizia por quê. O requisito é
   * cobrado AQUI, com mensagem e foco — errar e ser corrigido ensina, botão inerte
   * não.
   *
   * Com estado: busca filtrada normal, agora levando `Nome` junto.
   * Sem estado, só com nome: o índice local resolve — mas SÓ navega sozinho quando
   * o destino é inequívoco (ver `_resolverPorNome`).
   */
  public onBuscarClick(): void {
    if (this.isLoading) return;

    if (this.form.get('Uf')?.value) {
      this.erroFormulario = null;
      this.limparSugestoes();
      if (this.resultsMode) {
        this.searchFilter();
      } else {
        this.submitBusca();
      }
      return;
    }

    if (this._consultaNome.length >= HomeComponent.MIN_CONSULTA) {
      this._resolverPorNome();
      return;
    }

    this._exigirEstado();
  }

  /**
   * Caminho "só o nome, sem estado".
   *
   * A regra que importa: **não escolher pelo usuário quando há mais de um destino.**
   * "São Francisco" casa dezenas de paróquias em cidades diferentes; abrir a
   * primeira o levaria em silêncio para a igreja errada, sem que ele percebesse que
   * houve uma escolha. Navegar direto só quando o destino é único — ou quando um
   * único nome bate EXATAMENTE com o que ele digitou.
   */
  private _resolverPorNome(): void {
    // Pode ser a primeira interação com o campo (valor veio da URL): garante o
    // índice e recalcula antes de decidir qualquer coisa.
    this.painelAberto = true;
    this.garantirIndiceIgrejas();
    this._recalcularSugestoes();

    if (this.carregandoSugestoes) {
      this.erroFormulario = 'Carregando a lista de igrejas. Tente de novo em um instante.';
      return;
    }

    if (this.indiceIndisponivel) {
      this.erroFormulario = 'A busca por nome está indisponível agora. Escolha um estado para buscar.';
      return;
    }

    if (this.totalSugestoes === 0) {
      this.erroFormulario = 'Não encontramos essa igreja. Escolha um estado para buscar pelos horários.';
      return;
    }

    this.erroFormulario = null;
    this._analytics.searchStarted();

    if (this.totalSugestoes === 1) {
      this.abrirSugestao(this.sugestoesIgrejas[0]);
      return;
    }

    const exatas = this._buscaLocal.correspondenciasExatas(this._consultaNome, this._escopoBusca);
    if (exatas.length === 1) {
      this.abrirSugestao(exatas[0]);
      return;
    }

    // Ambíguo: a lista já está na tela; leva o foco para ela e deixa a escolha
    // com quem sabe qual é a igreja certa.
    //
    // E DIZ isso. Destacar um item em silêncio depois de um clique é o mesmo
    // defeito do botão desabilitado que esta etapa remove: a pessoa age e nada
    // explica o que aconteceu.
    this.sugestaoAtiva = 0;
    this.erroFormulario =
      `Encontramos ${this.totalSugestoes} igrejas com esse nome. ` +
      `Escolha uma na lista ou informe o estado.`;
  }

  /** Mensagem + foco quando falta o estado, que é o único filtro que a API exige. */
  private _exigirEstado(): void {
    this.erroFormulario = 'Escolha um estado ou digite o nome da igreja.';
    this.form.get('Uf')?.markAsTouched();
    this._ufSelect?.focus();
  }

  /** Navega para a página de resultados com os filtros como query params */
  public submitBusca(): void {
    const params = this._buildFilterQueryParams();
    this._router.navigate(['/buscar'], {
      queryParams: { ...params, pagina: 1 },
    });
  }

  public searchFilter(resetPage = true): void {
    // `Uf` é `[Required]` no backend — sem ele a chamada volta 400. A validação de
    // formulário saiu do `Validators` para o clique, então o guard checa o campo.
    if (this.isLoading || !this.form.get('Uf')?.value) return;

    if (resetPage) this.pageIndex = 1;

    this.isLoading = true;
    this.erroBusca = false;
    this.churchInfo = [];

    const params = this._buildFilterQueryParams();

    this._router.navigate([], {
      queryParams: { ...params, pagina: this.pageIndex },
      replaceUrl: true,
    });

    if (this.ordenacaoResultados !== 'proxima-missa') {
      this._ordenacaoServidor = this.ordenacaoResultados === 'proximidade'
        ? (this.temGeolocalizacao ? 'proximidade' : 'az')
        : this.ordenacaoResultados;
    }
    const porProximidade = this._ordenacaoServidor === 'proximidade' && this.temGeolocalizacao;

    const filters: FilterSearchChurch = {
      Uf: params.uf!,
      Localidade: params.cidade || undefined,
      Bairro: params.bairro || undefined,
      Nome: params.nome || undefined,
      DiaDaSemana: this._parseDiaFiltro(params.dia) ?? undefined,
      Horario: params.horario || undefined,
      HorarioFim: params.horarioFim || undefined,
      // Padrão da API (0, nome A→Z) não vai na query.
      Ordenacao: porProximidade ? 2 : this._ordenacaoServidor === 'za' ? 1 : undefined,
      // 4 casas (~11 m): basta para ordenar e não manda a posição exata.
      Lat: porProximidade ? Number(this._userLat!.toFixed(4)) : undefined,
      Lng: porProximidade ? Number(this._userLng!.toFixed(4)) : undefined,
      "Paginacao.PageIndex": this.pageIndex,
      "Paginacao.PageSize": this.pageSize,
    };

    this._churchService.searchByFilters(filters).subscribe({
      next: (data: any) => {
        this._filtroAplicado = {
          dia: filters.DiaDaSemana ?? null,
          horarioDe: filters.Horario ?? null,
          horarioAte: filters.HorarioFim ?? null,
        };
        this.agoraResultados = new Date();
        this.churchInfo = data.data.items;
        this.totalRecords = data.data.totalItems;
        this.totaisPorGrupo = data.data.totaisPorGrupo ?? null;
        this.isLoading = false;

        if (!this.churchInfo.length) {
          this._toast.add({
            severity: "warn",
            summary: "Nenhuma igreja encontrada",
            detail: "Não encontramos igrejas para os filtros aplicados.",
          });
          this.showNoChurchCard = true;
        } else {
          this.showNoChurchCard = false;
        }
      },
      error: (err: HttpErrorResponse) => {
        this.isLoading = false;
        // Acesso seguro: em erro de rede err.error é ProgressEvent/null (sem .status)
        if (err?.error?.status === 404 || err?.status === 404) {
          this._toast.add({
            severity: "warn",
            summary: "Nenhuma igreja encontrada",
            detail: "Não encontramos igrejas para os filtros aplicados.",
          });
          this.showNoChurchCard = true;
        } else {
          // Estado de erro persistente na página (com retry) — toast some
          this.erroBusca = true;
          this.showNoChurchCard = false;
        }
      },
      complete: () => {
        this.isLoading = false; // Marca o final do carregamento
      },
    });
  }

  /**
   * Em /buscar, A→Z, Z→A e Mais próximas são ordens da API, entre páginas: trocar refaz a
   * busca a partir da página 1. "Próxima missa" só reordena a página. Mais próximas sem
   * localização pede a localização ao navegador e só marca o chip quando ela chega;
   * negada, a ordem atual fica e um aviso explica o que fazer.
   */
  setOrdenacaoResultados(o: 'az' | 'za' | 'proximidade' | 'proxima-missa'): void {
    if (o === 'proximidade' && !this.temGeolocalizacao) {
      this._pedirLocalizacaoParaOrdenar();
      return;
    }
    this.ordenacaoResultados = o;
    if (!this.resultsMode || o === 'proxima-missa' || !this.churchInfo.length) return;
    if (o !== this._ordenacaoServidor) this.searchFilter(true);
  }

  private _pedirLocalizacaoParaOrdenar(): void {
    this._solicitarLocalizacao().then((ok) => {
      if (ok) {
        this.setOrdenacaoResultados('proximidade');
        return;
      }
      // Sem mensagem de erro = o pedido ficou obsoleto (o usuário escolheu outra origem
      // depois): não há falha a avisar.
      if (!this.mensagemErroGeo) return;
      this._toast.add({
        severity: 'info',
        summary: 'Localização indisponível',
        detail: this.mensagemErroGeo,
      });
    });
  }

  get churchInfoOrdenada(): any[] {
    const lista = [...this.churchInfo];
    switch (this.ordenacaoResultados) {
      case 'az':
        return lista.sort((a, b) => (a.nome ?? '').localeCompare(b.nome ?? '', 'pt-BR'));
      case 'za':
        return lista.sort((a, b) => (b.nome ?? '').localeCompare(a.nome ?? '', 'pt-BR'));
      case 'proxima-missa':
        return lista.sort((a, b) => this._minProximaMissaHome(a) - this._minProximaMissaHome(b));
      case 'proximidade':
        if (this._userLat === null || this._userLng === null) return lista;
        return lista.sort((a, b) => {
          const dA = this._distHome(a) ?? Infinity;
          const dB = this._distHome(b) ?? Infinity;
          return dA - dB;
        });
      default:
        return lista;
    }
  }

  private _minProximaMissaHome(church: any): number {
    const missas: any[] = church.missas ?? [];
    if (!missas.length) return Infinity;
    return Math.min(...missas.map((m: any) => getMissaAgoraUrgency != null
      ? getNextOccurrenceMinutes(m.diaSemana, m.horario, m)
      : Infinity));
  }


  private _distHome(church: any): number | null {
    return distanciaMetrosAte(
      this._userLat,
      this._userLng,
      church.endereco?.latitude,
      church.endereco?.longitude
    );
  }

  get temGeolocalizacao(): boolean {
    return this._userLat !== null && this._userLng !== null;
  }

  /** Geolocalização exposta para o card de resultado (distância). */
  get geoLat(): number | null { return this._userLat; }
  get geoLng(): number | null { return this._userLng; }

  onPageChange(event: any) {
    this.pageIndex = Math.floor(event.first / event.rows) + 1;
    this.pageSize = event.rows;
    this.searchFilter(false);
  }

  clearFilter() {
    this.form.reset();
    this.churchInfo = [];
    this.showNoChurchCard = false;
    this.ordenacaoResultados = 'az';
    this._ordenacaoServidor = 'az';
    this.totaisPorGrupo = null;
    this._router.navigate([], { queryParams: {}, replaceUrl: true });
  }

  editChurch(church: Church) {
    // Receba o objeto da igreja
    // Redireciona para a página de edição com o CPF da igreja
    this._router.navigate(["/editar", church.id]);
  }

  // Converte dia da semana de número para nome
  getDayName(dia: number): string {
    const daysOfWeek = [
      "Domingo",
      "Segunda-feira",
      "Terça-feira",
      "Quarta-feira",
      "Quinta-feira",
      "Sexta-feira",
      "Sábado",
    ];
    return daysOfWeek[dia] || "Desconhecido";
  }

  getFormattedMasses(
    missas: Mass[]
  ): { horario: string; observacao: string }[] {
    const daysOfWeek = [
      "Domingo",
      "Segunda-feira",
      "Terça-feira",
      "Quarta-feira",
      "Quinta-feira",
      "Sexta-feira",
      "Sábado",
    ];
  
    const groupedMasses: { [key: number]: Mass[] } = {};
    missas.forEach((missa) => {
      if (missa.diaSemana !== undefined) {
        if (!groupedMasses[missa.diaSemana]) {
          groupedMasses[missa.diaSemana] = [];
        }
        groupedMasses[missa.diaSemana].push(missa);
      }
    });
  
    const formattedMasses: { horario: string; observacao: string }[] = [];
    for (const dayIndex in groupedMasses) {
      if (groupedMasses.hasOwnProperty(dayIndex)) {
        const day = daysOfWeek[parseInt(dayIndex, 10)];
        const massesOnDay = groupedMasses[dayIndex];
  
        const times = massesOnDay
          .map((missa) => this.formatTime(missa.horario))
          .sort((a, b) => {
            // Ordena por hora real
            const [h1, m1] = a.split(":").map(Number);
            const [h2, m2] = b.split(":").map(Number);
            return h1 - h2 || m1 - m2;
          });
  
        const horarioFormatado = `${day}: ${times.join(", ")}`;
  
        const observacao = massesOnDay[0]?.observacao || "Sem observação";
  
        formattedMasses.push({
          horario: horarioFormatado,
          observacao: observacao,
        });
      }
    }
  
    return formattedMasses;
  }
  

  formatTime(timeString: string): string {
    const [hours, minutes] = timeString.split(":");
    return `${parseInt(hours, 10)}:${minutes}`;
  }

  getSocialIcon(url: string): string {
    return getSocialIconFromTipos(url, this.tiposRedeSocial);
  }

  // Usa a URL canônica nova se houver slug+cidade; senão cai no legado /igrejas
  linkParoquia(church: any): string[] {
    return linkParoquia(church);
  }

  /** URL completa para compartilhamento (SEO3 revisado) */
  shareUrlChurch(church: any): string {
    const base = 'https://buscamissa.com.br';
    const uf = church?.endereco?.uf;
    const cidadeSlug = church?.endereco?.cidadeSlug;
    if (uf && cidadeSlug && church?.slug) {
      return `${base}/paroquia/${uf.toLowerCase()}/${cidadeSlug}/${church.slug}`;
    }
    return `${base}/igrejas/${church?.nomeUnico}`;
  }

  // 0=Desconhecida, 1=Baixa, 2=Media, 3=Alta
  getConfiancaLabel(status: number): string {
    const labels: Record<number, string> = {
      3: '✓ Confirmado',
      2: '~ Não confirmado',
      1: '⚠ Desatualizado',
      0: 'Sem validação',
    };
    return labels[status] ?? 'Sem validação';
  }

  getConfiancaTooltip(status: number): string {
    const tips: Record<number, string> = {
      3: 'Horário validado nos últimos 30 dias ou confirmado pela paróquia',
      2: 'Horário validado entre 30 e 90 dias atrás',
      1: 'Horário não validado há mais de 90 dias — pode estar desatualizado',
      0: 'Horário nunca validado — confirme antes de ir',
    };
    return tips[status] ?? 'Horário nunca validado — confirme antes de ir';
  }
}
