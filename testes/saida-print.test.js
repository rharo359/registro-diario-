// Nomes e valores inventados.
const { test } = require('node:test'), A = require('node:assert'), { SaidaPrint: S } = require('../saida-print.js');
const H = '2026-12-20', L = { categorias: { 'SALÁRIOS': 'P', 'VALE TRANSPORTE': 'P', 'SUPRIMENTOS': 'A', 'ALUGUEL': 'A' }, locais: ['CASTANHAL', 'MARABÁ', 'MANOEL BARATA BELÉM', 'INOVACELL MATRIZ'], vendedores: ['FULANA SILVA', 'BELTRANO COSTA'] };
const M = [['ADIANTAMENTO SALARIAL BELTRANO LOJA MARABÁ', 'SALÁRIOS', 'SANTANDER MATRIZ', 'MARABÁ', '', 0, 3, '2026-12-01'], ['ADIANTAMENTO SALARIAL CICRANO', 'SALÁRIOS', 'SANTANDER MATRIZ', 'CASTANHAL', '', 0, 3, '2026-12-01'],
  ['VT FULANA', 'VALE TRANSPORTE', 'SANTANDER MATRIZ', 'CASTANHAL', 'FULANA SILVA', -1, 6, '2026-12-01'], ['ÁGUA MINERAL', 'SUPRIMENTOS', 'CAIXA', 'MARABÁ', '', 0, 9, '2026-12-01'], ['ALUGUEL ESCRITÓRIO', 'ALUGUEL', 'SANTANDER MATRIZ', '*', '', -1, 9, '2026-12-01']];
const B = S.preparar(M), sug = (f, c) => S.sugerir(f, c, B, L, H);
test('pessoa nova no tipo de gasto: categoria do gasto, loja da pessoa', () => { const { dados: d } = sug('adiantamento salarial Fulana', { valor: 300, valorCerto: true, data: '2026-12-19', banco: true }); A.equal(d.categoria, 'SALÁRIOS'); A.equal(d.local, 'CASTANHAL'); A.equal(d.historico, 'ADIANTAMENTO SALARIAL FULANA'); A.equal(d.valor, 300); A.equal(d.vencimento, '2026-12-19'); A.ok(d.paga); A.equal(d.compMes, 12); });
test('loja escrita vale mais que a da pessoa', () => A.equal(sug('adiantamento salarial Fulana loja Marabá', {}).dados.local, 'MARABÁ'));
test('VT: mês anterior e vendedor', () => { const { dados: d } = sug('vt fulana', { data: '2026-12-05' }); A.equal(d.categoria, 'VALE TRANSPORTE'); A.equal(d.compMes, 11); A.equal(d.vendedor, 'FULANA SILVA'); });
test('janeiro com mês anterior vira dezembro do outro ano', () => { const { dados: d } = sug('vt fulana', { data: '2026-01-05' }); A.deepEqual([d.compMes, d.compAno], [12, 2025]); });
test('rateio e 8 lojas', () => { A.ok(sug('aluguel escritório', {}).dados.ratear); A.ok(sug('água mineral 8 lojas', {}).dados.ratear); });
test('frase desconhecida não inventa categoria', () => { const g = sug('conserto do foguete', {}); A.equal(g.dados.categoria, ''); A.ok(g.duvida.includes('categoria')); A.ok(g.duvida.includes('local')); });
test('valor dentro da frase sai do histórico', () => { const { dados: d } = sug('adiantamento salarial fulana 1.250,50', {}); A.equal(d.valor, 1250.5); A.equal(d.historico, 'ADIANTAMENTO SALARIAL FULANA'); });
test('erro de uma letra ainda reconhece', () => A.equal(sug('adiantameto salarial fulana', {}).dados.categoria, 'SALÁRIOS'));
test('sem histórico nenhum não quebra', () => { const g = S.sugerir('algo', {}, S.preparar([]), L, H); A.equal(g.dados.conta, 'SANTANDER MATRIZ'); });
const C = (t, v, d) => { const r = S.lerComprovante(t, H); A.equal(r.valor, v); A.equal(r.data, d); return r; };
test('comprovantes: formatos diferentes', () => {
  const a = C('Comprovante do Pix\nValor pago\nR$ 300,00\nTarifa\nR$ 1,00\nPara\nFULANA SILVA SOUZA\nCPF ***.123.456-**\nData e hora da transação\n19/12/2026 - 10:22:11\nID E90400888202612191322ABCDEFGHIJK', 300, '2026-12-19'); A.equal(a.recebedor, 'FULANA SILVA SOUZA'); A.ok(a.banco && a.valorCerto); A.equal(a.id, 'E90400888202612191322ABCDEFGHIJK');
  C('Transferência realizada\n18 DEZ 2026 - 09:14:00\nValor R$ 1.234,56', 1234.56, '2026-12-18'); C('Pix enviado\nR$ 45,90\nsexta, 5 de dezembro de 2026 às 14h02', 45.9, '2026-12-05');
  C('Pagamento efetuado\nVencimento: 25/12/2026\nData do pagamento: 17/12/2026\nValor original R$ 90,00\nJuros R$ 2,00\nValor total R$ 92,00', 92, '2026-12-17'); C('foto de um gato', 0, '');
});
test('acha a frase no print da conversa', () => A.equal(S.acharFrase('Grupo Financeiro\nComprovante do Pix\nR$ 300,00\nAdiantamento salarial Fulana 14:32\nMensagem', B), 'Adiantamento salarial Fulana'));
test('repetida: mesmo Pix, ou mesmo valor e assunto em dias próximos', () => { const s = [{ historico: 'VT FULANA', valorVenc: 100, vencimento: '2026-12-18', idPix: 'X1' }]; A.ok(S.repetida({ valor: 5, data: H, historico: 'Z' }, 'X1', s)); A.ok(S.repetida({ valor: 100, data: H, historico: 'VT FULANA' }, '', s)); A.equal(S.repetida({ valor: 100, data: H, historico: 'ÁGUA' }, '', s), null); A.equal(S.repetida({ valor: 100, data: '2026-12-28', historico: 'VT FULANA' }, '', s), null); });
