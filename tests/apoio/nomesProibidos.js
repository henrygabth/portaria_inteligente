// Confere que nomes reais (pessoas e a instituição de ensino) não aparecem nos arquivos
// (regra 15 da especificação), sem escrever esses nomes no repositório: cada nome fica
// guardado só como hash SHA-256 do texto em minúsculas e sem acento.
const crypto = require('node:crypto');

const sha256 = t => crypto.createHash('sha256').update(t).digest('hex');

const PROIBIDOS = {
    instituicao: { tamanho: 5, hash: 'ce3252b127bf37e98d3d0da09163c37331a40393b378554b3d73506269a65224' },
    pessoa: { tamanho: 5, hash: '059cee4b1ad8126c3e7e0c4833ac1a2c61600bdb60c27676d55bb59f1e90943d' }, // D10
    docente1: { tamanho: 7, hash: 'a0ec927b1044a5e945fbd9cf4370b4be1bc1ebc93bca51bc37f02a8814196bde' }, // E9
    docente2: { tamanho: 8, hash: 'f64e2c75169d086233c041c3660c652db04b721c67eaec30d3b0f84446b99265' },
    docente3: { tamanho: 6, hash: 'c4b875b294536f83939bdc56099c0512f46edd6af07f343e721fdcb5079b0517' },
    docente4: { tamanho: 6, hash: '6df09ab2b2d82010ea7d8b230a3daec8c3df08231c6452a0949b4c1cf032222e' }
};
const DOCENTES = ['docente1', 'docente2', 'docente3', 'docente4'];

// Devolve os rótulos dos nomes encontrados no texto em qualquer posição, como o "grep -i"
// (também dentro de nomes de arquivo, classes CSS etc.).
function encontrar(texto, rotulos = Object.keys(PROIBIDOS)) {
    const porTamanho = new Map();
    for (const r of rotulos) {
        const { tamanho, hash } = PROIBIDOS[r];
        if (!porTamanho.has(tamanho)) porTamanho.set(tamanho, new Map());
        porTamanho.get(tamanho).set(hash, r);
    }
    const normal = String(texto).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const achados = new Set();
    const vistos = new Set();
    for (const trecho of normal.match(/[a-z]+/g) || []) {
        for (const [tamanho, hashes] of porTamanho) {
            for (let i = 0; i + tamanho <= trecho.length; i++) {
                const pedaco = trecho.slice(i, i + tamanho);
                if (vistos.has(pedaco)) continue;
                vistos.add(pedaco);
                const r = hashes.get(sha256(pedaco));
                if (r) achados.add(r);
            }
        }
    }
    return [...achados].sort();
}

module.exports = { encontrar, DOCENTES };
