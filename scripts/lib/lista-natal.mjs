/**
 * Lista estática de Missas de Ano-Novo (31/12 e 1º/01) para o HTML de
 * /missas-especiais/natal, reduzida do bulk de paróquias do prebuild. Os nomes
 * "natal" (arquivo, componente, URL) ficaram da primeira lista da temporada.
 *
 * Mesma regra da página ao vivo: só missa de data específica (tipoRecorrencia 3)
 * na própria data. Missa regular que cai no dia nunca entra.
 */
const DATA_ESPECIFICA = 3;
const porNome = (a, b) => a.localeCompare(b, 'pt-BR');

/** Ano em que a temporada começou: em janeiro ainda é o do ano anterior. */
export function anoDaTemporada(agora) {
  return agora.getUTCMonth() === 0 ? agora.getUTCFullYear() - 1 : agora.getUTCFullYear();
}

export function montarListaNatal(paroquias, agora = new Date()) {
  const ano = anoDaTemporada(agora);
  const dias = [`${ano}-12-31`, `${ano + 1}-01-01`].map((data) => ({ data, total: 0, ufs: [] }));

  for (const dia of dias) {
    const ufs = new Map();
    for (const p of paroquias) {
      const { uf, cidadeSlug, slug, igreja } = p ?? {};
      if (!uf || !cidadeSlug || !slug || !igreja?.nome) continue;
      const horarios = horariosDoDia(igreja.missas, dia.data);
      if (!horarios.length) continue;

      const sigla = uf.toUpperCase();
      const cidades = ufs.get(sigla) ?? ufs.set(sigla, new Map()).get(sigla);
      const cidade = cidades.get(cidadeSlug)
        ?? cidades.set(cidadeSlug, { nome: igreja.endereco?.localidade?.trim() || cidadeSlug, igrejas: [] }).get(cidadeSlug);
      cidade.igrejas.push({
        nome: igreja.nome.trim(),
        link: `/paroquia/${uf.toLowerCase()}/${cidadeSlug}/${slug}`,
        bairro: igreja.endereco?.bairro?.trim() ?? '',
        horarios,
      });
      dia.total++;
    }
    dia.ufs = [...ufs.keys()].sort(porNome).map((uf) => {
      const cidades = [...ufs.get(uf).values()].sort((a, b) => porNome(a.nome, b.nome));
      for (const c of cidades) c.igrejas.sort((a, b) => porNome(a.nome, b.nome));
      return { uf, total: cidades.reduce((n, c) => n + c.igrejas.length, 0), cidades };
    });
  }

  return { geradoEm: agora.toISOString(), ano, dias: dias.filter((d) => d.total) };
}

/** Horários cadastrados na data, em ordem; linhas idênticas (hora e observação) saem uma vez. */
function horariosDoDia(missas, data) {
  const unicos = new Map();
  for (const m of missas ?? []) {
    if (m?.tipoRecorrencia !== DATA_ESPECIFICA || String(m.data ?? '').slice(0, 10) !== data) continue;
    const hora = String(m.horario ?? '').slice(0, 5);
    if (!/^\d{2}:\d{2}$/.test(hora)) continue;
    const nota = String(m.observacao ?? '').trim();
    unicos.set(`${hora}|${nota}`, { hora, nota });
  }
  return [...unicos.values()].sort((a, b) => porNome(a.hora, b.hora));
}
