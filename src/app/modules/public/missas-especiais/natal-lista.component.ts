import { ChangeDetectorRef, Component, ElementRef, OnInit, PLATFORM_ID, ViewEncapsulation, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { RouterLink } from '@angular/router';
import { STATES } from '../../../core/constants/states';
import { isoLocal } from '../../../shared/utils/missas-especiais';
import { formatarHora } from '../../../shared/utils/recorrencia-missa';
import { LISTA_NATAL_SERVIDOR, ListaNatal } from './natal-lista';
import { lerListaDoHtml } from './natal-lista-html';

/**
 * Lista de igrejas com Missa em 31/12 e 1º/01, no HTML prerenderizado. Retrato do momento do
 * build: a busca acima, que consulta a API, é a fonte atualizada.
 */
@Component({
  selector: 'app-natal-lista',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './natal-lista.component.html',
  styleUrl: './natal-lista.component.scss',
  // Sem encapsulação: o atributo _ngc em ~21 mil elementos pesava ~230 KB no HTML.
  // Por isso todo seletor do .scss fica dentro de app-natal-lista.
  encapsulation: ViewEncapsulation.None,
})
export class NatalListaComponent implements OnInit {
  private _host: ElementRef<HTMLElement> = inject(ElementRef);
  private _servidor = inject(LISTA_NATAL_SERVIDOR, { optional: true });
  private _cdr = inject(ChangeDetectorRef);
  private _isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  lista: ListaNatal | null = null;
  /** Vazio no servidor: "já passou" depende do relógio do navegador. */
  hoje = '';
  readonly formatarHora = formatarHora;

  ngOnInit(): void {
    if (this._isBrowser) this.hoje = isoLocal(new Date());
    // No navegador os dados vêm do próprio HTML prerenderizado (ver lerListaDoHtml).
    this.lista = this._porNomeDoEstado(
      this._servidor ?? (this._isBrowser ? lerListaDoHtml(this._host.nativeElement) : null));
    if (this._isBrowser && !this.lista) void this._baixar(); // navegação dentro do site
  }

  private async _baixar(): Promise<void> {
    try {
      const res = await fetch('/natal-lista.json');
      if (!res.ok) return;
      this.lista = this._porNomeDoEstado(await res.json());
      this._cdr.markForCheck();
    } catch { /* sem a lista, a busca da página continua funcionando */ }
  }

  /** O arquivo vem ordenado por sigla; na tela, a ordem é a do nome do estado. */
  private _porNomeDoEstado(lista: ListaNatal | null): ListaNatal | null {
    return lista && {
      ...lista,
      dias: lista.dias.map(d => ({ ...d, ufs: [...d.ufs].sort((a, b) => this.nomeUf(a.uf).localeCompare(this.nomeUf(b.uf), 'pt-BR')) })),
    };
  }

  nomeUf(uf: string): string { return STATES.find(s => s.sigla === uf)?.nome ?? uf; }
  /** "31 de dezembro", "1º de janeiro". */
  dataPorExtenso(iso: string): string {
    const [, mes, dia] = iso.split('-').map(Number);
    return `${dia === 1 ? '1º' : dia} de ${mes === 1 ? 'janeiro' : 'dezembro'}`;
  }
  /** "23/12" no horário de Brasília. */
  get atualizadaEm(): string {
    return new Date(this.lista!.geradoEm).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });
  }
}
