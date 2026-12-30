import { Injectable, inject } from '@angular/core';
import { HttpInterceptor, HttpRequest, HttpHandler, HttpEvent } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../services/auth.service';

/**
 * Leituras públicas de conteúdo (paróquia e cidade), que a API atende sem token.
 * Vão sem Authorization de propósito: o cabeçalho obriga o navegador a mandar um
 * OPTIONS antes do GET, e o Google chegava a parar entre os dois, deixando a
 * página sem dados. Só inclua aqui rota que a API responde sem token (sem
 * [Authorize]); caso contrário, a chamada passa a dar 401.
 */
const LEITURA_PUBLICA = /^v2\/igreja\/(paroquia|cidade)\//i;

@Injectable()
export class AuthInterceptor implements HttpInterceptor {
  private authService = inject(AuthService);

  intercept(req: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    if (req.method === 'GET' && LEITURA_PUBLICA.test(req.url)) return next.handle(req);

    // O JWT do usuário logado só tem papel Regular/Dono — só serve nas rotas
    // do Responsável Verificado (api/v1/responsavel) e no cadastro de igreja
    // (api/v1/Igreja, POST), que precisa saber se quem está criando é um
    // Responsável logado (pula o fluxo de Controle/código validador — ver
    // IgrejaEscritaController.CriarIgreja). Todo o resto do backend (busca de
    // igreja, cadastro colaborativo etc.) exige role App/Admin, que só o token
    // estático de config carrega. Usar o token de sessão fora dessas rotas
    // derruba as chamadas com 403 mesmo estando logado.
    // req.url ainda é relativo aqui (AuthInterceptor roda antes do
    // ApiBaseUrlInterceptor, que só então prefixa a apiURL) — sem barra inicial.
    const ehCriacaoDeIgreja = req.method === 'POST' && /^v1\/igreja\/?(\?.*)?$/i.test(req.url);
    const ehRotaDoResponsavel =
      req.url.includes('v1/responsavel/') || req.url.includes('v1/auth/') || ehCriacaoDeIgreja;
    const token = ehRotaDoResponsavel
      ? (this.authService.accessToken ?? environment.config.token)
      : environment.config.token;
    if (token) {
      const clonedReq = req.clone({
        setHeaders: {
          Authorization: `Bearer ${token}`
        }
      });
      return next.handle(clonedReq);
    }
    return next.handle(req);
  }
}
