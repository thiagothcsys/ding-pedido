# Ding Pedido — Pediu? Ding! (Cloudflare Workers + D1)

Plataforma de delivery para vender a restaurantes, sem comissão por pedido:

- **Essencial — R$ 149/mês:** cardápio digital com link e QR Code, pedidos de
  delivery/retirada/mesa, painel com aviso sonoro, Pix pela chave da loja,
  cartão e dinheiro com troco, cupons, gestão de pedidos e cardápio,
  relatórios básicos e suporte no painel.
- **Completo — R$ 249/mês:** tudo do Essencial, mais cashback/fidelidade,
  clientes inativos e recompra pelo WhatsApp, relatórios completos e
  fechamento de caixa, motoboys com fechamento, banner de promoção e
  “peça também”, taxa por bairro, agendamento, horário automático,
  Meta Pixel, Google Analytics e suporte prioritário.
- **Cadastro próprio com 7 dias grátis, sem cartão.** Sem multa de
  cancelamento. Ao fim do teste sem pagamento, a loja para de receber
  pedidos até você marcar pago ou estender o teste na Área do Dono.

Não promete o que ainda não tem: sem agente de WhatsApp, sem gateway de
pagamento (Pix é pela chave da loja, com conferência do comprovante) e sem
integração com iFood.

## Como funciona por dentro

- **Cloudflare Workers** serve o site (arquivos em `dist/`) e o servidor (`public/_worker.js`).
- **Banco D1** ligado pelo binding chamado **`DB`**. As tabelas são criadas
  sozinhas na primeira abertura — **não cole SQL no Console do D1**.
- Login de dono e lojista com e-mail e senha (hash PBKDF2 com salt no
  servidor; sessão em cookie httpOnly, guardada só como hash no banco).
- Separação total entre lojas conferida em toda rota do servidor: lojista
  só lê/altera a própria loja, cardápio, pedidos, clientes, cupons,
  motoboys e relatórios. Pedido público é recalculado no servidor
  (itens, adicionais, cupom, taxa, mínimo e cashback).
- Sem segredos no código e sem variáveis de ambiente obrigatórias.

## Publicar (passo a passo)

### 1. Criar o banco D1 vazio

1. Entre em https://dash.cloudflare.com e abra **Workers & Pages → D1**
   (ou **Storage & Databases → D1**).
2. Clique em **Create database**, nome: `ding-pedido`, e crie.
   Ele nasce vazio mesmo — o site cria as tabelas sozinho.

### 2. Subir no GitHub

1. Descompacte `ding-pedido-cloudflare.zip`.
2. Crie um repositório novo no GitHub, por exemplo `ding-pedido`.
3. Suba o **conteúdo** da pasta descompactada (os arquivos e pastas de
   dentro dela). **Não** suba a pasta pai, **não** suba o ZIP fechado e
   não suba `node_modules` nem `dist` se eles existirem na sua cópia.

### 3. Criar o projeto na Cloudflare (Workers Builds)

1. Na Cloudflare, abra **Workers & Pages → Create application →
   From Git repository → Continue with GitHub**.
2. Escolha o repositório `ding-pedido`.
3. Configure exatamente assim:
   - **Project name:** `ding-pedido`
   - **Build command:** `npm run build`
   - **Deploy command:** `npx wrangler deploy`
4. Clique em **Deploy** e espere o primeiro deploy terminar.

### 4. Ligar o banco D1 ao site

1. No projeto criado, abra **Settings → Bindings → Add →
   D1 database**.
2. **Variable name:** `DB` — exatamente assim, maiúsculo.
3. **D1 database:** selecione `ding-pedido` e salve.
4. Volte em **Deployments**, abra o deploy mais recente e clique em
   **Retry deployment** para republicar já com o banco ligado.

> Se abrir o site antes de ligar o banco, aparece o aviso
> “Banco D1 não ligado”. É só fazer o passo 4 e republicar.

### 5. Primeiro acesso (importante, nesta ordem)

1. Abra o endereço do site (algo como `ding-pedido.pages.dev`).
2. Toque em **Dono** e crie **seu** e-mail e senha de dono.
   Faça isso logo depois de publicar, antes de divulgar o link: depois
   que o dono existe, ninguém mais cria outro acesso de dono pela tela.
3. Em **Configurações**, cadastre seu WhatsApp de suporte.
4. Teste o fluxo inteiro:
   - Em janela anônima, **Lojista → Criar conta grátis** e cadastre uma
     loja de teste (7 dias). Monte um item, abra a loja.
   - Com outro celular, leia o QR Code da loja/mesa em **QR Codes**,
     faça um pedido completo e veja a campainha tocar no painel
     (toque antes em **Ativar aviso sonoro**).
   - Na Área do Dono, confira o cliente em teste e teste
     **Marcar pago** e **Estender teste +7**.
   - Arquive a loja de teste quando terminar.
5. Se quiser uma loja de exemplo pronta, use **Criar loja de
   demonstração** na Área do Dono (cupom `BEMVINDO10`). Ela só existe
   se você criar; arquive depois do teste.

### 6. Domínio próprio (opcional)

Em **Settings → Domains & Routes** do projeto dá para ligar um domínio seu
(ex.: `dingpedido.com.br`, se você registrar). Os links e QR Codes passam
a usar o endereço novo automaticamente — gere os QR Codes de novo depois
da troca. Antes de investir na marca, confira a disponibilidade do
domínio e a marca no INPI.

## Como atualizar depois

1. Suba os arquivos novos no mesmo repositório do GitHub (substituindo os
   antigos, mantendo o conteúdo na raiz do repositório).
2. A Cloudflare republica sozinha a cada envio. Se não republicar,
   **Deployments → Retry deployment**.
3. O banco D1 continua o mesmo: clientes, lojas e pedidos não se perdem
   na atualização. Tabelas novas, se houver, são criadas sozinhas.

## Operação e cuidados

- **Cobrança manual nesta fase:** o lojista paga por fora (Pix seu) e
  você clica em **Marcar pago (+30 dias)** na Área do Dono. Acompanhe os
  testes vencendo nos alertas do painel e chame o cliente antes de
  vencer — ninguém é cobrado sozinho.
- **Senha esquecida:** não há recuperação por e-mail nesta fase. O dono
  redefine o acesso do lojista em **Acesso do lojista** e envia a senha
  inicial pelo WhatsApp; o lojista troca no primeiro acesso.
- **Foto de item e da loja:** por link (URL) nesta fase. Upload de foto
  pode entrar depois, com o R2 da Cloudflare.
- **Backup do banco:** de tempos em tempos, exporte o D1 em
  **D1 → ding-pedido → Export** (ou `wrangler d1 export ding-pedido`)
  e guarde o arquivo. É o cuidado operacional mais importante: ali estão
  lojas, pedidos e clientes.
- **Um teste por e-mail/conta:** quem já usou os 7 dias não ganha outro
  teste recriando a conta com o mesmo e-mail.

## Rodar e testar no computador

```bash
npm install
npm run build
npx wrangler dev --d1 DB=ding-pedido --port 8788
# abra http://localhost:8788
npm test   # 46 verificações de ponta a ponta com D1 emulado
```

Os testes cobrem: criação do dono, cadastro próprio de 2 lojas, teste de
7 dias, isolamento loja contra loja (ler/editar pedidos, cardápio,
clientes e relatórios da outra loja é recusado), pedido completo com
adicional/cupom/troco e total recalculado, loja suspensa e teste vencido
recusando pedido, marcar pago/estender reativando, lojista sem acesso à
área do dono, senha errada com bloqueio e senhas guardadas só com hash.
