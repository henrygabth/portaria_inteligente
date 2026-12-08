# Portaria Inteligente: especificação completa (o que o sistema deve fazer)

> **Para o Claude Code:** este arquivo descreve **tudo** o que o sistema deve fazer, perfil por perfil, regra por regra.
> Sua tarefa é **comparar o código do repositório com esta especificação** e listar cada divergência:
> - função descrita aqui que não existe ou não funciona como descrito;
> - regra que o servidor não aplica (mesmo que a tela aplique);
> - erro de lógica, segurança, permissão, texto ou tela quebrada.
>
> Para cada problema, informe **arquivo, linha, o que está errado, como reproduzir e a correção sugerida**.
> **Não altere nada sem me perguntar.** Regras para qualquer correção:
> - mexer só no necessário;
> - manter a identidade visual (seção 15);
> - nunca commitar o `.env`;
> - rodar `npm test` no final (hoje são 218 testes, todos passando).
>
> A seção 17 lista pontos que eu já suspeito que estão errados ou incompletos. Confira esses primeiro.

---

## 1. Visão geral

O sistema controla a **saída de alunos durante o horário escolar**:

1. A **secretaria** cadastra o aluno (com foto 3x4) e vincula o responsável.
2. O **responsável** pede a saída pelo celular ou computador.
3. A **secretaria** aprova ou recusa.
4. A **portaria** confere o rosto do aluno pela foto e registra a saída. Depois registra o retorno.
5. O sistema detecta sozinho **atraso** (5 min) e **não retorno** (15 min).
6. O **professor** acompanha as saídas e os retornos das suas turmas.
7. Todos são avisados por **e-mail**, **notificação no celular** (Web Push) e **na tela, em tempo real**.
8. Tudo fica registrado: histórico de cada pedido, auditoria de ações e relatórios.

**Tecnologia:**
- **Back-end:** Node.js e Express 5.
- **Banco:** MySQL (TiDB Cloud em produção).
- **Front-end:** HTML, CSS e JS puro em `public/`.
- **Autenticação:** JWT + bcrypt.
- **E-mail:** Brevo.
- **Avisos no celular:** Web Push com VAPID.
- **Tempo real:** Server-Sent Events.
- **Hospedagem:** Render.
- **Testes:** `node --test`.

---

## 2. Perfis (papéis) e o que cada um pode fazer

| Papel no banco (`tipo_usuario`) | Quem é | Página principal |
|---|---|---|
| `PAI` (também aceito `RESPONSAVEL`) | Responsável pelo aluno | `home.html` |
| `SECRETARIA` | Secretaria da escola | `secretaria.html` |
| `PORTARIA` / `PORTEIRO` (equivalentes) | Portaria | `portaria.html` |
| `PROFESSOR` | Professor | `professor.html` |
| `ADMIN` | Administração | `selecionar-painel.html` (escolhe entre secretaria e portaria) |

**Regra geral:** a permissão é **sempre conferida no servidor** (middleware `auth` + `exigirPapel`), nunca só escondendo botão na tela. Rotas com `:id` só aceitam inteiro positivo; qualquer outro valor devolve 400.

### Matriz de permissões (resumo)

| Ação | PAI | SECRETARIA | PORTARIA | PROFESSOR | ADMIN |
|---|---|---|---|---|---|
| Criar pedido de saída (só para aluno vinculado a ele) | ✅ | ✅ (pode informar outro solicitante) | ❌ | ❌ | ✅ |
| Aprovar, recusar ou cancelar pedido | ❌ | ✅ | ❌ | ❌ | ✅ |
| Registrar saída e retorno | ❌ | ❌ | ✅ | ❌ | ✅ |
| "Não é este aluno" (identificação) | ❌ | ✅ | ✅ | ❌ | ✅ |
| Ver foto do aluno | só dos próprios filhos | ✅ | ✅ | ❌ | ✅ |
| Cadastrar alunos, turmas, importar planilha | ❌ | ✅ | ❌ | ❌ | ✅ |
| Vincular responsável | ❌ | ✅ | ❌ | ❌ | ✅ |
| Criar login da portaria e de professor | ❌ | ✅ | ❌ | ❌ | ✅ |
| Criar login da **secretaria** | ❌ | ❌ | ❌ | ❌ | ✅ (só o ADMIN) |
| Relatórios, auditoria, histórico geral | ❌ | ✅ | ❌ | ❌ | ✅ |
| Saúde do sistema | ❌ | ✅ | ❌ | ❌ | ✅ |
| Backup (baixar ou gerar) | ❌ | ❌ | ❌ | ❌ | ✅ |
| Painel "Minhas Turmas" e comunicados | ❌ | ❌ | ❌ | ✅ | ❌ |

A portaria **não decide nada**: só executa o que a secretaria aprovou.

---

## 3. Ciclo de vida do pedido de saída

### 3.1 Status

`PENDENTE` → `APROVADA` → `EM_SAIDA` → `CONCLUIDA`, com saídas laterais `RECUSADA` e `CANCELADA`.

| De | Para | Quem | Condição |
|---|---|---|---|
| (novo) | `PENDENTE` | Responsável, secretaria ou horário fixo automático | Validações da seção 4.2 |
| `PENDENTE` | `APROVADA` | Secretaria/Admin | — |
| `PENDENTE` | `RECUSADA` | Secretaria/Admin | Motivo obrigatório (1 a 500 caracteres) |
| `APROVADA` | `CANCELADA` | Secretaria/Admin | Motivo obrigatório (1 a 500); só enquanto o aluno não saiu |
| `APROVADA` | `PENDENTE` | Portaria | Clicou em **"Não é este aluno"** (volta para a secretaria conferir) |
| `APROVADA` | `EM_SAIDA` | Portaria | Clicou em "É o aluno" (pedido de almoço) |
| `APROVADA` | `CONCLUIDA` | Portaria | Pedido do tipo **CASA**: a saída já conclui o pedido |
| `EM_SAIDA` | `CONCLUIDA` | Portaria | Registrou o retorno |

**Regras obrigatórias:**
- Toda transição confere o status atual dentro de uma **transação com `SELECT ... FOR UPDATE`**. Se o status mudou nesse meio-tempo (dois cliques, duas abas), responde **409** com "O pedido mudou de situação. Atualize a lista."
- Não pode existir transição fora desta tabela. Por exemplo:
  - a portaria não libera um pedido pendente;
  - ninguém libera duas vezes;
  - não se cancela um pedido com o aluno já fora.
- Toda transição grava uma linha em `historico_pedidos` (status anterior, status novo, quem fez, observação, data). Esse histórico é imutável.
- Ao registrar a saída grava `hora_saida_real`; ao registrar o retorno grava `hora_retorno_real`.
- **Tipo CASA:** sem horário de retorno, sem alerta de atraso, não aparece em "Registrar Retorno". O histórico registra "Aluno liberado pela portaria para ir para casa".

### 3.2 Tipos de saída

- **ALMOCO** (padrão): o aluno sai e volta. O horário de retorno é **opcional**. Sem retorno previsto não há alerta de atraso.
- **CASA**: o aluno vai embora e não volta no dia. O motivo é **obrigatório** (mínimo 3 caracteres).

---

## 4. Responsável (`home.html`)

### 4.1 Telas
- **Início:** explicação do que dá para fazer.
- **Criar Solicitação.**
- **Pedidos Recorrentes** (horário fixo).
- **Histórico de Solicitações:** status de cada pedido; nos recusados e cancelados mostra o motivo.
- **Mensagens com a Secretaria** (chat).
- **Minha Conta.**

### 4.2 Criar solicitação: regras do servidor
- **Aluno:** escolhido da lista dos alunos **vinculados** ao responsável. O servidor confere o vínculo (`responsaveis_alunos`); sem vínculo responde 403 "Este aluno não está vinculado à sua conta."
- **Solicitante:** é sempre quem está logado. Só secretaria e admin podem informar outro `solicitante_id`.
- **Tipo:** `ALMOCO` ou `CASA`; qualquer outro valor dá 400.
- **Horário de saída:** obrigatório, formato `AAAA-MM-DDTHH:MM`. Não pode estar no passado (tolerância de 10 min para relógio atrasado) e no máximo 60 dias no futuro.
- **Horário de retorno** (só ALMOCO, opcional):
  - formato válido;
  - **depois** da saída;
  - no máximo 12 horas depois (mesmo dia).
- **Motivo:** até 255 caracteres. Obrigatório (mínimo 3) no tipo CASA; se vier vazio no CASA, nada é gravado. Sem motivo no ALMOCO, grava nulo.
- **Observações:** até 500 caracteres.
- O pedido nasce `PENDENTE` com nome e turma do aluno vindos do banco (não do navegador).
- **Avisos:** a secretaria recebe aviso no celular ("Nova solicitação de saída") e o contador da tela dela é atualizado.

### 4.3 Pedidos recorrentes (horário fixo)
- O responsável cadastra, para um aluno vinculado:
  - um ou vários dias da semana (0 = domingo até 6 = sábado);
  - horário de saída;
  - retorno opcional (depois da saída);
  - motivo.
- Horário repetido para o mesmo aluno e dia responde **409**.
- Pode **pausar/reativar** e **excluir** cada horário fixo (só os próprios).
- **Geração automática:** a cada 5 minutos e ao iniciar o servidor, o sistema cria o pedido do dia para cada horário fixo ativo do dia da semana:
  - só cria se o aluno estiver **ativo**;
  - nunca cria duas vezes no mesmo dia (`existePedidoHoje`; trava contra execução simultânea);
  - **o pedido gerado nasce PENDENTE e precisa da aprovação da secretaria.**
- Se o horário fixo for cadastrado para hoje e a hora ainda não passou, o pedido de hoje já é criado na hora.

### 4.4 Minha Conta
- Editar:
  - nome (até 150 caracteres);
  - e-mail (válido e único; se já for de outra conta, 409);
  - telefone (até 20 caracteres).
- **Trocar a senha:** exige a senha atual e segue as regras de senha (seção 9.3). A troca derruba as outras sessões; a aba atual recebe um token novo.
- **Código por e-mail ao entrar:** o responsável pode desligar ou ligar o código do login (seção 9.2). Desligar pede a senha atual e avisa por e-mail.
- **Notificações no celular:**
  - ligar, desligar ou enviar um teste;
  - mostra o estado real: "Ligados" se o aparelho está inscrito.
- **Privacidade (LGPD):**
  - **Baixar meus dados:** arquivo JSON com todos os dados do titular.
  - **Excluir minha conta:** exige a senha e digitar `EXCLUIR`.
  - A exclusão é recusada (409) se houver saída em andamento (pendente, aprovada ou aluno fora).
  - Ao excluir, os dados pessoais são **anonimizados** (nome, CPF, e-mail, telefone, mensagens, aparelhos). O registro das saídas continua com a escola, sem identificar a pessoa, e um e-mail de confirmação é enviado.
  - Contas da equipe não podem se excluir (403: "Procure o administrador").

### 4.5 Avisos que o responsável recebe
- **E-mail:**
  - recusa e cancelamento, com o motivo;
  - saída;
  - saída para casa;
  - retorno;
  - retorno atrasado;
  - atraso (5 min);
  - não retorno (15 min).
- **No celular:** aprovada, recusada, cancelada, saiu, foi para casa, voltou, voltou com atraso, ainda não voltou, não retornou.
- **Mensagens:** chat com a secretaria (seção 10.1).

---

## 5. Secretaria (`secretaria.html`)

### 5.1 Menu (nesta ordem)
1. Início
2. Relatórios
3. Solicitações
4. Mensagens
5. Chat com a Portaria
6. **Chat com Professores**
7. Vincular Responsável
8. Salas e Turmas
9. Gerenciar Alunos
10. Gerenciar Perfis
11. Professores e Turmas (`professores-admin.html`)
12. Histórico
13. Auditoria
14. Saúde do Sistema
15. Trocar de Painel (só ADMIN)
16. Sair

As telas avulsas (`professor.html`, `professores-admin.html`, `conta.html`) montam o mesmo menu pelo `layout.js`. A lista `MENUS` de lá precisa estar igual às sidebars das páginas.

`secretaria.html?tela=<id>` abre direto a tela pedida (usado pelos links dos e-mails e das notificações).

### 5.2 Solicitações
- Lista os pedidos `PENDENTE` com aluno, turma, tipo, horários, motivo, observações e quem pediu.
- Se o pedido **voltou da portaria** ("Não é este aluno"), a observação aparece em destaque vermelho com ícone de alerta.
- **Aprovar:** vai para a lista da portaria.
- **Recusar:** pede o motivo e manda e-mail ao responsável. A resposta diz se o e-mail foi ou não enviado.
- **Cancelar** um pedido aprovado que ainda não saiu: pede o motivo e manda e-mail.

### 5.3 Vincular Responsável
Campos:
- nome, CPF (11 dígitos), telefone e e-mail do responsável;
- **RM do Aluno**;
- nome do aluno, turma, parentesco;
- foto 3x4 (opcional, com confirmação "Continuar sem foto?").

**E-mail:**
- é verificado antes (formato, domínio que recebe e-mail, sugestão de correção de digitação);
- se o e-mail **já é de um responsável**, não cria outra conta: só vincula o novo aluno (caso de irmãos) e avisa por e-mail;
- se o e-mail é de **outro tipo de conta**, recusa.

**RM:**
- vira a **matrícula** do aluno (não pode virar `AUTO-...`);
- se já existe aluno com esse RM e o mesmo nome (ignora acento, maiúsculas e espaços), reaproveita esse aluno;
- se o aluno existia com matrícula `AUTO-` ou `IMP-`, troca pelo RM;
- se o RM é de **outro aluno**, responde 409 "O RM X já pertence ao aluno Fulano" **antes** de criar a conta;
- aceita letras, números, ponto, barra e traço, até 50 caracteres, com zeros à esquerda.

**Conta nova:**
- senha temporária de 10 caracteres, com letras e números, sem caracteres parecidos (0/O, 1/l/I), enviada por e-mail;
- se o e-mail falhar, a tela mostra a senha temporária para a secretaria passar ao responsável;
- no primeiro acesso o responsável é obrigado a trocar a senha e aceitar os termos.

A foto é enviada depois de criar a conta. Se falhar, a conta fica criada e a tela avisa para pôr a foto em Gerenciar Alunos.

### 5.4 Gerenciar Alunos
- Lista com busca e filtros.
- Mostra a **matrícula**.
- Trocar a turma (virada de ano letivo) e ativar/desativar o aluno.
- **Aluno inativo** não aparece para o responsável criar pedido e não gera pedido de horário fixo.
- Foto 3x4:
  - recortada e comprimida no navegador;
  - o servidor aceita só JPEG verdadeiro (confere a assinatura do arquivo) de até 400 KB.
- **Importar planilha** (.xlsx ou .csv, lida no navegador, sem biblioteca externa):
  - colunas obrigatórias: **Nome** e **Turma**;
  - colunas opcionais: **Matrícula** e **Data de nascimento**;
  - nomes de coluna aceitos: Nome/Aluno/Estudante; **Matrícula/RA/RM/Registro**; Turma/Sala/Classe/Série; Nascimento/Data;
  - botão "Baixar planilha modelo";
  - **prévia** antes de gravar, linha por linha: novo, já existe ou erro, com o motivo;
  - opção "Criar as turmas que ainda não existem" (sem ela, turma desconhecida é erro);
  - matrícula vazia é gerada automaticamente (`IMP-...`);
  - data aceita dd/mm/aaaa, aaaa-mm-dd ou número de série do Excel, entre 1990 e hoje;
  - no máximo 2.000 linhas por vez;
  - recusa duplicados: mesma matrícula, ou mesmo nome na mesma turma, inclusive dentro da própria planilha;
  - grava só os novos e registra na auditoria quantos entraram.

### 5.5 Salas e Turmas
- **Cadastrar e renomear:**
  - nome de 1 a 100 caracteres, sem `< > { }`;
  - turno: Manhã, Tarde, Noite ou Integral (aceita sem acento ou em maiúsculas);
  - nome repetido dá 409.
- **Remover:** só turma **vazia**. Com alunos ou professores, responde 409 explicando o que tirar antes.

### 5.6 Gerenciar Perfis
- Lista os usuários com papel e status.
- **Novo login da equipe:**
  - a secretaria cria **portaria** e **professor**;
  - só o **ADMIN** cria **secretaria**;
  - o convite vai por e-mail com a senha temporária;
  - no primeiro acesso a pessoa recebe o código, cria a própria senha e aceita a política.
- **Reenviar convite:** gera uma nova senha temporária e invalida a anterior.
- **Ativar/desativar perfil:**
  - ninguém desativa o próprio perfil;
  - só desativa tipos de perfil que tem permissão de gerir;
  - perfil desativado não entra. A mensagem só aparece **depois** de a senha estar certa, para não revelar quais e-mails existem;
  - as sessões abertas de um perfil desativado passam a receber 403.

### 5.7 Professores e Turmas (`professores-admin.html`)
- Cadastrar professor:
  - nome, CPF de 11 dígitos, e-mail, senha de 8 a 72 caracteres com letras e números;
  - pelo menos uma turma válida.
- Mudar as turmas de cada professor.

### 5.8 Relatórios
- **Período livre:** datas `AAAA-MM-DD`, início ≤ fim, no máximo 1 ano.
- **Filtro:** turma opcional.
- **Indicadores:**
  - pedidos;
  - saídas;
  - % de retorno no horário;
  - atrasos;
  - tempo médio fora;
  - tempo de resposta da secretaria.
- Gráficos.
- **Exportar:** planilha (CSV) e PDF.
- **"Situação agora":** pendentes, fora da escola e atrasados.

### 5.9 Histórico, Auditoria e Saúde
- **Histórico geral:** pedidos já decididos ou que passaram pela portaria (limite padrão 300, máximo 1.000), com a linha do tempo de cada pedido.
- **Auditoria:**
  - registra ações importantes: login, aprovação, recusa, cancelamento, saída, retorno, identificação negada, vínculos, importação, perfis, exclusão de conta, backup etc.;
  - cada registro tem quem fez, papel, IP e data;
  - filtros e exportação em CSV;
  - trilha completa por pedido;
  - também mostra as **ocorrências** automáticas (atraso e não retorno) e quais avisos foram enviados.
- **Saúde do Sistema**, com situação ok, atenção ou erro para:
  - banco de dados;
  - tamanho do banco;
  - rotinas automáticas (atenção se a última verificação passou de 3 min);
  - e-mails de aviso;
  - notificações no celular;
  - backup automático (atenção se o último passou de 30 h);
  - segurança nas últimas 24 h.

  O **ADMIN** baixa ou gera o backup manual (até 6 por hora).

### 5.10 Avisos que a secretaria recebe
- **No celular:** nova solicitação, mensagem de responsável, mensagem de professor, atraso, não retorno, retorno atrasado, "Portaria: aluno não confere" (urgente).
- **E-mail:**
  - eventos de movimentação: saída, retorno, atraso, não retorno, para casa;
  - com `ALERTAS_EQUIPE=criticos`, a secretaria e a portaria recebem por e-mail **só** atraso, não retorno e chegada atrasada (igual à seção 12);
  - mensagem de chat não lida.
- **Na tela:** sino, som e janela; contadores no menu (Mensagens, Chat com a Portaria, Chat com Professores).

---

## 6. Portaria (`portaria.html`)

### 6.1 Telas
- **Início.**
- **Saídas Autorizadas:** pedidos `APROVADA`.
- **Registrar Retorno:** pedidos `EM_SAIDA`, só do tipo almoço.
- **Histórico de Saídas Realizadas.**
- **Chat com a Secretaria.**

### 6.2 Regras
- O servidor só deixa a portaria consultar os status `APROVADA`, `EM_SAIDA` e `CONCLUIDA` (403 para os outros). A trilha de um pedido fora desses status dá 404.
- Antes de liberar, abre a janela **"Confira o aluno antes de liberar"**:
  - foto 3x4 grande, nome, turma, tipo e motivo;
  - **sem foto:** aviso "Aluno sem foto cadastrada: confira um documento com foto".
- **"É o aluno":**
  - almoço → `EM_SAIDA`;
  - casa → `CONCLUIDA`;
  - grava na auditoria e dispara os avisos de SAIDA ou CASA.
- **"Não é este aluno":**
  - a saída **não** é registrada e o pedido **volta para `PENDENTE`**, com a observação "Portaria: a pessoa não conferiu com a foto do aluno. Confira antes de aprovar de novo.";
  - **some da lista da portaria e não pode mais ser liberado** até a secretaria aprovar de novo;
  - grava na auditoria;
  - avisa a secretaria em tempo real, no chat da equipe e no celular (urgente);
  - a tela mostra "O pedido voltou para a secretaria conferir";
  - se o pedido já tinha mudado de status (409), só registra a identificação negada.
- **Fechar a janela no ×** não libera nada.
- **Retorno:**
  - só para pedidos `EM_SAIDA`;
  - grava a hora real;
  - se passou de 5 minutos do previsto, gera o comunicado de ATRASADO antes do de RETORNO e avisa como **CHEGOU_ATRASADO**;
  - **encerra as ocorrências abertas** de atraso e não retorno.
- Após cada ação, a lista é recarregada.

---

## 7. Professor (`professor.html`)

### 7.1 Telas
- **Minhas Turmas:** painel do dia, só das turmas vinculadas a ele.
- **Comunicados.**
- **Falar com a Secretaria** (chat).
- **Minha Conta.**

`professor.html?tela=tela-painel|tela-comunicados|tela-chat` abre direto a tela.

### 7.2 Minhas Turmas
- **Abas com contador:**
  - Com movimentação hoje;
  - Saída autorizada;
  - Fora da escola;
  - Atrasados agora (destaque vermelho);
  - Foram para casa;
  - Todos os alunos.
- **Situações:**
  - Sem saída hoje;
  - Saída autorizada / Liberação para casa autorizada;
  - Fora da escola;
  - Atrasado;
  - Não voltou;
  - Voltou;
  - Voltou atrasado;
  - Foi para casa.
- O sistema **não registra a chegada** do aluno: quem não tem pedido aparece como "Sem saída hoje" (nunca "na escola").
- Colunas: aluno, situação, saída (prevista e real), retorno (previsto, real e minutos de atraso), motivo.
- Filtro por turma e busca por nome.
- Atualiza em tempo real. Sem tempo real, consulta a cada 15 s; com ele, a cada 60 s.
- Professor **sem turma** vê "Você ainda não possui turmas vinculadas. Solicite o vínculo à secretaria."
- O professor **não vê a foto** do aluno.

### 7.3 Comunicados
- **Tipos:** APROVADA, SAIDA, CASA, RETORNO, ATRASADO, NAO_RETORNOU, RECUSADA, CANCELADA.
- **Filtros:** turma, aluno, tipo e data.
- **Paginação.**
- **Marcar como lido**, só os próprios.
- Contador de não lidos no menu e no título da aba.
- Aviso na tela e notificação do navegador quando chega um comunicado novo.
- **Sem duplicação:** um comunicado por pedido, professor e tipo; os que falharem são refeitos a cada 5 min.

### 7.4 Login do professor
O professor também entra com senha e código por e-mail, como os outros perfis (seção 9.2).

---

## 8. Administração (ADMIN)
- Ao entrar, vai para `selecionar-painel.html` e escolhe para onde ir (secretaria ou portaria).
- Tem tudo da secretaria, mais:
  - criar login da **secretaria**;
  - **backup** manual;
  - "Trocar de Painel" no menu.
- `professor.html` com um ADMIN logado redireciona para `selecionar-painel.html`.

---

## 9. Login, sessão e segurança

### 9.1 Login
- **E-mail e senha:** só pelo e-mail. Não aceita nome parecido.
- **Erro:**
  - e-mail inexistente ou senha errada respondem igual: 401 "Credenciais inválidas";
  - o bcrypt roda também com hash falso, para o tempo de resposta não revelar se a conta existe.
- **Senha antiga em texto puro:** se o login der certo, ela é migrada na hora para bcrypt.
- **Limite de tentativas:** a cada 15 minutos, 8 por e-mail no mesmo IP, 30 por e-mail somando todos os IPs e 40 por IP.
- **Sessão:** JWT HS256 válido por **8 horas**, com `token_versao`. Trocar ou redefinir a senha aumenta a versão e derruba todas as outras sessões, que recebem 401 "Sua sessão expirou".
- **Antes de liberar o uso, o sistema obriga:**
  - **primeiro acesso:** criar a própria senha (`trocar-senha.html`). Enquanto não trocar, as rotas respondem 403 com `trocarSenha: true`;
  - **termos:** aceitar o termo de uso e a política de privacidade (versão atual `2026-11`). Mudou a versão, pede de novo.
- **Perfil desativado:** 403 em qualquer rota, mesmo com token válido.

### 9.2 Login em duas etapas (código por e-mail)
- **Vale para:** todos os perfis: responsável (`PAI`), professor, secretaria, admin e portaria.
- **Opção do responsável:** só o responsável pode desligar o código, em **Minha Conta** (cartão "Código por e-mail ao entrar"). Desligar exige a senha atual; ligar de novo, não. A mudança gera e-mail para a própria pessoa e registro na auditoria (`CODIGO_LOGIN_DESLIGADO` / `CODIGO_LOGIN_LIGADO`). Para professor, secretaria, portaria e admin o código é obrigatório (403 se tentarem desligar). A escolha fica na coluna `usuarios.dois_fatores_desligado`.
- **Configuração:** `DOIS_FATORES_PAPEIS` no `.env` muda a lista; `DOIS_FATORES=desligado` desativa.
- **Fluxo:**
  - senha certa → código de **6 números** por e-mail;
  - vale **10 minutos** e só pode ser usado uma vez;
  - **5 erros** bloqueiam o código e é preciso entrar com a senha de novo;
  - a tela mostra quantas tentativas restam.
- **Limite:** no máximo alguns códigos pedidos a cada 15 min (429 "Aguarde 15 minutos"); 20 confirmações por IP a cada 15 min.
- **"Confiar neste aparelho"** dispensa o código por **30 dias** naquele aparelho.
- **Mesmo depois de a senha estar certa no 1º passo**, o perfil desativado é barrado no 2º.

### 9.3 Senhas
- **Regra:** de 8 a 72 caracteres, com **letras e números**.
- **Recuperar senha:**
  - a resposta é sempre igual, exista o e-mail ou não;
  - o link vale **30 minutos**, serve **uma vez** e deixa de valer quando a senha muda;
  - limites: 5 pedidos por IP por hora e 10 redefinições por IP por hora.

### 9.4 Outras proteções
- Cabeçalhos de segurança (CSP, anti-iframe etc.).
- Erros nunca devolvem stack trace (500 "Erro interno do servidor"); JSON inválido dá 400; corpo grande demais dá 413.
- Rota `/api` inexistente responde **JSON 404**, não HTML.
- **Texto do usuário:** todo texto exibido na tela é escapado (contra XSS) e todo texto colocado em e-mail passa por `escaparHtml`.
- **SQL:** consultas sempre parametrizadas.
- O cadastro direto de usuário (`/usuarios/cadastrar`) só funciona para secretaria e admin logados: ninguém de fora cria conta escolhendo o próprio papel.
- Formulário de contato comercial: 5 envios por IP por hora.

---

## 10. Chats

### 10.1 Responsável ⇄ Secretaria
- Uma conversa por responsável. O responsável só vê **a própria**: o id vem do token, nunca da URL.
- **Secretaria:**
  - lista as conversas com não lidas primeiro, depois as mais recentes;
  - mostra os alunos de cada responsável;
  - **busca** para iniciar conversa com quem ainda não escreveu;
  - só inicia conversa com responsável **ativo e com aluno vinculado**.
- **Mensagens:**
  - até 1.000 caracteres;
  - **15 por minuto** por pessoa (429);
  - reenvio da mesma mensagem (mesmo `client_uuid`) **não duplica**.
- **Leitura:** abrir a conversa marca como lidas as mensagens do outro lado.
- **Contador** de não lidas no menu.
- **Tempo real:** evento `chat:mensagem`. Sem tempo real, consulta a cada 8 s.
- **Avisos:**
  - notificação no celular para o outro lado;
  - mensagem **não lida por 2 min** (`CHAT_AVISO_MINUTOS`) gera **e-mail**, no máximo **um a cada 30 min** por conversa e direção;
  - para a secretaria, o e-mail vai a todas as secretárias ativas.

### 10.2 Secretaria ⇄ Portaria (chat da equipe)
- Canal único entre as duas equipes. Os responsáveis não veem.
- **"Visto":** marca até onde cada usuário leu.
- **Respostas rápidas** prontas para cada lado.
- Mesmos limites de tamanho, envio por minuto e não duplicação.
- Tempo real com os eventos `equipe:mensagem` e `equipe:lida`.

### 10.3 Professor ⇄ Secretaria (novo)
- Cada professor tem **a sua** conversa com a secretaria (tabela `chat_professores`). O professor só vê a própria.
- **Na secretaria, a tela "Chat com Professores"** lista **todos os professores ativos**, mesmo sem mensagem, mais os inativos que já conversaram:
  - mostra as turmas e a última mensagem;
  - não lidas primeiro;
  - busca por nome ou turma.
- A secretaria **não** manda mensagem para professor inativo (403) nem para quem não é professor (404).
- **Mensagens:** mesmas regras de tamanho, limite por minuto, não duplicação e marcação de lida. As próprias mensagens mostram ✓ (enviada) ou ✓✓ (lida).
- **Tempo real:** eventos `chatprof:mensagem` e `chatprof:lida`. Sem tempo real, consulta a cada 8 s.
- **Avisos:**
  - **no celular:** para a secretaria, abrindo `secretaria.html?tela=tela-chat-professores`; para o professor, abrindo `professor.html?tela=tela-chat`;
  - **e-mail** de mensagem não lida, com as mesmas regras de 2 min e 30 min.
- **Contador:** `contadorChatProf` nos dois menus.

---

## 11. Rotinas automáticas (`utils/agendador.js`)

| Rotina | Frequência | O que faz |
|---|---|---|
| Horários fixos | ao iniciar e a cada 5 min | Cria o pedido do dia (seção 4.3) |
| Atrasos | a cada 1 min | Retorno previsto + 5 min sem retorno → **ATRASADO**; + 15 min → **NAO_RETORNOU**. Grava a ocorrência e o comunicado para os professores, avisa todos. Nunca avisa duas vezes o mesmo evento. Só olha pedidos das últimas 24 h. |
| Fila de e-mails | junto com a de atrasos | Envia os e-mails pendentes em paralelo (`EMAIL_CONCORRENCIA`, de 1 a 10), com novas tentativas |
| Avisos de chat | junto com a de atrasos | E-mail de mensagem não lida (chat do responsável e chat do professor; o chat da equipe não manda e-mail) |
| Comunicados do dia | ao iniciar e a cada 5 min | Refaz os comunicados de professor que ficaram sem gravar |
| Diária | de hora em hora | Backup automático 1 vez por dia de madrugada (guarda os 7 últimos em `BACKUP_DIR`) e limpeza dos códigos de login antigos |
| Manter acordado | a cada 10 min | No Render grátis, o próprio servidor visita `/api/saude` para não "dormir" (`MANTER_ACORDADO=desligado` desliga) |

- Ao iniciar, o servidor roda `utils/migrar.js`, que **cria sozinho** as tabelas e colunas que faltarem sem apagar dados (inclusive `chat_professores` e `chat_professores_avisos`).
- **Datas e horas:** usar o fuso da escola (`TZ` / `TZ_ESCOLA`, padrão `America/Sao_Paulo`).

---

## 12. Avisos: quem recebe o quê

| Evento | Responsável | Secretaria | Portaria | Professores da turma |
|---|---|---|---|---|
| Nova solicitação | — | celular | — | — |
| Aprovada | celular | — | — | comunicado |
| Recusada | e-mail (com motivo) + celular | — | — | comunicado |
| Cancelada | e-mail (com motivo) + celular | — | — | comunicado |
| Saída (almoço) | e-mail + celular | e-mail* | e-mail* | e-mail + comunicado |
| Saída para casa | e-mail + celular | e-mail* | e-mail* | e-mail + comunicado |
| Retorno no horário | e-mail + celular | e-mail* | e-mail* | e-mail + comunicado |
| Atraso (5 min) | e-mail + celular | e-mail + celular + tela | e-mail + tela | e-mail + comunicado |
| Não retorno (15 min) | e-mail + celular | e-mail + celular + tela | e-mail + tela | e-mail + comunicado |
| Voltou atrasado | e-mail + celular | e-mail + celular + tela | e-mail + tela | e-mail + comunicado |
| "Não é este aluno" | — | tela + chat da equipe + celular (urgente) | tela | — |
| Mensagem de chat | celular + e-mail se não lida | celular + e-mail se não lida | — | celular + e-mail se não lida (chat do professor) |

\* Com `ALERTAS_EQUIPE=criticos`, a secretaria e a portaria **não** recebem e-mail desses eventos normais, só de atraso, não retorno e chegada atrasada.

**Regras dos e-mails:**
- um e-mail **por pessoa** (nunca todos em cópia);
- **sem duplicar** o mesmo evento para a mesma pessoa;
- envio em **fila**: falha no e-mail **nunca** bloqueia a portaria nem a secretaria;
- avisos de atraso deixam de ser enviados se o aluno já voltou.
- **Notificações no celular:** o aparelho precisa estar inscrito. O convite aparece no login e pode ser ligado ou desligado em Minha Conta. Se a pessoa desligou, o sistema não reinscreve sozinho.

---

## 13. Tempo real (`/api/tempo-real/eventos`)
- Uma conexão SSE por aba, autenticada pelo cabeçalho `Authorization` (nunca token na URL).
- **Limites:** no máximo 5 conexões por usuário; batida a cada 25 s; conexão com token vencido é fechada.
- Só emite o que **já foi gravado no banco**. Ao reconectar, a tela recarrega do banco.
- **Eventos:**
  - `chat:mensagem`, `chat:lida`;
  - `equipe:mensagem` (também usado no aviso de identificação negada), `equipe:lida`;
  - `chatprof:mensagem`, `chatprof:lida`;
  - `comunicado`;
  - `alerta:atraso`;
  - `pedido`: pedido novo (vai para a secretaria e o ADMIN) ou que mudou de situação (vai também para a portaria e para o responsável que fez o pedido). É ele que atualiza sozinhas as listas da secretaria e da portaria.

---

## 14. Dados (MySQL)

**Tabelas:**
`usuarios`, `alunos`, `alunos_fotos`, `turmas`, `responsaveis_alunos`, `pedidos_saida`, `pedidos_recorrentes`, `historico_pedidos`, `ocorrencias_pedidos`, `comunicados_professores`, `professores_turmas`, `alertas_email_envios`, `push_inscricoes`, `push_envios`, `chat_mensagens`, `chat_avisos_email`, `chat_equipe`, `chat_equipe_leitura`, `chat_professores`, `chat_professores_avisos`, `auditoria`, `login_codigos`, `dispositivos_confiaveis`, `contatos_comerciais`, `config_sistema`.

**Regras importantes:**
- `alunos.matricula` é **NOT NULL UNIQUE**, VARCHAR(50). `data_nascimento` é opcional.
- `pedidos_saida.status` ∈ {PENDENTE, APROVADA, RECUSADA, EM_SAIDA, CONCLUIDA, CANCELADA}; `tipo` ∈ {ALMOCO, CASA}.
- Excluir usuário apaga em cascata as mensagens e avisos de chat dele.
- O SQL manual de cada módulo está em `database/` (`*_up.sql` e `*_down.sql`). O `schema.sql` lista a ordem de aplicação.

---

## 15. Interface, acessibilidade e identidade visual

**Identidade visual (não mudar):**
- barra azul no topo, menu lateral e cartões brancos;
- fundo com pontinhos ligados por linhas (partículas);
- cores: azul-marinho `#0A192F`, azul `#0052CC`, azul-claro `#E6F0FF`, texto `#333333`;
- fonte Montserrat;
- tema escuro opcional.

**Menu "Como você quer ver o sistema?"** em todas as telas:
- alto contraste, modos para daltonismo, sépia;
- texto até 150%;
- fonte mais legível, guia de leitura, cursor grande, pausar animações;
- **ouvir a tela** e "ler o que eu tocar";
- **VLibras**.

**Outros requisitos:**
- **Leitor de tela:** compatível (rótulos, `aria-live` nos avisos, `role="alert"` nos erros).
- **Celular:** tudo funciona no celular; tabelas viram cartões e o menu fecha ao escolher uma opção.
- **PWA:**
  - instalável;
  - tela `offline.html` sem internet;
  - o service worker **nunca** guarda `/api` em cache;
  - páginas vêm da rede primeiro;
  - CSS e JS são versionados com `?v=` (mudou o arquivo, sobe a versão).
- **Página pública `conheca.html`:** apresentação e formulário de contato comercial, que grava em `contatos_comerciais` e manda e-mail.
- **Política de privacidade:** `politica-privacidade.html`.

**Regras do material público** (vale para `conheca.html`, textos visíveis, e-mails e README):
- não citar a instituição de ensino nem que é trabalho escolar;
- não usar nomes de pessoas reais nos exemplos;
- não inventar números, clientes ou depoimentos;
- contato público: portariainteligente950@gmail.com e @portariainteligente.br.

---

## 16. Configuração (`.env`, nunca vai para o Git)

**Variáveis principais:**
- **banco:** `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`;
- **sessão e fuso:** `JWT_SECRET`, `TZ_ESCOLA`;
- **e-mail:** `BREVO_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO`;
- **endereço público:** `BASE_URL`;
- **opcionais:**
  - `ALERTAS_EQUIPE`, `EMAIL_COTA_DIARIA` (padrão 300), `EMAIL_CONCORRENCIA`;
  - `DOIS_FATORES`, `DOIS_FATORES_PAPEIS`;
  - `CHAT_AVISO_MINUTOS`;
  - `BACKUP_DIR`, `BACKUP_MANTER`;
  - `MANTER_ACORDADO`, `MANTER_ACORDADO_URL`;
  - chaves VAPID do push.

**Comportamentos esperados:**
- Sem `JWT_SECRET`, o servidor se recusa a iniciar.
- O Render pode sobrescrever variáveis do `.env`. A `DOIS_FATORES_PAPEIS` lá precisa incluir `PAI` ou ser apagada.

---

## 17. Pontos que eu já suspeito: confira primeiro

1. **Login com Google:** existe `loginGoogle` no `usuariosController.js`, mas **nenhuma rota** em `api/usuariosRotas.js` chama essa função e **não há botão** do Google na tela. Ou liga de verdade (rota + botão), ou remove o código morto. Também existe um `GOOGLE_CLIENT_ID` fixo no código como valor padrão: conferir se deve ficar só no `.env`.
2. **`register.html` órfã:** a página de cadastro chama `/usuarios/cadastrar`, que só aceita secretaria e admin logados. Para quem vem de fora ela sempre falha. Nenhuma tela leva até ela. Conferir se deve ser removida ou redirecionar para o login.
3. **Aluno inativo via API:** a tela não mostra aluno inativo para o responsável, mas `POST /api/pedidos/cadastrar` só confere o vínculo, **não o status do aluno**. Um pedido para aluno inativo deveria ser recusado no servidor.
4. **Retorno opcional no ALMOCO:** sem horário de retorno não existe alerta de atraso nem de não retorno, e o aluno fica `EM_SAIDA` indefinidamente. Conferir se isso aparece em algum lugar ("fora sem retorno previsto") ou se o retorno deveria ser obrigatório no almoço.
5. **Pedido EM_SAIDA de dias anteriores:** o alerta de atraso só olha as últimas 24 h. Conferir o que acontece com um pedido que ficou `EM_SAIDA` de ontem (aparece para a portaria? conta nos relatórios?).
6. **Responsável não consegue cancelar o próprio pedido pendente:** não existe rota. Conferir se a tela oferece algo e se deveria existir.
7. **Variável CSS de cor com o nome da instituição** em `home.html` e no CSS: já renomeada para `--cor-alerta`, com a mesma cor (auditoria de 06/12/2026, E12).
8. **Novidades recentes** (conferir com atenção, foram as últimas mudanças):
   - RM no Vincular Responsável;
   - coluna RM na planilha;
   - chat professor ⇄ secretaria, incluindo os SQLs de `model/chatProfessoresModel.js`, que ainda não rodaram em um MySQL de verdade;
   - "Não é este aluno" devolvendo o pedido para PENDENTE;
   - código por e-mail para o responsável e para o professor;
   - ativação das notificações pelo convite do login.
9. **Consistência dos menus:** a lista `MENUS` em `public/js/general/layout.js` deve bater com as sidebars de `secretaria.html`, `portaria.html`, `home.html` e `professor.html`.
10. **Versões `?v=`:** todo JS e CSS alterado precisa ter a versão aumentada em **todas** as páginas que o carregam, senão o celular continua com o arquivo velho em cache.

---

## 18. Como testar

- `npm test`: hoje são **218 testes**, todos devem passar.
- **Teste manual mínimo, com um usuário de cada perfil:**
  1. responsável pede saída;
  2. secretaria aprova;
  3. portaria clica "Não é este aluno" e o pedido volta para a secretaria;
  4. secretaria aprova de novo;
  5. portaria clica "É o aluno";
  6. não registrar o retorno e esperar 5 e 15 min, conferindo os alertas;
  7. registrar o retorno e conferir "voltou com atraso";
  8. repetir com o tipo "ir para casa";
  9. testar os três chats;
  10. vincular responsável com RM e importar uma planilha com coluna "RM".
