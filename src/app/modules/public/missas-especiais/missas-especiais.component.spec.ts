import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, ActivatedRoute, convertToParamMap } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { of, throwError } from 'rxjs';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { MissasEspeciaisComponent, RAIO_PERTO_KM } from './missas-especiais.component';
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

  beforeEach(() => { resposta = []; query = {}; respostaPorPagina = null; });
  afterEach(() => jasmine.clock().uninstall());

  it('pede à API só especiais na data, para as quatro datas', () => {
    query = { uf: 'SP' };
    const c = criar().componentInstance;
    const esperadas = ['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01'];
    c.evento.datas.forEach((d, i) => {
      c.escolherData(d);
      const p = search.calls.mostRecent().args[0];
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
    const p = search.calls.mostRecent().args[0];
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
    const p = search.calls.mostRecent().args[0];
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

  it('capela aparece como capela ligada à matriz', () => {
    query = { uf: 'SP', data: '12-24' };
    resposta = [igreja(5, 'Capela N. Sra.', [{ tipoRecorrencia: 3, data: '2026-12-24', horario: '19:00:00' }],
      { tipoIgreja: 2, igrejaPaiNome: 'Paróquia São José' })];
    const c = criar().componentInstance;
    expect(c.itens[0].subtitulo).toBe('Capela · ligada a Paróquia São José');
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

  it('mais de 50 resultados: mostra o total e carrega a próxima página', () => {
    query = { uf: 'SP', cidade: 'São Paulo', data: '12-24' };
    const especial = [{ tipoRecorrencia: 3, data: '2026-12-24', horario: '20:00:00' }];
    respostaPorPagina = (f: any) => {
      const pag = f['Paginacao.PageIndex'];
      const n = pag === 1 ? 50 : 10;
      return { data: { totalItems: 60, items: Array.from({ length: n }, (_, i) => igreja(pag * 100 + i, `I${i}`, especial)) } };
    };
    const f = criar();
    const c = f.componentInstance;
    expect(c.itens.length).toBe(50);
    expect(c.temMais).toBeTrue();
    expect(f.nativeElement.textContent).toContain('mostrando 50 de 60');
    c.carregarMais();
    expect(search.calls.mostRecent().args[0]['Paginacao.PageIndex']).toBe(2);
    expect(c.itens.length).toBe(60);
    expect(c.temMais).toBeFalse();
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
    expect(search.calls.mostRecent().args[0].Ordenacao).toBe(2);
    expect(c.itens.length).toBe(49);
    expect(c.foraDoRaio).toBe(1);
    expect(c.temMais).toBeFalse();
  });

  it('em 26/12 a data padrão já é 31/12', () => {
    query = { uf: 'SP' };
    const c = criar(new Date('2026-12-26T12:00:00')).componentInstance;
    expect(c.dataSel.chave).toBe('12-31');
    expect(search.calls.mostRecent().args[0].Data).toBe('2026-12-31');
  });
});
