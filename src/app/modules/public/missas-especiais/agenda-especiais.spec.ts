import {
  Celebracao, agoraNaUf, agrupar, celebracoesDaApi, celebracoesDaLista, listaSoFutura, opcoes, ordenar, soFuturas
} from './agenda-especiais';

const cel = (data: string, hora: string, igreja = 'A', extra: Partial<Celebracao> = {}): Celebracao => ({
  data, hora, igreja, link: `/paroquia/sp/x/${igreja}`, bairro: '', cidade: 'X', uf: 'SP', titulo: '', nota: '', km: null, ...extra,
});
const chaves = (xs: Celebracao[]) => xs.map(c => `${c.data} ${c.hora} ${c.igreja}`);

describe('agenda-especiais', () => {
  it('ordena por data, hora e nome da igreja, atravessando o ano', () => {
    const xs = [cel('2027-01-01', '07:00'), cel('2026-12-31', '20:00', 'B'), cel('2026-12-31', '08:00'),
      cel('2027-01-01', '00:00'), cel('2026-12-31', '20:00', 'Ágata'), cel('2026-12-31', '')];
    expect(chaves(ordenar(xs))).toEqual([
      '2026-12-31 08:00 A', '2026-12-31 20:00 Ágata', '2026-12-31 20:00 B', '2026-12-31  A',
      '2027-01-01 00:00 A', '2027-01-01 07:00 A']);
  });

  it('relógio do estado, independente do fuso do aparelho', () => {
    const agora = new Date('2027-01-01T01:30:00Z'); // 22:30 de 31/12 em Brasília
    expect(agoraNaUf('SP', agora)).toBe('2026-12-31T22:30');
    expect(agoraNaUf('am', agora)).toBe('2026-12-31T21:30');
    expect(agoraNaUf('AC', agora)).toBe('2026-12-31T20:30');
    expect(agoraNaUf(null, agora)).toBe('2026-12-31T22:30');
    expect(agoraNaUf('SP', new Date('2027-01-01T03:00:00Z'))).toBe('2027-01-01T00:00');
  });

  it('tira só o que já começou, na hora local de cada igreja', () => {
    const agora = new Date('2026-12-31T22:30:00Z'); // 19:30 SP, 18:30 AM
    const xs = [cel('2026-12-24', '20:00'), cel('2026-12-31', '19:00'), cel('2026-12-31', '19:30', 'agora'),
      cel('2026-12-31', '19:00', 'Manaus', { uf: 'AM' }), cel('2026-12-31', '', 'sem hora'), cel('2027-01-01', '07:00')];
    expect(soFuturas(xs, agora).map(c => c.igreja)).toEqual(['agora', 'Manaus', 'sem hora', 'A']);
  });

  it('virada: à 0h30 de 1º/01, 31/12 some (inclusive sem hora) e a missa das 7h fica', () => {
    const agora = new Date('2027-01-01T03:30:00Z');
    const xs = [cel('2026-12-31', '23:59'), cel('2026-12-31', ''), cel('2027-01-01', '00:00'), cel('2027-01-01', '07:00')];
    expect(chaves(soFuturas(xs, agora))).toEqual(['2027-01-01 07:00 A']);
  });

  it('API: só data específica, uma por horário, sem repetir, hora inválida vira vazia', () => {
    const ig = {
      nome: ' São José ', slug: 'sao-jose', endereco: { uf: 'sp', cidadeSlug: 'santos', localidade: 'Santos', bairro: null },
      missas: [
        { tipoRecorrencia: 0, diaSemana: 4, horario: '19:00:00' },
        { tipoRecorrencia: 3, data: '2027-01-01T00:00:00', horario: '10:00:00', nome: 'Solene' },
        { tipoRecorrencia: 3, data: '2026-12-31', horario: '18:00:00' },
        { tipoRecorrencia: 3, data: '2026-12-31', horario: '18:00:00' },
        { tipoRecorrencia: 3, data: '2026-12-31', horario: null },
        { tipoRecorrencia: 3, data: null, horario: '09:00:00' },
      ],
    };
    const r = celebracoesDaApi([ig], ['2026-12-31', '2027-01-01']);
    expect(chaves(ordenar(r))).toEqual(['2026-12-31 18:00 São José', '2026-12-31  São José', '2027-01-01 10:00 São José']);
    expect(r[0].link).toBe('/paroquia/sp/santos/sao-jose');
    expect(r[0].uf).toBe('SP');
  });

  it('opções: distintas sem acento/maiúscula, sem vazias, em ordem', () => {
    expect(opcoes(['Sé', 'SÉ', '', ' Água Branca ', 'Ipiranga']).map(o => o.label)).toEqual(['Água Branca', 'Ipiranga', 'Sé']);
  });

  it('agrupa por data e hora sem misturar, com o total do dia', () => {
    const g = agrupar([cel('2026-12-31', '18:00'), cel('2026-12-31', '18:00', 'B'), cel('2026-12-31', '20:00'), cel('2027-01-01', '20:00')],
      new Map([['2026-12-31', 9], ['2027-01-01', 1]]));
    expect(g.map(d => [d.data, d.total, d.horas.map(h => [h.hora, h.itens.length])])).toEqual([
      ['2026-12-31', 9, [['18:00', 2], ['20:00', 1]]], ['2027-01-01', 1, [['20:00', 1]]]]);
  });

  it('lista pronta: vira celebrações e perde o que passou, refazendo totais', () => {
    const ig = (nome: string, ...horas: string[]) => ({ nome, link: `/p/${nome}`, bairro: 'Sé', horarios: horas.map(hora => ({ hora, nota: '' })) });
    const lista = { geradoEm: '2026-12-30T12:00:00Z', ano: 2026, dias: [
      { data: '2026-12-31', total: 2, ufs: [{ uf: 'SP', total: 2, cidades: [
        { nome: 'Santos', igrejas: [ig('A', '08:00', '19:00')] }, { nome: 'Itu', igrejas: [ig('B', '08:00')] }] }] },
    ] };
    expect(celebracoesDaLista(lista).length).toBe(3);
    const r = listaSoFutura(lista, new Date('2026-12-31T15:00:00Z')); // 12h em SP
    expect(r.dias[0].total).toBe(1);
    expect(r.dias[0].ufs[0].cidades.map(c => c.nome)).toEqual(['Santos']);
    expect(r.dias[0].ufs[0].cidades[0].igrejas[0].horarios.map(h => h.hora)).toEqual(['19:00']);
    expect(listaSoFutura(lista, new Date('2027-01-01T12:00:00Z')).dias).toEqual([]);
  });
});
