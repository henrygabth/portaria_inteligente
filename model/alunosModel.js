//Banco de Dados
//alunos model
const banco = require('../config/banco');

// Compara nomes sem diferenciar acento, maiúsculas e espaços repetidos.
const normalizarNome = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const mesmoNome = (a, b) => normalizarNome(a) === normalizarNome(b);

const alunos = {
    cadastrar: async (nome, matricula, turma_id, data_nascimento, status, data_criacao) => {
        const sql = `
            INSERT INTO alunos (nome, matricula, turma_id, data_nascimento, status, data_criacao) 
            VALUES (?,?,?,?,?,?)
        `;
        const [resultado] = await banco.query(sql, [
            nome, matricula, turma_id, data_nascimento, status, data_criacao
        ]);
        return resultado.insertId;
    },

    // tem_foto indica quem ainda está sem foto 3x4. Se a tabela de fotos ainda não existir
    // (migração pendente), a lista continua funcionando, só sem esse indicador.
    buscarTodos: async () => {
        try {
            const [resultado] = await banco.query(
                `SELECT a.*, EXISTS(SELECT 1 FROM alunos_fotos f WHERE f.aluno_id = a.aluno_id) AS tem_foto
                   FROM alunos a ORDER BY a.nome`);
            return resultado;
        } catch (err) {
            if (err.code !== 'ER_NO_SUCH_TABLE') throw err;
            const [resultado] = await banco.query("SELECT * FROM alunos ORDER BY nome");
            return resultado;
        }
    },

    salvarFoto: async (aluno_id, mime, dados, usuario_id) => {
        await banco.query(
            `INSERT INTO alunos_fotos (aluno_id, mime, dados, tamanho, atualizado_em, atualizado_por)
             VALUES (?, ?, ?, ?, NOW(), ?)
             ON DUPLICATE KEY UPDATE mime = VALUES(mime), dados = VALUES(dados), tamanho = VALUES(tamanho),
               atualizado_em = NOW(), atualizado_por = VALUES(atualizado_por)`,
            [aluno_id, mime, dados, dados.length, usuario_id || null]);
    },

    buscarFoto: async (aluno_id) => {
        const [rows] = await banco.query(
            'SELECT mime, dados, atualizado_em FROM alunos_fotos WHERE aluno_id = ? LIMIT 1', [aluno_id]);
        return rows[0] || null;
    },

    atualizar: async (nome, matricula, turma_id, data_nascimento, status, data_criacao, aluno_id) => {
        const sql = `
            UPDATE alunos 
            SET nome = ?, matricula = ?, turma_id = ?, data_nascimento = ?, status = ?, data_criacao = ? 
            WHERE aluno_id = ?
        `;
        const [resultado] = await banco.query(sql, [
            nome, matricula, turma_id, data_nascimento, status, data_criacao, aluno_id
        ]);
        return resultado.affectedRows > 0;
    },

    // Para a importação: matrículas e "nome|turma" já cadastrados (evita duplicar alunos).
    chavesExistentes: async () => {
        const { semAcento } = require('../utils/importarAlunos');
        const [rows] = await banco.query(`SELECT a.matricula, a.nome, t.sala_turma FROM alunos a LEFT JOIN turmas t ON t.id_turma = a.turma_id`);
        return {
            matriculasExistentes: new Set(rows.map(r => String(r.matricula || '').toLowerCase())),
            nomesExistentes: new Set(rows.map(r => `${semAcento(r.nome)}|${semAcento(r.sala_turma)}`))
        };
    },

    apagar: async (id) => {
        const sql = "DELETE FROM alunos WHERE aluno_id = ?";
        const [resultado] = await banco.query(sql, [id]);
        return resultado.affectedRows > 0;
    },

    buscarPorNome: async (nome) => {
        const sql = "SELECT * FROM alunos WHERE nome = ?";
        const [resultado] = await banco.query(sql, [nome]);
        return resultado;
    },

    buscarPorId: async (id) => {
        const sql = "SELECT * FROM alunos WHERE aluno_id = ?";
        const [resultado] = await banco.query(sql, [id]);
        return resultado;
    },

    buscarPorMatricula: async (matricula) => {
        const sql = "SELECT * FROM alunos WHERE matricula = ?";
        const [resultado] = await banco.query(sql, [matricula]);
        return resultado;
    },

    buscarPorTurma: async (turma_id) => {
        const sql = "SELECT * FROM alunos WHERE turma_id = ? ORDER BY nome";
        const [resultado] = await banco.query(sql, [turma_id]);
        return resultado;
    },

    buscarPorStatus: async (status) => {
        const sql = "SELECT * FROM alunos WHERE status = ? ORDER BY nome";
        const [resultado] = await banco.query(sql, [status]);
        return resultado;
    },

    // Usado pela tela "Gerenciar Alunos" da secretaria: troca de turma na
    // virada de ano letivo e/ou desativação do aluno, sem exigir reenviar
    // todos os outros campos do cadastro.
    atualizarTurmaEStatus: async (aluno_id, turma_id, status) => {
        const sql = `
            UPDATE alunos
            SET turma_id = COALESCE(?, turma_id), status = COALESCE(?, status)
            WHERE aluno_id = ?
        `;
        const [resultado] = await banco.query(sql, [turma_id ?? null, status ?? null, aluno_id]);
        return resultado.affectedRows > 0;
    },

    // RM informado na tela "Vincular Responsável": se já pertence a OUTRO aluno
    // (nome diferente), devolve esse aluno para a tela avisar; senão, null.
    conflitoDeMatricula: async (nome, matricula) => {
        if (!matricula) return null;
        const [linhas] = await banco.query("SELECT aluno_id, nome FROM alunos WHERE matricula = ? LIMIT 1", [matricula]);
        if (!linhas.length) return null;
        return mesmoNome(linhas[0].nome, nome) ? null : linhas[0];
    },

    // Busca um aluno pelo RM (matrícula) ou pelo nome + turma; se não existir, cria.
    // Usado ao vincular um responsável. Sem RM, a matrícula é gerada (AUTO-...).
    // conn: conexão da transação do "Vincular Responsável" (sem ela, usa o pool).
    buscarOuCriar: async (nome, turma_id, matricula = null, conn = banco) => {
        if (matricula) {
            const [porRm] = await conn.query("SELECT aluno_id, nome FROM alunos WHERE matricula = ? LIMIT 1", [matricula]);
            if (porRm.length > 0) {
                if (!mesmoNome(porRm[0].nome, nome)) throw Object.assign(new Error(`O RM ${matricula} já pertence ao aluno ${porRm[0].nome}.`), { status: 409 });
                return porRm[0].aluno_id;
            }
        }
        const [existente] = await conn.query(
            "SELECT * FROM alunos WHERE nome = ? AND turma_id <=> ? LIMIT 1",
            [nome, turma_id]
        );
        if (existente.length > 0) {
            const atual = String(existente[0].matricula || '');
            // Aluno cadastrado antes sem RM (matrícula gerada): passa a usar o RM informado.
            if (matricula && /^(AUTO|IMP)-/.test(atual)) {
                await conn.query("UPDATE alunos SET matricula = ? WHERE aluno_id = ?", [matricula, existente[0].aluno_id]);
                return existente[0].aluno_id;
            }
            // Mesmo nome e turma, mas com outro RM de verdade: é outro aluno (homônimo).
            if (!matricula || !atual || atual.toLowerCase() === String(matricula).toLowerCase()) return existente[0].aluno_id;
        }

        const [resultado] = await conn.query(
            "INSERT INTO alunos (nome, matricula, turma_id, data_nascimento, status, data_criacao) VALUES (?, ?, ?, NULL, 'ATIVO', NOW())",
            [nome, matricula || `AUTO-${Date.now()}`, turma_id]
        );
        return resultado.insertId;
    }
};

module.exports = alunos;
