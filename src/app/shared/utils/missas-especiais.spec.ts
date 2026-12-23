import {
  EVENTO_NATAL, dataConsultavel, situacaoData, dataIsoDoEvento, dataPadrao, eventoAtivo, missasEspeciaisNaData, termoBuscaNome
} from './missas-especiais';

const d = (s: string) => new Date(`${s}T12:00:00`);

describe('missas-especiais', () => {
  it('as quatro datas na temporada de dezembro', () => {
    const agora = d('2026-12-21');
    expect(EVENTO_NATAL.datas.map(x => dataIsoDoEvento(EVENTO_NATAL, x.chave, agora)))
      .toEqual(['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01']);
  });

  it('em 1º de janeiro a temporada ainda é a de 2026', () => {
    const agora = d('2027-01-01');
    expect(dataIsoDoEvento(EVENTO_NATAL, '12-24', agora)).toBe('2026-12-24');
    expect(dataIsoDoEvento(EVENTO_NATAL, '01-01', agora)).toBe('2027-01-01');
  });

  it('faixa ativa de 01/12 a 01/01 e inativa depois', () => {
    expect(eventoAtivo(EVENTO_NATAL, d('2026-11-30'))).toBeFalse();
    expect(eventoAtivo(EVENTO_NATAL, d('2026-12-01'))).toBeTrue();
    expect(eventoAtivo(EVENTO_NATAL, d('2026-12-24'))).toBeTrue();
    expect(eventoAtivo(EVENTO_NATAL, d('2027-01-01'))).toBeTrue();
    expect(eventoAtivo(EVENTO_NATAL, d('2027-01-02'))).toBeFalse();
  });

  it('data passada não é consultável e a padrão pula para a próxima', () => {
    const agora = d('2026-12-26');
    expect(dataConsultavel('2026-12-24', agora)).toBeFalse();
    expect(dataConsultavel('2026-12-31', agora)).toBeTrue();
    expect(dataPadrao(EVENTO_NATAL, agora).chave).toBe('12-31');
  });

  it('01/01 em 01/12 é futura (não encerrada); 24/12 em 26/12 é passada', () => {
    expect(situacaoData('2027-01-01', d('2026-12-01'))).toBe('futura');
    expect(situacaoData('2027-01-01', d('2026-12-02'))).toBe('disponivel');
    expect(situacaoData('2026-12-24', d('2026-12-26'))).toBe('passada');
    expect(situacaoData('2026-12-24', d('2026-12-24'))).toBe('disponivel');
  });

  it('só missas de data específica naquela data, por horário', () => {
    const missas: any[] = [
      { tipoRecorrencia: 0, diaSemana: 4, horario: '19:00:00' },
      { tipoRecorrencia: 3, data: '2026-12-24', horario: '22:00:00', nome: 'Missa do Galo' },
      { tipoRecorrencia: 3, data: '2026-12-24T00:00:00', horario: '18:00:00' },
      { tipoRecorrencia: 3, data: '2026-12-25', horario: '10:00:00' },
    ];
    expect(missasEspeciaisNaData(missas, '2026-12-24').map(m => m.horario)).toEqual(['18:00:00', '22:00:00']);
    expect(missasEspeciaisNaData(null, '2026-12-24')).toEqual([]);
  });
});

describe('termoBuscaNome', () => {
  const casos: [string, string][] = [
    ['Igreja São José', 'São José'],
    ['igreja matriz de são josé', 'são josé'],
    ['Igreja', 'Igreja'],
    ['n sra aparecida', 'Nossa Senhora aparecida'],
    ['N.Sra.Aparecida', 'Nossa Senhora Aparecida'],
    ['ns de fatima', 'Nossa Senhora de fatima'],
    ['nsa aparecida', 'Nossa Senhora aparecida'],
    ['nsa sra do carmo', 'Nossa Senhora do carmo'],
    ['nossa senhora do carmo', 'Nossa Senhora do carmo'],
    ['Paróquia Sto. Antônio', 'Paróquia Santo Antônio'],
    ['sta rita', 'Santa rita'],
    ['s. josé', 'São josé'],
    // Não mexe em palavras que só começam parecido.
    ["Sant'Ana", "Sant'Ana"],
    ['nossa', 'nossa'],
    ['Mãe da Igreja', 'Mãe da Igreja'],
    ['stella maris', 'stella maris'],
    ['nsaio', 'nsaio'],
    ['  ', ''],
  ];
  casos.forEach(([de, para]) => it(`"${de}" → "${para}"`, () => expect(termoBuscaNome(de)).toBe(para)));
});
