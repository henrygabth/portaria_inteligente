// utils/formatadores.js
// Padroniza CPF e telefone no servidor (mesmo formato das máscaras da tela),
// para que o banco guarde sempre "000.000.000-00" e "(00) 00000-0000",
// mesmo se o cadastro vier de outro lugar (script, API, planilha).

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');

function formatarCPF(valor) {
    if (valor === null || valor === undefined || valor === '') return valor;
    const d = soDigitos(valor);
    if (d.length !== 11) return String(valor).trim(); // não adivinha: mantém como veio
    return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

function formatarTelefone(valor) {
    if (valor === null || valor === undefined || valor === '') return valor;
    let d = soDigitos(valor);
    if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
    if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return String(valor).trim();
}

// Data do pedido (Date do mysql2 ou texto "AAAA-MM-DD HH:MM") é de hoje? Usa o fuso do servidor,
// que o index.js fixa no fuso da escola (TZ_ESCOLA).
function paraData(valor) {
    if (valor === null || valor === undefined || valor === '') return null;
    const d = valor instanceof Date ? valor : new Date(String(valor).trim().replace(' ', 'T'));
    return Number.isNaN(d.getTime()) ? null : d;
}
function ehHoje(valor, agora = new Date()) {
    const d = paraData(valor);
    return !!d && d.getFullYear() === agora.getFullYear() && d.getMonth() === agora.getMonth() && d.getDate() === agora.getDate();
}
function diaMes(valor) {
    const d = paraData(valor);
    return d ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}` : '';
}

module.exports = { formatarCPF, formatarTelefone, ehHoje, diaMes };
