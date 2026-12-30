import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NatalListaComponent } from './natal-lista.component';
import { LISTA_NATAL_SERVIDOR, ListaNatal } from './natal-lista';
import { lerListaDoHtml } from './natal-lista-html';

const LISTA: ListaNatal = {
  geradoEm: '2026-12-23T12:00:00Z', ano: 2026,
  dias: [{
    data: '2026-12-31', total: 1,
    ufs: [{ uf: 'SP', total: 1, cidades: [{ nome: 'São Paulo', igrejas: [{
      nome: 'Paróquia São José', link: '/paroquia/sp/sao-paulo/sao-jose', bairro: 'Sé',
      horarios: [{ hora: '07:00', nota: '' }, { hora: '19:30', nota: 'Na capela' }],
    }] }] }],
  }],
};

describe('NatalListaComponent', () => {
  function criar(lista: ListaNatal) {
    TestBed.configureTestingModule({
      imports: [NatalListaComponent],
      providers: [provideRouter([]), { provide: LISTA_NATAL_SERVIDOR, useValue: lista }],
    });
    const f = TestBed.createComponent(NatalListaComponent);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }

  it('mostra igreja, cidade, bairro, horários, observação e link', () => {
    const el = criar(LISTA);
    const texto = el.textContent!.replace(/\s+/g, ' ');
    for (const t of ['Missa de Ano-Novo 2027', 'Missas de 31 de dezembro', 'São Paulo', 'Paróquia São José', 'Sé', '7h', '19h30', 'Na capela']) {
      expect(texto).toContain(t);
    }
    expect(el.querySelector('li a')!.getAttribute('href')).toBe('/paroquia/sp/sao-paulo/sao-jose');
  });

  it('não repete atributo de estilo em cada elemento, e o estilo continua valendo', () => {
    // Com a tag de verdade: o estilo é global e vale só dentro de <app-natal-lista>.
    @Component({ standalone: true, imports: [NatalListaComponent], template: '<app-natal-lista />' })
    class Pagina {}
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: LISTA_NATAL_SERVIDOR, useValue: LISTA }] });
    const f = TestBed.createComponent(Pagina);
    f.detectChanges();
    const el = f.nativeElement.querySelector('app-natal-lista') as HTMLElement;
    const atributos = [...el.querySelectorAll('*')].flatMap(e => [...e.attributes].map(a => a.name));
    expect(atributos.filter(n => n.startsWith('_ng'))).toEqual([]);
    expect(getComputedStyle(el).display).toBe('block');
    expect(getComputedStyle(el.querySelector('ul')!).listStyleType).toBe('none');
  });

  it('o dia 1º de janeiro sai como "1º de janeiro"', () => {
    const el = criar({ ...LISTA, dias: [{ ...LISTA.dias[0], data: '2027-01-01' }] });
    expect(el.querySelector('h3')!.textContent).toContain('Missas de 1º de janeiro');
  });

  it('ordena os estados pelo nome, não pela sigla', () => {
    const uf = (sigla: string) => ({ ...LISTA.dias[0].ufs[0], uf: sigla });
    const el = criar({ ...LISTA, dias: [{ ...LISTA.dias[0], ufs: [uf('RO'), uf('RS')] }] });
    expect([...el.querySelectorAll('.nl__uf summary')].map(s => s.textContent!.split('(')[0].trim()))
      .toEqual(['Rio Grande do Sul', 'Rondônia']);
  });

  it('relê do HTML exatamente os dados que desenhou (hidratação sem duplicar)', () => {
    const el = criar(LISTA);
    expect(lerListaDoHtml(el)).toEqual(LISTA);
  });

  it('no navegador, usa o HTML já desenhado, sem baixar o arquivo', () => {
    const servidor = criar(LISTA);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [NatalListaComponent], providers: [provideRouter([])] });
    const baixar = spyOn(window, 'fetch');
    const f = TestBed.createComponent(NatalListaComponent);
    f.nativeElement.innerHTML = servidor.innerHTML;
    f.componentInstance.ngOnInit();
    expect(f.componentInstance.lista).toEqual(LISTA);
    expect(baixar).not.toHaveBeenCalled();
  });

  it('entrega a lista completa à página e deixa na tela só o que falta acontecer', async () => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date('2026-12-31T12:00:00-03:00'));
    try {
      TestBed.configureTestingModule({
        imports: [NatalListaComponent],
        providers: [provideRouter([]), { provide: LISTA_NATAL_SERVIDOR, useValue: LISTA }],
      });
      const f = TestBed.createComponent(NatalListaComponent);
      let recebida: ListaNatal | null | undefined;
      f.componentInstance.carregada.subscribe(l => recebida = l);
      f.detectChanges();
      await f.whenStable();
      f.detectChanges();
      expect(recebida).toEqual(LISTA);
      expect([...f.nativeElement.querySelectorAll('.nl__hora')].map((e: any) => e.textContent.trim())).toEqual(['19h30 (Na capela)']);
    } finally { jasmine.clock().uninstall(); }
  });

  it('sem Missas cadastradas não desenha a seção', () => {
    expect(criar({ ...LISTA, dias: [] }).querySelector('section')).toBeNull();
  });
});
