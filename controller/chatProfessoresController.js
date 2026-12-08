// Chat entre professor e secretaria: cada professor tem a sua conversa com a secretaria.
// O professor só enxerga a PRÓPRIA conversa (id vem do token, nunca da URL).
const chat = require('../model/chatProfessoresModel');
const tempoReal = require('../utils/tempoReal');
const avisosPush = require('../utils/avisosPush');

const MAX_TEXTO = 1000;
const MAX_POR_MINUTO = 15;
const EQUIPE = ['SECRETARIA', 'ADMIN'];
const inteiro = v => (/^[1-9]\d{0,9}$/.test(String(v)) ? Number(v) : null);

function tratarErro(res, err) {
    if (err.status) return res.status(err.status).json({ erro: err.message });
    console.error('[chat professores] Erro:', err);
    return res.status(500).json({ erro: 'Não foi possível processar a mensagem.' });
}
const validarUuid = v => (typeof v === 'string' && /^[A-Za-z0-9_-]{8,40}$/.test(v) ? v : null);
function validarTexto(valor) {
    if (typeof valor !== 'string') return null;
    const texto = valor.replace(/\r\n/g, '\n').trim();
    return texto && texto.length <= MAX_TEXTO ? texto : null;
}

// Tempo real: o professor dono da conversa (todas as abas) e toda a secretaria.
function emitir(evento, professorId, dados) {
    try {
        tempoReal.publicarParaUsuario(professorId, evento, dados);
        tempoReal.publicarParaPapeis(EQUIPE, evento, dados);
    } catch (err) { console.error('[chat professores] Falha ao emitir em tempo real:', err.message); }
}

async function gravar(res, professorId, remetenteId, de, corpo) {
    const texto = validarTexto(corpo?.texto);
    if (!texto) return res.status(400).json({ erro: `Escreva uma mensagem de até ${MAX_TEXTO} caracteres.` });
    if (await chat.enviadasUltimoMinuto(remetenteId) >= MAX_POR_MINUTO) {
        return res.status(429).json({ erro: 'Muitas mensagens em pouco tempo. Aguarde um instante.' });
    }
    const { id, duplicada } = await chat.enviar(professorId, remetenteId, de, texto, validarUuid(corpo?.client_uuid));
    const mensagem = await chat.buscarMensagem(id);
    if (mensagem && !duplicada) {
        emitir('chatprof:mensagem', professorId, { mensagem });
        avisosPush.avisarMensagemProfessor(mensagem);
    }
    return res.status(duplicada ? 200 : 201).json({ mensagem_id: id, duplicada, mensagem });
}

async function lerConversa(res, professorId, leitor) {
    if (await chat.marcarLidas(professorId, leitor)) emitir('chatprof:lida', professorId, { professor_id: professorId, leitor });
    res.json({ mensagens: await chat.listarConversa(professorId) });
}

module.exports = {
    // ----- professor -----
    minhaConversa: async (req, res) => {
        try { await lerConversa(res, req.usuario.id_usuario, 'PROFESSOR'); }
        catch (err) { tratarErro(res, err); }
    },
    enviarProfessor: async (req, res) => {
        try { await gravar(res, req.usuario.id_usuario, req.usuario.id_usuario, 'PROFESSOR', req.body); }
        catch (err) { tratarErro(res, err); }
    },
    // ----- secretaria / admin -----
    conversas: async (req, res) => {
        try { res.json(await chat.listarConversas()); }
        catch (err) { tratarErro(res, err); }
    },
    conversaDoProfessor: async (req, res) => {
        try {
            const id = inteiro(req.params.id);
            if (!id || !(await chat.professorExiste(id))) return res.status(404).json({ erro: 'Professor não encontrado.' });
            await lerConversa(res, id, 'SECRETARIA');
        } catch (err) { tratarErro(res, err); }
    },
    responder: async (req, res) => {
        try {
            const id = inteiro(req.params.id);
            if (!id || !(await chat.professorExiste(id))) return res.status(404).json({ erro: 'Professor não encontrado.' });
            if (!(await chat.professorAtivo(id))) return res.status(403).json({ erro: 'Este professor está inativo.' });
            await gravar(res, id, req.usuario.id_usuario, 'SECRETARIA', req.body);
        } catch (err) { tratarErro(res, err); }
    },
    // Contador do menu (bolinha vermelha) para os dois lados.
    naoLidas: async (req, res) => {
        try {
            const papel = String(req.usuario.tipo_usuario || '').toUpperCase();
            const total = papel === 'PROFESSOR' ? await chat.naoLidasProfessor(req.usuario.id_usuario) : await chat.naoLidasSecretaria();
            res.json({ naoLidas: total });
        } catch (err) { tratarErro(res, err); }
    }
};
