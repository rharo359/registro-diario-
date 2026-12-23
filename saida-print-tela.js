/* Lançar saída pelo print: recebe a imagem (compartilhada pelo app, colada ou escolhida), lê no próprio aparelho e abre
   a tela SAÍDA - Incluir já preenchida. Nada é gravado sem o usuário tocar em Gravar. A imagem fica só na memória. */
(function () {
    'use strict';
    const S = window.SaidaPrint, GRUPOS = { data: ['#sfData', '#sfVenc', '#sfPagoDia'], valor: ['#sfValor', '#sfValorVenc', '#sfValorPago'], categoria: ['#sfCategoria'], local: ['#sfLocal'], vendedor: ['#sfVendedor'], conta: ['#sfConta'], competencia: ['#sfCompMes', '#sfCompAno'], historico: ['#sfHistorico'], paga: ['#sfPaga'] };
    let fila = [], atual = null, base = null, leitor = null, lendo = false, feitos = 0, tocados = new Set(), espera = null;
    const estado = (t, erro) => { const e = $('#spEstado'); e.textContent = t || ''; e.className = 'robo-comando-status' + (erro ? ' erro' : ''); };
    const segurar = () => { if (window.AppGestao && AppGestao.segurar) AppGestao.segurar(!!(atual || fila.length || lendo)); };

    // ----- ler a imagem -----
    const carregarScript = src => new Promise((ok, ruim) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => ruim(new Error('Não consegui baixar o leitor. Confira a internet.')); document.head.append(s); });
    const abrirLeitor = () => leitor || (leitor = (async () => {
        const u = p => new URL('ocr/' + p, location.href).href;
        if (!window.Tesseract) await carregarScript(u('tesseract.min.js'));
        return Tesseract.createWorker('por', 1, { workerPath: u('worker.min.js'), corePath: u('tesseract-core-simd-lstm.wasm.js'), langPath: new URL('ocr', location.href).href });
    })().catch(e => { leitor = null; throw e; }));
    async function fecharLeitor() { const l = leitor; leitor = null; if (l) try { (await l).terminate(); } catch (e) {} }
    function preparar(img, inverter) {
        const esc_ = Math.min(2.5, Math.max(0.4, 1400 / img.naturalWidth)), max = Math.min(esc_, 5200 / img.naturalHeight), c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * max); c.height = Math.round(img.naturalHeight * max);
        const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height);
        const d = x.getImageData(0, 0, c.width, c.height), p = d.data; let soma = 0;
        for (let i = 0; i < p.length; i += 4) { const g = p[i] * .3 + p[i + 1] * .59 + p[i + 2] * .11; soma += g; p[i] = p[i + 1] = p[i + 2] = g; }
        if ((soma / (p.length / 4) < 115) !== !!inverter) for (let i = 0; i < p.length; i += 4) p[i] = p[i + 1] = p[i + 2] = 255 - p[i];
        x.putImageData(d, 0, 0); return c;
    }
    async function ler(url) {
        const img = new Image(); img.src = url; try { await img.decode(); } catch (e) { throw new Error('Não consegui abrir essa imagem.'); }
        const w = await abrirLeitor(); let t = (await w.recognize(preparar(img))).data.text;
        if (!S.lerComprovante(t, sdHoje()).valor) t += '\n' + (await w.recognize(preparar(img, true))).data.text; // letra clara em fundo colorido
        return t;
    }

    // ----- o que já se sabe das saídas antigas -----
    async function saber() {
        if (!sdr.robo_saidas_listas) await carregarSaidas();
        if (!base) { const { data, error } = await sb.from('app_state').select('value').eq('key', 'saidas_modelos').maybeSingle(); if (error) throw new Error('Não consegui ler o histórico: ' + error.message); base = data && Array.isArray(data.value) ? data.value : []; }
        return S.preparar(base.concat(S.doPainel(saidas)));
    }
    const listas = () => { const L = sdListas(); return { categorias: L.cat, locais: L.locais, vendedores: L.vendedores }; };

    // ----- fila -----
    async function receber(imagens, texto) {
        texto = String(texto || '').trim();
        if (!imagens.length) {
            if (!texto) return;
            if (atual && !$('#spFrase').value.trim()) { $('#spFrase').value = texto; refazer(); return; }  // a frase veio depois do print
            fila.push({ frase: texto });
        } else imagens.forEach((u, i) => fila.push({ img: u, frase: i ? '' : texto }));
        mudarAba('saidas'); mostrarFila(); if (!atual && !lendo) proximo();
    }
    async function proximo() {
        if (atual || lendo) return;
        if ($('dialog[open]')) { estado('Feche a janela aberta para continuar com o print.'); $('dialog[open]').addEventListener('close', () => setTimeout(proximo, 50), { once: true }); return; }
        const it = fila.shift(); if (!it) { mostrarFila(); fecharLeitor(); if (feitos) estado('✅ Prints conferidos: ' + feitos + '. Toque em Lançar saídas para mandar ao sistema.'); feitos = 0; segurar(); return; }
        lendo = true; segurar(); estado(it.img ? '🔎 Lendo o print… (na primeira vez demora um pouco mais)' : 'Montando a saída…');
        try {
            const [texto, B] = await Promise.all([it.texto !== undefined ? it.texto : it.img ? ler(it.img) : '', saber()]);
            it.texto = texto; it.B = B; it.comp = it.comp0 || S.lerComprovante(texto, sdHoje()); if (!it.frase && texto) it.frase = S.acharFrase(texto, B);
            atual = it; lendo = false; abrir(); estado('');
        } catch (e) { lendo = false; estado('❌ ' + e.message, true); fila.unshift(it); mostrarFila(); }
        segurar();
    }
    function mostrarFila() { const n = fila.length; $('#spFila').classList.toggle('hide', !n); $('#spFilaTxt').textContent = n === 1 ? '1 print esperando.' : n + ' prints esperando.'; }

    // ----- tela preenchida -----
    /** Nem todo rateio é entre todas as lojas: usa o número escrito na frase ou as lojas da última saída parecida do painel. */
    function acertarRateio(g) {
        if (!g.dados.ratear || tocados.has('local')) return;
        const todas = sdListas().locais, n = (S.norm(g.dados.historico).match(/\b(\d+) LOJAS\b/) || [])[1], ps = S.palavras(g.dados.historico);
        const igual = saidas.filter(s => s.ratear && (s.rateio || []).length > 1).map(s => ({ s, c: S.palavras(s.historico).filter(p => ps.includes(p)).length / Math.max(1, ps.length) })).filter(x => x.c >= 0.5).sort((a, b) => b.c - a.c || String(b.s.criado).localeCompare(String(a.s.criado)))[0];
        let nomes = null;
        if (+n === todas.length) nomes = todas; else if (+n === todas.length - 1) nomes = todas.filter(l => l !== SD_MATRIZ); else if (!n && igual) nomes = igual.s.rateio.map(r => r.local);
        sdRateioLojas(nomes || todas); if (!nomes && !g.duvida.includes('local')) g.duvida.push('local');
    }
    function abrir() {
        const g = S.sugerir(atual.frase, atual.comp, atual.B, listas(), sdHoje()), d = g.dados; tocados = new Set();
        abrirSaida(null, { numero: '0', tipoPessoa: 'F', pessoaCod: '', pessoaNome: '', parcela: 1, parcelas: 1, forma: 'BOLETO', numVenc: '', somenteLojas: false, rateio: [], previsto: false, repetir: false, repetirN: 12, ...d, local: d.local || '' });
        acertarRateio(g);
        $('#spFaixa').classList.remove('hide'); $('#spFrase').value = atual.frase || '';
        $('#spImg').classList.toggle('hide', !atual.img); if (atual.img) $('#spImg img').src = atual.img; $('#spImg').classList.remove('grande');
        $('#spConta').textContent = fila.length ? `Mais ${fila.length} depois deste` : '';
        marcar(g); $('#dlgSaida').scrollTop = 0;
    }
    function marcar(g) {
        atual.duvida = new Set(g.duvida.filter(k => !tocados.has(k)));
        if (!$('#sfRatear').checked && !g.dados.local && !tocados.has('local')) { if (!$('#sfLocal').querySelector('option[value=""]')) $('#sfLocal').insertAdjacentHTML('afterbegin', '<option value="">Escolha a loja</option>'); $('#sfLocal').value = ''; }
        pintar(); const rep = S.repetida(sdLerForm(), atual.comp.id, saidas);
        $('#spNota').innerHTML = (rep ? `<b class="sp-rep">⚠️ Parece que já foi registrada: ${esc(rep.historico)}, ${brl(rep.valorVenc)}, ${esc(dmyDe(rep.pagoDia || rep.vencimento))}.</b><br>` : '') + (g.parecido ? `Preenchida como “${esc(g.parecido)}”. ` : 'Não achei saída parecida. ') + (atual.duvida.size ? 'Confira o que está em <span class="sp-cor">amarelo</span>.' : 'Confira e grave.') + (atual.comp.recebedor ? `<br>Quem recebeu: ${esc(atual.comp.recebedor)}` : '') + (atual.extrato ? `<br>No banco: ${esc(atual.extrato.historicoBanco)} (${esc(dmyDe(atual.extrato.data))}). Escreva o histórico acima, como seria no grupo.` : '');
    }
    function pintar() { Object.entries(GRUPOS).forEach(([k, ids]) => ids.forEach(i => { const e = $(i); (i === '#sfPaga' ? e.parentNode : e).classList.toggle('sp-duvida', !!atual && atual.duvida.has(k)); })); resumo(); }
    /** O que vai para o Controle Celular, sem precisar rolar a tela. O histórico vai exatamente como aparece aqui. */
    function resumo() {
        if (!atual) return; const s = sdLerForm(), l = [['Histórico', s.historico, 'historico'], ['Valor', s.valor ? brl(s.valor) : '', 'valor'], ['Data', s.data ? dmyDe(s.data) + (s.paga ? ', paga' : ', não paga') : '', 'data', 'paga'], ['Categoria', s.categoria, 'categoria'], ['Loja', s.ratear ? `Rateada entre ${s.rateio.length} lojas` + (s.rateio.some(r => r.local === SD_MATRIZ) ? '' : ', sem a Matriz') : s.local, 'local'], ['Conta', s.conta, 'conta'], ['Competência', SD_MESES[s.compMes - 1] + ' de ' + s.compAno, 'competencia']];
        if (s.vendedor || atual.duvida.has('vendedor')) l.push(['Vendedor', s.vendedor, 'vendedor']);
        $('#spResumo').innerHTML = l.map(([n, v, ...k]) => `<dt>${n}</dt><dd class="${k.some(x => atual.duvida.has(x)) ? 'am' : ''}">${esc(v || 'falta preencher')}</dd>`).join('');
    }
    /** Mudou a frase: refaz a sugestão sem mexer no que a pessoa já corrigiu. */
    function refazer() {
        if (!atual) return; atual.frase = $('#spFrase').value; const g = S.sugerir(atual.frase, atual.comp, atual.B, listas(), sdHoje()), d = g.dados, livre = k => !tocados.has(k);
        if (livre('historico')) $('#sfHistorico').value = d.historico;
        if (livre('categoria')) { $('#sfCategoria').value = d.categoria; sdCategoriaMudou(); }
        if (livre('vendedor')) $('#sfVendedor').value = d.vendedor; if (livre('conta')) $('#sfConta').value = d.conta;
        if (livre('valor')) { const v = d.valor ? Number(d.valor).toFixed(2) : ''; GRUPOS.valor.forEach(i => { $(i).value = v; }); $('#sfValor').dataset.antes = v; }
        if (livre('competencia')) { $('#sfCompMes').value = String(d.compMes); $('#sfCompAno').value = d.compAno; }
        if (livre('local')) { if ($('#sfRatear').checked !== d.ratear) { $('#sfRatear').checked = d.ratear; sdRatearMudou(); } if (d.local) $('#sfLocal').value = d.local; }
        if ($('#sfRatear').checked) sdRateioIgual();
        acertarRateio(g); marcar(g);
    }
    function limpar() { atual = null; pintarFora(); $('#spFaixa').classList.add('hide'); $('#spImg img').removeAttribute('src'); }
    const pintarFora = () => document.querySelectorAll('#dlgSaida .sp-duvida').forEach(e => e.classList.remove('sp-duvida'));

    // ----- ligações com a tela de saída do painel -----
    /** Saída do extrato do banco que não está no sistema: abre a mesma tela, com data, valor e conta. Falta o histórico. */
    window.spDoExtrato = d => {
        fila.push({ texto: '', frase: '', extrato: d, comp0: { valor: d.valor, valorCerto: true, data: d.data, recebedor: d.recebedor || '', id: '', banco: true } });
        mudarAba('saidas'); mostrarFila(); if (!atual && !lendo) proximo();
    };
    window.spAberta = () => !!atual;
    /** A pessoa tirou ou pôs uma loja no rateio: não mexer mais nisso. */
    window.spRateio = () => { if (!atual) return; tocados.add('local'); atual.duvida.delete('local'); setTimeout(() => { if (atual) pintar(); }, 0); };
    /** Antes de gravar: confirma se parece repetida e guarda o código do Pix, para reconhecer o mesmo comprovante depois. */
    window.spAntes = s => {
        if (!atual) return true;
        if (!s.ratear && !s.local) { alert('Escolha a loja ou marque Ratear Saída.'); $('#sfLocal').focus(); return false; }
        const rep = S.repetida({ ...s, data: s.pagoDia || s.vencimento }, atual.comp.id, saidas);
        if (rep && !confirm(`Esta saída parece já estar registrada:\n\n${rep.historico}\n${brl(rep.valorVenc)} em ${dmyDe(rep.pagoDia || rep.vencimento)}\n\nGravar assim mesmo?`)) return false;
        if (atual.comp.id) s.idPix = atual.comp.id; return true;
    };
    window.spGravou = () => { if (!atual) return; feitos++; limpar(); mostrarFila(); setTimeout(proximo, 60); };
    window.spCancelou = () => { if (!atual) return false; limpar(); $('#dlgSaida').close(); mostrarFila(); setTimeout(proximo, 60); return true; };
    // fechar no ✕ guarda o print para continuar depois
    $('#dlgSaida').addEventListener('close', () => { if (!atual) return; atual.frase = $('#spFrase').value; fila.unshift(atual); limpar(); mostrarFila(); estado(''); segurar(); });
    ['input', 'change'].forEach(ev => $('#dlgSaida').addEventListener(ev, e => {
        if (!atual) return; if (e.target.id === 'spFrase') { clearTimeout(espera); espera = setTimeout(refazer, 350); return; }
        const id = '#' + e.target.id, k = id === '#sfRatear' ? 'local' : Object.keys(GRUPOS).find(g => GRUPOS[g].includes(id)); if (k) { tocados.add(k); atual.duvida.delete(k); } setTimeout(() => { if (atual) pintar(); }, 0);
    }));
    $('#spImg').onclick = () => $('#spImg').classList.toggle('grande');
    $('#spContinuar').onclick = () => proximo();
    $('#spDescartar').onclick = () => { if (confirm('Descartar os prints que estão esperando?')) { fila = []; mostrarFila(); estado(''); fecharLeitor(); segurar(); } };
    $('#spMontar').onclick = () => { const t = $('#spTexto').value.trim(); if (!t) return $('#spTexto').focus(); $('#spTexto').value = ''; receber([], t); };
    $('#spTexto').addEventListener('keydown', e => { if (e.key === 'Enter') $('#spMontar').click(); });
    const deArquivos = fs => Promise.all([...fs].filter(f => f.type.startsWith('image/')).slice(0, 10).map(f => new Promise((ok, ruim) => { const l = new FileReader(); l.onload = () => ok(l.result); l.onerror = ruim; l.readAsDataURL(f); })));
    $('#spArquivo').onchange = async e => { const u = await deArquivos(e.target.files), t = $('#spTexto').value; e.target.value = ''; if (!u.length) return estado('Escolha uma imagem (print).', true); $('#spTexto').value = ''; receber(u, t); };
    document.addEventListener('paste', async e => { if (currentAba !== 'saidas' || !e.clipboardData || (!atual && $('dialog[open]'))) return; const u = await deArquivos(e.clipboardData.files); if (u.length) receber(u, ''); });

    // ----- app do celular: pega o que foi compartilhado assim que o painel estiver aberto e com login -----
    if (window.AppGestao && AppGestao.pegarPrints && !MODO_BALAO) { const ver = () => { if (!sb || !$('#login').classList.contains('hide')) return; const t = AppGestao.pegarPrints(); if (!t) return; const p = JSON.parse(t); if (p.erro) estado('❌ ' + p.erro, true); receber(p.imagens || [], p.texto); }; setInterval(ver, 1000); }
})();
