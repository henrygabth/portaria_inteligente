-- Chat entre professor e secretaria (uma conversa por professor).
-- O servidor também cria estas tabelas sozinho ao iniciar (utils/migrar.js).
CREATE TABLE IF NOT EXISTS chat_professores (
    mensagem_id   BIGINT AUTO_INCREMENT PRIMARY KEY,
    professor_id  INT NOT NULL,
    remetente_id  INT NOT NULL,
    de            ENUM('PROFESSOR','SECRETARIA') NOT NULL,
    texto         VARCHAR(1000) NOT NULL,
    criado_em     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    lida          TINYINT(1) NOT NULL DEFAULT 0,
    lida_em       DATETIME NULL,
    client_uuid   VARCHAR(40) NULL,
    email_avisado TINYINT(1) NOT NULL DEFAULT 0,
    UNIQUE KEY uq_chatprof_remetente_uuid (remetente_id, client_uuid),
    KEY idx_chatprof_conversa (professor_id, mensagem_id),
    KEY idx_chatprof_nao_lidas (de, lida),
    CONSTRAINT fk_chatprof_professor FOREIGN KEY (professor_id) REFERENCES usuarios(id_usuario) ON DELETE CASCADE,
    CONSTRAINT fk_chatprof_remetente FOREIGN KEY (remetente_id) REFERENCES usuarios(id_usuario) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Último e-mail de aviso por conversa e direção (no máximo um a cada 30 minutos).
CREATE TABLE IF NOT EXISTS chat_professores_avisos (
    professor_id INT NOT NULL,
    direcao      ENUM('PARA_PROFESSOR','PARA_SECRETARIA') NOT NULL,
    enviado_em   DATETIME NOT NULL,
    PRIMARY KEY (professor_id, direcao),
    FOREIGN KEY (professor_id) REFERENCES usuarios(id_usuario) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
