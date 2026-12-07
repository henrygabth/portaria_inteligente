//historico model
const banco = require('../config/banco');

const historico = {
    registrar: async (pedido_id, usuario_id, status_anterior, status_novo, observacao = null) => {
        const sql = `
            INSERT INTO historico_pedidos 
            (pedido_id, usuario_id, status_anterior, status_novo, observacao) 
            VALUES (?, ?, ?, ?, ?)
        `;
        const [resultado] = await banco.query(sql, [
            pedido_id, usuario_id, status_anterior, status_novo, observacao
        ]);
        return resultado.insertId;
    },

    // Linha do tempo do pedido, com o nome de quem fez cada mudança (quem criou, aprovou, liberou...).
    listarPorPedido: async (pedido_id) => {
        const sql = `SELECT h.*, u.nome AS usuario_nome, u.tipo_usuario AS papel
                     FROM historico_pedidos h LEFT JOIN usuarios u ON u.id_usuario = h.usuario_id
                     WHERE h.pedido_id = ? ORDER BY h.data_mudanca DESC, h.id_historico DESC`;
        const [rows] = await banco.query(sql, [pedido_id]);
        return rows;
    }
};

module.exports = historico;
