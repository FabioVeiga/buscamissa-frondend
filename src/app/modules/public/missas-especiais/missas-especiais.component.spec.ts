import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, ActivatedRoute, convertToParamMap } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { By } from '@angular/platform-browser';
import { Select } from 'primeng/select';
import { of, throwError } from 'rxjs';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ESPERA_NOME_MS, MissasEspeciaisComponent, PAGE_SIZE, RAIO_PERTO_KM, RELOGIO_MS } from './missas-especiais.component';
import { ListaNatal } from './natal-lista';
import { ChurchesService } from '../../../core/services/churches.service';
import { ErroGeolocalizacao, GeolocationService } from '../../../core/services/geolocation.service';

const SP = { lat: -23.55, lng: -46.63 };
const D31 = '2026-12-31', D01 = '2027-01-01';
/** Horário de Brasília, para o teste não depender do fuso da máquina. */
const brasilia = (s: string) => new Date(`${s}:00-03:00`);

const esp = (data: string, ...horas: string[]) => horas.map(h => ({ tipoRecorrencia: 3, data, horario: `${h}:00` }));
function igreja(id: number, nome: string, missas: any[], endereco: any = {}) {
  return {
    id, nome, slug: `ig-${id}`, missas,
    endereco: { uf: 'SP', localidade: 'São Paulo', cidadeSlug: 'sao-paulo', bairro: 'Sé', latitude: SP.lat, longitude: SP.lng, ...endereco },
  };
}

type Linha = [data: string, uf: string, cidade: string, bairro: string, nome: string, ...horas: string[]];
function lista(...linhas: Linha[]): ListaNatal {
  const dias: ListaNatal['dias'] = [];
  for (const [data, uf, cidade, bairro, nome, ...horas] of linhas) {
    let d = dias.find(x => x.data === data); if (!d) dias.push(d = { data, total: 0, ufs: [] });
    let u = d.ufs.find(x => x.uf === uf); if (!u) d.ufs.push(u = { uf, total: 0, cidades: [] });
    let c = u.cidades.find(x => x.nome === cidade); if (!c) u.cidades.push(c = { nome: cidade, igrejas: [] });
    c.igrejas.push({ nome, bairro, link: `/paroquia/${uf.toLowerCase()}/x/${nome}`, horarios: horas.map(hora => ({ hora, nota: '' })) });
    d.total++; u.total++;
  }
  return { geradoEm: '2026-12-30T12:00:00Z', ano: 2026, dias };
}

describe('MissasEspeciaisComponent', () => {
  let search: jasmine.Spy;
  let enderecos: jasmine.Spy;
  let base: any[];
  let query: Record<string, string>;
  let responder: ((f: any) => any) | null;
  let posicao: () => Promise<any>;

  /** Imita a API: igrejas com missa especial na data, 404 quando não há nenhuma. */
  const api = (f: any) => {
    const achadas = base.filter(ig => ig.missas.some((m: any) => m.tipoRecorrencia === 3 && m.data === f.Data));
    const de = (f['Paginacao.PageIndex'] - 1) * f['Paginacao.PageSize'];
    if (de >= achadas.length) throw { status: 404 };
    return { data: { totalItems: achadas.length, items: achadas.slice(de, de + f['Paginacao.PageSize']) } };
  };

  function criar(agora = brasilia('2026-12-30T12:00')) {
    jasmine.clock().install();
    jasmine.clock().mockDate(agora);
    search = jasmine.createSpy('searchByFilters').and.callFake((f: any) => {
      try { return of((responder ?? api)(f)); } catch (e) { return throwError(() => e); }
    });
    enderecos = jasmine.createSpy('addressRange').and.returnValue(of({ data: { SP: { 'São Paulo': {}, 'Sem Missa': {} } } }));
    spyOn(window, 'fetch').and.returnValue(new Promise(() => {})); // cada teste entrega a lista com onLista()
    TestBed.configureTestingModule({
      imports: [MissasEspeciaisComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideHttpClient(), provideHttpClientTesting(),
        { provide: ChurchesService, useValue: { searchByFilters: search, addressRange: enderecos } },
        { provide: GeolocationService, useValue: {
          obterPosicaoAtual: () => posicao(), reverseGeocode: () => Promise.resolve({ 'ISO3166-2-lvl4': 'BR-SP' }),
        } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } },
      ],
    });
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const f = TestBed.createComponent(MissasEspeciaisComponent);
    f.detectChanges();
    return f;
  }

  const agenda = (c: MissasEspeciaisComponent) => c.celebracoes.map(x => `${x.data.slice(5)} ${x.hora} ${x.igreja}`);
  const url = () => (TestBed.inject(Router).navigate as jasmine.Spy).calls.mostRecent().args[1].queryParams;
  const texto = (f: any): string => f.nativeElement.textContent.replace(/\s+/g, ' ');
  const rotulos = (xs: { label: string }[]) => xs.map(x => x.label);

  beforeEach(() => { base = []; query = {}; responder = null; posicao = () => Promise.resolve(SP); });
  afterEach(() => jasmine.clock().uninstall());

  describe('ordem', () => {
    it('data, depois hora, depois nome, com a igreja em cada um dos seus horários', () => {
      query = { uf: 'SP', cidade: 'São Paulo' };
      base = [igreja(1, 'B', [...esp(D01, '07:00', '18:00'), ...esp(D31, '20:00', '08:00')]),
        igreja(2, 'Ágata', esp(D31, '20:00')), igreja(3, 'C', esp(D01, '00:00'))];
      const f = criar(); f.detectChanges();
      expect(agenda(f.componentInstance)).toEqual(['12-31 08:00 B', '12-31 20:00 Ágata', '12-31 20:00 B', '01-01 00:00 C', '01-01 07:00 B', '01-01 18:00 B']);
      const el: HTMLElement = f.nativeElement;
      expect([...el.querySelectorAll('.me__dia-titulo')].map(e => e.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
        'quinta-feira, 31 de dezembro Véspera de Ano-Novo', 'sexta-feira, 1º de janeiro Santa Maria, Mãe de Deus']);
      expect([...el.querySelectorAll('.me__dia')].map(d => [...d.querySelectorAll('.me__hora')].map(h => h.textContent!.trim())))
        .toEqual([['08h00', '20h00'], ['00h00', '07h00', '18h00']]);
    });

    it('perto de mim também é cronológico, com a distância e sem a posição na URL', async () => {
      query = { perto: '1', uf: 'SP', cidade: 'Itu' };
      base = [igreja(1, 'Ao lado', esp(D31, '20:00')), igreja(2, 'A 5 km', esp(D31, '18:00'), { latitude: SP.lat + 0.045 }),
        igreja(3, 'Campinas', esp(D31, '08:00'), { latitude: -22.9, longitude: -47.06 }), igreja(4, 'Sem posição', esp(D31, '08:00'), { latitude: null })];
      const f = criar(); await f.whenStable();
      const c = f.componentInstance;
      expect(agenda(c)).toEqual(['12-31 18:00 A 5 km', '12-31 20:00 Ao lado']);
      expect(c.haForaDoRaio).toBeTrue();
      expect(RAIO_PERTO_KM).toBe(30);
      expect(search.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ Ordenacao: 2, Lat: SP.lat, Uf: 'SP' }));
      expect(url().perto).toBe('1');
      expect([c.uf, c.cidade]).toEqual([null, null]);
      expect(JSON.stringify(url())).not.toContain('-23');
      f.detectChanges();
      expect(texto(f)).toContain('Sé · São Paulo/SP · 5 km');
    });
  });

  describe('missas passadas', () => {
    it('somem no próprio dia; as futuras ficam', () => {
      query = { uf: 'SP', cidade: 'São Paulo' };
      base = [igreja(1, 'Só cedo', esp(D31, '08:00')), igreja(2, 'Cedo e noite', esp(D31, '08:00', '19:00'))];
      const f = criar(brasilia('2026-12-31T15:00')); f.detectChanges();
      expect(agenda(f.componentInstance)).toEqual(['12-31 19:00 Cedo e noite']);
      expect(texto(f)).not.toContain('Só cedo');
    });

    it('à 0h30 de 1º/01 só existe a data de 1º/01', () => {
      query = { uf: 'SP', cidade: 'São Paulo' };
      base = [igreja(1, 'A', [...esp(D31, '23:00'), ...esp(D01, '07:00')])];
      const c = criar(brasilia('2027-01-01T00:30')).componentInstance;
      expect(c.datas.map(d => d.iso)).toEqual([D01]);
      expect(agenda(c)).toEqual(['01-01 07:00 A']);
    });

    it('usa a hora do estado: às 19h30 de Brasília, a das 19h em Manaus ainda vai começar', () => {
      query = { uf: 'AM', cidade: 'Manaus' };
      base = [igreja(1, 'Manaus', esp(D31, '18:00', '19:00'), { uf: 'AM', localidade: 'Manaus' })];
      expect(agenda(criar(brasilia('2026-12-31T19:30')).componentInstance)).toEqual(['12-31 19:00 Manaus']);
    });

    it('sem horário: fica no fim do dia como "Horário a confirmar"', () => {
      query = { uf: 'SP', cidade: 'São Paulo' };
      base = [igreja(1, 'A', [{ tipoRecorrencia: 3, data: D31, horario: null }]), igreja(2, 'B', esp(D31, '22:00'))];
      const f = criar(brasilia('2026-12-31T15:00')); f.detectChanges();
      expect(agenda(f.componentInstance)).toEqual(['12-31 22:00 B', '12-31  A']);
      expect(texto(f)).toContain('Horário a confirmar');
    });

    it('página aberta: a missa some sozinha quando começa', () => {
      query = { uf: 'SP', cidade: 'São Paulo' };
      base = [igreja(1, 'A', esp(D31, '19:00', '21:00'))];
      const c = criar(brasilia('2026-12-31T18:59')).componentInstance;
      expect(c.celebracoes.length).toBe(2);
      jasmine.clock().tick(2 * RELOGIO_MS);
      expect(agenda(c)).toEqual(['12-31 21:00 A']);
      expect(search).toHaveBeenCalledTimes(2); // uma por data, sem voltar à API
    });

    it('link para data que passou: avisa, não chama a API e oferece as próximas', () => {
      query = { uf: 'SP', cidade: 'São Paulo', data: '12-24' };
      const f = criar(); f.detectChanges();
      expect(f.componentInstance.estado).toBe('encerrada');
      expect(search).not.toHaveBeenCalled();
      expect([...f.nativeElement.querySelectorAll('.me__data')].map((e: any) => e.textContent.replace(/\s+/g, ' ').trim()))
        .toEqual(['Próximas datas', '31/12 quinta', '01/01 sexta']);
      f.componentInstance.escolherData(null);
      expect(search).toHaveBeenCalledTimes(2);
    });

    it('quando a última da data começa, diz que já aconteceram (e não que faltam horários)', () => {
      query = { uf: 'SP', cidade: 'São Paulo', data: '12-31' };
      base = [igreja(1, 'A', [...esp(D31, '19:00'), ...esp(D01, '09:00')])];
      const f = criar(brasilia('2026-12-31T18:59')); f.detectChanges();
      expect(f.componentInstance.estado).toBe('ok');
      jasmine.clock().tick(2 * RELOGIO_MS); f.detectChanges();
      expect(f.componentInstance.estado).toBe('encerrada');
      expect(texto(f)).toContain('As Missas de 31/12 em São Paulo já aconteceram.');
      expect(texto(f)).toContain('Ver próximas datas');
      f.componentInstance.escolherData(null);
      expect(agenda(f.componentInstance)).toEqual(['01-01 09:00 A']);
    });

    it('noite de 1º/01, tudo encerrado: avisa e leva às regulares, sem oferecer outra data', () => {
      query = { uf: 'SP', cidade: 'São Paulo' };
      base = [igreja(1, 'A', esp(D01, '19:00'))];
      const f = criar(brasilia('2027-01-01T22:00')); f.detectChanges();
      expect(texto(f)).toContain('As Missas especiais em São Paulo já aconteceram.');
      expect(texto(f)).toContain('Ver Missas regulares em São Paulo');
      expect(texto(f)).not.toContain('Ver próximas datas');
    });

    it('noite de 1º/01 sem local escolhido: não pede estado e cidade que já não existem', () => {
      const f = criar(brasilia('2027-01-01T22:00'));
      f.componentInstance.onLista(lista([D01, 'SP', 'Itu', 'Centro', 'A', '19:00'])); f.detectChanges();
      expect(f.componentInstance.ufs).toEqual([]);
      expect(texto(f)).toContain('As Missas especiais já aconteceram.');
      expect(f.nativeElement.querySelector('.me__vazio').hidden).toBeTrue(); // "Escolha o estado e a cidade"
    });

    it('lista de outro ano não vira "já aconteceram" na temporada seguinte: usa os endereços da API', () => {
      const f = criar(brasilia('2027-11-25T10:00'));
      f.componentInstance.onLista(lista([D01, 'SP', 'Itu', 'Centro', 'A', '19:00'])); f.detectChanges();
      expect(f.componentInstance.datas.map(d => d.iso)).toEqual(['2027-12-24', '2027-12-25']);
      expect(f.componentInstance.estado).toBe('inicial');
      expect(enderecos).toHaveBeenCalled();
      expect(f.componentInstance.ufs.length).toBe(27);
    });

    it('localizando: mostra as datas e esconde o convite para escolher a cidade', () => {
      query = { perto: '1' };
      posicao = () => new Promise(() => {});
      const f = criar(); f.detectChanges();
      expect(f.componentInstance.estado).toBe('localizando');
      expect(f.componentInstance.datas.length).toBe(2);
      expect(f.nativeElement.querySelector('.me__vazio').hidden).toBeTrue();
    });

    it('depois da temporada as datas são futuras, com caminho para a busca regular', () => {
      query = { uf: 'SP' };
      const f = criar(brasilia('2027-01-03T12:00')); f.detectChanges();
      expect(f.componentInstance.estado).toBe('futura');
      expect(search).not.toHaveBeenCalled();
      expect(texto(f)).toContain('busca de Missas regulares');
      expect(texto(f)).toContain('Não há Missas especiais por vir no momento.');
      expect(f.nativeElement.querySelector('.me__filtros, .me__datas')).toBeNull(); // nada para escolher
    });
  });

  describe('filtros', () => {
    const L = () => lista(
      [D31, 'SP', 'São Paulo', 'Sé', 'A', '18:00'], [D31, 'SP', 'Itu', 'Centro', 'Manhã', '08:00'],
      [D01, 'SP', 'Santos', 'Gonzaga', 'B', '09:00'], [D31, 'AM', 'Manaus', 'Centro', 'C', '19:00']);

    it('só estados e cidades com celebração, sem consultar os endereços', () => {
      query = { uf: 'SP' };
      const c = criar().componentInstance;
      c.onLista(L());
      expect(rotulos(c.ufs)).toEqual(['Amazonas', 'São Paulo']);
      expect(rotulos(c.cidades)).toEqual(['Itu', 'Santos', 'São Paulo']);
      expect(enderecos).not.toHaveBeenCalled();
    });

    it('as opções acompanham a data e o relógio', () => {
      query = { uf: 'SP' };
      const c = criar(brasilia('2026-12-31T12:00')).componentInstance;
      c.onLista(L());
      expect(rotulos(c.cidades)).toEqual(['Santos', 'São Paulo']); // Itu já aconteceu
      c.escolherData(c.datas[1]);
      expect(rotulos(c.cidades)).toEqual(['Santos']);
      expect(rotulos(c.ufs)).toEqual(['São Paulo']);
    });

    it('bairros: só os com celebração futura na data, sem repetir', () => {
      query = { uf: 'SP', cidade: 'São Paulo' };
      const b = (bairro: any) => ({ bairro });
      base = [igreja(1, 'A', esp(D31, '18:00'), b('Sé')), igreja(2, 'B', esp(D31, '20:00'), b('SÉ')), igreja(3, 'C', esp(D31, '08:00'), b('Passou')),
        igreja(4, 'D', esp(D01, '08:00'), b('Água Branca')), igreja(5, 'E', esp(D31, '20:00'), b(null)),
        igreja(6, 'F', [{ tipoRecorrencia: 0, diaSemana: 4, horario: '19:00:00' }], b('Só regular'))];
      const c = criar(brasilia('2026-12-31T12:00')).componentInstance;
      expect(rotulos(c.bairros)).toEqual(['Água Branca', 'Sé']);
      c.escolherData(c.datas[0]);
      expect(rotulos(c.bairros)).toEqual(['Sé']);
    });

    it('bairro filtra sem voltar à API; bairro sem celebração sai do filtro', () => {
      query = { uf: 'SP', cidade: 'São Paulo', bairro: 'se' };
      base = [igreja(1, 'A', esp(D31, '18:00')), igreja(2, 'B', [...esp(D31, '08:00'), ...esp(D01, '08:00')], { bairro: 'Lapa' })];
      const c = criar().componentInstance;
      expect(agenda(c)).toEqual(['12-31 18:00 A']);
      expect(url()).toEqual(jasmine.objectContaining({ uf: 'SP', cidade: 'São Paulo', bairro: 'Sé' }));
      const pedidos = search.calls.count();
      c.escolherData(c.datas[1]);
      expect(c.bairro).toBeNull();
      expect(agenda(c)).toEqual(['01-01 08:00 B']);
      expect(search.calls.count()).toBe(pedidos);
    });

    it('estado inteiro e nome no país: ordem cronológica pela lista, sem a API', () => {
      query = { uf: 'SP' };
      const c = criar().componentInstance;
      expect(c.estado).toBe('carregando');
      c.onLista(L());
      expect(agenda(c)).toEqual(['12-31 08:00 Manhã', '12-31 18:00 A', '01-01 09:00 B']);
      c.uf = null; c.onUf();
      expect(c.estado).toBe('inicial');
      c.nome = 'ma'; c.onNome(); jasmine.clock().tick(ESPERA_NOME_MS);
      expect(c.estado).toBe('inicial'); // menos de 3 letras
      c.nome = 'manha'; c.onNome(); jasmine.clock().tick(ESPERA_NOME_MS - 1);
      expect(c.estado).toBe('inicial');
      jasmine.clock().tick(1);
      expect(agenda(c)).toEqual(['12-31 08:00 Manhã']);
      expect(search).not.toHaveBeenCalled();
    });

    it('sem a lista: cidades dos endereços e busca pela API; ampla demais pede a cidade', () => {
      query = { uf: 'SP', nome: 'N. Sra. Aparecida' };
      base = [igreja(1, 'Paróquia Nossa Senhora Aparecida', esp(D31, '18:00'))];
      const c = criar().componentInstance;
      c.onLista(null);
      expect(rotulos(c.cidades)).toEqual(['São Paulo', 'Sem Missa']);
      expect(search.calls.mostRecent().args[0].Nome).toBe('Nossa Senhora Aparecida');
      expect(c.celebracoes.length).toBe(1);
      responder = () => ({ data: { totalItems: 5000, items: base } });
      c.nome = ''; c.buscar();
      expect(c.estado).toBe('refinar');
    });

    it('campos: bairro desativado sem cidade, ativo com ela', async () => {
      query = { uf: 'SP' };
      base = [igreja(1, 'A', esp(D31, '20:00'))];
      const f = criar();
      const campo = () => f.debugElement.queryAll(By.directive(Select)).map(d => d.componentInstance as Select).find(x => x.ariaLabel === 'Bairro')!;
      await f.whenStable();
      expect(campo().disabled).toBeTrue();
      f.componentInstance.cidade = 'São Paulo'; f.componentInstance.onCidade();
      f.detectChanges(); await f.whenStable();
      expect(campo().disabled).toBeFalse();
    });
  });

  it('pede à API só especiais, por data, e nunca mostra missa regular', () => {
    query = { uf: 'SP', cidade: 'São Paulo' };
    base = [igreja(1, 'A', [{ tipoRecorrencia: 0, diaSemana: 4, horario: '07:00:00' }, ...esp(D31, '18:00')])];
    const c = criar().componentInstance;
    expect(search.calls.allArgs().map(([p]) => [p.Data, p.SomenteEspeciais, p.Uf, p.Localidade])).toEqual([
      [D31, true, 'SP', 'São Paulo'], [D01, true, 'SP', 'São Paulo']]);
    expect(agenda(c)).toEqual(['12-31 18:00 A']);
  });

  it('cidade grande: junta as páginas da API e pagina na tela, voltando ao começo ao filtrar', () => {
    query = { uf: 'SP', cidade: 'São Paulo', pagina: '2' };
    base = Array.from({ length: 70 }, (_, i) => igreja(i + 1, `I${String(i + 1).padStart(3, '0')}`, esp(D31, '20:00')));
    const f = criar(); const c = f.componentInstance; f.detectChanges();
    expect(c.celebracoes.length).toBe(70);
    expect(c.pagina).toBe(2);
    expect(c.totalPaginas).toBe(3);
    expect(c.dias[0].horas[0].itens[0].igreja).toBe('I031');
    expect(f.nativeElement.querySelectorAll('.me__igreja').length).toBe(PAGE_SIZE);
    c.irParaPagina(3);
    expect(url().pagina).toBe(3);
    expect(c.dias[0].horas[0].itens.length).toBe(10);
    c.nome = 'I00'; c.buscar();
    expect([c.pagina, c.celebracoes.length, url().pagina]).toEqual([1, 9, null]);
    c.nome = ''; c.buscar(99);
    expect(c.pagina).toBe(1);
  });

  it('sem resultado: mensagem com o local e a busca de Missas regulares da cidade', () => {
    query = { uf: 'SP', cidade: 'Itu' };
    const f = criar(); f.detectChanges();
    expect(f.componentInstance.estado).toBe('vazio');
    expect(texto(f)).toContain('Não encontramos Missas especiais em Itu.');
    const a = [...f.nativeElement.querySelectorAll('a')].find((x: any) => x.textContent.includes('Missas regulares em Itu')) as HTMLAnchorElement;
    expect(a.getAttribute('href')).toBe('/?uf=SP&cidade=Itu');
  });

  it('falha da API vira erro, e tentar de novo busca outra vez', () => {
    query = { uf: 'SP', cidade: 'São Paulo' };
    base = [igreja(1, 'A', esp(D31, '18:00'))];
    responder = () => { throw { status: 0 }; };
    const c = criar().componentInstance;
    expect(c.estado).toBe('erro');
    responder = null;
    c.buscar();
    expect(c.estado).toBe('ok');
  });

  it('localização negada: avisa e volta para a escolha de cidade', async () => {
    query = { perto: '1' };
    posicao = () => Promise.reject(new ErroGeolocalizacao('negada', 1));
    const f = criar(); await f.whenStable();
    expect(f.componentInstance.modo).toBe('cidade');
    expect(f.componentInstance.mensagemGeo).toContain('bloqueada');
    expect(f.componentInstance.estado).toBe('inicial');
  });
});
