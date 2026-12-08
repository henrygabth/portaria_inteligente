// Avisos por e-mail de TUDO o que acontece com a saída do aluno, em envios individuais:
//   SAIDA            -> o aluno saiu da escola
//   RETORNO          -> o aluno voltou dentro do horário
//   ATRASADO         -> passou 5 min do horário previsto e ele não voltou
//   NAO_RETORNOU     -> passou 15 min do horário previsto e ele não voltou
//   CHEGOU_ATRASADO  -> o aluno voltou, mas depois da tolerância
// Cada evento vai para TODOS os grupos: responsáveis, secretaria, portaria e professores da turma.
// Usa o mesmo serviço Brevo/SMTP já existente; falhas não bloqueiam a portaria.
const { enviarEmail } = require('./email');
const { montarEmailHtml } = require('./emailTemplate');
const pedidos = require('../model/pedidosModel');
const alertas = require('../model/alertasEmailModel');
const ocorrencias = require('../model/ocorrenciasModel');

const TOLERANCIA_MIN = 5;
// Carregado só quando usado (evita dependência circular com o pedidosModel).
const avisosPush = () => require('./avisosPush'); // mesma tolerância usada em toda a aplicação

// Eventos de movimentação normal: continuam valendo mesmo que o aluno já tenha voltado
// quando o e-mail for finalmente entregue (ex.: Brevo ficou fora do ar por alguns minutos).
const TIPOS_INFORMATIVOS = ['SAIDA', 'RETORNO', 'CHEGOU_ATRASADO', 'CASA'];

function escapar(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// Fuso da escola (seção 16): TZ_ESCOLA, com America/Sao_Paulo de padrão.
const fusoEscola = () => process.env.TZ_ESCOLA || 'America/Sao_Paulo';
function hora(data) {
    return data ? new Date(data).toLocaleTimeString('pt-BR', {
        hour: '2-digit', minute: '2-digit', timeZone: fusoEscola()
    }) : 'não informado';
}
function dia(data) {
    return data ? new Date(data).toLocaleDateString('pt-BR', { timeZone: fusoEscola() }) : '';
}
function horaEData(data) {
    return data ? `${hora(data)} de ${dia(data)}` : 'não informado';
}

// Rodapé de cada e-mail, conforme quem está lendo.
const RODAPE_POR_GRUPO = {
    RESPONSAVEL: 'Você recebe este aviso por ser responsável pelo aluno. Em caso de dúvida, fale com a secretaria da escola.',
    PROFESSOR: 'Você recebe este aviso por ser professor(a) da turma do aluno.',
    SECRETARIA: 'Aviso automático enviado à secretaria.',
    PORTARIA: 'Aviso automático enviado à portaria.'
};

// O que cada pessoa pode fazer quando o aluno atrasa ou não volta (só nesses casos há ação).
const ACAO = {
    ATRASADO: {
        RESPONSAVEL: 'Se o aluno está com você ou vai se atrasar, avise a secretaria pelo chat do sistema ou por telefone.',
        SECRETARIA: 'Confira com o responsável se está tudo bem. Se o aluno já chegou, peça à portaria que registre o retorno.',
        PORTARIA: 'Quando o aluno chegar, registre o retorno no sistema.',
        PROFESSOR: 'Se o aluno já está em sala, avise a secretaria para que o retorno seja registrado.'
    },
    NAO_RETORNOU: {
        RESPONSAVEL: 'Entre em contato com a escola o quanto antes para informar onde o aluno está.',
        SECRETARIA: 'Entre em contato com o responsável e siga o procedimento da escola para aluno que não retornou.',
        PORTARIA: 'Quando o aluno chegar, registre o retorno no sistema.',
        PROFESSOR: 'Se o aluno já está em sala, avise a secretaria para que o retorno seja registrado.'
    }
};

// Página que o botão abre, conforme quem está lendo.
const PAGINA_POR_GRUPO = {
    RESPONSAVEL: '/home.html?tela=tela-historico',
    SECRETARIA: '/secretaria.html?tela=tela-painel',
    PORTARIA: '/portaria.html?tela=tela-retorno',
    PROFESSOR: '/professor.html?tela=tela-painel'
};

function linha(rotulo, valor) {
    return `<p style="margin:0 0 5px 0"><strong>${rotulo}:</strong> ${valor}</p>`;
}

function mensagem(tipo, pedido, categoria = 'RESPONSAVEL') {
    const nome = `<strong>${escapar(pedido.nome_aluno)}</strong>${pedido.turma ? ` (${escapar(pedido.turma)})` : ''}`;
    const previsto = pedido.hora_prevista_retorno ? hora(pedido.hora_prevista_retorno) : null;
    const minutosAtraso = pedido.hora_retorno_real && pedido.hora_prevista_retorno
        ? Math.max(0, Math.round((new Date(pedido.hora_retorno_real) - new Date(pedido.hora_prevista_retorno)) / 60000)) : 0;

    // Bloco de horários, em ordem: saída, retorno previsto, retorno registrado.
    const horarios = [];
    if (tipo === 'SAIDA' || tipo === 'CASA') horarios.push(['Saída registrada', horaEData(pedido.hora_saida_real || new Date())]);
    else if (pedido.hora_saida_real) horarios.push(['Saída registrada', horaEData(pedido.hora_saida_real)]);
    if (tipo !== 'CASA' && previsto) horarios.push(['Retorno previsto', previsto]);
    if (tipo === 'RETORNO') horarios.push(['Retorno registrado', hora(pedido.hora_retorno_real || new Date())]);
    if (tipo === 'CHEGOU_ATRASADO') horarios.push(['Retorno registrado', `${hora(pedido.hora_retorno_real)} (${minutosAtraso} min de atraso)`]);

    const infos = {
        SAIDA: {
            titulo: 'Saída registrada',
            assunto: `Saída registrada - ${pedido.nome_aluno}`,
            texto: `${nome} saiu da escola às ${hora(pedido.hora_saida_real || new Date())}.${previsto ? ` O retorno está previsto para ${previsto}.` : ''}`,
            cor: 'azul'
        },
        CASA: {
            titulo: 'Saída para casa registrada',
            assunto: `Saída para casa - ${pedido.nome_aluno}`,
            texto: `${nome} saiu da escola às ${hora(pedido.hora_saida_real || new Date())} para ir para casa. Não há retorno previsto para hoje.`,
            cor: 'azul'
        },
        RETORNO: {
            titulo: 'Retorno registrado',
            assunto: `Retorno registrado - ${pedido.nome_aluno}`,
            texto: `${nome} voltou à escola às ${hora(pedido.hora_retorno_real || new Date())}, dentro do horário previsto.`,
            cor: 'azul'
        },
        ATRASADO: {
            titulo: 'Retorno atrasado',
            assunto: `Atraso no retorno - ${pedido.nome_aluno}`,
            texto: `${nome} ainda não voltou à escola. O retorno estava previsto para ${previsto || 'o horário combinado'}.`,
            cor: 'vermelho'
        },
        NAO_RETORNOU: {
            titulo: 'Aluno ainda não voltou',
            assunto: `Aluno não retornou - ${pedido.nome_aluno}`,
            texto: `${nome} continua sem retorno registrado, mais de 15 minutos depois do horário previsto${previsto ? ` (${previsto})` : ''}.`,
            cor: 'vermelho'
        },
        CHEGOU_ATRASADO: {
            titulo: 'Retorno com atraso',
            assunto: `Aluno retornou com atraso - ${pedido.nome_aluno}`,
            texto: `${nome} voltou à escola às ${hora(pedido.hora_retorno_real)}, ${minutosAtraso} minutos depois do horário previsto${previsto ? ` (${previsto})` : ''}.`,
            cor: 'vermelho'
        }
    };
    const info = infos[tipo];
    if (!info) throw new Error('Tipo de alerta desconhecido.');

    const paragrafos = [info.texto];
    const acao = ACAO[tipo] && ACAO[tipo][categoria];
    if (acao) paragrafos.push(`<strong>O que fazer:</strong> ${acao}`);

    // Botão só quando há algo a fazer, e só com endereço público (https).
    const base = (process.env.BASE_URL || '').replace(/\/+$/, '');
    const botao = acao && /^https:\/\//.test(base) && PAGINA_POR_GRUPO[categoria]
        ? { texto: 'Abrir o Portaria Inteligente', url: base + PAGINA_POR_GRUPO[categoria] } : undefined;

    const semTags = t => t.replace(/<[^>]*>/g, '');
    return {
        subject: info.assunto,
        text: [...paragrafos.map(semTags), ...horarios.map(([r, v]) => `${r}: ${v}.`)].join(' '),
        html: montarEmailHtml({
            titulo: info.titulo,
            paragrafos,
            destaque: horarios.map(([r, v]) => linha(r, v)).join(''),
            botao,
            cor: info.cor,
            rodape: RODAPE_POR_GRUPO[categoria]
        })
    };
}

// Um aluno retornou "atrasado" quando passou da tolerância depois do horário previsto.
function retornouAtrasado(pedido) {
    if (!pedido || !pedido.hora_prevista_retorno || !pedido.hora_retorno_real) return false;
    return new Date(pedido.hora_retorno_real).getTime() >
        new Date(pedido.hora_prevista_retorno).getTime() + TOLERANCIA_MIN * 60 * 1000;
}

let processando = false;
let reprocessar = false;

async function processarAlertas() {
    // Se já está enviando, pede uma nova rodada ao terminar (evento chegou no meio do envio).
    if (processando) { reprocessar = true; return; }
    processando = true;
    try {
        do {
            reprocessar = false;
            await rodarFila();
        } while (reprocessar);
    } finally {
        processando = false;
    }
}

async function rodarFila() {
    // A coleta de eventos e o envio são independentes: uma falha não perde fila.
    const eventos = await alertas.listarEventosRecentes();
    for (const ev of eventos) {
        // Auditoria é complementar: nunca pode impedir os avisos operacionais.
        try {
            await ocorrencias.registrar(ev.pedido_id, ev.tipo);
        } catch (erro) {
            console.error(`[ocorrencias] Falha ao registrar ${ev.tipo} do pedido ${ev.pedido_id}:`, erro.message);
        }
        avisosPush().avisarPedido(ev.pedido_id, ev.tipo); // celular: atraso e não retorno
        try {
            await alertas.enfileirar(ev.pedido_id, ev.tipo);
        } catch (erro) {
            console.error(`[alertas] Falha ao preparar ${ev.tipo} do pedido ${ev.pedido_id}:`, erro.message);
        }
    }
    const pendentes = await alertas.listarEnviosPendentes();
    // Envia em paralelo (poucos de cada vez): antes era um por um, e com 20-30 destinatários por
    // evento o último e-mail chegava minutos depois do primeiro.
    let proximo = 0;
    const trabalhador = async () => {
        while (proximo < pendentes.length) {
            const item = pendentes[proximo++];
            await enviarItem(item);
        }
    };
    await Promise.all(Array.from({ length: Math.min(CONCORRENCIA, pendentes.length) }, trabalhador));
    if (pendentes.length) await conferirCota();
}

const CONCORRENCIA = Math.max(1, Math.min(Number(process.env.EMAIL_CONCORRENCIA) || 4, 10));

async function enviarItem(item) {
    if (!(await alertas.reservarEnvio(item.envio_id))) return;
    try {
        const pedido = await pedidos.buscarParaNotificacao(item.pedido_id);
        if (!pedido) throw Object.assign(new Error('Pedido não encontrado ao enviar alerta.'), { permanente: true });
        // Aviso de atraso/não retorno não faz sentido depois que o aluno já voltou.
        if (!TIPOS_INFORMATIVOS.includes(item.tipo_evento) && pedido.status !== 'EM_SAIDA') {
            await alertas.descartarEnvio(item.envio_id, 'Aluno já retornou à escola.');
            return;
        }
        if (!(await alertas.destinatarioAindaAutorizado(item, pedido))) {
            await alertas.descartarEnvio(item.envio_id, 'Professor não está mais vinculado à turma.');
            return;
        }
        // A fila já tem a própria espera entre tentativas: aqui só 2 tentativas rápidas.
        await enviarEmail({ to: item.email_destino, tag: `alerta-${item.tipo_evento.toLowerCase()}`, tentativas: 2, ...mensagem(item.tipo_evento, pedido, item.categoria) });
        await alertas.concluirEnvio(item.envio_id);
    } catch (erro) {
        console.error(`[alertas] Envio ${item.envio_id} (${item.tipo_evento} -> ${item.email_destino}) falhou${erro.permanente ? ' de forma permanente' : ''}:`, erro.message);
        try { await alertas.falharEnvio(item.envio_id, erro); }
        catch (erroBanco) { console.error('[alertas] Falha ao registrar tentativa:', erroBanco.message); }
    }
}

// Plano gratuito do Brevo: 300 e-mails/dia. Passando disso, os envios são recusados até o
// dia seguinte. Avisa no log uma vez por dia quando estiver perto do limite.
const COTA_DIARIA = Number(process.env.EMAIL_COTA_DIARIA) || 300;
let ultimoAvisoCota = '';
async function conferirCota() {
    try {
        const hoje = new Date().toDateString();
        if (ultimoAvisoCota === hoje) return;
        const enviados = await alertas.contarEnviadosHoje();
        if (enviados >= COTA_DIARIA * 0.8) {
            ultimoAvisoCota = hoje;
            console.warn(`[alertas] ${enviados} alertas enviados hoje (cota configurada: ${COTA_DIARIA}). ` +
                'Perto do limite diário do Brevo os e-mails passam a ser recusados. Considere ALERTAS_EQUIPE=criticos ou um plano pago.');
        }
    } catch (_) { /* aviso é só informativo */ }
}

// Chamado pelo controller no momento do evento (saída/retorno): grava a fila no banco e
// dispara o envio na hora, sem segurar a resposta da portaria. Nunca lança erro.
async function avisarTodos(pedidoId, tipo) {
    avisosPush().avisarPedido(pedidoId, tipo);
    try {
        await alertas.enfileirar(pedidoId, tipo);
    } catch (erro) {
        console.error(`[alertas] Falha ao preparar aviso ${tipo} do pedido ${pedidoId}:`, erro.message);
        return;
    }
    setImmediate(() => {
        processarAlertas().catch(erro => console.error('[alertas] Falha ao enviar avisos:', erro.message));
    });
}

module.exports = { processarAlertas, mensagem, avisarTodos, retornouAtrasado, TOLERANCIA_MIN };
