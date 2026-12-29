import { Mass } from '../../core/interfaces/church.interface';
import { PrecisaoDistancia } from '../utils/mass-time.utils';

export type ConfidenceLevel = 'confirmed' | 'parish' | 'unverified';

export type MassUrgency = 'urgent' | 'soon' | 'later' | null;

export interface MassCardData {
  churchId: number;
  churchName: string;
  slug: string;
  /** Fallback para a rota legada /igrejas/:nomeUnico quando `slug` não é confiável. */
  nomeUnico?: string;
  uf: string;
  cidadeSlug: string;
  bairro: string;
  localidade: string;
  /** Rua e número: entram na busca do Google Maps/Waze ("Como chegar"). */
  logradouro?: string;
  numero?: number;
  imagemUrl?: string;
  mass: Mass;
  distanceMeters?: number;
  /** Precisão de `distanceMeters` (ver formatDistancePrecisao). Sem valor = exata. */
  precisaoDistancia?: PrecisaoDistancia;
  latitude?: number;
  longitude?: number;
}
