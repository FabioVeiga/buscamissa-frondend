import { ListaNatal } from './natal-lista';

/**
 * Relê a lista do HTML prerenderizado, antes da hidratação. Assim os dados não vão duas
 * vezes na página (lista + TransferState): juntos passavam dos 2 MB que o Google lê.
 * Acompanha natal-lista.component.html; o spec confere a ida e volta.
 */
export function lerListaDoHtml(host: Element): ListaNatal | null {
  const secao = host.querySelector<HTMLElement>('section[data-gerado]');
  if (!secao) return null;
  const dias = new Map<string, ListaNatal['dias'][number]>();

  for (const bloco of secao.querySelectorAll<HTMLElement>('details[data-uf]')) {
    const data = bloco.dataset['dia']!;
    const dia = dias.get(data) ?? { data, total: 0, ufs: [] };
    dias.set(data, dia);
    const cidades = [...bloco.querySelectorAll('h4')].map(h4 => ({
      nome: texto(h4),
      igrejas: [...h4.nextElementSibling!.querySelectorAll('li')].map(li => {
        const a = li.querySelector('a')!;
        return {
          nome: texto(a),
          link: a.getAttribute('href')!,
          bairro: texto(li.querySelector('.nl__bairro')).replace(/^· /, ''),
          horarios: [...li.querySelectorAll('.nl__hora')].map(lerHorario),
        };
      }),
    }));
    const total = cidades.reduce((n, c) => n + c.igrejas.length, 0);
    dia.ufs.push({ uf: bloco.dataset['uf']!, total, cidades });
    dia.total += total;
  }

  return { geradoEm: secao.dataset['gerado']!, ano: Number(secao.dataset['ano']), dias: [...dias.values()] };
}

const texto = (el: Element | null) => el?.textContent?.trim() ?? '';

/** "19h30 (Na capela)" → { hora: "19:30", nota: "Na capela" } */
function lerHorario(el: Element): { hora: string; nota: string } {
  const [, h, m, nota] = texto(el).match(/^(\d+)h(\d*)\s*(?:\(([\s\S]*)\))?$/) ?? [];
  return { hora: `${(h ?? '').padStart(2, '0')}:${m || '00'}`, nota: nota ?? '' };
}
