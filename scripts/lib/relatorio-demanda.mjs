/** Relatório da troca de lista do prerender (ver `gerarListas` em demanda-paroquias.mjs). */

export function relatorioCsv(itens, campo) {
  return ['caminho,cliques,impressoes,' + campo, ...itens.map((x) => `/paroquia/${x.chave},${x.cliques},${x.impressoes},${x[campo]}`)].join('\n') + '\n';
}

const pct = (f) => `${(f * 100).toFixed(1).replace('.', ',')}%`;

function contar(itens, campo) {
  const n = {};
  for (const x of itens) n[x[campo]] = (n[x[campo]] ?? 0) + 1;
  return Object.keys(n).sort().map((k) => `${k}: ${n[k]}`).join(', ') || 'nenhuma';
}

export function relatorioMarkdown(r, { aproximada, data }) {
  const { criterios: c, projecao: p } = r;
  const soma = (itens) => itens.reduce((t, x) => t + x.cliques, 0);
  return [
    `# Troca da lista do prerender de paróquias — ${data}`,
    '',
    ...(aproximada ? ['> PRÉVIA: base montada do sitemap público e de qualidade antiga. A lista exata só sai no build.', ''] : []),
    `- Search Console: ${r.janela.inicio} a ${r.janela.fim}`,
    `- Critérios: protege com ≥ ${c.minCliques} clique(s); cidade reserva vaga com ≥ ${c.minCliquesCidade}; entrada com ≥ ${c.minCliquesEntrada}; fila de até ${c.maxDemanda}`,
    `- Vagas: teto ${r.teto} (com ${r.cidades} cidades); obrigatórias ${r.obrigatorias} (piso ${r.piso}, citação ${r.citacao}, protegidas ${r.protegidas}, sem repetição); ${r.teto} − ${r.obrigatorias} = **${r.vagas}**`,
    `- Cidades novas que ainda cabem antes de o build parar: ${r.vagas}`,
    `- Páginas na seleção: ${r.selecao.length}`,
    `- Entradas: ${r.entradas.length} (${contar(r.entradas, 'camada')}), ${soma(r.entradas)} cliques. Entradas sem clique: ${r.entradas.filter((x) => !x.cliques).length}`,
    `- Saídas: ${r.saidas.length} (${contar(r.saidas, 'motivo')}), ${soma(r.saidas)} cliques`,
    `- Atuais sem clique que ficam: ${r.mantidasSemClique.length} (${contar(r.mantidasSemClique, 'camada')})`,
    `- Cobertura dos cliques de paróquia: ${pct(r.cobertura.antes)} → ${pct(r.cobertura.depois)}`,
    `- Dist projetado: ${p.arquivos} arquivos, ~${p.segundos} s de distribuição (estimados)${p.mb === null ? '' : `, ${String(p.mb).replace('.', ',')} MB`}`,
    '',
  ].join('\n');
}
