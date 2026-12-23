import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, ActivatedRoute, convertToParamMap } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { By } from '@angular/platform-browser';
import { Select } from 'primeng/select';
import { of, throwError } from 'rxjs';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ESPERA_NOME_MS, MissasEspeciaisComponent, PAGE_SIZE, RAIO_PERTO_KM } from './missas-especiais.component';
import { ChurchesService } from '../../../core/services/churches.service';
import { GeolocationService } from '../../../core/services/geolocation.service';

const SP = { lat: -23.55, lng: -46.63 };

function igreja(id: number, nome: string, missas: any[], extra: any = {}) {
  return {
    id, nome, slug: `ig-${id}`, missas, tipoIgreja: 1,
    endereco: { uf: 'SP', localidade: 'São Paulo', cidadeSlug: 'sao-paulo', bairro: 'Sé', latitude: SP.lat, longitude: SP.lng },
    ...extra,
  };
}

describe('MissasEspeciaisComponent', () => {
  let search: jasmine.Spy;
  let resposta: any[];
  let query: Record<string, string>;
  let respostaPorPagina: ((f: any) => any) | null;

  function criar(agora = new Date('2026-12-21T12:00:00')) {
    jasmine.clock().install();
    jasmine.clock().mockDate(agora);
    search = jasmine.createSpy('searchByFilters').and.callFake((f: any) => {
      try { return of(respostaPorPagina ? respostaPorPagina(f) : { data: { items: resposta } }); }
      catch (e) { return throwError(() => e); }
    });
    TestBed.configureTestingModule({
      imports: [MissasEspeciaisComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideHttpClient(), provideHttpClientTesting(),
        { provide: ChurchesService, useValue: { searchByFilters: search, addressRange: () => of({ data: { SP: { 'São Paulo': {} } } }) } },
        { provide: GeolocationService, useValue: {
          obterPosicaoAtual: () => Promise.resolve(SP),
          reverseGeocode: () => Promise.resolve({ 'ISO3166-2-lvl4': 'BR-SP' }),
        } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } },
      ],
    });
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const f = TestBed.createComponent(MissasEspeciaisComponent);
    f.detectChanges();
    return f;
  }

  const ultima = (): any => search.calls.mostRecent().args[0];
  const nomes = (c: MissasEspeciaisComponent) => c.itens.map(i => i.igreja.nome);
  const especialAs = (...horas: string[]) => horas.map(h => ({ tipoRecorrencia: 3, data: '2026-12-24', horario: `${h}:00` }));

  beforeEach(() => { resposta = []; query = {}; respostaPorPagina = null; });
  afterEach(() => jasmine.clock().uninstall());

  it('pede à API só especiais na data, para as quatro datas', () => {
    query = { uf: 'SP' };
    const c = criar().componentInstance;
    const esperadas = ['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01'];
    c.evento.datas.forEach((d, i) => {
      c.escolherData(d);
      const p = ultima();
      expect(p.Data).toBe(esperadas[i]);
      expect(p.SomenteEspeciais).toBeTrue();
      expect(p.Uf).toBe('SP');
    });
  });

  it('nunca mostra missa regular como especial', () => {
    query = { uf: 'SP', data: '12-24' };
    resposta = [
      igreja(1, 'Só regular (defesa)', [{ tipoRecorrencia: 0, diaSemana: 4, horario: '19:00:00' }]),
      igreja(2, 'Especial', [
        { tipoRecorrencia: 0, diaSemana: 4, horario: '07:00:00' },
        { tipoRecorrencia: 3, data: '2026-12-24', horario: '22:00:00', nome: 'Missa do Galo' },
        { tipoRecorrencia: 3, data: '2026-12-24', horario: '18:00:00' },
      ]),
    ];
    const c = criar().componentInstance;
    expect(c.itens.map(i => i.igreja.nome)).toEqual(['Especial']);
    expect(c.itens[0].proxima.missa!.horario).toBe('18:00:00');
    expect(c.itens[0].proxima.outrosHorarios).toEqual(['22h']);
  });

  it('cidade e UF vão para a API e para a URL compartilhável', () => {
    query = { uf: 'SP', cidade: 'São Paulo', data: '12-25' };
    criar();
    const p = ultima();
    expect(p.Localidade).toBe('São Paulo');
    expect(p.Data).toBe('2026-12-25');
    const nav = (TestBed.inject(Router).navigate as jasmine.Spy).calls.mostRecent().args[1];
    expect(nav.queryParams).toEqual(jasmine.objectContaining({ data: '12-25', uf: 'SP', cidade: 'São Paulo' }));
  });

  it('GPS: ordena por proximidade, descarta além do raio e não põe a posição na URL', async () => {
    query = { perto: '1', data: '12-24' };
    const longe = igreja(3, 'Campinas', [{ tipoRecorrencia: 3, data: '2026-12-24', horario: '20:00:00' }]);
    longe.endereco.latitude = -22.9; longe.endereco.longitude = -47.06;
    resposta = [igreja(4, 'Sé', [{ tipoRecorrencia: 3, data: '2026-12-24', horario: '20:00:00' }]), longe];
    const f = criar();
    await f.whenStable();
    const c = f.componentInstance;
    const p = ultima();
    expect(p.Ordenacao).toBe(2);
    expect(p.Lat).toBe(SP.lat);
    expect(p.Localidade).toBeUndefined();
    expect(c.itens.map(i => i.igreja.nome)).toEqual(['Sé']);
    expect(c.foraDoRaio).toBe(1);
    expect(RAIO_PERTO_KM).toBe(30);
    const nav = (TestBed.inject(Router).navigate as jasmine.Spy).calls.mostRecent().args[1];
    expect(nav.queryParams.perto).toBe('1');
    expect(JSON.stringify(nav.queryParams)).not.toContain('-23');
  });

  it('lista vazia vira estado vazio com aviso de atualização', () => {
    query = { uf: 'SP', data: '12-31' };
    const f = criar();
    expect(f.componentInstance.estado).toBe('vazio');
    expect(f.nativeElement.textContent).toContain('está sendo atualizada');
  });

  it('404 da API (sem resultado) vira estado vazio, não erro', () => {
    query = { uf: 'SP', data: '12-24' };
    respostaPorPagina = () => { throw { status: 404 }; };
    const f = criar();
    expect(f.componentInstance.estado).toBe('vazio');
  });

  it('falha de rede vira estado de erro', () => {
    query = { uf: 'SP', data: '12-24' };
    respostaPorPagina = () => { throw { status: 0 }; };
    const f = criar();
    expect(f.componentInstance.estado).toBe('erro');
  });

  it('o card não mostra o tipo da igreja', () => {
    query = { uf: 'SP', data: '12-24' };
    resposta = [igreja(5, 'N. Sra. Aparecida', especialAs('19:00'), { tipoIgreja: 4, igrejaPaiNome: 'Paróquia São José' })];
    const texto = criar().nativeElement.querySelector('app-church-result-card').textContent;
    expect(texto).toContain('N. Sra. Aparecida');
    expect(texto).not.toMatch(/Santuário|Paróquia/);
  });

  it('data passada (24/12 visto em 26/12) é encerrada e não chama a API', () => {
    query = { uf: 'SP', data: '12-24' };
    const c = criar(new Date('2026-12-26T12:00:00')).componentInstance;
    expect(c.estado).toBe('encerrada');
    expect(search).not.toHaveBeenCalled();
  });

  it('depois do período (03/01) a página já aponta para o Natal seguinte, ainda futuro', () => {
    query = { uf: 'SP', data: '12-24' };
    const c = criar(new Date('2027-01-03T12:00:00')).componentInstance;
    expect(c.isoSel).toBe('2027-12-24');
    expect(c.estado).toBe('futura');
    expect(search).not.toHaveBeenCalled();
  });

  it('01/01 antes de estar consultável é futura, não encerrada, e não chama a API', () => {
    query = { uf: 'SP', data: '01-01' };
    const f = criar(new Date('2026-12-01T12:00:00'));
    expect(f.componentInstance.estado).toBe('futura');
    expect(f.componentInstance.dataPassou(f.componentInstance.evento.datas[3])).toBeFalse();
    expect(f.nativeElement.textContent).toContain('ainda não estão disponíveis');
    expect(search).not.toHaveBeenCalled();
  });

  const paginada = (total: number, tamanho: number) => (f: any) => {
    const de = (f['Paginacao.PageIndex'] - 1) * tamanho;
    if (de >= total) throw { status: 404 };
    return { data: { totalItems: total, items: Array.from({ length: Math.min(tamanho, total - de) }, (_, i) => igreja(de + i + 1, `I${String(de + i + 1).padStart(3, '0')}`, especialAs('20:00'))) } };
  };
  const paginaNaUrl = () => (TestBed.inject(Router).navigate as jasmine.Spy).calls.mostRecent().args[1].queryParams.pagina;

  it('estado inteiro: cada página vem da API e substitui a anterior', () => {
    query = { uf: 'SP', data: '12-24' };
    respostaPorPagina = paginada(30, 20);
    const f = criar();
    const c = f.componentInstance;
    expect(f.nativeElement.textContent).toMatch(/30 igrejas com celebrações em São Paulo\s+· mostrando 1 a 20/);
    expect(f.nativeElement.textContent).toMatch(/Página 1 de 2/);
    c.irParaPagina(2);
    f.detectChanges();
    expect(ultima()['Paginacao.PageIndex']).toBe(2);
    expect(c.itens.map(i => i.igreja.id)).toEqual([21, 22, 23, 24, 25, 26, 27, 28, 29, 30]);
    expect(f.nativeElement.textContent).toMatch(/mostrando 21 a 30/);
    expect(c.temProxima).toBeFalse();
    expect(paginaNaUrl()).toBe(2);
  });

  it('cidade: páginas de 20 sem voltar à API; filtrar volta à página 1', () => {
    query = { uf: 'SP', cidade: 'São Paulo', data: '12-24' };
    respostaPorPagina = paginada(60, 50);
    const f = criar();
    const c = f.componentInstance;
    const vistos = [...nomes(c)];
    c.irParaPagina(2); vistos.push(...nomes(c));
    c.irParaPagina(3); vistos.push(...nomes(c));
    expect(new Set(vistos).size).toBe(60);
    expect(c.temProxima).toBeFalse();
    expect(search).toHaveBeenCalledTimes(2);
    c.nome = 'I00'; c.buscar();
    expect(c.pagina).toBe(1);
    expect(c.itens.length).toBe(9);
    expect(paginaNaUrl()).toBeNull();
    f.detectChanges();
    expect(f.nativeElement.querySelector('.me__paginas')).toBeNull();
  });

  it('link com página: abre nela; além do fim ou inválida, abre na primeira', () => {
    query = { uf: 'SP', cidade: 'São Paulo', data: '12-24', pagina: '2' };
    respostaPorPagina = paginada(30, 50);
    const c = criar().componentInstance;
    expect(c.pagina).toBe(2);
    expect(c.itens.length).toBe(10);
    c.buscar(9);
    expect(c.pagina).toBe(1);
    expect(c.itens.length).toBe(20);
  });

  it('estado inteiro: link com página além do fim abre na primeira', () => {
    query = { uf: 'SP', data: '12-24', pagina: '9' };
    respostaPorPagina = paginada(30, 20);
    const c = criar().componentInstance;
    expect(c.pagina).toBe(1);
    expect(c.itens.length).toBe(20);
  });

  it('falha ao trocar de página mantém a lista e avisa', () => {
    query = { uf: 'SP', data: '12-24' };
    respostaPorPagina = f => { if (f['Paginacao.PageIndex'] === 2) throw { status: 500 }; return paginada(30, 20)(f); };
    const f = criar();
    f.componentInstance.irParaPagina(2);
    f.detectChanges();
    expect(f.componentInstance.pagina).toBe(1);
    expect(f.componentInstance.itens.length).toBe(20);
    expect(f.nativeElement.textContent).toContain('Não foi possível abrir a página');
  });

  it('perto de mim: próxima página sem igreja no raio mantém a atual e encerra', () => {
    query = { uf: 'SP', data: '12-24' };
    const longe = { endereco: { uf: 'SP', localidade: 'Campinas', cidadeSlug: 'campinas', bairro: 'C', latitude: -22.9, longitude: -47.06 } };
    respostaPorPagina = f => f['Paginacao.PageIndex'] === 1 ? paginada(40, 20)(f) : { data: { totalItems: 40, items: [igreja(99, 'Longe', especialAs('20:00'), longe)] } };
    const c = criar().componentInstance;
    c.modo = 'perto'; c.lat = SP.lat; c.lng = SP.lng; c.buscar();
    expect(c.temProxima).toBeTrue();
    c.irParaPagina(2);
    expect(c.pagina).toBe(1);
    expect(c.itens.length).toBe(20);
    expect(c.temProxima).toBeFalse();
  });

  it('cidade: ordena por horário, com empate por nome', () => {
    query = { uf: 'SP', cidade: 'São Paulo', data: '12-24' };
    resposta = [igreja(1, 'A', especialAs('22:00')), igreja(2, 'C', especialAs('18:00')), igreja(3, 'B', especialAs('18:00', '07:00')), igreja(4, 'Ágata', especialAs('18:00'))];
    expect(nomes(criar().componentInstance)).toEqual(['B', 'Ágata', 'C', 'A']);
  });

  it('no próprio dia: destaca a próxima missa, e quem já começou vai para o fim, sem contagem', () => {
    query = { uf: 'SP', cidade: 'São Paulo', data: '12-24' };
    resposta = [igreja(1, 'Só cedo', especialAs('08:00')), igreja(2, 'Cedo e noite', especialAs('08:00', '19:00')), igreja(3, 'Tarde', especialAs('16:00'))];
    const f = criar(new Date('2026-12-24T15:00:00'));
    const c = f.componentInstance;
    expect(nomes(c)).toEqual(['Tarde', 'Cedo e noite', 'Só cedo']);
    expect(c.itens[1].proxima.missa!.horario).toBe('19:00:00');
    expect(c.itens[1].proxima.outrosHorarios).toEqual([]);
    const cards = Array.from(f.nativeElement.querySelectorAll('app-church-result-card')) as HTMLElement[];
    expect(cards[0].textContent).toContain('Começa em 1h');
    expect(cards[2].textContent).toContain('Já começou');
    expect(cards[2].textContent).not.toContain('Começa em');
  });

  it('página aberta há horas: nova busca usa a hora atual', () => {
    query = { uf: 'SP', cidade: 'São Paulo', data: '12-24' };
    resposta = [igreja(1, 'A', especialAs('08:00', '19:00'))];
    const c = criar(new Date('2026-12-24T07:00:00')).componentInstance;
    expect(c.itens[0].proxima.missa!.horario).toBe('08:00:00');
    jasmine.clock().mockDate(new Date('2026-12-24T12:00:00'));
    c.buscar();
    expect(c.itens[0].proxima.missa!.horario).toBe('19:00:00');
  });

  it('cidade: falha em uma página vira erro, e tentar de novo busca outra vez', () => {
    query = { uf: 'SP', cidade: 'São Paulo', data: '12-24' };
    let falhar = true;
    respostaPorPagina = (f: any) => {
      if (f['Paginacao.PageIndex'] === 2 && falhar) throw { status: 500 };
      return { data: { totalItems: 51, items: [igreja(f['Paginacao.PageIndex'], 'I', especialAs('20:00'))] } };
    };
    const c = criar().componentInstance;
    expect(c.estado).toBe('erro');
    falhar = false;
    c.buscar();
    expect(c.itens.length).toBe(2);
  });

  it('perto de mim: não pagina além do raio (ordem por distância)', () => {
    query = { uf: 'SP', data: '12-24' };
    const especial = [{ tipoRecorrencia: 3, data: '2026-12-24', horario: '20:00:00' }];
    const longe = { endereco: { uf: 'SP', localidade: 'Campinas', cidadeSlug: 'campinas', bairro: 'C', latitude: -22.9, longitude: -47.06 } };
    respostaPorPagina = () => ({ data: { totalItems: 80, items: [
      ...Array.from({ length: 49 }, (_, i) => igreja(i + 1, `P${i}`, especial)), igreja(99, 'Longe', especial, longe)] } });
    const c = criar().componentInstance;
    c.modo = 'perto'; c.lat = SP.lat; c.lng = SP.lng;
    c.buscar();
    expect(ultima().Ordenacao).toBe(2);
    expect(c.itens.length).toBe(49);
    expect(c.foraDoRaio).toBe(1);
    expect(c.temProxima).toBeFalse();
  });

  it('em 26/12 a data padrão já é 31/12', () => {
    query = { uf: 'SP' };
    const c = criar(new Date('2026-12-26T12:00:00')).componentInstance;
    expect(c.dataSel.chave).toBe('12-31');
    expect(ultima().Data).toBe('2026-12-31');
  });

  it('cidade: nome e bairro filtram sem voltar à API e vão para a URL', () => {
    query = { uf: 'SP', cidade: 'São Paulo', data: '12-24', bairro: 'Sé', nome: ' sao jose ' };
    const outroBairro = igreja(4, 'São José', especialAs('20:00')); outroBairro.endereco.bairro = 'Ipiranga';
    resposta = [igreja(1, 'Paróquia São José', especialAs('18:00', '21:00')), igreja(2, 'São Judas', especialAs('18:00')), igreja(3, 'Santa Rita', especialAs('20:00')), outroBairro];
    const c = criar().componentInstance;
    expect(c.itens.map(i => i.igreja.id)).toEqual([1]);
    const nav = (TestBed.inject(Router).navigate as jasmine.Spy).calls.mostRecent().args[1];
    expect(nav.queryParams).toEqual(jasmine.objectContaining({ bairro: 'Sé', nome: 'sao jose' }));
    c.limparFiltros();
    expect(c.itens.length).toBe(4);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('estado inteiro: nome vai para a API', () => {
    query = { uf: 'SP', data: '12-24', nome: ' São José ' };
    criar();
    expect(ultima()).toEqual(jasmine.objectContaining({ Nome: 'São José' }));
  });

  it('só o nome, sem estado: busca no país todo a partir de 3 letras', () => {
    const f = criar();
    const c = f.componentInstance;
    expect(f.nativeElement.querySelector('.me__nome-input')).not.toBeNull();
    c.nome = 'Sã'; c.onNome(); jasmine.clock().tick(ESPERA_NOME_MS);
    expect(search).not.toHaveBeenCalled();
    expect(c.estado).toBe('inicial');
    resposta = [igreja(1, 'São José', especialAs('20:00'))];
    c.nome = 'São'; c.onNome(); jasmine.clock().tick(ESPERA_NOME_MS);
    f.detectChanges();
    expect(ultima().Uf).toBeUndefined();
    expect(ultima().Nome).toBe('São');
    expect(f.nativeElement.textContent).toMatch(/1 igreja com celebração\s+no Brasil/);
    c.limparFiltros();
    expect(c.estado).toBe('inicial');
    expect(c.itens).toEqual([]);
  });

  it('só o nome no link: já abre buscando; escolher e limpar o estado refaz a busca', () => {
    query = { data: '12-25', nome: 'São José' };
    const c = criar().componentInstance;
    expect(ultima()).toEqual(jasmine.objectContaining({ Nome: 'São José', Data: '2026-12-25' }));
    expect(ultima().Uf).toBeUndefined();
    c.uf = 'MG'; c.onUf();
    expect(ultima()).toEqual(jasmine.objectContaining({ Uf: 'MG', Nome: 'São José' }));
    c.uf = null; c.onUf();
    expect(ultima().Uf).toBeUndefined();
    expect(c.estado).toBe('vazio');
  });

  it('digitar o nome enquanto localiza não interrompe a localização', () => {
    const c = criar().componentInstance;
    c.modo = 'perto'; c.estado = 'localizando';
    c.nome = 'São José'; c.buscar();
    expect(c.estado).toBe('localizando');
    expect(search).not.toHaveBeenCalled();
  });

  it('nome abreviado: a API recebe por extenso e o campo e a URL guardam o digitado', () => {
    query = { data: '12-24', nome: 'Igreja N. Sra. Aparecida' };
    const f = criar();
    f.detectChanges();
    expect(ultima().Nome).toBe('Nossa Senhora Aparecida');
    expect(f.componentInstance.nome).toBe('Igreja N. Sra. Aparecida');
    expect(f.nativeElement.textContent).toContain('Tente só o nome do santo');
  });

  it('"igreja s" sem estado ainda é curto demais: não chama a API', () => {
    const c = criar().componentInstance;
    c.nome = 'igreja s'; c.onNome(); jasmine.clock().tick(ESPERA_NOME_MS);
    expect(search).not.toHaveBeenCalled();
    expect(c.estado).toBe('inicial');
  });

  it('sem filtro, nada extra vai para a API; hora de link antigo é ignorada', () => {
    query = { uf: 'SP', data: '12-24', hora: 'noite', bairro: 'Sé' };
    const c = criar().componentInstance;
    const p = ultima();
    expect([p.Bairro, p.Nome, p.Horario, p.HorarioFim]).toEqual([undefined, undefined, undefined, undefined]);
    expect(p['Paginacao.PageSize']).toBe(20);
    expect(c.temFiltro).toBeFalse();
  });

  it('nome: busca uma vez só, depois da pausa na digitação', () => {
    query = { uf: 'SP', data: '12-24' };
    const c = criar().componentInstance;
    const antes = search.calls.count();
    c.nome = 'Sã'; c.onNome();
    jasmine.clock().tick(ESPERA_NOME_MS - 1);
    c.nome = 'São'; c.onNome();
    jasmine.clock().tick(ESPERA_NOME_MS - 1);
    expect(search.calls.count()).toBe(antes);
    jasmine.clock().tick(1);
    expect(search.calls.count()).toBe(antes + 1);
    expect(ultima().Nome).toBe('São');
  });

  it('bairros: junta todas as páginas da cidade, sem repetir e sem vazios', () => {
    query = { uf: 'SP', cidade: 'São Paulo', data: '12-24' };
    const com = (id: number, bairro: string | null) => { const i = igreja(id, `I${id}`, especialAs('20:00')); i.endereco.bairro = bairro as any; return i; };
    respostaPorPagina = (f: any) => ({ data: { totalItems: 60, items: f['Paginacao.PageIndex'] === 1
      ? [com(1, 'Sé'), com(2, 'Ipiranga'), com(3, null), com(4, 'SÉ')] : [com(5, 'Água Branca')] } });
    const c = criar().componentInstance;
    expect(c.bairros.map(b => b.label)).toEqual(['Água Branca', 'Ipiranga', 'Sé']);
    c.uf = 'RJ'; c.onUf();
    expect(c.bairros).toEqual([]);
  });

  it('bairro aparece desde o início: desativado sem cidade, ativo com cidade; não há filtro de horário', async () => {
    query = { uf: 'SP', data: '12-24' };
    resposta = [igreja(1, 'A', especialAs('20:00'))];
    const f = criar();
    const campo = () => f.debugElement.queryAll(By.directive(Select)).map(d => d.componentInstance as Select).find(x => x.ariaLabel === 'Bairro')!;
    await f.whenStable();
    expect(campo().disabled).toBeTrue();
    expect(f.nativeElement.textContent).toContain('Bairro (escolha a cidade)');
    f.componentInstance.cidade = 'São Paulo'; f.componentInstance.onCidade();
    f.detectChanges();
    await f.whenStable();
    expect(campo().disabled).toBeFalse();
    expect(f.nativeElement.querySelector('[aria-label="Horário"]')).toBeNull();
  });

  it('vazio com filtro oferece limpar, e limpar refaz a busca', () => {
    query = { uf: 'SP', cidade: 'São Paulo', data: '12-24', nome: 'xyz', bairro: 'Sé' };
    const f = criar();
    expect(f.nativeElement.textContent).toContain('Nenhuma igreja encontrada com esses filtros');
    f.componentInstance.limparFiltros();
    expect(f.componentInstance.temFiltro).toBeFalse();
    f.detectChanges();
    expect(f.nativeElement.textContent).not.toContain('com esses filtros');
  });

  it('trocar de "perto" para "cidade" refaz a busca sem a localização e sem o corte de raio', () => {
    query = { uf: 'SP', data: '12-24' };
    const c = criar().componentInstance;
    c.modo = 'perto'; c.lat = SP.lat; c.lng = SP.lng; c.buscar();
    c.escolherModo('cidade');
    expect(ultima().Lat).toBeUndefined();
    expect(ultima().Ordenacao).toBe(0);
  });

  it('perto de mim: para de paginar quando só restam igrejas sem coordenada', () => {
    query = { uf: 'SP', data: '12-24' };
    const sem = igreja(2, 'Sem coordenada', especialAs('20:00'));
    sem.endereco.latitude = null as any; sem.endereco.longitude = null as any;
    respostaPorPagina = () => ({ data: { totalItems: 80, items: [igreja(1, 'Perto', especialAs('20:00')), sem] } });
    const f = criar();
    const c = f.componentInstance;
    c.modo = 'perto'; c.lat = SP.lat; c.lng = SP.lng; c.buscar();
    expect(c.itens.map(i => i.igreja.nome)).toEqual(['Perto']);
    expect(c.temProxima).toBeFalse();
  });

  it('card mostra bairro e cidade; sem bairro, mostra a cidade', () => {
    query = { uf: 'SP', data: '12-24' };
    const semBairro = igreja(2, 'B', especialAs('20:00')); semBairro.endereco.bairro = null as any; semBairro.endereco.localidade = 'Campinas';
    resposta = [igreja(1, 'A', especialAs('20:00')), semBairro];
    const el: HTMLElement = criar().nativeElement;
    const linhas = Array.from(el.querySelectorAll('.city-card__bairro')).map(e => e.textContent!.replace(/\s+/g, ' ').trim());
    expect(linhas).toEqual(['Sé, São Paulo/SP', 'Campinas/SP']);
  });
});
