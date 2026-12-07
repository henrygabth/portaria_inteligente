const API_URL = '/api';

// ==========================================
// 1. GERENCIAMENTO DE NAVEGAÇÃO E INTERFACE
// ==========================================
function mostrarTela(idTela) {
    const telas = ['tela-inicio', 'tela-criar', 'tela-recorrentes', 'tela-historico', 'tela-conta', 'tela-mensagens'];
    telas.forEach(t => {
        const el = document.getElementById(t);
        if (el) el.style.display = 'none';
    });

    const telaAtiva = document.getElementById(idTela);
    if (telaAtiva) telaAtiva.style.display = 'block';

    if (typeof fecharMenuNoCelular === 'function') fecharMenuNoCelular();

    if (window.PIChat) window.PIChat.aoMudarTela(idTela);

    if (idTela === 'tela-historico') {
        carregarHistorico();
    } else if (idTela === 'tela-recorrentes') {
        carregarMeusAlunos();
        carregarPedidosRecorrentes();
    }
}

// ==========================================
// 2. CONFIGURAÇÃO DE TEMA E PARTÍCULAS
// ==========================================
// As partículas de fundo vêm do js/general/particulas.js (igual em todas as telas).
function aplicarTema(theme) {
    const themeToggle = document.getElementById('themeToggle');
    const themeIcon = themeToggle ? themeToggle.querySelector('i') : null;

    if (theme === 'dark') {
        document.documentElement.setAttribute('data-theme', 'dark');
        if (themeIcon) {
            themeIcon.classList.remove('fa-moon');
            themeIcon.classList.add('fa-sun');
        }
    } else {
        document.documentElement.removeAttribute('data-theme');
        if (themeIcon) {
            themeIcon.classList.remove('fa-sun');
            themeIcon.classList.add('fa-moon');
        }
    }
    iniciarParticulas(theme);
}

// ==========================================
// 3. CARREGAMENTO DE DADOS (API / BACKEND)
// ==========================================
async function carregarMeusAlunos() {
    const selectAluno = document.getElementById('alunoId');
    const selectAlunoRecorrente = document.getElementById('alunoIdRecorrente');
    if (!selectAluno && !selectAlunoRecorrente) return;

    try {
        const token = localStorage.getItem('token');
        const resp = await fetch(`${API_URL}/responsaveis/meus-alunos`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!resp.ok) throw new Error('Falha ao buscar alunos vinculados');

        const alunos = await resp.json();

        [selectAluno, selectAlunoRecorrente].forEach(select => {
            if (!select) return;

            select.innerHTML = '';

            if (alunos.length === 0) {
                // O servidor só devolve alunos ativos (aluno inativo não pode ter pedido novo).
                select.innerHTML = '<option value="" disabled selected>Nenhum aluno ativo vinculado à sua conta</option>';
                return;
            }

            select.innerHTML = '<option value="" disabled selected>Selecione o aluno</option>';
            alunos.forEach(aluno => {
                const option = document.createElement('option');
                option.value = aluno.aluno_id;
                option.textContent = aluno.turma ? `${aluno.nome} (${aluno.turma})` : aluno.nome;
                select.appendChild(option);
            });
        });
    } catch (err) {
        [selectAluno, selectAlunoRecorrente].forEach(select => {
            if (select) select.innerHTML = '<option value="" disabled selected>Erro ao carregar alunos</option>';
        });
    }
}

function escHome(v) { return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function rotuloStatus(p) {
    if (p.tipo === 'CASA' && p.status === 'CONCLUIDA') return 'Liberado - aluno foi para casa';
    return ROTULO_STATUS[p.status] || p.status;
}
const ROTULO_STATUS = {
    PENDENTE: 'Aguardando secretaria',
    APROVADA: 'Aprovada - aguardando saída',
    RECUSADA: 'Recusada',
    EM_SAIDA: 'Aluno fora da escola',
    CONCLUIDA: 'Concluída (aluno voltou)',
    CANCELADA: 'Cancelada'
};

async function carregarHistorico() {
    const token = localStorage.getItem('token');
    const usuarioSalvo = JSON.parse(localStorage.getItem('usuario') || '{}');
    const tbody = document.getElementById('tabelaHistoricoBody');

    if (!token || !usuarioSalvo.id_usuario || !tbody) return;

    try {
        const resp = await fetch(`${API_URL}/pedidos/solicitante/${usuarioSalvo.id_usuario}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!resp.ok) throw new Error('Falha ao buscar histórico');

        const pedidos = await resp.json();
        tbody.innerHTML = '';

        if (pedidos.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5">Nenhuma solicitação encontrada.</td></tr>';
            return;
        }

        pedidos.forEach(pedido => {
            const tr = document.createElement('tr');
            const dataHora = pedido.hora_prevista_saida 
                ? new Date(pedido.hora_prevista_saida).toLocaleString('pt-BR') 
                : '-';
            
            const statusClass = (pedido.status || 'PENDENTE').toLowerCase();
            const mostraMotivo = pedido.status === 'RECUSADA' || pedido.status === 'CANCELADA';
            const motivo = mostraMotivo ? (pedido.observacao || '-') : '-';

            tr.innerHTML = `
                <td>${escHome(pedido.nome_aluno || 'Aluno')}${pedido.tipo === 'CASA' ? '<span class="etiqueta-casa">Ir para casa</span>' : ''}</td>
                <td>${escHome(pedido.turma || '-')}</td>
                <td>${dataHora}</td>
                <td><span class="status status-${statusClass}">${escHome(rotuloStatus(pedido))}</span></td>
                <td>${escHome(motivo)}</td>
            `;
            tbody.appendChild(tr);
        });
    } catch (err) {
        tbody.innerHTML = '<tr><td colspan="5" style="color:red;">Erro ao carregar histórico.</td></tr>';
    }
}

async function preencherDadosConta() {
    const token = localStorage.getItem('token');
    if (!token) return;

    try {
        const resp = await fetch(`${API_URL}/usuarios/conta`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!resp.ok) throw new Error('Falha ao buscar dados da conta');

        const usuario = await resp.json();

        if (document.getElementById('nomeResponsavel')) document.getElementById('nomeResponsavel').value = usuario.nome || '';
        if (document.getElementById('cpfResponsavel')) document.getElementById('cpfResponsavel').value = usuario.cpf || '';
        if (document.getElementById('telefoneResponsavel')) document.getElementById('telefoneResponsavel').value = usuario.telefone || '';
        if (document.getElementById('emailResponsavel')) document.getElementById('emailResponsavel').value = usuario.email || '';
    } catch (err) {
    }
}

// ==========================================
// 4. SUBMISSÃO DE FORMULÁRIOS
// ==========================================
// Tipo CASA: o aluno não volta, então o horário de retorno some do formulário.
function ajustarTipoSaida() {
    const casa = document.getElementById('tipoSaida')?.value === 'CASA';
    const grupo = document.getElementById('grupoRetorno');
    if (grupo) grupo.style.display = casa ? 'none' : '';
    // Liberação para casa: o motivo da saída é obrigatório.
    const grupoMotivo = document.getElementById('grupoMotivo');
    const campoMotivo = document.getElementById('motivoSaida');
    if (grupoMotivo) grupoMotivo.style.display = casa ? '' : 'none';
    if (campoMotivo) { campoMotivo.required = casa; if (!casa) campoMotivo.value = ''; }
    const desc = document.getElementById('descricaoSolicitacao');
    if (desc) desc.textContent = casa
        ? 'Preencha os dados abaixo para pedir a liberação do aluno para ir para casa. Depois de aprovada pela secretaria, a portaria registra a saída e o professor da turma é avisado.'
        : 'Preencha os dados abaixo para autorizar a saída do aluno para o almoço.';
}
document.getElementById('tipoSaida')?.addEventListener('change', ajustarTipoSaida);

// Mostra a foto 3x4 do aluno escolhido para o responsável conferir.
document.getElementById('alunoId')?.addEventListener('change', e => {
    const previa = document.getElementById('fotoAlunoSolicitacao');
    if (!previa || !window.PIFoto) return;
    const opcao = e.target.options[e.target.selectedIndex];
    previa.innerHTML = e.target.value ? PIFoto.html(e.target.value, { tamanho: 'g', nome: opcao ? opcao.text : '' }) : '<i class="fas fa-user"></i>';
});

const formSolicitacao = document.getElementById('formSolicitacao');
if (formSolicitacao) {
    formSolicitacao.addEventListener('submit', async (e) => {
        e.preventDefault();
        const token = localStorage.getItem('token');
        const usuarioSalvo = JSON.parse(localStorage.getItem('usuario') || '{}');

        const dataSaida = document.getElementById('dataSaida').value;
        const horaSaida = document.getElementById('horaSaida').value;
        const horaRetorno = document.getElementById('horaRetorno').value;
        const horaPrevistaSaida = `${dataSaida}T${horaSaida}:00`;
        const horaPrevistaRetorno = horaRetorno ? `${dataSaida}T${horaRetorno}:00` : null;

        const tipo = document.getElementById('tipoSaida')?.value === 'CASA' ? 'CASA' : 'ALMOCO';
        const corpo = {
            aluno_id: document.getElementById('alunoId').value,
            hora_prevista_saida: horaPrevistaSaida,
            hora_prevista_retorno: tipo === 'CASA' ? null : horaPrevistaRetorno,
            tipo,
            motivo: tipo === 'CASA' ? (document.getElementById('motivoSaida')?.value.trim() || '') : 'Saída para Almoço'
        };
        if (tipo === 'CASA' && corpo.motivo.length < 3) {
            PIDialogo.avisar('Informe o motivo da saída do aluno.');
            document.getElementById('motivoSaida')?.focus();
            return;
        }

        try {
            const resp = await fetch(`${API_URL}/pedidos/cadastrar`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify(corpo)
            });

            const data = await resp.json();

            if (resp.ok) {
                PIDialogo.avisar(tipo === 'CASA' ? 'Pedido de liberação para ir para casa enviado com sucesso!' : 'Solicitação de saída para almoço enviada com sucesso!');
                formSolicitacao.reset();
                ajustarTipoSaida();
                mostrarTela('tela-historico');
            } else {
                PIDialogo.avisar('Erro: ' + (data.erro || 'Falha ao enviar solicitação'));
            }
        } catch (err) {
            PIDialogo.avisar('Erro de conexão com o servidor');
        }
    });
}

const formConta = document.getElementById('formConta');
if (formConta) {
    formConta.addEventListener('submit', async (e) => {
        e.preventDefault();
        const token = localStorage.getItem('token');

        const corpo = {
            nome: document.getElementById('nomeResponsavel').value.trim(),
            telefone: document.getElementById('telefoneResponsavel').value.trim(),
            email: document.getElementById('emailResponsavel').value.trim(),
            senhaAtual: document.getElementById('senhaAtual').value,
            novaSenha: document.getElementById('novaSenha').value
        };

        // A senha atual confirma a troca de senha e também a troca de e-mail.
        if (!corpo.novaSenha) delete corpo.novaSenha;
        if (!corpo.senhaAtual) delete corpo.senhaAtual;

        try {
            const resp = await fetch(`${API_URL}/usuarios/conta`, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify(corpo)
            });

            const data = await resp.json();

            if (resp.ok) {
                if (data.token) { try { localStorage.setItem('token', data.token); } catch (_) { /* sem storage */ } }
                PIDialogo.avisar('Dados atualizados com sucesso!');
                document.getElementById('senhaAtual').value = '';
                document.getElementById('novaSenha').value = '';
                preencherDadosConta();
            } else {
                PIDialogo.avisar('Erro: ' + (data.erro || 'Falha ao atualizar conta'));
            }
        } catch (err) {
            PIDialogo.avisar('Erro de conexão com o servidor');
        }
    });
}

// ==========================================
// 4b. PEDIDOS RECORRENTES
// ==========================================
const DIAS_SEMANA_LABEL = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

const formRecorrente = document.getElementById('formRecorrente');
if (formRecorrente) {
    const marcarDias = (dias) => {
        document.querySelectorAll('#diasSemanaRecorrente input[name="diaSemana"]').forEach(cb => {
            cb.checked = dias.includes(Number(cb.value));
        });
    };
    document.getElementById('atalhoSegSex')?.addEventListener('click', () => marcarDias([1, 2, 3, 4, 5]));
    document.getElementById('atalhoLimparDias')?.addEventListener('click', () => marcarDias([]));

    formRecorrente.addEventListener('submit', async (e) => {
        e.preventDefault();
        const token = localStorage.getItem('token');

        const dias = Array.from(document.querySelectorAll('#diasSemanaRecorrente input[name="diaSemana"]:checked'))
            .map(cb => Number(cb.value));

        if (dias.length === 0) {
            PIDialogo.avisar('Escolha pelo menos um dia da semana.');
            return;
        }

        const corpo = {
            aluno_id: document.getElementById('alunoIdRecorrente').value,
            dias_semana: dias,
            hora_saida: document.getElementById('horaSaidaRecorrente').value,
            hora_retorno: document.getElementById('horaRetornoRecorrente').value || null,
            motivo: 'Saída para Almoço'
        };

        try {
            const resp = await fetch(`${API_URL}/pedidos-recorrentes/cadastrar`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify(corpo)
            });

            const data = await resp.json();

            if (resp.ok) {
                PIDialogo.avisar(data.mensagem || 'Pedido recorrente criado com sucesso!');
                formRecorrente.reset();
                carregarMeusAlunos();
                carregarPedidosRecorrentes();
                if (data.pedido_hoje) carregarHistorico();
            } else {
                PIDialogo.avisar('Erro: ' + (data.erro || 'Falha ao criar pedido recorrente'));
            }
        } catch (err) {
            PIDialogo.avisar('Erro de conexão com o servidor');
        }
    });
}

async function carregarPedidosRecorrentes() {
    const token = localStorage.getItem('token');
    const tbody = document.getElementById('tabelaRecorrentesBody');
    if (!tbody) return;

    try {
        const resp = await fetch(`${API_URL}/pedidos-recorrentes/meus`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!resp.ok) throw new Error('Falha ao buscar pedidos recorrentes');

        const lista = await resp.json();
        tbody.innerHTML = '';

        if (lista.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6">Nenhum pedido recorrente cadastrado.</td></tr>';
            return;
        }

        lista.forEach(item => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${escHome(item.nome_aluno)}${item.turma ? ` (${escHome(item.turma)})` : ''}</td>
                <td>${escHome(DIAS_SEMANA_LABEL[item.dia_semana] || '-')}</td>
                <td>${escHome(item.hora_saida?.slice(0, 5) || '-')}</td>
                <td>${item.hora_retorno ? escHome(item.hora_retorno.slice(0, 5)) : '-'}</td>
                <td>${item.ativo ? 'Ativo' : 'Pausado'}</td>
                <td style="white-space: nowrap;">
                    <button type="button" class="btn-toggle-recorrente" data-id="${item.recorrente_id}" data-ativo="${item.ativo ? 0 : 1}">
                        ${item.ativo ? 'Pausar' : 'Ativar'}
                    </button>
                    <button type="button" class="btn-remover-recorrente" data-id="${item.recorrente_id}">Remover</button>
                </td>
            `;
            tbody.appendChild(tr);
        });

        tbody.querySelectorAll('.btn-toggle-recorrente').forEach(btn => {
            btn.addEventListener('click', async () => {
                try {
                    const resp = await fetch(`${API_URL}/pedidos-recorrentes/status/${btn.dataset.id}`, {
                        method: 'PUT',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${token}`
                        },
                        body: JSON.stringify({ ativo: btn.dataset.ativo === '1' })
                    });
                    if (resp.ok) carregarPedidosRecorrentes();
                    else PIDialogo.avisar('Erro ao atualizar pedido recorrente');
                } catch (err) {
                    PIDialogo.avisar('Erro de conexão com o servidor');
                }
            });
        });

        tbody.querySelectorAll('.btn-remover-recorrente').forEach(btn => {
            btn.addEventListener('click', async () => {
                if (!(await PIDialogo.confirmar({ titulo: 'Remover horário fixo?', texto: 'As próximas solicitações automáticas deste horário deixam de ser criadas.', ok: 'Remover', tipo: 'perigo' }))) return;
                try {
                    const resp = await fetch(`${API_URL}/pedidos-recorrentes/${btn.dataset.id}`, {
                        method: 'DELETE',
                        headers: { 'Authorization': `Bearer ${token}` }
                    });
                    if (resp.ok) carregarPedidosRecorrentes();
                    else PIDialogo.avisar('Erro ao remover pedido recorrente');
                } catch (err) {
                    PIDialogo.avisar('Erro de conexão com o servidor');
                }
            });
        });
    } catch (err) {
        tbody.innerHTML = '<tr><td colspan="6" style="color:red;">Erro ao carregar pedidos recorrentes.</td></tr>';
    }
}

// ==========================================
// 5. AUTENTICAÇÃO E INICIALIZAÇÃO
// ==========================================
function logout() {
    localStorage.removeItem('token');
    localStorage.removeItem('usuario');
    window.location.href = 'login.html';
}

document.addEventListener('DOMContentLoaded', () => {
    if (!localStorage.getItem('token')) {
        window.location.href = 'login.html';
        return;
    }

    const usuarioLogado = JSON.parse(localStorage.getItem('usuario') || '{}');
    if ((usuarioLogado.tipo_usuario || '').toUpperCase() === 'ADMIN') {
        const linkTrocarPainel = document.getElementById('linkTrocarPainel');
        if (linkTrocarPainel) linkTrocarPainel.style.display = 'block';
    }


    const themeToggle = document.getElementById('themeToggle');
    if (themeToggle) {
        themeToggle.addEventListener('click', () => {
            const currentTheme = document.documentElement.getAttribute('data-theme');
            const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
            aplicarTema(newTheme);
            localStorage.setItem('theme', newTheme);
        });
    }

    const savedTheme = localStorage.getItem('theme') || 'light';
    aplicarTema(savedTheme);

    // Links da sidebar das telas avulsas (ex.: professores-admin.html -> secretaria.html?tela=tela-painel)
    const telaPedida = new URLSearchParams(window.location.search).get('tela');
    if (telaPedida && document.getElementById(telaPedida)) mostrarTela(telaPedida);

    carregarMeusAlunos();
    preencherDadosConta();
    carregarHistorico();

    // Tempo real: aprovação, recusa e saída do aluno atualizam o histórico sem recarregar a página.
    if (window.PITempoReal) {
        let espera;
        const recarregar = () => { clearTimeout(espera); espera = setTimeout(carregarHistorico, 300); };
        PITempoReal.on('pedido', recarregar);
        PITempoReal.on('reconectado', recarregar);
    }
});