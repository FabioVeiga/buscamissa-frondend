// Interfaces para os serviços de Igreja.
export interface FilterSearchChurch {
  Uf: string;
  Localidade?: string;
  Bairro?: string;
  Nome?: string;
  Ativo?: boolean;
  DiaDaSemana?: number;
  Horario?: string;
  HorarioFim?: string;
  /** Data da missa (yyyy-MM-dd): ontem até hoje + 30 dias. */
  Data?: string;
  /** Com Data: só missas de data específica (Natal, Ano-Novo...). */
  SomenteEspeciais?: boolean;
  /** OrdenacaoBuscaEnum da API: 0 = nome A→Z (padrão), 1 = Z→A, 2 = proximidade (exige Lat e Lng). */
  Ordenacao?: number;
  Lat?: number;
  Lng?: number;
  "Paginacao.PageIndex": number;
  "Paginacao.PageSize": number;
}

/** GrupoBuscaEnum da API, na ordem em que os grupos aparecem na busca. */
export type GrupoBusca = 1 | 2 | 3;

/** Total de igrejas do filtro em cada grupo (`totaisPorGrupo` de buscar-por-filtro). */
export interface TotaisPorGrupoBusca {
  comProximaMissa: number;
  semProximaData: number;
  semHorarios: number;
}

export type StatusConfianca = 'Alta' | 'Media' | 'Baixa' | 'Desconhecida';

// Espelha Enums/TipoIgrejaEnum.cs do backend (int cru no banco — não renumerar).
export enum TipoIgreja {
  Paroquia = 1,
  Capela = 2,
  Comunidade = 3,
  Santuario = 4,
  Basilica = 5,
  Catedral = 6,
  Outro = 99,
}

export interface Church {
  id?: number;
  nomeUnico?: string;
  nome: string;
  paroco: string;
  imagem?: string;
  missas: Mass[];
  endereco: Address;
  statusConfianca?: StatusConfianca;
  /** Grupo calculado pela API, presente só nos resultados de buscar-por-filtro. */
  grupoBusca?: GrupoBusca;
  /** Tipo da unidade (Paróquia, Capela...). Ausente em respostas antigas = Paróquia. */
  tipoIgreja?: TipoIgreja;
  /** Paróquia-sede quando esta unidade é capela/comunidade; null para paróquias. */
  igrejaPaiId?: number | null;
  /** Diocese/arquidiocese efetiva (direta ou herdada) — presente só no detalhe. */
  circunscricao?: {
    dioceseId?: number | null;
    dioceseNome?: string | null;
    arquidioceseId?: number | null;
    arquidioceseNome?: string | null;
    origem: string;
  } | null;
}

export interface UpdateChurch {
  id?: number | null;
  paroco: string;
  imagem: string;
  missas: Mass[];
  contato: {};
}

export interface Mass {
  id?: number;
  diaSemana?: number;
  horario: string;
  observacao?: string;
  // Recorrência (ausente = semanal). Ver shared/utils/recorrencia-missa.ts.
  tipoRecorrencia?: number | null;
  diaDoMes?: number | null;
  diasSemanaExcecao?: number | null;
  semanasDoMes?: number | null;
  data?: string | null;
  nome?: string | null;
  substituiMissasDoDia?: boolean | null;
  descricaoRecorrencia?: string;
  // Confiança (preenchida pelo backend)
  fontePrincipal?: number;
  ultimaValidacao?: string | null;
  scoreConfianca?: number;
  statusConfianca?: number;
  nivelConfianca?: string;
  fonteLabel?: string;
  descricaoConfianca?: string;
}

export interface Address {
  cep: string;
  logradouro: string;
  complemento?: string;
  bairro: string;
  localidade: string;
  uf: string;
  estado: string;
  regiao: string;
  latitude?: number | null;
  longitude?: number | null;
  /** Origem da coordenada (cnefe, osm, manual_mapa, legado...). */
  geoFonte?: string | null;
  /** Confiança da coordenada (alta, media, baixa, confirmada, legado...). */
  geoConfianca?: string | null;
}

export interface ResponseAddress {
  data: {
    localidades: string[];
    bairros: string[];
  };
}

