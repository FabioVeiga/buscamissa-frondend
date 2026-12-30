# Plano: leitura de paróquia e cidade sem chamada extra

Data: 29/12/2026. Estado: **mudança validada localmente; em PR para `dev`; nada publicado em produção.**

## Problema

Para mostrar uma paróquia, o navegador faz duas chamadas à API: um pedido prévio
de permissão (`OPTIONS`, resposta 204) e depois a leitura dos dados (`GET`,
resposta 200). O pedido prévio só existe porque o `AuthInterceptor` manda o
cabeçalho `Authorization` em toda chamada, inclusive nas públicas.

Nos logs da API de 19 a 22/12, considerando chamadas de Mountain View:

| Grupo | Páginas com registro | Só o `OPTIONS`, sem os dados |
|---|---|---|
| Soft 404 (24 consultadas) | 13 | 13 (100%) |
| Demais páginas | 4.423 | 584 (13%) |

**O que não está provado:** por que o Google para entre as duas chamadas. A
mudança elimina essa etapa, mas pode não resolver os soft 404. A cidade é indício
de que a chamada é do Google; o log não identifica o robô.

## Mudança

Um arquivo, `src/app/core/middleware/auth.interceptor.ts`: não mandar
`Authorization` em `GET v2/Igreja/paroquia/...` e `GET v2/Igreja/cidade/...`.

```diff
diff --git a/src/app/core/middleware/auth.interceptor.ts b/src/app/core/middleware/auth.interceptor.ts
index 684aa70..18a5efc 100644
--- a/src/app/core/middleware/auth.interceptor.ts
+++ b/src/app/core/middleware/auth.interceptor.ts
@@ -4,11 +4,22 @@ import { Observable } from 'rxjs';
 import { environment } from '../../../environments/environment';
 import { AuthService } from '../services/auth.service';
 
+/**
+ * Leituras públicas de conteúdo (paróquia e cidade), que a API atende sem token.
+ * Vão sem Authorization de propósito: o cabeçalho obriga o navegador a mandar um
+ * OPTIONS antes do GET, e o Google chegava a parar entre os dois, deixando a
+ * página sem dados. Só inclua aqui rota que a API responde sem token (sem
+ * [Authorize]); caso contrário, a chamada passa a dar 401.
+ */
+const LEITURA_PUBLICA = /^v2\/igreja\/(paroquia|cidade)\//i;
+
 @Injectable()
 export class AuthInterceptor implements HttpInterceptor {
   private authService = inject(AuthService);
 
   intercept(req: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
+    if (req.method === 'GET' && LEITURA_PUBLICA.test(req.url)) return next.handle(req);
+
     // O JWT do usuário logado só tem papel Regular/Dono — só serve nas rotas
     // do Responsável Verificado (api/v1/responsavel) e no cadastro de igreja
     // (api/v1/Igreja, POST), que precisa saber se quem está criando é um
```

A API não muda. Em produção, as duas rotas já respondem 200 sem o cabeçalho,
inclusive chamadas pelo navegador a partir de buscamissa.com.br.

### Fora desta mudança

- **Rotas que exigem token** (campanha, `infos`, métricas, consentimento,
  cadastro, sessão do Responsável): sem o cabeçalho, dão 401.
- **`v2/seo/...`:** a API guarda a resposta em cache por até 30 minutos. Tirar o
  cabeçalho pode mudar o frescor dos dados; avaliar à parte.
- **`proximas-missas` e `RedeSocial/tipos`:** também são públicas e podem entrar
  depois. Ficaram fora porque não trazem o conteúdo principal dessas páginas.

## Testes

`src/app/core/middleware/auth.interceptor.spec.ts`, 24 testes:

- as duas leituras saem sem cabeçalho próprio, com e sem login;
- 12 rotas que exigem o token do app continuam mandando;
- a exceção vale só para `GET` e só no início da rota;
- as rotas do Responsável continuam usando a sessão.

| Rodada | Resultado |
|---|---|
| Sem a mudança | 4 falham (os que descrevem a mudança), 20 passam |
| Com a mudança, suíte inteira | 683 de 683 passam |

**Sem a mudança, 4 testes falham. Testes e mudança devem entrar no mesmo PR.**

```bash
npx ng test --watch=false --browsers=ChromeHeadless --include='src/app/core/middleware/auth.interceptor.spec.ts'
```

## Etapas (cada uma depende de autorização)

1. Commit da mudança com os testes e PR para `dev`.
2. No site de teste, abrir uma paróquia **sem HTML pronto** e uma cidade, com as
   ferramentas do navegador na aba de rede:
   - há `GET` com 200 e não há `OPTIONS` para essas duas rotas;
   - nome, endereço e horários aparecem;
   - favoritar, sugerir correção e entrar como Responsável continuam funcionando.
3. PR para `master` e publicação. Anotar data e hora.

**Desfazer:** reverter o PR e publicar de novo. Não há mudança de dados nem na API.

## Como saber se funcionou

1. **No mesmo dia:** os `OPTIONS` de paróquia e cidade caem a quase zero nos logs.
   Pode sobrar um pouco de quem está com a versão antiga aberta.
2. **Em 7 e 14 dias:** conferir de novo as mesmas 10 páginas na Inspeção de URL.
   Só vale como resultado a página **rastreada depois da publicação**.
3. **Em 14 e 28 dias:** o total de soft 404, que era 356 no relatório de 24/12.

Cuidado ao medir: hoje o `OPTIONS` sozinho mostra a visita que parou no meio. Sem
ele, essa visita deixa de aparecer nos logs. Portanto, o resultado precisa vir do
Search Console, não da queda dos registros.

Se páginas rastreadas depois da publicação continuarem como soft 404, a causa está
em outra parte e o próximo passo é o HTML próprio.

### As 10 páginas

| Soft 404 em 29/12 | Indexada (comparação) |
|---|---|
| ce/caucaia/paroquia-nossa-senhora-das-gracas-e-sao-pedro | ce/caucaia/paroquia-sagrado-coracao-de-jesus |
| ba/itabuna/paroquia-nossa-senhora-aparecida | ba/itabuna/paroquia-nossa-senhora-de-fatima |
| go/anapolis/paroquia-santa-terezinha-do-menino-jesus | go/anapolis/paroquia-nossa-senhora-d-abadia |
| mg/araguari/comunidade-sao-cristovao | mg/araguari/comunidade-nossa-senhora-desatadora-dos-nos |
| mg/divinopolis/capela-de-sao-benedito | mg/divinopolis/capela-de-nossa-senhora-das-candeias |
