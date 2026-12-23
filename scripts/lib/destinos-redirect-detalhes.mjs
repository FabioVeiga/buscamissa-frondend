/**
 * Exceções à regra "o 301 de /detalhes/{cep} aponta para a paróquia que hoje tem o CEP".
 *
 * Só entra aqui CEP que MUDOU DE DONO depois que a ficha do Google Business Profile já
 * apontava para /detalhes/{cep}: o 301 precisa continuar na paróquia da ficha.
 *
 * 02856110: a ficha é da Paróquia Sagrada Família, hoje cadastrada com o CEP 03626-010;
 * o CEP passou a ser da Paróquia Imaculado Coração de Maria (23/12/2026).
 */
export const DESTINOS_FIXOS = {
  '02856110': '/paroquia/sp/sao-paulo/paroquia-sagrada-familia',
};

/**
 * Rotas aceitas como destino do 301 de um CEP. `null` = nada contra o que comparar
 * (CEP sem paróquia elegível). Com destino fixo, só ele vale.
 */
export function destinosAceitos(cep, rotasDoCache) {
  return DESTINOS_FIXOS[cep] ? [DESTINOS_FIXOS[cep]] : rotasDoCache ?? null;
}
