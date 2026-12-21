"use strict";

// ======================================================
// PROJETO CABISTA — BASES EXTERNAS NO DASHBOARD
// Entrante (ex.: 20261101.csv) e Backlog (BackLogDiario_*.csv)
// Cada linha ganha a FAC no mesmo modelo do Projeto Cabista:
//   CNL + AT + "_" + cabo + "-F#" + primária  ->  11185DD_08-F#59
//
// Entrante: CABO (já vem CNL+AT_cabo) + "-F#" + NUM_PRIMARIA
// Backlog: CNL + TELEPHONIC_AREA + "_" + 2 primeiros dígitos do
//          SPLITTER_FIBRA_L2 + "-F#" + número depois de "SP"
//          (ex.: 05SP77SS4 -> cabo 05, primária 77)
//
// A tabela mostra os casos do Projeto Cabista que ainda não estão
// Fechados e quantos clientes da mesma FAC aparecem no Entrante e
// no Backlog.
// Os arquivos são lidos só neste navegador. Nada é enviado ao
// Firebase; fica guardado aqui só o código, status e data de cada
// cliente por FAC (sem nome ou documento).
// ======================================================

(function () {
    const CHAVE = "cabista_bases_externas_v2";
    const ABERTO_FORA = ["ENCERRADA", "CANCELADA"];
    const TOP = 15;
    const $ = id => document.getElementById(id);

    // estado: { parcial: {...}, backlog: {...} }
    // cada base: { arquivo, carregadoEm, linhas, comFac, semFac, porFac: { FAC: { cluster, at, total, abertos, itens:[{id,st,dt}] } } }
    let estado = lerSalvo();
    const brutos = { parcial: null, backlog: null }; // linhas com FAC (só nesta sessão, para exportar)
    let casosCabista = [];
    let mostrarTodos = false;
    const abertos = new Set();

    // ---------------- utilitários ----------------
    const esc = v => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    const fmt = n => Number(n || 0).toLocaleString("pt-BR");
    const semAcento = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase();
    const semZero = t => { const s = String(t || "").trim().replace(/^0+(?=\d)/, ""); return /^\d+$/.test(s) ? s : ""; };
    const cabo2 = t => { const s = String(t || "").trim(); return /^\d+$/.test(s) ? s.padStart(2, "0") : ""; };

    function lerSalvo() {
        try { return JSON.parse(localStorage.getItem(CHAVE)) || {}; } catch (e) { return {}; }
    }
    function salvar() {
        try { localStorage.setItem(CHAVE, JSON.stringify(estado)); } catch (e) { console.warn("Não foi possível guardar as bases neste navegador.", e); }
    }

    // Lê o arquivo como UTF-8; se não for UTF-8 válido, usa Windows-1252 (Latin-1)
    async function lerTexto(arquivo) {
        const buf = await arquivo.arrayBuffer();
        try { return new TextDecoder("utf-8", { fatal: true }).decode(buf).replace(/^\uFEFF/, ""); }
        catch (e) { return new TextDecoder("windows-1252").decode(buf); }
    }

    // CSV separado por "|" (ou ";" / ","), com campos entre aspas
    function lerCSV(texto) {
        const primeira = texto.slice(0, texto.indexOf("\n") >>> 0);
        const sep = ["|", ";", ","].sort((a, b) => primeira.split(b).length - primeira.split(a).length)[0];
        const linhas = [];
        let campo = "", linha = [], aspas = false;
        for (let i = 0; i < texto.length; i++) {
            const c = texto[i];
            if (aspas) {
                if (c === '"') { if (texto[i + 1] === '"') { campo += '"'; i++; } else aspas = false; }
                else campo += c;
            } else if (c === '"') aspas = true;
            else if (c === sep) { linha.push(campo); campo = ""; }
            else if (c === "\n" || c === "\r") {
                if (c === "\r" && texto[i + 1] === "\n") i++;
                linha.push(campo); campo = "";
                if (linha.length > 1 || linha[0] !== "") linhas.push(linha);
                linha = [];
            } else campo += c;
        }
        if (campo !== "" || linha.length) { linha.push(campo); linhas.push(linha); }
        const cab = (linhas.shift() || []).map(h => h.trim().toUpperCase());
        return linhas.map(l => Object.fromEntries(cab.map((h, i) => [h, (l[i] ?? "").trim()])));
    }

    // ---------------- FAC de cada base ----------------
    function facParcial(r) {
        const m = String(r.CABO || "").toUpperCase().match(/^(\d{4,6})([A-Z]{2})_(\d+)$/);
        const prim = semZero(r.NUM_PRIMARIA || r.FIBRA);
        if (!m || !prim) return "";
        return m[1] + m[2] + "_" + cabo2(m[3]) + "-F#" + prim;
    }

    function atBacklog(r) {
        let at = String(r.TELEPHONIC_AREA || "").trim().toUpperCase();
        if (!/^[A-Z]{2}$/.test(at)) {
            const p = String(r.PARENT3 || "").toUpperCase().match(/_([A-Z]{2})$/);
            at = p ? p[1] : "";
        }
        return at;
    }

    function facBacklog(r) {
        const cnl = String(r.CNL || "").trim();
        const at = atBacklog(r);
        const sp = String(r.SPLITTER_FIBRA_L2 || "").toUpperCase().match(/^(\d{1,2})SP0*(\d+)/);
        if (!/^\d{4,6}$/.test(cnl) || !at || !sp) return "";
        return cnl + at + "_" + cabo2(sp[1]) + "-F#" + sp[2];
    }

    const TIPOS = {
        parcial: {
            nome: "Entrante",
            exige: ["CABO", "NUM_PRIMARIA"],
            fac: facParcial,
            id: r => r.COD_ID,
            cluster: r => r.NOM_CLUSTER,
            at: r => String(r.AT || "").toUpperCase(),
            status: r => String(r.NOM_STATUS || "").toUpperCase(),
            data: r => r.DAT_ABERTURA || r.DAT_REFERENCIA
        },
        backlog: {
            nome: "Backlog",
            exige: ["CNL", "SPLITTER_FIBRA_L2"],
            fac: facBacklog,
            id: r => r.COD_SS,
            cluster: r => r.CLUSTER_,
            at: atBacklog,
            status: r => String(r.STATUS || "").toUpperCase(),
            data: r => r.DATA_ABERTURA
        }
    };

    async function carregar(tipo, arquivo) {
        const cfg = TIPOS[tipo];
        const aviso = $("bx-aviso-" + tipo);
        aviso.textContent = "Lendo " + arquivo.name + "…";
        try {
            const linhas = lerCSV(await lerTexto(arquivo));
            if (!linhas.length) throw new Error("o arquivo está vazio");
            const faltam = cfg.exige.filter(c => !(c in linhas[0]));
            if (faltam.length) throw new Error("não parece ser a base " + cfg.nome + " (faltam as colunas " + faltam.join(", ") + ")");
            const porFac = {};
            const comFac = [];
            linhas.forEach(r => {
                const f = cfg.fac(r);
                if (!f) return;
                const st = cfg.status(r);
                const item = porFac[f] || (porFac[f] = { cluster: cfg.cluster(r), at: cfg.at(r), total: 0, abertos: 0, itens: [] });
                item.total++;
                if (!ABERTO_FORA.includes(st)) item.abertos++;
                item.itens.push({ id: cfg.id(r), st, dt: cfg.data(r) });
                comFac.push({ origem: cfg.nome, id: cfg.id(r), fac: f, cluster: cfg.cluster(r), at: cfg.at(r), status: st, data: cfg.data(r) });
            });
            estado[tipo] = {
                arquivo: arquivo.name, carregadoEm: new Date().toISOString(),
                linhas: linhas.length, comFac: comFac.length, semFac: linhas.length - comFac.length, porFac
            };
            brutos[tipo] = comFac;
            salvar();
            render();
        } catch (e) {
            console.error(e);
            aviso.textContent = "Não foi possível ler " + arquivo.name + ": " + e.message + ".";
        }
    }

    // ---------------- tela ----------------
    function resumo(tipo) {
        const b = estado[tipo];
        const aviso = $("bx-aviso-" + tipo);
        const limpar = $("bx-limpar-" + tipo);
        if (!b) { aviso.textContent = "Nenhuma base carregada."; limpar.hidden = true; return; }
        limpar.hidden = false;
        const pct = b.linhas ? Math.round(b.comFac / b.linhas * 100) : 0;
        const quando = new Date(b.carregadoEm).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
        aviso.innerHTML = `<b>${esc(b.arquivo)}</b> · ${fmt(b.linhas)} linhas · ${fmt(b.comFac)} com FAC (${pct}%)` +
            (b.semFac ? ` · ${fmt(b.semFac)} sem cabo/primária` : "") + ` · carregada ${esc(quando)}`;
    }

    function passaFiltro(cluster, at) {
        const fc = $("f-cluster").value, fa = $("f-at").value;
        if (fc && semAcento(cluster) !== semAcento(fc)) return false;
        if (fa && String(at || "").toUpperCase() !== fa) return false;
        return true;
    }

    const idCaso = i => {
        const n = String(i.numeroOcorrencia || "").replace(/\D/g, "");
        return n ? "#OCOR-" + n.padStart(4, "0") : "#" + i.docId;
    };

    function contagem(tipo, f) {
        const d = estado[tipo] && estado[tipo].porFac[f];
        return d ? d : null;
    }

    // Data/hora em ms de um campo do Firestore (Timestamp, Date, número ou texto)
    function emMs(v) {
        if (!v) return 0;
        if (typeof v.toMillis === "function") return v.toMillis();
        if (typeof v.seconds === "number") return v.seconds * 1000;
        if (v instanceof Date) return v.getTime();
        if (typeof v === "number") return v;
        const t = Date.parse(v);
        if (!isNaN(t)) return t;
        const m = String(v).match(/(\d{2})\/(\d{2})\/(\d{4})(?:[^\d]+(\d{2}):(\d{2}))?/);
        return m ? new Date(+m[3], m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0)).getTime() : 0;
    }

    // Última vez que o caso mudou (status, despacho, ETA) ou, se nunca mudou, quando foi aberto
    function ultimaAtualizacao(i) {
        const hist = Array.isArray(i.etaHistorico) ? i.etaHistorico.map(h => emMs(h && h.em)) : [];
        return Math.max(0, emMs(i.etaAtualizadoEm), emMs(i.triagemEm), emMs(i.etaDespachadoEm), emMs(i.etaFimEm), ...hist)
            || emMs(i.criadoEm) || emMs(i.dataHora) || emMs(i.data_hora);
    }

    function quando(ms) {
        return ms ? new Date(ms).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
    }

    // Sim/Não: a FAC do caso aparece na base? (sem a base carregada, fica "Não")
    function simNao(base, d) {
        if (d) return '<span class="bx-sn sim">Sim</span>';
        const dica = estado[base] ? "A FAC do caso não aparece nesta base" : "Base ainda não carregada";
        return `<span class="bx-sn nao" title="${dica}">Não</span>`;
    }

    function celula(d, comAbertos) {
        if (!d) return "—";
        return comAbertos ? `${fmt(d.total)} <span class="bx-ab">(${fmt(d.abertos)} abertos)</span>` : fmt(d.total);
    }

    function detalhe(f) {
        const blocos = [["parcial", "Entrante"], ["backlog", "Backlog"]].map(([tipo, nome]) => {
            const d = contagem(tipo, f);
            if (!d || !d.itens || !d.itens.length) return `<div class="bx-det-bloco"><b>${nome}</b><p class="vazio">Nenhum cliente nesta FAC.</p></div>`;
            return `<div class="bx-det-bloco"><b>${nome} · ${fmt(d.itens.length)} cliente(s)</b>
                <table class="tabela"><thead><tr><th>Código</th><th>Status</th><th>Abertura</th></tr></thead>
                <tbody>${d.itens.map(x => `<tr><td>${esc(x.id)}</td><td>${esc(x.st || "—")}</td><td>${esc(x.dt || "—")}</td></tr>`).join("")}</tbody></table></div>`;
        });
        return `<div class="bx-det">${blocos.join("")}</div>`;
    }

    function tabela() {
        const alvo = $("bx-tabela");
        const SC = window.StatusCabista;
        const busca = semAcento($("bx-busca").value);
        // Casos cadastrados pelos técnicos que ainda não estão Fechados
        const casos = casosCabista
            .filter(i => SC.normalizar(i.status) !== "Fechado")
            .filter(i => passaFiltro(i.cluster, i.at))
            .map(i => {
                const f = SC.fac(i);
                return { item: i, id: idCaso(i), fac: f, ent: f ? contagem("parcial", f) : null, bkl: f ? contagem("backlog", f) : null };
            })
            .filter(c => !busca || semAcento([c.id, c.fac, c.item.cluster, c.item.at, c.item.nome, c.item.status].join(" ")).includes(busca))
            .sort((a, b) => ((b.bkl ? b.bkl.total : 0) + (b.ent ? b.ent.total : 0)) - ((a.bkl ? a.bkl.total : 0) + (a.ent ? a.ent.total : 0))
                || String(b.item.numeroOcorrencia || "").localeCompare(String(a.item.numeroOcorrencia || ""), "pt-BR", { numeric: true }));
        const comClientes = casos.filter(c => c.ent || c.bkl).length;
        const semBase = !estado.parcial && !estado.backlog;
        $("bx-info").textContent = `${fmt(casos.length)} caso(s) não fechado(s) · ${fmt(comClientes)} com clientes no Entrante ou no Backlog`;
        if (!casos.length) {
            alvo.innerHTML = '<div class="vazio">Nenhum caso do Projeto Cabista em aberto neste filtro.</div>';
            return;
        }
        const mostrar = mostrarTodos ? casos : casos.slice(0, TOP);
        alvo.innerHTML = `${semBase ? '<p class="bx-dica">Carregue o Entrante e o Backlog acima para ver quantos clientes de cada FAC estão nas bases.</p>' : ""}
            <div style="overflow:auto"><table class="tabela bx-casos">
            <thead><tr><th>Caso</th><th>Status</th><th>Técnico</th><th>Cluster · AT</th><th>FAC</th>
            <th class="n">Entrante</th><th class="n">Backlog</th><th>Última atualização</th>
            <th>Está no Backlog?</th><th>Está no Entrante?</th><th></th></tr></thead>
            <tbody>${mostrar.map(c => {
                const st = SC.normalizar(c.item.status);
                const cfg = SC.config(st);
                const aberto = abertos.has(c.id);
                const temCliente = c.ent || c.bkl;
                return `<tr>
                <td><b>${esc(c.id)}</b></td>
                <td><span class="selo ${SC.classe(st)}">${esc(cfg.icone + " " + SC.rotulo(st))}</span></td>
                <td>${esc(c.item.nome || "—")}</td>
                <td>${esc(c.item.cluster || "—")} · ${esc(String(c.item.at || "—").toUpperCase())}</td>
                <td><b>${esc(c.fac || "sem cabo/primária")}</b></td>
                <td class="n">${celula(c.ent, false)}</td>
                <td class="n">${celula(c.bkl, true)}</td>
                <td style="white-space:nowrap">${esc(quando(ultimaAtualizacao(c.item)))}</td>
                <td>${simNao("backlog", c.bkl)}</td>
                <td>${simNao("parcial", c.ent)}</td>
                <td>${temCliente ? `<button type="button" class="bx-ver" data-caso="${esc(c.id)}" aria-expanded="${aberto}">${aberto ? "Ocultar" : "Ver clientes"}</button>` : ""}</td>
                </tr>${aberto && c.fac ? `<tr class="bx-linha-det"><td colspan="11">${detalhe(c.fac)}</td></tr>` : ""}`;
            }).join("")}</tbody></table></div>
            ${casos.length > TOP ? `<button type="button" class="mais" id="bx-mais">${mostrarTodos ? "Mostrar só os primeiros " + TOP : "Ver todos (" + fmt(casos.length) + ")"}</button>` : ""}`;
        alvo.querySelectorAll(".bx-ver").forEach(b => b.addEventListener("click", () => {
            const id = b.dataset.caso;
            if (abertos.has(id)) abertos.delete(id); else abertos.add(id);
            tabela();
        }));
        const mais = $("bx-mais");
        if (mais) mais.addEventListener("click", () => { mostrarTodos = !mostrarTodos; tabela(); });
    }

    function render() {
        if (!$("bx-tabela")) return;
        if (window.StatusCabista && window.StatusCabista.aplicarCores) window.StatusCabista.aplicarCores();
        resumo("parcial");
        resumo("backlog");
        $("bx-exportar").disabled = !(brutos.parcial || brutos.backlog);
        tabela();
    }

    function exportar() {
        const linhas = [...(brutos.parcial || []), ...(brutos.backlog || [])];
        if (!linhas.length) return;
        const cab = ["ORIGEM", "ID", "FAC", "CLUSTER", "AT", "STATUS", "DATA_ABERTURA"];
        const csv = [cab.join(";")].concat(linhas.map(l =>
            [l.origem, l.id, l.fac, l.cluster, l.at, l.status, l.data].map(v => '"' + String(v ?? "").replace(/"/g, '""') + '"').join(";"))).join("\r\n");
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
        a.download = "entrante_backlog_com_FAC.csv";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }

    document.addEventListener("DOMContentLoaded", () => {
        if (!$("bx-tabela")) return;
        ["parcial", "backlog"].forEach(tipo => {
            $("bx-arquivo-" + tipo).addEventListener("change", ev => {
                const f = ev.target.files && ev.target.files[0];
                if (f) carregar(tipo, f);
                ev.target.value = "";
            });
            $("bx-limpar-" + tipo).addEventListener("click", () => {
                delete estado[tipo]; brutos[tipo] = null; salvar(); render();
            });
        });
        $("bx-busca").addEventListener("input", () => { mostrarTodos = false; tabela(); });
        $("bx-exportar").addEventListener("click", exportar);
        render();
    });

    // Chamado pelo dashboard.js sempre que os filtros ou os acionamentos mudam
    window.BasesExternas = {
        // todas = todas as ocorrências (o filtro de período não esconde casos ainda abertos)
        atualizar(base, todas) { casosCabista = todas || base || []; render(); },
        facParcial, facBacklog
    };
})();
