// Chat entre professor e secretaria. Uma conversa por professor (professor_id).
// "de" diz quem escreveu; "lida" indica se o OUTRO lado já viu a mensagem.
const db = require('../config/banco');

const LIMITE_MENSAGENS = 200;
const ATIVO = "(u.status IS NULL OR u.status NOT IN ('0','INATIVO','DESATIVADO'))";

async function professorAtivo(id) {
    const [rows] = await db.query(`SELECT 1 FROM usuarios u WHERE u.id_usuario = ? AND UPPER(u.tipo_usuario) = 'PROFESSOR' AND ${ATIVO} LIMIT 1`, [id]);
    return rows.length > 0;
}

async function professorExiste(id) {
    const [rows] = await db.query("SELECT 1 FROM usuarios WHERE id_usuario = ? AND UPPER(tipo_usuario) = 'PROFESSOR' LIMIT 1", [id]);
    return rows.length > 0;
}

// Mensagens da conversa, da mais antiga para a mais nova (as últimas LIMITE_MENSAGENS).
async function listarConversa(professorId) {
    const [rows] = await db.query(`SELECT m.mensagem_id, m.professor_id, m.de, m.texto, m.criado_em, m.lida,
        u.nome AS remetente
      FROM chat_professores m JOIN usuarios u ON u.id_usuario = m.remetente_id
      WHERE m.professor_id = ? ORDER BY m.mensagem_id DESC LIMIT ?`, [professorId, LIMITE_MENSAGENS]);
    return rows.reverse();
}

// Quem lê marca como lidas as mensagens que o OUTRO lado enviou. Devolve true se marcou alguma.
async function marcarLidas(professorId, leitor) {
    const deQuem = leitor === 'SECRETARIA' ? 'PROFESSOR' : 'SECRETARIA';
    const [r] = await db.query(`UPDATE chat_professores SET lida = 1, lida_em = NOW()
      WHERE professor_id = ? AND de = ? AND lida = 0`, [professorId, deQuem]);
    return (r && r.affectedRows) > 0;
}

async function enviadasUltimoMinuto(remetenteId) {
    const [[{ total }]] = await db.query(`SELECT COUNT(*) AS total FROM chat_professores
      WHERE remetente_id = ? AND criado_em > DATE_SUB(NOW(), INTERVAL 1 MINUTE)`, [remetenteId]);
    return Number(total) || 0;
}

async function buscarMensagem(id) {
    const [rows] = await db.query(`SELECT m.mensagem_id, m.professor_id, m.de, m.texto, m.criado_em, m.lida,
        u.nome AS remetente, p.nome AS professor_nome
      FROM chat_professores m JOIN usuarios u ON u.id_usuario = m.remetente_id
      JOIN usuarios p ON p.id_usuario = m.professor_id
      WHERE m.mensagem_id = ?`, [id]);
    return rows[0] || null;
}

async function buscarPorClientUuid(remetenteId, uuid) {
    const [rows] = await db.query('SELECT mensagem_id FROM chat_professores WHERE remetente_id = ? AND client_uuid = ? LIMIT 1', [remetenteId, uuid]);
    return rows[0] || null;
}

// Retorna { id, duplicada }. A mesma mensagem reenviada (mesmo client_uuid) não é gravada de novo.
async function enviar(professorId, remetenteId, de, texto, clientUuid = null) {
    if (clientUuid) {
        const existente = await buscarPorClientUuid(remetenteId, clientUuid);
        if (existente) return { id: existente.mensagem_id, duplicada: true };
    }
    try {
        const [r] = await db.query(`INSERT INTO chat_professores (professor_id, remetente_id, de, texto, client_uuid)
          VALUES (?, ?, ?, ?, ?)`, [professorId, remetenteId, de, texto, clientUuid]);
        return { id: r.insertId, duplicada: false };
    } catch (err) {
        if (clientUuid && err.code === 'ER_DUP_ENTRY') {
            const existente = await buscarPorClientUuid(remetenteId, clientUuid);
            if (existente) return { id: existente.mensagem_id, duplicada: true };
        }
        throw err;
    }
}

async function naoLidasProfessor(professorId) {
    const [[{ total }]] = await db.query(`SELECT COUNT(*) AS total FROM chat_professores
      WHERE professor_id = ? AND de = 'SECRETARIA' AND lida = 0`, [professorId]);
    return Number(total) || 0;
}

async function naoLidasSecretaria() {
    const [[{ total }]] = await db.query("SELECT COUNT(*) AS total FROM chat_professores WHERE de = 'PROFESSOR' AND lida = 0");
    return Number(total) || 0;
}

// Lista da secretaria: todos os professores ativos (e os inativos que já conversaram),
// com as turmas, a última mensagem e as não lidas. Não lidas primeiro, depois a mais recente.
async function listarConversas() {
    const [rows] = await db.query(`SELECT u.id_usuario AS professor_id, u.nome,
        (SELECT GROUP_CONCAT(t.sala_turma ORDER BY t.sala_turma SEPARATOR ', ')
           FROM professores_turmas pt JOIN turmas t ON t.id_turma = pt.turma_id
           WHERE pt.professor_id = u.id_usuario) AS turmas,
        x.ultimo_id, x.ultima_em, COALESCE(x.nao_lidas, 0) AS nao_lidas, ult.texto AS ultima_texto, ult.de AS ultima_de
      FROM usuarios u
      LEFT JOIN (SELECT professor_id, MAX(mensagem_id) AS ultimo_id, MAX(criado_em) AS ultima_em,
                        SUM(de = 'PROFESSOR' AND lida = 0) AS nao_lidas
                 FROM chat_professores GROUP BY professor_id) x ON x.professor_id = u.id_usuario
      LEFT JOIN chat_professores ult ON ult.mensagem_id = x.ultimo_id
      WHERE UPPER(u.tipo_usuario) = 'PROFESSOR' AND (${ATIVO} OR x.ultimo_id IS NOT NULL)
      ORDER BY (COALESCE(x.nao_lidas, 0) > 0) DESC, (x.ultimo_id IS NULL), x.ultimo_id DESC, u.nome
      LIMIT 300`);
    return rows.map(r => ({ ...r, nao_lidas: Number(r.nao_lidas) || 0 }));
}

// ---------------------------------------------------------------- aviso por e-mail
// Mensagens não lidas há mais de N minutos e ainda sem e-mail, agrupadas por conversa e direção.
async function pendentesDeAvisoEmail(minutos = 2, intervaloMin = 30) {
    const [rows] = await db.query(`SELECT m.professor_id, m.de, COUNT(*) AS total, MAX(m.mensagem_id) AS ultimo_id,
        SUBSTRING_INDEX(GROUP_CONCAT(m.texto ORDER BY m.mensagem_id DESC SEPARATOR '\u0001'), '\u0001', 1) AS ultimo_texto,
        u.nome AS professor_nome, u.email AS professor_email
      FROM chat_professores m JOIN usuarios u ON u.id_usuario = m.professor_id
      LEFT JOIN chat_professores_avisos av ON av.professor_id = m.professor_id
           AND av.direcao = IF(m.de = 'SECRETARIA', 'PARA_PROFESSOR', 'PARA_SECRETARIA')
      WHERE m.lida = 0 AND m.email_avisado = 0
        AND m.criado_em < DATE_SUB(NOW(), INTERVAL ? MINUTE)
        AND m.criado_em > DATE_SUB(NOW(), INTERVAL 1 DAY)
        AND (av.enviado_em IS NULL OR av.enviado_em < DATE_SUB(NOW(), INTERVAL ? MINUTE))
        AND ${ATIVO}
      GROUP BY m.professor_id, m.de, u.nome, u.email
      LIMIT 50`, [minutos, intervaloMin]);
    return rows.map(r => ({ ...r, total: Number(r.total) || 0 }));
}

async function registrarAvisoEmail(professorId, de, ateId) {
    await db.query(`UPDATE chat_professores SET email_avisado = 1
      WHERE professor_id = ? AND de = ? AND mensagem_id <= ? AND email_avisado = 0`, [professorId, de, ateId]);
    const direcao = de === 'SECRETARIA' ? 'PARA_PROFESSOR' : 'PARA_SECRETARIA';
    await db.query(`INSERT INTO chat_professores_avisos (professor_id, direcao, enviado_em) VALUES (?, ?, NOW())
      ON DUPLICATE KEY UPDATE enviado_em = NOW()`, [professorId, direcao]);
}

module.exports = { professorAtivo, professorExiste, listarConversa, marcarLidas, enviadasUltimoMinuto, buscarMensagem,
    enviar, naoLidasProfessor, naoLidasSecretaria, listarConversas, pendentesDeAvisoEmail, registrarAvisoEmail };
