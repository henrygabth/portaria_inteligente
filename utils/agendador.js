// utils/agendador.js
// Tarefas de fundo, sem depender de nenhuma lib de cron externa:
//   1) Gerar os pedidos do dia a partir dos horários fixos (pedidos recorrentes).
//   2) Enviar alertas de atraso/não retorno/chegada atrasada a todos os grupos.
//   3) Guardar histórico e evitar envios repetidos por destinatário.
// Rodam de tempos em tempos enquanto o servidor Node estiver de pé.

const pedidosModel = require('../model/pedidosModel');
const pedidosRecorrentesModel = require('../model/pedidosRecorrentesModel');
const professoresModel = require('../model/professoresModel');
const db = require('../config/banco');

function hojeStr(agora = new Date()) { // fuso do servidor = TZ_ESCOLA (definido no index.js)
    return `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}-${String(agora.getDate()).padStart(2, '0')}`;
}

// --------------------------------------------------------
// 1) Pedidos recorrentes: cria o pedido do dia a partir dos horários fixos ativos
// --------------------------------------------------------
let gerandoRecorrentes = false;
// Servidor ligado (ou acordado) depois do horário de saída: não cria pedido para um horário que
// já passou. A tolerância cobre a rotina de 5 em 5 minutos e o servidor que estava "dormindo".
const TOLERANCIA_HORARIO_FIXO_MS = 30 * 60 * 1000;

// Retorna a lista de recorrente_id para os quais um pedido foi criado agora.
async function gerarPedidosRecorrentesDoDia(momento) {
    const agora = momento instanceof Date ? momento : new Date();
    const criados = [];
    if (gerandoRecorrentes) return criados; // evita duas execuções ao mesmo tempo (duplicaria pedidos)
    gerandoRecorrentes = true;

    try {
        const dataStr = hojeStr(agora);
        const diaSemana = agora.getDay(); // 0=domingo ... 6=sábado

        const moldes = await pedidosRecorrentesModel.listarAtivosPorDia(diaSemana);

        for (const molde of moldes) {
            const jaExiste = await pedidosRecorrentesModel.existePedidoHoje(molde.recorrente_id, dataStr);
            if (jaExiste) continue;

            const horaPrevistaSaida = `${dataStr} ${molde.hora_saida}`;
            const horaPrevistaRetorno = molde.hora_retorno ? `${dataStr} ${molde.hora_retorno}` : null;

            // Horário fixo criado HOJE depois do horário de saída: vale só a partir da
            // próxima ocorrência (senão geraria uma solicitação para um horário que já passou).
            if (molde.data_criacao && new Date(molde.data_criacao) > new Date(horaPrevistaSaida.replace(' ', 'T'))) {
                continue;
            }
            if (agora.getTime() > new Date(horaPrevistaSaida.replace(' ', 'T')).getTime() + TOLERANCIA_HORARIO_FIXO_MS) {
                continue;
            }

            await pedidosModel.cadastrar(
                molde.aluno_id,
                molde.nome_aluno,
                molde.turma_id,
                molde.usuario_id,
                horaPrevistaSaida,
                molde.motivo || 'Saída para Almoço',
                null,
                horaPrevistaRetorno,
                molde.recorrente_id
            );
            criados.push(molde.recorrente_id);
            console.log(`[agendador] Pedido recorrente ${molde.recorrente_id} gerado para ${molde.nome_aluno} (${dataStr})`);
        }
    } catch (error) {
        console.error('[agendador] Erro ao gerar pedidos recorrentes:', error);
    } finally {
        gerandoRecorrentes = false;
    }
    return criados;
}

// --------------------------------------------------------
// 2) Alertas por e-mail e comunicados do professor
// --------------------------------------------------------
const { processarAlertas } = require('./alertasEmail');
let verificandoAtrasos = false;

// Os comunicados são gravados mesmo quando o Brevo está indisponível.
async function avisarProfessoresSobreAtrasos() {
    const atrasados = await pedidosModel.listarEmAtrasoParaProfessor();
    for (const pedido of atrasados) {
        let novo = await professoresModel.registrarEvento(db, pedido.pedidos_saida_id, 'ATRASADO');
        if (pedido.nao_retornou) {
            novo += await professoresModel.registrarEvento(db, pedido.pedidos_saida_id, 'NAO_RETORNOU');
        }
        // Só avisa a tela quando um comunicado novo foi gravado (sem repetir a cada minuto).
        if (novo > 0) await professoresModel.notificarProfessoresDoPedido(pedido.pedidos_saida_id, { tipo: pedido.nao_retornou ? 'NAO_RETORNOU' : 'ATRASADO' });
    }
}

// Rede de segurança: se algum comunicado do dia não foi gravado na hora (falha pontual, professor
// vinculado depois, ENUM corrigido depois), ele é gravado aqui. A chave única impede duplicar.
let reconciliando = false;
async function reconciliarComunicadosDoDia() {
    if (reconciliando) return;
    reconciliando = true;
    try {
        const [turmas] = await db.query(`SELECT DISTINCT turma_id FROM pedidos_saida
          WHERE turma_id IS NOT NULL AND status IN ('APROVADA','EM_SAIDA','CONCLUIDA','RECUSADA','CANCELADA')
            AND DATE(COALESCE(data_atualizacao, hora_saida_real, hora_prevista_saida, data_criacao)) = CURDATE()`);
        await professoresModel.sincronizarPedidosDoDia(turmas.map(t => t.turma_id));
    } catch (erro) {
        console.error('[agendador] Falha ao reconciliar comunicados do dia:', erro);
    } finally {
        reconciliando = false;
    }
}

// Comunicados da tela do professor dependem só do banco: rodam sempre, mesmo que o e-mail
// esteja lento ou fora do ar (antes, o envio de e-mails travava esta rotina).
// "Batimento" do agendador, mostrado na tela Saúde do sistema.
const estado = { iniciadoEm: null, ultimaVerificacao: null };

async function verificarAtrasos() {
    estado.ultimaVerificacao = new Date();
    if (verificandoAtrasos) return;
    verificandoAtrasos = true;
    try {
        await avisarProfessoresSobreAtrasos();
    } catch (erro) {
        console.error('[agendador] Falha nos comunicados dos professores:', erro);
    } finally {
        verificandoAtrasos = false;
    }
    // O envio de e-mails tem trava própria e roda em segundo plano, sem segurar a rotina acima.
    processarAlertas().catch(erro => console.error('[agendador] Erro ao processar alertas por e-mail:', erro));
    // Mensagens do chat sem leitura há alguns minutos: aviso por e-mail.
    require('./avisosChat').processarAvisosChat().catch(erro => console.error('[agendador] Erro nos avisos do chat:', erro));
    require('./avisosChat').processarAvisosChatProfessores().catch(erro => console.error('[agendador] Erro nos avisos do chat dos professores:', erro));
}

// --------------------------------------------------------
// 3) Saídas de dias anteriores sem retorno registrado (EM_SAIDA antigo)
// --------------------------------------------------------
// O pedido NÃO é fechado sozinho (a pendência pode ser real). A secretaria recebe um aviso por
// dia, a partir das 7h, no celular e por e-mail, enquanto houver saídas assim.
const HORA_AVISO_SAIDAS_ABERTAS = 7;
let avisandoAbertas = false;

function diaHora(valor) {
    return new Date(valor).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
        timeZone: process.env.TZ_ESCOLA || 'America/Sao_Paulo' });
}

async function avisarSaidasAbertasAntigas(agora = new Date()) {
    if (avisandoAbertas || agora.getHours() < HORA_AVISO_SAIDAS_ABERTAS) return 0;
    avisandoAbertas = true;
    try {
        const hoje = hojeStr(agora);
        const [marca] = await db.query("SELECT valor FROM config_sistema WHERE chave = 'aviso_saidas_abertas' LIMIT 1");
        if (marca[0]?.valor === hoje) return 0; // já avisou hoje
        const abertas = await pedidosModel.listarSaidasAbertasAntigas(50);
        if (abertas.length) {
            const qtd = abertas.length === 1 ? '1 saída de dia anterior está' : `${abertas.length} saídas de dias anteriores estão`;
            const url = '/secretaria.html?tela=tela-painel';
            await require('./push').enviarParaPapeis(['SECRETARIA', 'ADMIN'], {
                titulo: 'Saídas sem retorno registrado', corpo: `${qtd} sem o retorno registrado. Confira com a portaria.`, url, tag: 'saidas-abertas'
            }).catch(() => 0);
            const { enviarEmail } = require('./email');
            const { montarEmailHtml } = require('./emailTemplate');
            const { escaparHtml } = require('./seguranca');
            const base = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
            const itens = abertas.map(p => `${p.nome_aluno}${p.turma ? ` (${p.turma})` : ''}: saiu em ${diaHora(p.hora_saida_real || p.hora_prevista_saida)}`);
            for (const destino of await require('../model/chatModel').emailsSecretaria()) {
                try {
                    await enviarEmail({
                        to: destino.email,
                        subject: `${qtd.charAt(0).toUpperCase()}${qtd.slice(1)} sem retorno registrado`,
                        tag: 'saidas-abertas',
                        tentativas: 2,
                        text: `Olá, ${destino.nome || 'secretaria'}. ${qtd.charAt(0).toUpperCase()}${qtd.slice(1)} sem o retorno registrado no Portaria Inteligente:\n- ${itens.join('\n- ')}\nConfira com a portaria. O sistema não fecha esses pedidos sozinho: ${base}${url}`,
                        html: montarEmailHtml({
                            titulo: 'Saídas sem retorno registrado',
                            saudacao: `Olá, <strong>${escaparHtml(destino.nome || 'secretaria')}</strong>.`,
                            paragrafos: [`${escaparHtml(qtd.charAt(0).toUpperCase() + qtd.slice(1))} sem o retorno registrado na portaria. Confira se o aluno voltou e peça o registro do retorno.`],
                            destaque: `<ul style="margin:0;padding-left:18px;font-size:14px;color:#2d3748;">${itens.map(i => `<li>${escaparHtml(i)}</li>`).join('')}</ul>`,
                            botao: { texto: 'Abrir o sistema', url: `${base}${url}` },
                            rodape: 'Aviso enviado uma vez por dia enquanto houver saídas abertas de dias anteriores. O sistema não fecha esses pedidos sozinho.'
                        })
                    });
                } catch (err) {
                    console.error('[agendador] Falha no e-mail de saídas abertas:', err.message);
                }
            }
        }
        await db.query("INSERT INTO config_sistema (chave, valor) VALUES ('aviso_saidas_abertas', ?) ON DUPLICATE KEY UPDATE valor = VALUES(valor)", [hoje]);
        return abertas.length;
    } catch (erro) {
        console.error('[agendador] Falha no aviso de saídas abertas:', erro.message);
        return 0;
    } finally {
        avisandoAbertas = false;
    }
}

// --------------------------------------------------------
// Inicialização: roda uma vez ao subir o servidor e depois em intervalos.
// --------------------------------------------------------
function iniciarAgendador() {
    // Pedidos recorrentes: ao iniciar (cobre reinícios no meio do dia) e a cada 5 minutos
    // (pega a virada de dia e horários fixos novos mesmo com o servidor sempre ligado).
    gerarPedidosRecorrentesDoDia();
    setInterval(gerarPedidosRecorrentesDoDia, 5 * 60 * 1000);

    // Atraso (+5 min), não retorno (+15 min) e chegada atrasada: a cada minuto.
    // Em produção, validar a migration de alertas antes de iniciar o servidor.
    verificarAtrasos();
    setInterval(verificarAtrasos, 60 * 1000);

    // Comunicados do dia que ficaram sem gravar: confere ao iniciar e a cada 5 minutos.
    reconciliarComunicadosDoDia();
    setInterval(reconciliarComunicadosDoDia, 5 * 60 * 1000);

    // Backup automático diário (confere de hora em hora) e limpeza dos códigos de login antigos.
    const rotinaDiaria = () => {
        require('./backup').backupDiarioSePreciso().catch(e => console.error('[agendador] backup:', e.message));
        require('../model/doisFatoresModel').limparAntigos().catch(() => {});
        avisarSaidasAbertasAntigas().catch(() => {});
    };
    setTimeout(rotinaDiaria, 60 * 1000);
    setInterval(rotinaDiaria, 60 * 60 * 1000);
    estado.iniciadoEm = new Date();

    console.log('[agendador] Rotinas de pedidos recorrentes e alerta de atraso iniciadas.');
}

module.exports = { estado, iniciarAgendador, gerarPedidosRecorrentesDoDia, verificarAtrasos, reconciliarComunicadosDoDia, avisarSaidasAbertasAntigas };
