import { InjectionToken, makeStateKey } from '@angular/core';

/** Formato de public/natal-lista.json (ver scripts/lib/lista-natal.mjs). */
export interface ListaNatal {
  geradoEm: string;
  ano: number;
  dias: {
    data: string; // "AAAA-MM-DD"
    total: number;
    ufs: {
      uf: string;
      total: number;
      cidades: {
        nome: string;
        igrejas: { nome: string; link: string; bairro: string; horarios: { hora: string; nota: string }[] }[];
      }[];
    }[];
  }[];
}

export const CHAVE_LISTA_NATAL = makeStateKey<ListaNatal>('lista-natal');
/** Só no servidor (app.config.server.ts): a lista lida do disco durante o prerender. */
export const LISTA_NATAL_SERVIDOR = new InjectionToken<ListaNatal | null>('lista-natal-servidor');
