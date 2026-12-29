/**
 * Filtro do Missa Agora (período e distância). Fica só no navegador (localStorage):
 * nada vai para o banco. Sem valor salvo, valor inválido ou dados apagados → padrão.
 */
export interface FiltroMissaAgora {
  horas: number;
  raioKm: number;
}

export const OPCOES_HORAS = [1, 2, 4, 6] as const;
export const OPCOES_RAIO_KM = [2, 5, 10, 25, 50] as const;
export const FILTRO_MISSA_AGORA_PADRAO: Readonly<FiltroMissaAgora> = { horas: 2, raioKm: 10 };
export const CHAVE_FILTRO_MISSA_AGORA = 'buscamissa_filtro_missa_agora';

function valido(f: Partial<FiltroMissaAgora> | null | undefined): f is FiltroMissaAgora {
  return (
    !!f &&
    (OPCOES_HORAS as readonly number[]).includes(Number(f.horas)) &&
    (OPCOES_RAIO_KM as readonly number[]).includes(Number(f.raioKm))
  );
}

export function ehPadrao(f: FiltroMissaAgora): boolean {
  return f.horas === FILTRO_MISSA_AGORA_PADRAO.horas && f.raioKm === FILTRO_MISSA_AGORA_PADRAO.raioKm;
}

/** Lê o filtro salvo; qualquer problema (sem storage, JSON inválido, valor fora das opções) → padrão. */
export function lerFiltroMissaAgora(storage: Storage | null | undefined): FiltroMissaAgora {
  try {
    const bruto = storage?.getItem(CHAVE_FILTRO_MISSA_AGORA);
    const f = bruto ? JSON.parse(bruto) : null;
    if (valido(f)) return { horas: Number(f.horas), raioKm: Number(f.raioKm) };
  } catch {
    /* JSON inválido ou storage bloqueado: cai no padrão */
  }
  return { ...FILTRO_MISSA_AGORA_PADRAO };
}

/** Salva o filtro; o padrão não ocupa espaço (remove a chave). */
export function salvarFiltroMissaAgora(storage: Storage | null | undefined, f: FiltroMissaAgora): void {
  try {
    if (!storage || !valido(f)) return;
    if (ehPadrao(f)) storage.removeItem(CHAVE_FILTRO_MISSA_AGORA);
    else storage.setItem(CHAVE_FILTRO_MISSA_AGORA, JSON.stringify({ horas: f.horas, raioKm: f.raioKm }));
  } catch {
    /* storage cheio ou bloqueado (modo privado): o filtro vale só nesta visita */
  }
}

/** "2 horas", "1 hora". */
export function rotuloHoras(h: number): string {
  return h === 1 ? '1 hora' : `${h} horas`;
}
