import { Component, inject, OnInit, OnDestroy, NgZone, PLATFORM_ID } from "@angular/core";
import { CommonModule, isPlatformBrowser } from "@angular/common";
import { RouterModule, Router } from "@angular/router";
import { FormsModule } from "@angular/forms";
import { ChurchesService } from "../../../core/services/churches.service";
import { SeoService } from "../../../core/services/seo.service";
import { SeoPaginasService } from "../../../core/services/seo-paginas.service";
import { AnalyticsService } from "../../../core/services/analytics.service";
import { FavoritesService } from "../../../core/services/favorites.service";
import { MassTimeCardComponent } from "../../../shared/components/mass-time-card/mass-time-card.component";
import { MassCardData } from "../../../shared/models/mass-card.model";
import { Mass } from "../../../core/interfaces/church.interface";
import { getMissaAgoraUrgency, getCountdownLabel } from "../../../shared/utils/mass-time.utils";
import { normalizarTexto } from "../../../shared/utils/busca.utils";
import { linkGoogleMaps } from "../../../shared/utils/navegacao.utils";
import { CIDADES_POPULARES_MISSA_AGORA } from "../../../core/constants/cidades-populares";
import { ErroGeolocalizacao, GeolocationService } from "../../../core/services/geolocation.service";
import { MetricasService, PaginaMetrica } from "../../../core/services/metricas.service";
import {
  FiltroMissaAgora, FILTRO_MISSA_AGORA_PADRAO, OPCOES_HORAS, OPCOES_RAIO_KM,
  ehPadrao, lerFiltroMissaAgora, rotuloHoras, salvarFiltroMissaAgora,
} from "../../../shared/utils/filtro-missa-agora";
import { MessageService } from "primeng/api";
import { PrimeNgModule } from "../../../shared/primeng.module";

type GeoStatus = 'idle' | 'loading' | 'found' | 'denied' | 'error';

/** Formato de item de `/v2/seo/estados` — mesmo bulk que alimenta `/cidades` e `/estados`. */
interface EstadoBulk {
  uf: string;
  cidades?: Array<{ cidadeSlug: string; cidade: string }>;
}

@Component({
  selector: "app-missa-agora",
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule, MassTimeCardComponent, PrimeNgModule],
  providers: [MessageService],
  templateUrl: "./missa-agora.component.html",
  styleUrl: "./missa-agora.component.scss",
})
export class MissaAgoraComponent implements OnInit, OnDestroy {
  private _church = inject(ChurchesService);
  private _seo = inject(SeoService);
  private _seoPaginas = inject(SeoPaginasService);
  private _router = inject(Router);
  private _analytics = inject(AnalyticsService);
  private _toast = inject(MessageService);
  private _favorites = inject(FavoritesService);
  private _geo = inject(GeolocationService);
  private _metricas = inject(MetricasService);
  private _ngZone = inject(NgZone);
  private readonly _isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  geoStatus: GeoStatus = 'idle';
  permissaoNegadaPeloBrowser = false;
  missas: MassCardData[] = [];
  favoritasIds = new Set<number>();
  isLoading = false;
  cidadeDetectada: string | null = null;
  cidadeDetectadaUf: string | null = null;
  horaAtual = '';
  cidadesProximas: { nome: string; uf: string; slug: string }[] = [];
  private _clockInterval?: ReturnType<typeof setInterval>;

  // ── Busca por CEP ──
  cepBusca = '';
  isLoadingCep = false;

  // ── Busca por cidade (sugestões a partir de 3 letras) ──
  cidadeQuery = '';
  cidadeSugestoes: { nome: string; uf: string; slug: string }[] = [];
  private _todasCidades: { nome: string; uf: string; slug: string }[] | null = null;
  private _carregandoCidades = false;

  // ── Filtro de período e distância (salvo só no navegador) ──
  readonly opcoesHoras = OPCOES_HORAS;
  readonly opcoesRaioKm = OPCOES_RAIO_KM;
  /** No prerender fica o padrão; no browser, o que o usuário salvou (ngOnInit). */
  filtro: FiltroMissaAgora = { ...FILTRO_MISSA_AGORA_PADRAO };
  /** Última origem buscada (GPS ou CEP): trocar o filtro refaz a busca dela. */
  private _ultimaOrigem: { lat: number; lng: number } | null = null;

  get filtroEhPadrao(): boolean {
    return ehPadrao(this.filtro);
  }

  get rotuloPeriodo(): string {
    return rotuloHoras(this.filtro.horas);
  }

  /** Próximo degrau de distância, para a sugestão da lista vazia (null se já está no máximo). */
  get raioMaior(): number | null {
    return OPCOES_RAIO_KM.find((r) => r > this.filtro.raioKm) ?? null;
  }

  /** Próximo degrau de período, para a sugestão da lista vazia (null se já está no máximo). */
  get horasMaior(): number | null {
    return OPCOES_HORAS.find((h) => h > this.filtro.horas) ?? null;
  }

  rotuloHoras = rotuloHoras;

  alterarFiltro(parcial: Partial<FiltroMissaAgora>): void {
    const novo = { ...this.filtro, ...parcial };
    if (novo.horas === this.filtro.horas && novo.raioKm === this.filtro.raioKm) return;
    this.filtro = novo;
    if (this._isBrowser) salvarFiltroMissaAgora(localStorage, novo);
    this._analytics.missaAgoraFiltroAlterado(novo.horas, novo.raioKm);
    if (this._ultimaOrigem) this._buscarMissas(this._ultimaOrigem.lat, this._ultimaOrigem.lng);
  }

  restaurarFiltroPadrao(): void {
    this.alterarFiltro({ ...FILTRO_MISSA_AGORA_PADRAO });
  }

  // ── Ajuda de permissão de localização (alert colapsado) ──
  mostrarAjudaGeo = false;

  // Fallback estático — substituir por métrica de acessos do banco quando existir
  readonly cidadesFallback = CIDADES_POPULARES_MISSA_AGORA;

  /** Há missas na tela (cards de busca ficam compactos, mas nunca somem) */
  get temResultados(): boolean {
    return this.geoStatus === 'found' && !this.isLoading && this.missas.length > 0;
  }

  /** 7 chips: cidades próximas reais quando há geo; senão o fallback estático */
  get cidadesExibidas() {
    const lista = this.geoStatus === 'found' && this.cidadesProximas.length
      ? this.cidadesProximas
      : this.cidadesFallback;
    return lista.slice(0, 7);
  }

  private _loadFavoritas(): void {
    this.favoritasIds = new Set(this._favorites.listar().map((f) => f.id));
  }

  ngOnInit(): void {
    this._metricas.registrarVisualizacaoPagina(PaginaMetrica.MissaAgora);
    this._loadFavoritas();
    if (this._isBrowser) this.filtro = lerFiltroMissaAgora(localStorage);
    this._seo.update({
      title: 'Missa Agora | BuscaMissa',
      description: 'Veja as missas que estão acontecendo agora ou nas próximas 2 horas perto de você.',
      canonical: 'https://buscamissa.com.br/missa-agora',
    });
    this._atualizarHora();

    // O relógio só existe no BROWSER, e fora da zona do Angular. Os dois guards são
    // necessários por motivos diferentes, e esta página passou a ser prerenderizada
    // (app.routes.server.ts) justamente por causa deles:
    //
    //  - No prerender (server): um setInterval recorrente deixa o Angular sem
    //    estabilizar, e o render da rota estoura o timeout — derrubando o build.
    //  - No browser dentro da zona: o mesmo timer mantém ApplicationRef.isStable()
    //    em false para sempre, a hidratação nunca conclui (NG0506) e todo @defer da
    //    página congela no @placeholder.
    //
    // Mesmo padrão já aplicado em CountdownChipComponent. Só reentramos na zona
    // quando o texto do relógio realmente muda — no máximo 1x por minuto, e não a
    // cada 30 s.
    if (this._isBrowser) {
      this._clockInterval = this._ngZone.runOutsideAngular(() =>
        setInterval(() => {
          const nova = this._formatarHora(new Date());
          if (nova !== this.horaAtual) this._ngZone.run(() => (this.horaAtual = nova));
        }, 30000)
      );
    }

    // Geolocalização é pedida só no BROWSER. No server a Promise do
    // GeolocationService rejeita (não há `navigator`), o catch levava geoStatus a
    // 'denied' e o HTML prerenderizado era assado afirmando "Não foi possível
    // acessar sua localização" — um erro que nunca aconteceu, logo abaixo do h1 e
    // como primeira frase de conteúdo que o Googlebot lê.
    //
    // Sem a chamada, o estado assado é o 'idle' ("Encontre as missas mais próximas
    // de onde você está"), que é o convite correto para quem chega pela busca. O
    // browser pede a localização normalmente ao hidratar — nada muda para o usuário.
    if (this._isBrowser) this._pedirGeolocalizacao();
  }

  ngOnDestroy(): void {
    if (this._clockInterval !== undefined) clearInterval(this._clockInterval);
  }

  /** Fonte única do formato do relógio — usada no 1º render e pelo timer do browser. */
  private _formatarHora(d: Date): string {
    return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }

  private _atualizarHora(): void {
    this.horaAtual = this._formatarHora(new Date());
  }

  /**
   * Geração da localização em uso. Cada ação explícita do usuário (GPS ou CEP) abre uma
   * geração nova; respostas de gerações anteriores são descartadas. Sem isso, um GPS lento
   * (o aviso de permissão pode ficar aberto até 25 s) sobrescreveria o CEP digitado depois.
   */
  private _geracao = 0;

  private _pedirGeolocalizacao(): void {
    this.geoStatus = 'loading';
    this.isLoadingCep = false; // um CEP ainda em voo ficou obsoleto: não deixa o botão preso
    const geracao = ++this._geracao;
    const atual = () => geracao === this._geracao;
    this._geo.obterPosicaoAtual()
      .then(({ lat, lng }) => {
        if (!atual()) return; // o usuário já escolheu outra origem (ex.: CEP)
        this.permissaoNegadaPeloBrowser = false;
        this.geoStatus = 'found';
        this._buscarMissas(lat, lng);
        this._reverseGeocode(lat, lng);
        this._loadCidadesProximas(lat, lng);
      })
      .catch((err: unknown) => {
        if (!atual()) return; // falha de um pedido obsoleto não toca o estado atual
        // Só `negada` é recusa do usuário. Posição indisponível, timeout, página sem HTTPS,
        // navegador sem suporte e erro inesperado NÃO são "permissão negada": ficam em
        // 'error', sem culpar a permissão, e o aviso aponta o fallback de cidade/CEP.
        const motivo = err instanceof ErroGeolocalizacao ? err.motivo : 'inesperado';
        const negada = motivo === 'negada';
        this.geoStatus = negada ? 'denied' : 'error';
        this.permissaoNegadaPeloBrowser = negada;
        if (!negada) {
          this._toast.add({
            severity: 'info',
            summary: 'Não conseguimos te localizar',
            detail: 'Sua localização não está disponível agora. Busque por cidade ou CEP abaixo.',
          });
        }
      });
  }

  private _buscarMissas(lat: number, lng: number): void {
    this._ultimaOrigem = { lat, lng };
    this.isLoading = true;
    // Uma busca já em voo pode terminar depois de o usuário trocar de origem: só a da
    // geração atual escreve no estado (a mais nova controla o `isLoading`).
    const geracao = this._geracao;
    const atual = () => geracao === this._geracao;
    this._church.proximasMissas(lat, lng, this.filtro.raioKm, this.filtro.horas).subscribe({
      next: (res: any) => {
        if (!atual()) return;
        const items: any[] = res?.data ?? res ?? [];
        this.missas = items.slice(0, 10).map((item: any) => ({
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
          distanceMeters: item.distanciaKm != null ? item.distanciaKm * 1000 : undefined,
          precisaoDistancia: item.precisaoDistancia ?? undefined,
          latitude: item.latitude,
          longitude: item.longitude,
        }));
      },
      error: () => { if (atual()) this.geoStatus = 'error'; },
      complete: () => { if (atual()) this.isLoading = false; },
    });
  }

  private _reverseGeocode(lat: number, lng: number): void {
    const geracao = this._geracao;
    this._geo.reverseGeocode(lat, lng).then((addr) => {
      if (!addr || geracao !== this._geracao) return;
      this.cidadeDetectada = addr.city || addr.town || addr.village || null;
      this.cidadeDetectadaUf = addr.state_code?.toUpperCase?.() || null;
    });
  }

  /** Busca por CEP: ViaCEP → geocodifica → mesma busca por raio de 10km / próximas 2h da geolocalização */
  buscarPorCep(): void {
    const cep = String(this.cepBusca ?? '').replace(/\D/g, '');
    if (cep.length !== 8) {
      this._toast.add({
        severity: 'warn',
        summary: 'CEP inválido',
        detail: 'Digite um CEP com 8 dígitos.',
      });
      return;
    }
    // Um CEP novo invalida qualquer GPS ainda em voo (ver `_geracao`).
    const geracao = ++this._geracao;
    const atual = () => geracao === this._geracao;
    const anterior: GeoStatus = this.geoStatus === 'loading' ? 'idle' : this.geoStatus;
    this.isLoadingCep = true;
    this.geoStatus = 'loading';
    this._analytics.searchStarted();
    void this._resolverCep(cep, atual, anterior).finally(() => {
      if (atual()) this.isLoadingCep = false;
    });
  }

  /**
   * CEP → endereço (ViaCEP) → coordenada (Nominatim) → mesma busca da geolocalização
   * (raio de 10 km / próximas 2 h). As duas consultas passam pelo GeolocationService, que
   * tem prazo e separa "CEP não existe" de "serviço fora do ar".
   */
  private async _resolverCep(cep: string, atual: () => boolean, anterior: GeoStatus): Promise<void> {
    const consulta = await this._geo.consultarCepDetalhado(cep);
    if (!atual()) return;
    if (consulta.status === 'invalido' || consulta.status === 'inexistente') {
      this._cepOuCidadeNaoEncontrada('Confira o CEP ou busque pela cidade.');
      return;
    }
    if (consulta.status !== 'ok') return this._falhaDeServicoCep(anterior);

    const geocodificacao = await this._geo.geocodificarCepProvisorio(consulta.endereco);
    if (!atual()) return;
    if (geocodificacao.status === 'sem-coordenadas') {
      this._cepOuCidadeNaoEncontrada('Confira o CEP ou busque pela cidade.');
      return;
    }
    if (geocodificacao.status !== 'ok') return this._falhaDeServicoCep(anterior);

    const { lat, lng } = geocodificacao.coords;
    this.cidadeDetectada = consulta.endereco.localidade;
    this.cidadeDetectadaUf = consulta.endereco.uf?.toUpperCase() || null;
    this.geoStatus = 'found';
    this.permissaoNegadaPeloBrowser = false;
    this._buscarMissas(lat, lng);
    this._loadCidadesProximas(lat, lng);
  }

  /**
   * Serviço de CEP/geocodificação fora do ar ou lento: não é "CEP sem resultado". Mantém
   * o que a tela já mostrava (sem fingir uma busca vazia) e orienta a tentar de novo.
   */
  private _falhaDeServicoCep(anterior: GeoStatus): void {
    this.geoStatus = anterior;
    this.isLoading = false;
    this._toast.add({
      severity: 'warn',
      summary: 'Não conseguimos buscar o CEP agora',
      detail: 'O serviço de CEP não respondeu. Tente de novo em instantes ou escolha uma cidade abaixo.',
    });
  }

  /** Mesma tela de "sem resultados" da geolocalização — sem beco sem saída */
  private _cepOuCidadeNaoEncontrada(detail: string): void {
    this.geoStatus = 'found';
    this.missas = [];
    this.isLoading = false;
    this.cidadeDetectada = null;
    this.cidadeDetectadaUf = null;
    this._toast.add({ severity: 'warn', summary: 'Local não encontrado', detail });
  }

  /**
   * Carrega a lista de cidades só no primeiro focus do campo (não pesa o load da página).
   * Se a lista crescer significativamente, substituir por autocomplete remoto.
   *
   * Fonte: `GET /v2/seo/estados` — a MESMA que `/cidades` e `/estados` usam, já com o
   * `cidadeSlug` REAL do backend. Antes vinha de `addressRange()`, que só devolve nomes,
   * e o slug era gerado no cliente por um `_slugify()` que apagava o apóstrofo em vez de
   * convertê-lo em separador: "Itapejara d'Oeste" virava `itapejara-doeste` e o link
   * `/missas/pr/itapejara-doeste` dava 404 de verdade (`/missas/*` está fora do
   * navigationFallback do staticwebapp.config.json, então nem cai no CSR).
   */
  onCidadeFocus(): void {
    if (this._todasCidades || this._carregandoCidades) return;
    this._carregandoCidades = true;
    this._seoPaginas.getEstados().subscribe({
      next: (res: unknown) => {
        const lista: EstadoBulk[] = Array.isArray(res) ? res : ((res as any)?.data ?? []);
        this._todasCidades = lista
          .filter(e => e?.uf)
          .flatMap(e => (e.cidades ?? []).map(c => ({
            nome: c.cidade,
            uf: e.uf.toLowerCase(),
            slug: c.cidadeSlug,
          })));
        this._carregandoCidades = false;
        this.onCidadeInput();
      },
      error: () => { this._carregandoCidades = false; },
    });
  }

  /** Sugestões só a partir de 3 caracteres (estilo Google), máx. 8 */
  onCidadeInput(): void {
    const q = normalizarTexto(this.cidadeQuery);
    if (q.length < 3 || !this._todasCidades) {
      this.cidadeSugestoes = [];
      return;
    }
    this.cidadeSugestoes = this._todasCidades
      .filter(c => normalizarTexto(c.nome).includes(q))
      .slice(0, 8);
  }

  selecionarCidade(c: { nome: string; uf: string; slug: string }): void {
    this.cidadeQuery = '';
    this.cidadeSugestoes = [];
    this.irParaCidade(c);
  }


  getUrgency(card: MassCardData) {
    if (card.mass.diaSemana == null) return null;
    return getMissaAgoraUrgency(card.mass.diaSemana, card.mass.horario, card.mass);
  }

  tentar(): void {
    this.missas = [];
    this.permissaoNegadaPeloBrowser = false;
    this._pedirGeolocalizacao();
  }

  irParaCidade(cidade: { uf: string; slug: string }): void {
    this._router.navigate(['/missas', cidade.uf.toLowerCase(), cidade.slug]);
  }

  onCardClick(card: MassCardData): void {
    this._analytics.missaAgoraCardClicked(card.churchName);
  }

  onNavigate(card: MassCardData): void {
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

  ehFavorita(churchId: number): boolean {
    return this.favoritasIds.has(churchId);
  }

  onFavorite(card: MassCardData): void {
    try {
      const agoraFavorita = this._favorites.alternar({
        id: card.churchId,
        nome: card.churchName,
        uf: card.uf,
        cidadeSlug: card.cidadeSlug,
        slug: card.slug,
        nomeUnico: card.nomeUnico,
        diaSemana: card.mass.diaSemana,
        horario: card.mass.horario,
      });

      // atualiza o Set reativo para que o ícone mude imediatamente
      if (agoraFavorita) {
        this._metricas.registrarFavorito(card.churchId);
        this.favoritasIds.add(card.churchId);
      } else {
        this.favoritasIds.delete(card.churchId);
      }
      this.favoritasIds = new Set(this.favoritasIds); // nova referência → trigger change detection

      this._analytics.favoriteParishSaved(card.churchName);
      this._toast.add({
        severity: 'success',
        summary: agoraFavorita ? 'Salvo!' : 'Removido',
        detail: agoraFavorita
          ? `${card.churchName} foi salva como favorita.`
          : `${card.churchName} foi removida.`
      });
    } catch (e) {
      this._toast.add({ severity: 'error', summary: 'Erro', detail: 'Não foi possível salvar.' });
    }
  }

  private _loadCidadesProximas(lat: number, lng: number): void {
    const geracao = this._geracao;
    this._church.cidadesProximas(lat, lng).subscribe({
      next: (res: any) => {
        if (geracao !== this._geracao) return;
        const items: any[] = res?.data ?? res ?? [];
        const cidadesMapa = new Map<string, any>();
        items.forEach((item: any) => {
          const key = `${item.uf}_${item.cidadeSlug}`;
          if (!cidadesMapa.has(key)) {
            cidadesMapa.set(key, {
              nome: item.localidade || item.nome,
              uf: item.uf?.toUpperCase(),
              slug: item.cidadeSlug
            });
          }
        });
        const cidades = Array.from(cidadesMapa.values()).slice(0, 8);
        if (cidades.length) {
          this.cidadesProximas = cidades;
        }
      },
      error: () => { /* silencioso — mantém fallback */ }
    });
  }
}
