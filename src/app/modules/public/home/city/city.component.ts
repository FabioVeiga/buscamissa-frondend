import { EVENTOS_ESPECIAIS, EventoEspecial, eventoAtivo } from '../../../../shared/utils/missas-especiais';
import { datasSubstituidas, ehSemanal, ocorreNoDia, ocorreNoFimDeSemana } from '../../../../shared/utils/recorrencia-missa';
import { Component, DestroyRef, inject, OnDestroy, OnInit, PLATFORM_ID } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { CommonModule, isPlatformBrowser } from "@angular/common";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { finalize } from "rxjs/operators";
import { SkeletonModule } from "primeng/skeleton";
import { ChurchesService } from "../../../../core/services/churches.service";
import { distanciaMetrosAte } from "../../../../shared/utils/distance.utils";
import { linkGoogleMaps } from "../../../../shared/utils/navegacao.utils";
import { CIDADES_POPULARES } from "../../../../core/constants/cidades-populares";
import { SeoService } from "../../../../core/services/seo.service";
import { getNextOccurrenceMinutes } from "../../../../shared/utils/mass-time.utils";
import { AnalyticsService } from "../../../../core/services/analytics.service";
import { FavoritesService } from "../../../../core/services/favorites.service";
import { ClarityService } from "../../../../core/services/clarity.service";
import { MetricasService, PaginaMetrica } from "../../../../core/services/metricas.service";
import { CityMapComponent, MapChurch } from "../../../../shared/components/city-map/city-map.component";
import { DIAS, PERIODOS } from "./city.constants";
import { CityFiltrosComponent, Ordenacao, QuickFilter } from "./sections/city-filtros/city-filtros.component";
import { CityCardComponent } from "./sections/city-card/city-card.component";
import { ChurchPlaceholderSpriteComponent } from "../../../../shared/components/church-placeholder/church-placeholder-sprite.component";
import { AnuncioComponent } from "../../../../shared/components/anuncio/anuncio.component";
import { ConviteAnuncieComponent } from "../../../../shared/components/convite-anuncie/convite-anuncie.component";
import { CityFaqComponent } from "./sections/city-faq/city-faq.component";
import { CityOutrasComponent } from "./sections/city-outras/city-outras.component";
import { linkParoquia } from "../../../../shared/utils/church-link.utils";
import { resumirHorarios } from "./resumo-horarios";

/**
 * Só São Paulo: a página com todos os cartões passa do que o Googlebot lê (2 MB por URL).
 * As primeiras CARTOES_SAO_PAULO da lista filtrada/ordenada viram cartão; o restante,
 * lista compacta com nome, bairro, link e horários resumidos. Para reverter, basta reverter este commit.
 */
const CARTOES_SAO_PAULO = 100;

interface IgrejaCompacta {
  id: number;
  nome: string;
  link: string[];
  local: string;
  horarios: string;
}

/**
 * Página de cidade — orquestra carregamento, filtros/URL, SEO/Schema.org e tracking.
 * As seções visuais foram extraídas para ./sections (auditoria 2.x).
 */
@Component({
  selector: "app-city",
  standalone: true,
  imports: [
    CommonModule,
    ChurchPlaceholderSpriteComponent,
    RouterLink,
    SkeletonModule,
    CityMapComponent,
    CityFiltrosComponent,
    CityCardComponent,
    CityFaqComponent,
    CityOutrasComponent,
    ConviteAnuncieComponent,
    AnuncioComponent,
  ],
  templateUrl: "./city.component.html",
  styleUrl: "./city.component.scss",
})
export class CityComponent implements OnInit, OnDestroy {
  private _route = inject(ActivatedRoute);
  private _destroyRef = inject(DestroyRef);
  private _router = inject(Router);
  private _church = inject(ChurchesService);
  private _seo = inject(SeoService);
  private _analytics = inject(AnalyticsService);
  private _favorites = inject(FavoritesService);
  private _clarity = inject(ClarityService);
  private _metricas = inject(MetricasService);

  /** Falso durante o prerender (Node). Guarda browser-APIs (geoloc, localStorage). */
  /** protected (não private): o template usa para não prerenderizar o mapa. */
  protected readonly _isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  isLoading = false;
  uf = "";
  cidade = "";
  /** Nome oficial vindo da API. Vazio até a primeira resposta — nunca derivado do slug. */
  cidadeNome = "";

  /** A visualização desta cidade já foi registrada? Ver `carregar()`. */
  private visualizacaoRegistrada = false;
  igrejas: any[] = [];
  igrejasFiltradas: any[] = [];
  /** `igrejasFiltradas` dividida para a tela: cartões completos e, só em São Paulo, o resto. */
  cartoes: any[] = [];
  compactas: IgrejaCompacta[] = [];
  trackByIgrejaId = (_: number, igreja: any): number => igreja.id;
  naoEncontrado = false;
  /** Erro de rede/API ao carregar — mostra estado com "Tentar novamente" (≠ cidade sem paróquias) */
  erroCarregar = false;
  faqs: { pergunta: string; resposta: string }[] = [];

  favoritasIds: number[] = [];

  // Filtros
  diaAtivo: number | null = null;
  periodoAtivo: string | null = null;
  quickFilter: QuickFilter | null = null;

  // UI
  mapVisible = false;

  // Ordenação
  ordenacaoAtiva: Ordenacao = 'proxima-missa';

  // Geolocalização
  userLat: number | null = null;
  userLng: number | null = null;

  get temGeolocalizacao(): boolean { return this.userLat !== null && this.userLng !== null; }

  get mapIgrejas(): MapChurch[] {
    return this.igrejasFiltradas.map((ig) => ({
      id: ig.id,
      nome: ig.nome,
      lat: ig.endereco?.latitude ?? null,
      lng: ig.endereco?.longitude ?? null,
    }));
  }
  /** Evento especial em temporada (faixa abaixo do título), ou null. Decidida pelo
   *  relógio no servidor e no navegador, como na Home: o prerender já a assa (sem CLS). */
  protected faixaEspecial: EventoEspecial | null = EVENTOS_ESPECIAIS.find(e => eventoAtivo(e, new Date())) ?? null;

  get diaHoje(): number { return new Date().getDay(); }
  get diaAmanha(): number { return (new Date().getDay() + 1) % 7; }

  /** Cidades populares para links internos (exclui a cidade atual) — SEO/navegação */
  get cidadesRelacionadas(): { nome: string; uf: string; slug: string }[] {
    return CIDADES_POPULARES
      .filter((c) => !(c.slug === this.cidade && c.uf.toLowerCase() === this.uf?.toLowerCase()))
      .slice(0, 8);
  }

  ngOnInit(): void {
    this._metricas.registrarVisualizacaoPagina(PaginaMetrica.Cidade);
    this._route.params.pipe(takeUntilDestroyed(this._destroyRef)).subscribe((params) => {
      // Trocar de cidade numa navegação client-side REUSA o componente, que ainda
      // tem as igrejas da cidade anterior. Zera antes de carregar: sem isto o guard
      // de `carregar()` veria "já tem conteúdo" e manteria a lista errada sob o
      // novo H1. Só a mudança de identidade zera — mudar filtro (queryParams) não.
      if (params["uf"] !== this.uf || params["cidade"] !== this.cidade) {
        this.igrejas = [];
        this.igrejasFiltradas = [];
        this.cartoes = [];
        this.compactas = [];
        // O nome vem SÓ da API. Antes ele era montado a partir do slug
        // ("itapejara-d-oeste" → "Itapejara D Oeste"), que não é o nome oficial e
        // aparecia no H1 até a resposta chegar — ou para sempre, se ela falhasse.
        // Vazio, o H1 mostra um marcador do mesmo tamanho (ver template).
        this.cidadeNome = '';
        this.visualizacaoRegistrada = false;
      }
      this.uf = params["uf"];
      this.cidade = params["cidade"];

      this._route.queryParams.pipe(takeUntilDestroyed(this._destroyRef)).subscribe((qp) => {
        this.diaAtivo = this.parseDiaSlug(qp["dia"]);
        this.periodoAtivo = qp["periodo"] ?? null;
        this.carregar();
      });
    });

    this.pedirGeolocalizacao();
    this._loadFavorita();
  }

  /** Há algo renderizável na tela agora? Decide se o skeleton pode entrar. */
  private temConteudo(): boolean {
    return this.igrejas.length > 0;
  }

  carregar(): void {
    // Skeleton SÓ quando não há nada para mostrar. Na hidratação de uma página
    // prerenderizada o TransferState já traz as igrejas, e ligar isLoading aqui
    // destruiria os cards vindos do HTML para recriá-los depois da revalidação —
    // era o par de layout shifts (~0,38 + ~0,39) que o Search Console reportava.
    if (!this.temConteudo()) this.isLoading = true;
    this.naoEncontrado = false;
    this.erroCarregar = false;
    // SWR: com o interceptor de TransferState, `next` roda 2x (cache prerenderizado,
    // depois a revalidação viva). Dados/estado/SEO reatribuem nas duas (idempotente);
    // os efeitos ÚNICOS (analytics/marca de busca/evento de "sem resultado") só na 1ª.
    let primeira = true;
    this._church.getByCidade(this.uf, this.cidade).pipe(
      // Rede de segurança: cobre o complete sem nenhuma emissão. O desligamento que
      // importa é o do `next` — este `finalize` só roda ao FIM da revalidação.
      finalize(() => { this.isLoading = false; })
    ).subscribe({
      next: (response: any) => {
        // Encerra o loading na PRIMEIRA emissão. Com cache do TransferState ela é
        // síncrona, no mesmo tick em que isLoading foi ligado — a detecção de
        // mudanças só roda depois, então o skeleton nunca chega a ser pintado.
        this.isLoading = false;
        const data = response?.data;
        this.igrejas = data?.igrejas ?? [];
        // Sem `?? this.cidade`: o slug nunca vira nome. Resposta sem `cidade`
        // mantém o nome que já havia (ou nenhum).
        this.cidadeNome = (data?.cidade ?? '').trim() || this.cidadeNome;
        const seo = data?.seo;

        // Visualização só com dado confiável: cidade com paróquias e nome da API.
        // Uma vez por cidade — a revalidação (2ª emissão) e as recargas por filtro
        // (queryParams) chamam este `next` de novo.
        if (!this.visualizacaoRegistrada && this.cidadeNome && this.igrejas.length) {
          this._metricas.registrarVisualizacaoCidade(this.uf, this.cidade, this.cidadeNome);
          this.visualizacaoRegistrada = true;
        }

        this.aplicarFiltros();

        // Tags Clarity de contexto (idempotente — só sobrescreve valores)
        this._clarity.tag('cidade', this.cidadeNome);
        this._clarity.tag('estado', this.uf?.toUpperCase());
        this._clarity.tag('qtd_resultados', String(this.igrejas.length));

        // Estado da view — reflete o dado atual (idempotente nas duas emissões)
        this.naoEncontrado = this.igrejas.length === 0;

        if (primeira) {
          this._analytics.searchPerformed(this.cidadeNome, this.uf);
          // Marca o momento da busca para medir tempo até encontrar uma missa
          if (this._isBrowser) localStorage.setItem('bm_ts_busca', String(Date.now()));
          if (this.igrejas.length === 0) {
            this._clarity.track('nenhum_resultado', {
              cidade: this.cidadeNome,
              estado: this.uf?.toUpperCase(),
            });
          }
          primeira = false;
        }

        const ufUpper = this.uf?.toUpperCase();
        const totalIgrejas = this.igrejas.length;
        const descFallback = totalIgrejas
          ? `Veja horários de missa de ${totalIgrejas} ${totalIgrejas === 1 ? 'paróquia' : 'paróquias'} em ${this.cidadeNome}/${ufUpper}. Encontre a missa mais próxima por dia, horário e bairro no BuscaMissa.`
          : `Horários de missa em ${this.cidadeNome}/${ufUpper}. Encontre missas perto de você no BuscaMissa.`;
        this._seo.update({
          title: seo?.title ?? (this.cidadeNome
            ? `Missas em ${this.cidadeNome}/${ufUpper} — Horários atualizados | BuscaMissa`
            : `Horários de missa — ${ufUpper} | BuscaMissa`),
          description: seo?.description ?? descFallback,
          canonical: seo?.canonicalUrl,
          // Cidade sem nenhuma paróquia = slug inválido (o prerender só gera cidade
          // COM paróquia), então é página vazia e sai do índice — evita soft-404.
          //
          // O critério é `igrejas.length`, e não a flag `naoEncontrado`: aquela é
          // sobrecarregada e também fica true quando um FILTRO não retorna nada
          // (ver _aplicarFiltros). Usar a flag deindexaria cidade válida só porque
          // o usuário filtrou. Aqui roda só no carregamento, e o erro de rede cai
          // no `error:` abaixo, sem virar noindex.
          noindex: this.igrejas.length === 0,
        });

        if (this.igrejas.length) {
          this.aplicarBreadcrumbSchema();
          this.montarFaqs();
          this.aplicarFaqSchema();
        }
      },
      error: () => {
        // Erro de rede/API ≠ "cidade sem paróquias": estado próprio com retry.
        // Mas uma REVALIDAÇÃO que falha não pode inserir o aviso por cima de uma
        // lista que já está na tela — isso empurraria FAQ e links internos para
        // baixo. Sem conteúdo, o aviso é o comportamento correto de sempre.
        // Com conteúdo, o SEO também fica: a canonical que está aí veio de dado válido.
        if (this.temConteudo()) return;
        this.erroCarregar = true;
        // Sem nome da API não há nome confiável: title neutro, nunca o slug.
        this._seo.update({
          title: this.cidadeNome
            ? `Missas em ${this.cidadeNome}/${this.uf?.toUpperCase()} | BuscaMissa`
            : `Horários de missa — ${this.uf?.toUpperCase()} | BuscaMissa`,
          canonical: null,
        });
      },
    });
  }

  ngOnDestroy(): void {
    this._seo.removeJsonLd("breadcrumb");
    this._seo.removeJsonLd("faq");
  }

  // ── Quick filters ─────────────────────────────────────────────────────────

  setQuickFilter(f: QuickFilter | null): void {
    this.quickFilter = this.quickFilter === f ? null : f;
    this.diaAtivo = null;
    this.periodoAtivo = null;
    this._router.navigate([], { queryParams: {}, replaceUrl: true });
    this.aplicarFiltros();
  }

  // ── Filtros avançados ─────────────────────────────────────────────────────

  setDia(idx: number): void {
    this.diaAtivo = this.diaAtivo === idx ? null : idx;
    this.quickFilter = null;
    const slug = DIAS.find((d) => d.idx === this.diaAtivo)?.slug ?? null;
    this._router.navigate([], {
      queryParams: { dia: slug, periodo: this.periodoAtivo },
      queryParamsHandling: "merge",
      replaceUrl: true,
    });
    this.aplicarFiltros();
  }

  setPeriodo(slug: string): void {
    this.periodoAtivo = this.periodoAtivo === slug ? null : slug;
    this._router.navigate([], {
      queryParams: { dia: this.diaAtivo !== null ? DIAS.find((d) => d.idx === this.diaAtivo)?.slug : null, periodo: this.periodoAtivo },
      queryParamsHandling: "merge",
      replaceUrl: true,
    });
    this.aplicarFiltros();
  }

  limparFiltros(): void {
    this.diaAtivo = null;
    this.periodoAtivo = null;
    this.quickFilter = null;
    this._router.navigate([], { queryParams: {}, replaceUrl: true });
    this.aplicarFiltros();
  }

  setOrdenacao(o: Ordenacao): void {
    this.ordenacaoAtiva = o;
    this.aplicarFiltros();
  }

  get temFiltroAtivo(): boolean {
    return this.diaAtivo !== null || this.periodoAtivo !== null || this.quickFilter !== null;
  }

  private aplicarFiltros(): void {
    let lista = [...this.igrejas];

    // Quick filters
    if (this.quickFilter === 'hoje') {
      lista = lista.filter(ig => ig.missas?.some((m: any) => ocorreNoDia(m, 0, undefined, datasSubstituidas(ig.missas))));
    } else if (this.quickFilter === 'amanha') {
      lista = lista.filter(ig => ig.missas?.some((m: any) => ocorreNoDia(m, 1, undefined, datasSubstituidas(ig.missas))));
    } else if (this.quickFilter === 'fds') {
      lista = lista.filter(ig => ig.missas?.some((m: any) => ocorreNoFimDeSemana(m)));
    }

    // Filtro por dia manual
    if (this.diaAtivo !== null) {
      // Filtro por dia da semana considera só missas semanais (dia fixo do mês não tem dia da semana).
      lista = lista.filter(ig => ig.missas?.some((m: any) => ehSemanal(m) && m.diaSemana === this.diaAtivo));
    }

    // Filtro por período
    if (this.periodoAtivo && PERIODOS[this.periodoAtivo]) {
      const { de, ate } = PERIODOS[this.periodoAtivo];
      lista = lista.filter(ig =>
        ig.missas?.some((m: any) => {
          const [h, min] = (m.horario ?? "").split(":").map(Number);
          const total = h * 60 + min;
          return total >= de && total <= ate;
        })
      );
    }

    lista = this._ordenar(lista);
    this.igrejasFiltradas = lista;
    this._dividirLista();
    if (!this.isLoading) this.naoEncontrado = lista.length === 0 && this.igrejas.length > 0;
  }

  private get listaDividida(): boolean {
    return this.uf?.toLowerCase() === 'sp' && this.cidade === 'sao-paulo';
  }

  private _dividirLista(): void {
    const lista = this.igrejasFiltradas;
    this.cartoes = this.listaDividida ? lista.slice(0, CARTOES_SAO_PAULO) : lista;
    const cidadeUf = `${this.cidadeNome}/${this.uf?.toUpperCase()}`;
    this.compactas = lista.slice(this.cartoes.length).map((ig) => ({
      id: ig.id,
      nome: ig.nome,
      link: linkParoquia({ ...ig, endereco: { ...ig.endereco, uf: this.uf, cidadeSlug: this.cidade } }),
      local: ig.endereco?.bairro ? `${ig.endereco.bairro}, ${cidadeUf}` : cidadeUf,
      horarios: resumirHorarios(ig.missas),
    }));
  }

  private _ordenar(lista: any[]): any[] {
    switch (this.ordenacaoAtiva) {
      case 'az':
        return [...lista].sort((a, b) => (a.nome ?? '').localeCompare(b.nome ?? '', 'pt-BR'));
      case 'za':
        return [...lista].sort((a, b) => (b.nome ?? '').localeCompare(a.nome ?? '', 'pt-BR'));
      case 'proxima-missa':
        return [...lista].sort((a, b) => this._minProximaMissa(a) - this._minProximaMissa(b));
      case 'proximidade':
        if (!this.temGeolocalizacao) return lista;
        return [...lista].sort((a, b) => {
          const dA = this.distanciaMetros(a) ?? Infinity;
          const dB = this.distanciaMetros(b) ?? Infinity;
          return dA - dB;
        });
      default:
        return lista;
    }
  }

  private _minProximaMissa(igreja: any): number {
    const missas: any[] = (igreja.missas ?? []).filter((m: any) => this._missaPassaFiltro(m, datasSubstituidas(igreja.missas)));
    if (!missas.length) return Infinity;
    const subst = datasSubstituidas(igreja.missas);
    return Math.min(...missas.map((m) => getNextOccurrenceMinutes(m.diaSemana, m.horario, m, subst)));
  }

  /** A missa entra no filtro de dia ativo (Hoje/Amanhã/Fim de semana ou dia da semana)? */
  private _missaPassaFiltro(m: any, substituidas?: ReadonlySet<string>): boolean {
    if (this.quickFilter === 'hoje') return ocorreNoDia(m, 0, undefined, substituidas);
    if (this.quickFilter === 'amanha') return ocorreNoDia(m, 1, undefined, substituidas);
    if (this.quickFilter === 'fds') return ocorreNoFimDeSemana(m);
    if (this.diaAtivo !== null) return ehSemanal(m) && m.diaSemana === this.diaAtivo;
    return true;
  }

  // ── Próxima missa do card ─────────────────────────────────────────────────

  proximaMissa(igreja: any): any | null {
    let candidatas: any[] = igreja.missas ?? [];
    if (!candidatas.length) return null;

    candidatas = candidatas.filter((m) => this._missaPassaFiltro(m, datasSubstituidas(igreja.missas)));

    if (this.periodoAtivo && PERIODOS[this.periodoAtivo]) {
      const { de, ate } = PERIODOS[this.periodoAtivo];
      candidatas = candidatas.filter((m) => {
        const [h, min] = (m.horario ?? "").split(":").map(Number);
        const total = h * 60 + min;
        return total >= de && total <= ate;
      });
    }

    if (!candidatas.length) candidatas = igreja.missas ?? [];

    const subst = datasSubstituidas(igreja.missas);
    return candidatas.reduce((melhor: any, m: any) => {
      const min = getNextOccurrenceMinutes(m.diaSemana, m.horario, m, subst);
      const melhorMin = getNextOccurrenceMinutes(melhor.diaSemana, melhor.horario, melhor, subst);
      return min < melhorMin ? m : melhor;
    });
  }

  // ── Distância ─────────────────────────────────────────────────────────────

  distanciaMetros(igreja: any): number | null {
    return distanciaMetrosAte(
      this.userLat,
      this.userLng,
      igreja.endereco?.latitude,
      igreja.endereco?.longitude
    );
  }

  private pedirGeolocalizacao(): void {
    if (!this._isBrowser || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        this.userLat = pos.coords.latitude;
        this.userLng = pos.coords.longitude;
        if (this.ordenacaoAtiva === 'proximidade') this.aplicarFiltros();
      },
      () => {}
    );
  }

  // ── Ações ─────────────────────────────────────────────────────────────────

  comoChegar(igreja: any): void {
    if (!this._isBrowser) return;
    const e = igreja.endereco;
    const url = linkGoogleMaps({
      ...e,
      nome: igreja.nome,
      localidade: e?.localidade || this.cidadeNome,
      uf: e?.uf || this.uf,
    });
    window.open(url, '_blank', 'noopener');
    this._analytics.getDirections(igreja.nome);
  }

  onChurchClick(igreja: any): void {
    this._analytics.resultClicked(igreja.nome, this.cidadeNome, this.uf);
  }

  // ── Favoritar ─────────────────────────────────────────────────────────────

  private _loadFavorita(): void {
    this.favoritasIds = this._favorites.listar().map((f) => f.id);
  }

  ehFavorita(ig: any): boolean {
    return this.favoritasIds.includes(ig.id);
  }

  toggleFavoritar(ig: any): void {
    const pm = ig.proximaMissa ?? (ig.missas && ig.missas[0]) ?? null;
    const agoraFavorita = this._favorites.alternar({
      id: ig.id,
      nome: ig.nome,
      uf: this.uf?.toLowerCase(),
      cidadeSlug: this.cidade,
      slug: ig.slug,
      nomeUnico: ig.nomeUnico,
      diaSemana: pm?.diaSemana,
      horario: pm?.horario,
    });

    if (agoraFavorita) {
      this._metricas.registrarFavorito(ig.id);
      this.favoritasIds = [...this.favoritasIds, ig.id];
      this._analytics.favoriteParishSaved(ig.nome);
    } else {
      this.favoritasIds = this.favoritasIds.filter((id) => id !== ig.id);
    }
  }

  // ── Compartilhar ──────────────────────────────────────────────────────────

  compartilhar(): void {
    if (!this._isBrowser) return;
    const title = this.cidadeNome
      ? `Missas em ${this.cidadeNome}/${this.uf.toUpperCase()} | BuscaMissa`
      : `Horários de missa | BuscaMissa`;
    const itemId = `${this.uf.toLowerCase()}/${this.cidade}`;
    if (navigator.share) {
      this._analytics.share('native', '', this.cidadeNome, this.uf.toUpperCase(), itemId, 'cidade');
      navigator.share({ title, url: window.location.href }).catch(() => {});
    } else {
      this._analytics.share('copy_link', '', this.cidadeNome, this.uf.toUpperCase(), itemId, 'cidade');
      navigator.clipboard?.writeText(window.location.href);
    }
  }

  // ── SEO ───────────────────────────────────────────────────────────────────

  private parseDiaSlug(slug?: string): number | null {
    if (!slug) return null;
    return DIAS.find((d) => d.slug === slug.toLowerCase())?.idx ?? null;
  }

  private aplicarBreadcrumbSchema(): void {
    const base = "https://buscamissa.com.br";
    this._seo.setJsonLd("breadcrumb", {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Início", item: `${base}/` },
        { "@type": "ListItem", position: 2, name: `${this.cidadeNome}/${this.uf.toUpperCase()}`, item: `${base}/missas/${this.uf}/${this.cidade}` },
      ],
    });
  }

  /**
   * FAQ da página de cidade. O texto daqui NÃO é decorativo: ele é o snippet que o
   * Google exibe na consulta principal. Medido em 2026-09-10, para "missa em
   * campinas", o resultado do BuscaMissa aparecia como "Que horas é a missa hoje em
   * Campinas? Consulte nesta página os horários de missa das 49 paróquia(s) de
   * Campinas/SP, organizados por dia da semana."
   *
   * Por isso cada resposta precisa descrever o que a página REALMENTE entrega. As
   * três afirmações anteriores divergiam do comportamento real:
   *
   *  1. "organizados por dia da semana" — a página não agrupa por dia em nenhuma
   *     das 1.187 cidades. Ela lista uma paróquia por card, com UM horário (a
   *     próxima missa), rotulado com o dia. Quem agrupa por dia é /dias e a árvore
   *     /missa-{dia}, não esta página.
   *  2. "das N paróquia(s)" — 780 cidades (66%) têm exatamente uma paróquia e o
   *     texto saía como "das 1 paróquia(s)", inclusive no snippet.
   *  3. "Sim. Diversas paróquias ... celebram missas aos domingos" — 323 cidades
   *     (27%) não têm NENHUMA missa de domingo cadastrada, e a resposta afirmava
   *     que sim assim mesmo.
   *
   * Os números vêm do bulk de prerender e são estáveis o bastante para a decisão;
   * o que o código faz é derivar cada frase do dado da própria cidade, para que
   * nenhuma delas volte a ser uma afirmação fixa que a página não cumpre.
   */
  private montarFaqs(): void {
    const local = `${this.cidadeNome}/${this.uf.toUpperCase()}`;
    const total = this.igrejas.length;
    const uma = total === 1;

    const comDomingo = this.igrejas.filter((ig) =>
      ig.missas?.some((m: any) => m.diaSemana === 0)
    ).length;

    // Cidade em que NENHUMA paróquia tem horário (419 no sitemap em 11/2026): perguntas
    // sobre horário seriam respondidas com "ainda não há", na página e no FAQPage. Fica
    // só o que a página entrega — endereço e contato — no mesmo tom do title da API.
    if (total > 0 && this.igrejas.every((ig) => !ig.missas?.length)) {
      this.faqs = [
        {
          pergunta: `Onde ficam as igrejas católicas de ${this.cidadeNome}?`,
          resposta: uma
            ? `Veja abaixo o endereço e o contato da igreja católica cadastrada em ${local}. Os horários de missa ainda não estão cadastrados.`
            : `Veja abaixo o endereço e o contato das ${total} igrejas católicas cadastradas em ${local}. Os horários de missa ainda não estão cadastrados.`,
        },
      ];
      return;
    }

    const compacta = this.listaDividida && total > CARTOES_SAO_PAULO;

    this.faqs = [
      {
        pergunta: `Que horas é a missa hoje em ${this.cidadeNome}?`,
        resposta: uma
          ? `Veja abaixo a próxima missa da paróquia cadastrada em ${local}, com o dia e o horário.`
          : compacta
          ? `Esta página lista ${total} paróquias de ${local}. As primeiras ${CARTOES_SAO_PAULO} mostram a próxima missa; as demais aparecem em lista, com os horários resumidos. Use os filtros para ver as missas de um dia específico.`
          : `Veja abaixo a próxima missa de cada uma das ${total} paróquias de ${local}, com o dia e o horário. Use os filtros para ver as missas de um dia específico.`,
      },
      {
        pergunta: `Tem missa de domingo em ${this.cidadeNome}?`,
        resposta:
          comDomingo === 0
            ? `Ainda não há missa de domingo cadastrada em ${local}. Veja abaixo os horários que já temos e ajude a completar as informações.`
            : comDomingo === 1
              ? `Sim. 1 paróquia de ${local} tem missa de domingo. Veja o horário na lista abaixo.`
              : `Sim. ${comDomingo} paróquias de ${local} têm missa de domingo. ${compacta ? 'Use o filtro de dia para ver quais são.' : 'Veja os horários na lista abaixo.'}`,
      },
      {
        pergunta: `Como encontrar uma igreja católica perto de mim em ${this.cidadeNome}?`,
        resposta: `Nesta página estão as paróquias e comunidades católicas de ${local} já cadastradas, com endereço e horários mantidos pela comunidade.`,
      },
    ];
  }

  private aplicarFaqSchema(): void {
    this._seo.setJsonLd("faq", {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: this.faqs.map((f) => ({
        "@type": "Question",
        name: f.pergunta,
        acceptedAnswer: { "@type": "Answer", text: f.resposta },
      })),
    });
  }
}
