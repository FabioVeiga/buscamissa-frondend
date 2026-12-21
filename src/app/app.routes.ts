import { Routes } from "@angular/router";
import { LayoutHomeComponent } from "./core/layout/home/layout/layout.component";

// Fase 3 SEO — árvore de INTENÇÃO por dia. O slug do dia é literal na rota (não é
// :param), então geramos 3 níveis por dia e passamos o dia em `data.dia` para o
// IntencaoComponent. Os 7 dias explícitos; "hoje" é redirect client-side à parte.
const DIAS_INTENCAO: { slug: string; label: string }[] = [
  { slug: 'domingo', label: 'domingo' },
  { slug: 'segunda-feira', label: 'segunda-feira' },
  { slug: 'terca-feira', label: 'terça-feira' },
  { slug: 'quarta-feira', label: 'quarta-feira' },
  { slug: 'quinta-feira', label: 'quinta-feira' },
  { slug: 'sexta-feira', label: 'sexta-feira' },
  { slug: 'sabado', label: 'sábado' },
];

const carregarIntencao = () =>
  import("./modules/public/intencao/intencao.component").then((m) => m.IntencaoComponent);

const rotasIntencao: Routes = DIAS_INTENCAO.flatMap((d) => [
  {
    path: `missa-${d.slug}`,
    data: { dia: d.slug, title: `Missa de ${d.label} no Brasil | BuscaMissa` },
    loadComponent: carregarIntencao,
  },
  {
    path: `missa-${d.slug}/:uf`,
    data: { dia: d.slug, title: `Missa de ${d.label} | BuscaMissa` },
    loadComponent: carregarIntencao,
  },
  {
    path: `missa-${d.slug}/:uf/:cidade`,
    data: { dia: d.slug, title: `Missa de ${d.label} | BuscaMissa` },
    loadComponent: carregarIntencao,
  },
]);

export const routes: Routes = [
  {
    path: "",
    component: LayoutHomeComponent,
    children: [
      {
        // A home mora na RAIZ. Até 10/2026 ela vivia em /home, com canonical /home e
        // `''` redirecionando para cá — mas o Google ignorou a canonical declarada e
        // consolidou tudo em `/` (GSC: `/` com 606 cliques em 3 meses, `/home` fora do
        // top 1000). Agora o código diz o mesmo que o Google já decidiu. `/home`
        // virou redirect: 301 na borda (staticwebapp.config.json) e redirectTo no
        // router, para links internos antigos e navegação SPA.
        path: "",
        pathMatch: "full",
        data: {
          title: 'BuscaMissa | Encontre missas perto de você',
          description: 'Busque missas e igrejas católicas perto de você por estado, cidade e bairro. Encontre horários e cadastre novas paróquias.',
          canonical: 'https://buscamissa.com.br/',
        },
        loadComponent: () =>
          import("./modules/public/home/home.component").then(
            (m) => m.HomeComponent
          ),
      },
      {
        path: "buscar",
        data: {
          resultsMode: true,
          title: 'Resultados da busca | BuscaMissa',
          description: 'Resultados da busca de missas e igrejas católicas por estado, cidade e bairro.',
          // Resultado de busca não é página de conteúdo, e o filtro por NOME tornou
          // o espaço de URLs praticamente infinito: `?uf=SP&nome=a`, `&nome=ab`,
          // `&nome=abc`... cada variação é uma URL distinta com conteúdo quase igual.
          // Numa base que já sofre com duplicate/canonical no Search Console, isso
          // é combustível. O material indexável são os hubs pré-renderizados
          // (/cidades, /estados, /missas/:uf, /paroquia/...), que seguem intactos.
          //
          // Nada depende de /buscar estar indexada: não está no sitemap, nenhum
          // link interno aponta para ela (só `router.navigate` após o submit), e o
          // SearchAction do JSON-LD precisa que a URL FUNCIONE, não que seja
          // indexada.
          noindex: true,
        },
        loadComponent: () =>
          import("./modules/public/home/home.component").then(
            (m) => m.HomeComponent
          ),
      },
      {
        path: "nova",
        data: {
          title: 'Cadastrar Igreja | BuscaMissa',
          description: 'Cadastre sua paróquia ou comunidade católica no BuscaMissa e ajude fiéis a encontrarem missas perto deles.',
          canonical: 'https://buscamissa.com.br/nova',
        },
        loadComponent: () =>
          import(
            "./modules/public/church/pages/church-registration-page/church-registration-page.component"
          ).then((m) => m.ChurchRegistrationPageComponent),
      },
      {
        path: "editar/:id",
        data: {
          title: 'Editar Igreja | BuscaMissa',
          description: 'Atualize as informações da sua paróquia ou comunidade católica no BuscaMissa.',
        },
        loadComponent: () =>
          import(
            "./modules/public/church/pages/church-edit-page/church-edit-page.component"
          ).then((m) => m.ChurchEditPageComponent),
      },
      {
        path: "igrejas/:nomeUnico",
        data: {
          title: 'Detalhes da Igreja | BuscaMissa',
          description: 'Veja os horários de missa, endereço e contato desta paróquia ou comunidade católica.',
        },
        loadComponent: () =>
          import("./modules/public/home/details/details.component").then(
            (m) => m.DetailsComponent
          ),
      },
      // Índice de estados (SEO): /estados — paridade com /cidades.
      {
        path: "estados",
        data: {
          title: 'Missas por estado | BuscaMissa',
          description: 'Encontre horários de missa por estado. Escolha a UF e veja as cidades e paróquias.',
          canonical: 'https://buscamissa.com.br/estados',
        },
        loadComponent: () =>
          import("./modules/public/estados/estados.component").then((m) => m.EstadosComponent),
      },
      // Índice de dias da semana (SEO): /dias — página-mãe das 7 landings /missa-{dia}.
      {
        path: "dias",
        data: {
          title: 'Missas por dia da semana | BuscaMissa',
          description: 'Escolha o dia da semana e veja os horários de missa nas paróquias do Brasil.',
          canonical: 'https://buscamissa.com.br/dias',
        },
        loadComponent: () =>
          import("./modules/public/dias/dias.component").then((m) => m.DiasComponent),
      },
      // Hub de Estado (SEO): /missas/sp — antes de missas/:uf/:cidade (menos segmentos).
      {
        path: "missas/:uf",
        data: {
          title: 'Horários de Missa por Estado | BuscaMissa',
          description: 'Horários de missa neste estado. Escolha a cidade e veja as paróquias.',
        },
        loadComponent: () =>
          import("./modules/public/estado/estado.component").then((m) => m.EstadoComponent),
      },
      // Árvore de intenção por dia (SEO): /missa-domingo[/:uf[/:cidade]] — 7 dias.
      ...rotasIntencao,
      // /missa-hoje: redirect client-side pro dia local (Brasil tem 4 fusos).
      {
        path: "missa-hoje",
        data: { title: 'Missa de hoje perto de você | BuscaMissa' },
        loadComponent: () =>
          import("./modules/public/missa-hoje/missa-hoje.component").then((m) => m.MissaHojeComponent),
      },
      // Página de cidade (SEO): /missas/sp/sao-jose-dos-campos
      {
        path: "missas/:uf/:cidade",
        data: {
          title: 'Horários de Missa | BuscaMissa',
          description: 'Encontre horários de missa nesta cidade. Paróquias, endereços e horários atualizados.',
        },
        loadComponent: () =>
          import("./modules/public/home/city/city.component").then(
            (m) => m.CityComponent
          ),
      },
      // Paróquia (URL canônica): /paroquia/sp/sao-jose-dos-campos/paroquia-sao-joao-bosco
      {
        path: "paroquia/:uf/:cidade/:slug",
        data: {
          title: 'Detalhes da Igreja | BuscaMissa',
          description: 'Veja os horários de missa, endereço e contato desta paróquia ou comunidade católica.',
        },
        loadComponent: () =>
          import("./modules/public/home/details/details.component").then(
            (m) => m.DetailsComponent
          ),
      },
      {
        path: 'como-funciona',
        data: {
          title: 'Como funciona | BuscaMissa',
          description: 'Entenda como o BuscaMissa reúne horários de missas católicas de centenas de paróquias e como você pode contribuir.',
          canonical: 'https://buscamissa.com.br/como-funciona',
        },
        loadComponent: () =>
          import('./modules/public/como-funciona/como-funciona.component').then(
            (m) => m.ComoFuncionaComponent
          ),
      },
      {
        path: 'guia-responsavel',
        data: {
          title: 'Guia do Responsável Verificado | BuscaMissa',
          description: 'Conheça o processo passo a passo para se tornar um Responsável Verificado e gerenciar sua igreja no BuscaMissa.',
          canonical: 'https://buscamissa.com.br/guia-responsavel',
        },
        loadComponent: () =>
          import('./modules/public/guia-responsavel/guia-responsavel.component').then(
            (m) => m.GuiaResponsavelComponent
          ),
      },
      // Missas especiais (Natal/Ano-Novo; depois Páscoa...). Sem ano na URL: acumula autoridade.
      { path: 'missas-especiais', redirectTo: 'missas-especiais/natal', pathMatch: 'full' },
      {
        path: 'missas-especiais/natal',
        data: {
          title: 'Missas de Natal e Ano-Novo perto de você | BuscaMissa',
          description: 'Horários de Missas de 24 e 25 de dezembro, 31 de dezembro e 1º de janeiro nas igrejas cadastradas no BuscaMissa. Busque pela sua localização ou cidade.',
          canonical: 'https://buscamissa.com.br/missas-especiais/natal',
        },
        loadComponent: () =>
          import('./modules/public/missas-especiais/missas-especiais.component').then(
            (m) => m.MissasEspeciaisComponent
          ),
      },
      // Missa Agora — geoloc em tempo real
      {
        path: 'missa-agora',
        data: {
          title: 'Missa Agora | BuscaMissa',
          description: 'Missas acontecendo agora ou nas próximas 2 horas perto de você.',
          canonical: 'https://buscamissa.com.br/missa-agora',
        },
        loadComponent: () =>
          import('./modules/public/missa-agora/missa-agora.component').then(
            (m) => m.MissaAgoraComponent
          ),
      },
      // Minhas Igrejas — favoritos salvos
      {
        path: 'minhas-igrejas',
        data: {
          title: 'Minhas Igrejas | BuscaMissa',
          description: 'Veja todas as suas igrejas favoritas e horários de missa.',
          canonical: 'https://buscamissa.com.br/minhas-igrejas',
        },
        loadComponent: () =>
          import('./modules/public/minhas-igrejas/minhas-igrejas.component').then(
            (m) => m.MinhasIgrejasComponent
          ),
      },
      // Página de todas as cidades
      {
        path: 'cidades',
        data: {
          title: 'Todas as cidades | BuscaMissa',
          description: 'Encontre horários de missa em qualquer cidade do Brasil. Paróquias e comunidades católicas por estado.',
          canonical: 'https://buscamissa.com.br/cidades',
        },
        loadComponent: () =>
          import('./modules/public/cidades/cidades.component').then(
            (m) => m.CidadesComponent
          ),
      },
      // Rota legada do Google Maps — redireciona para a cidade via ViaCEP
      {
        path: "detalhes/:cep",
        loadComponent: () =>
          import("./modules/public/cep-redirect/cep-redirect.component").then(
            (m) => m.CepRedirectComponent
          ),
      },
      {
        path: "enviar-codigo/:controleId",
        data: {
          title: 'Confirmar Cadastro | BuscaMissa',
          description: 'Confirme o cadastro da sua igreja inserindo o código recebido por e-mail.',
        },
        loadComponent: () =>
          import(
            "./modules/public/register-church/send-code/send-code.component"
          ).then((m) => m.SendCodeComponent),
      },
      {
        path: "validar",
        data: {
          title: 'Confirmação de Cadastro | BuscaMissa',
          description: 'Confirme seu cadastro inserindo o código de verificação recebido por e-mail.',
          canonical: 'https://buscamissa.com.br/validar',
        },
        loadComponent: () =>
          import(
            "./modules/public/register-church/validate-code/validate-code.component"
          ).then((m) => m.ValidateCodeComponent),
      },
      {
        path: "anuncie",
        data: {
          title: 'Anuncie no BuscaMissa | Patrocinadores',
          description: 'Anuncie no BuscaMissa e divulgue sua marca para quem busca horários de missa em todo o Brasil.',
          canonical: 'https://buscamissa.com.br/anuncie',
        },
        loadComponent: () =>
          import("./modules/public/sponsors/sponsors.component").then(
            (m) => m.SponsorsComponent
          ),
      },
      {
        path: "contribuir",
        data: {
          title: 'Contribuir | BuscaMissa',
          description: 'Apoie o BuscaMissa e ajude a manter a plataforma gratuita para todos os fiéis.',
          canonical: 'https://buscamissa.com.br/contribuir',
        },
        loadComponent: () =>
          import("./modules/public/contribute/contribute.component").then(
            (m) => m.ContributeComponent
          ),
      },
      {
        path: "entrar",
        data: {
          title: 'Entrar | BuscaMissa',
          description: 'Área do responsável pela paróquia: entre para gerenciar as informações da sua igreja no BuscaMissa.',
          canonical: 'https://buscamissa.com.br/entrar',
          noindex: true,
        },
        loadComponent: () =>
          import("./modules/public/entrar/entrar.component").then(
            (m) => m.EntrarComponent
          ),
      },
      {
        path: "meu-painel",
        data: {
          title: 'Minhas Igrejas | BuscaMissa',
          description: 'Painel do responsável verificado: gerencie as igrejas sob sua responsabilidade no BuscaMissa.',
          noindex: true,
        },
        loadComponent: () =>
          import("./modules/public/meu-painel/meu-painel.component").then(
            (m) => m.MeuPainelComponent
          ),
      },
      {
        path: "meu-painel/editar/:igrejaId",
        data: {
          title: 'Editar igreja | BuscaMissa',
          description: 'Edite as informações da sua igreja no BuscaMissa.',
          noindex: true,
        },
        loadComponent: () =>
          import("./modules/public/meu-painel/editar-igreja/editar-igreja.component").then(
            (m) => m.EditarIgrejaComponent
          ),
      },
      {
        path: "meu-painel/conta",
        data: {
          title: 'Minha conta | BuscaMissa',
          description: 'Altere sua senha e sua pergunta de segurança pessoal.',
          noindex: true,
        },
        loadComponent: () =>
          import("./modules/public/meu-painel/minha-conta/minha-conta.component").then(
            (m) => m.MinhaContaComponent
          ),
      },
      {
        path: "solicitar",
        data: {
          title: 'Fale Conosco | BuscaMissa',
          description: 'Entre em contato com o BuscaMissa. Envie sua dúvida, sugestão ou solicitação.',
          canonical: 'https://buscamissa.com.br/solicitar',
        },
        loadComponent: () =>
          import("./modules/public/request/request.component").then(
            (m) => m.RequestComponent
          ),
      },
      {
        path: "cookies",
        data: {
          title: 'Política de Cookies | BuscaMissa',
          description: 'Entenda como o BuscaMissa utiliza cookies para melhorar sua experiência.',
          canonical: 'https://buscamissa.com.br/cookies',
        },
        loadComponent: () =>
          import("./modules/public/terms/cookies/cookies.component").then(
            (m) => m.CookiesComponent
          ),
      },
      {
        path: "privacidade",
        data: {
          title: 'Política de Privacidade | BuscaMissa',
          description: 'Saiba como o BuscaMissa coleta, usa e protege seus dados pessoais.',
          canonical: 'https://buscamissa.com.br/privacidade',
        },
        loadComponent: () =>
          import("./modules/public/terms/privacy/privacy.component").then(
            (m) => m.PrivacyComponent
          ),
      },
      {
        path: "termos",
        data: {
          title: 'Termos de Uso | BuscaMissa',
          description: 'Leia os termos e condições de uso da plataforma BuscaMissa.',
          canonical: 'https://buscamissa.com.br/termos',
        },
        loadComponent: () =>
          import("./modules/public/terms/terms/terms.component").then(
            (m) => m.TermsComponent
          ),
      },
      { path: "home", redirectTo: "/", pathMatch: "full" },
      // 404 real (noindex) em vez de redirecionar à home — elimina soft-404.
      {
        path: "**",
        data: {
          title: 'Página não encontrada | BuscaMissa',
          description: 'A página que você procura não existe ou foi movida.',
          noindex: true,
        },
        loadComponent: () =>
          import("./modules/public/not-found/not-found.component").then(
            (m) => m.NotFoundComponent
          ),
      },
    ],
  },
];
