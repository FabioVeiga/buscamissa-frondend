import { TestBed } from '@angular/core/testing';
import { HTTP_INTERCEPTORS, HttpClient, provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AuthInterceptor } from './auth.interceptor';
import { ApiBaseUrlInterceptor } from './api-base.interceptor';
import { AuthService } from '../services/auth.service';
import { environment } from '../../../environments/environment';

/**
 * Contrato do cabeçalho Authorization.
 *
 * As leituras de paróquia e de cidade são públicas na API. Mandar Authorization
 * nelas obriga o navegador a fazer um pedido prévio (OPTIONS) antes do GET, e em
 * dezembro/2026 os logs mostraram o Google parando entre os dois: a página ficava
 * sem os dados da paróquia e era classificada como soft 404.
 *
 * As demais rotas continuam mandando o cabeçalho: sem ele a API devolve 401.
 * Monta a cadeia na mesma ordem do app.config (Auth antes de ApiBaseUrl).
 */
describe('AuthInterceptor', () => {
  const api = environment.config.apiURL;
  const bearerApp = `Bearer ${environment.config.token}`;
  const bearerSessao = 'Bearer sessao-de-teste';

  let http: HttpClient;
  let ctrl: HttpTestingController;
  let sessao: { accessToken: string | null };

  beforeEach(() => {
    sessao = { accessToken: null };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptorsFromDi()),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: sessao },
        { provide: HTTP_INTERCEPTORS, useClass: AuthInterceptor, multi: true },
        { provide: HTTP_INTERCEPTORS, useClass: ApiBaseUrlInterceptor, multi: true },
      ],
    });
    http = TestBed.inject(HttpClient);
    ctrl = TestBed.inject(HttpTestingController);
  });

  afterEach(() => ctrl.verify());

  /** Dispara a chamada e devolve os cabeçalhos que sairiam para a rede. */
  function cabecalhos(metodo: string, rota: string) {
    http.request(metodo, rota, { body: metodo === 'GET' ? undefined : {} }).subscribe();
    const req = ctrl.expectOne(`${api}${rota}`);
    req.flush({});
    return req.request.headers;
  }

  describe('leituras públicas de conteúdo', () => {
    const publicas = [
      'v2/Igreja/paroquia/mg/araguari/comunidade-sao-cristovao',
      'v2/Igreja/cidade/mg/araguari',
    ];

    for (const rota of publicas) {
      it(`GET ${rota} sai sem nenhum cabeçalho próprio (não gera OPTIONS)`, () => {
        expect(cabecalhos('GET', rota).keys()).toEqual([]);
      });

      it(`GET ${rota} segue sem Authorization com o usuário logado`, () => {
        sessao.accessToken = 'sessao-de-teste';
        expect(cabecalhos('GET', rota).has('Authorization')).toBeFalse();
      });
    }
  });

  describe('rotas que exigem o token do app', () => {
    const doApp: [string, string][] = [
      ['GET', 'v1/Campanha/ativa'],
      ['GET', 'v1/Igreja/infos'],
      ['GET', 'v1/Igreja/buscar-por-filtro'],
      ['GET', 'v1/Igreja/v2/obter-enderecos'],
      ['GET', 'v1/Igreja/buscar-por-atualizacoes/10'],
      ['GET', 'v1/Solicitacao/tipos'],
      ['GET', 'v1/Contribuidor/do-mes-vigente'],
      ['GET', 'v1/CodigoValidador/desafio/10'],
      ['PUT', 'v1/Igreja'],
      ['POST', 'v1/Igreja/reportar-problema/10'],
      ['POST', 'v2/metricas/visualizacao-igreja'],
      ['POST', 'v2/consentimentos'],
    ];

    for (const [metodo, rota] of doApp) {
      it(`${metodo} ${rota} mantém o token do app, mesmo com o usuário logado`, () => {
        sessao.accessToken = 'sessao-de-teste';
        expect(cabecalhos(metodo, rota).get('Authorization')).toBe(bearerApp);
      });
    }
  });

  it('a exceção vale só para GET: outro método na mesma rota mantém o token', () => {
    expect(cabecalhos('POST', 'v2/Igreja/paroquia/mg/araguari/x').get('Authorization')).toBe(bearerApp);
  });

  it('a exceção vale só no início da rota: o trecho no meio da URL não libera', () => {
    const rota = 'v1/Campanha/ativa?volta=v2/Igreja/paroquia/mg/araguari/x';
    expect(cabecalhos('GET', rota).get('Authorization')).toBe(bearerApp);
  });

  describe('rotas da sessão do Responsável', () => {
    const daSessao: [string, string][] = [
      ['GET', 'v1/responsavel/minhas-igrejas'],
      ['GET', 'v1/auth/minha-pergunta-seguranca'],
      ['POST', 'v1/Igreja'],
    ];

    for (const [metodo, rota] of daSessao) {
      it(`${metodo} ${rota} usa o token da sessão quando logado`, () => {
        sessao.accessToken = 'sessao-de-teste';
        expect(cabecalhos(metodo, rota).get('Authorization')).toBe(bearerSessao);
      });

      it(`${metodo} ${rota} cai para o token do app sem sessão`, () => {
        expect(cabecalhos(metodo, rota).get('Authorization')).toBe(bearerApp);
      });
    }
  });
});
