import {
  CHAVE_FILTRO_MISSA_AGORA, FILTRO_MISSA_AGORA_PADRAO, lerFiltroMissaAgora, rotuloHoras, salvarFiltroMissaAgora,
} from './filtro-missa-agora';

describe('filtro-missa-agora', () => {
  beforeEach(() => localStorage.removeItem(CHAVE_FILTRO_MISSA_AGORA));
  afterEach(() => localStorage.removeItem(CHAVE_FILTRO_MISSA_AGORA));

  it('sem nada salvo (ou dados apagados) → padrão 2 h e 10 km', () => {
    expect(lerFiltroMissaAgora(localStorage)).toEqual({ horas: 2, raioKm: 10 });
    expect(lerFiltroMissaAgora(null)).toEqual({ ...FILTRO_MISSA_AGORA_PADRAO });
  });

  it('salva e lê de volta', () => {
    salvarFiltroMissaAgora(localStorage, { horas: 6, raioKm: 50 });
    expect(lerFiltroMissaAgora(localStorage)).toEqual({ horas: 6, raioKm: 50 });
  });

  it('valor inválido ou fora das opções → padrão', () => {
    for (const bruto of ['{lixo', '{"horas":3,"raioKm":10}', '{"horas":2,"raioKm":100}', 'null', '[]']) {
      localStorage.setItem(CHAVE_FILTRO_MISSA_AGORA, bruto);
      expect(lerFiltroMissaAgora(localStorage)).withContext(bruto).toEqual({ horas: 2, raioKm: 10 });
    }
  });

  it('salvar o padrão remove a chave; inválido não é salvo', () => {
    salvarFiltroMissaAgora(localStorage, { horas: 4, raioKm: 5 });
    salvarFiltroMissaAgora(localStorage, { horas: 2, raioKm: 10 });
    expect(localStorage.getItem(CHAVE_FILTRO_MISSA_AGORA)).toBeNull();

    salvarFiltroMissaAgora(localStorage, { horas: 9, raioKm: 10 });
    expect(localStorage.getItem(CHAVE_FILTRO_MISSA_AGORA)).toBeNull();
  });

  it('storage que lança erro (modo privado) não quebra', () => {
    const quebrado = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } } as unknown as Storage;
    expect(lerFiltroMissaAgora(quebrado)).toEqual({ horas: 2, raioKm: 10 });
    expect(() => salvarFiltroMissaAgora(quebrado, { horas: 4, raioKm: 5 })).not.toThrow();
  });

  it('rótulo das horas', () => {
    expect(rotuloHoras(1)).toBe('1 hora');
    expect(rotuloHoras(4)).toBe('4 horas');
  });
});
