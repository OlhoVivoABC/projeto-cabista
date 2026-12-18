"use strict";

// ======================================================
// PROJETO CABISTA — STATUS ÚNICOS (Gestão, ETA e Mapa)
// Um só campo "status" na ocorrência. Qualquer tela que
// mude o status grava aqui do mesmo jeito, e as outras
// recebem a mudança em tempo real.
// ======================================================

(function () {
    // fim: a atividade para de contar tempo para o cabista
    // motivo: texto obrigatório ao escolher o status
    // cabista: exige um cabista atribuído
    const LISTA = [
        { nome: "Pendente",        grupo: "Triagem Vivo",    icone: "⏳", fundo: "#ede9fe", borda: "#7c3aed", texto: "#3b0764" },
        { nome: "Aprovado",        grupo: "Triagem Vivo",    icone: "👍", fundo: "#a78bfa", borda: "#6d28d9", texto: "#1e1b4b" },
        { nome: "Reprovado",       grupo: "Triagem Vivo",    icone: "❌", fundo: "#9f1239", borda: "#881337", texto: "#ffffff", fim: true,
          motivo: "Texto da triagem — será enviado ao técnico pelo WhatsApp (obrigatório):" },
        { nome: "Em aberto",       grupo: "Em aberto",       icone: "🕓", fundo: "#e2e8f0", borda: "#94a3b8", texto: "#334155" },
        { nome: "Na agenda",       grupo: "Com Cabista",     icone: "📅", fundo: "#facc15", borda: "#ca8a04", texto: "#3f2d00", cabista: true },
        { nome: "Em deslocamento", grupo: "Com Cabista",     icone: "🚗", fundo: "#bef264", borda: "#65a30d", texto: "#1a2e05", cabista: true },
        { nome: "No local",        grupo: "Com Cabista",     icone: "📍", fundo: "#22c55e", borda: "#15803d", texto: "#052e16", cabista: true },
        { nome: "Em testes",       grupo: "Com Cabista",     icone: "🔧", fundo: "#0f766e", borda: "#115e59", texto: "#ffffff", cabista: true },
        { nome: "Não produtiva",   grupo: "Não produtiva",   icone: "⛔", fundo: "#dc2626", borda: "#b91c1c", texto: "#ffffff", cabista: true, fim: true,
          motivo: "Motivo da não produtiva (obrigatório):" },
        { nome: "Aberto suspeita", grupo: "Aberto suspeita", icone: "⚠️", fundo: "#fb923c", borda: "#c2410c", texto: "#431407",
          motivo: "Descreva a suspeita (obrigatório):" },
        { nome: "Fechado",         grupo: "Fechado",         icone: "✔", fundo: "#2563eb", borda: "#1d4ed8", texto: "#ffffff", fim: true,
          motivo: "Serviço realizado / conclusão DOCA (obrigatório):" }
    ];
    const POR_NOME = Object.fromEntries(LISTA.map(s => [s.nome, s]));
    const GRUPOS = ["Triagem Vivo", "Em aberto", "Com Cabista", "Não produtiva", "Aberto suspeita", "Fechado"];
    // Grupos que têm subestados (filtros e indicadores mostram o total do grupo)
    const GRUPOS_COM_SUB = GRUPOS.filter(g => LISTA.filter(s => s.grupo === g).length > 1);
    // "Técnico" virtual: todo caso em Aberto suspeita vai para esta caixa,
    // liberando o cabista real para o próximo caso.
    const SUSPEITAS = { id: "gestao-suspeitas", nome: "Gestão de Suspeitas", area: "Rede Externa", email: "", fixo: true };
    // Status em que o caso não fica com nenhum cabista
    const SEM_CABISTA = ["Pendente", "Aprovado", "Reprovado", "Em aberto"];

    const semAcento = t => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
    const POR_CHAVE = Object.fromEntries(LISTA.map(s => [semAcento(s.nome), s.nome]));
    // Valores antigos -> novos
    const LEGADO = {
        "": "Em aberto",
        "em tratativa": "Na agenda",
        "em tratamento": "Na agenda",
        "despachado": "Na agenda",
        "suspeita": "Aberto suspeita",
        "concluido": "Fechado",
        "improcedente": "Fechado"
    };

    function normalizar(status) {
        const k = semAcento(status);
        return POR_CHAVE[k] || LEGADO[k] || "Em aberto";
    }

    function grupo(status) { return POR_NOME[normalizar(status)].grupo; }
    function ehTriagem(status) { return grupo(status) === "Triagem Vivo"; }
    function rotulo(status) {
        const s = normalizar(status);
        return (GRUPOS_COM_SUB.includes(POR_NOME[s].grupo) ? POR_NOME[s].grupo + " · " : "") + s;
    }
    // Filtro: aceita nome de grupo com subestados ou nome de status
    function passaFiltro(status, filtro) {
        if (!filtro || filtro === "todos") return true;
        if (GRUPOS_COM_SUB.includes(filtro)) return grupo(status) === filtro;
        return normalizar(status) === normalizar(filtro);
    }
    function config(status) { return POR_NOME[normalizar(status)]; }
    function classe(status) { return "st-" + semAcento(normalizar(status)).replace(/[^a-z0-9]+/g, "-"); }

    // Cores para barras (.ativ), selos (.selo / .status-badge), cartões e botões
    function aplicarCores() {
        if (document.getElementById("cores-status-cabista")) return;
        const css = LISTA.map(s => {
            const c = classe(s.nome);
            return `.ativ.${c}{background:${s.fundo};border-color:${s.borda};color:${s.texto}}
.selo.${c},.status-badge.${c}{background:${s.fundo};color:${s.texto};border:1px solid ${s.borda}}
.card-cab.${c}{border-left-color:${s.fundo}}
.botoes-status button.${c}{background:${s.fundo}22;border-color:${s.borda};color:#0f172a}`;
        }).join("\n");
        const el = document.createElement("style");
        el.id = "cores-status-cabista";
        el.textContent = css;
        document.head.append(el);
    }

    // Monta a gravação no Firestore para mudar o status.
    // opcoes: { cabista, motivo, uid, por, FV }
    function montarAlteracao(item, novo, opcoes) {
        const cfg = POR_NOME[novo];
        if (!cfg) throw new Error("Status inválido: " + novo);
        const { cabista = null, motivo = "", uid = "", por = "", FV } = opcoes;
        const agora = new Date().toISOString();
        const anterior = normalizar(item.status);
        const texto = String(motivo || "").trim();

        if (cfg.motivo && !texto) throw new Error("Preencha: " + cfg.motivo.replace(/:$/, ""));
        const temCabistaReal = !!item.etaCabistaId && item.etaCabistaId !== SUSPEITAS.id;
        if (cfg.cabista && !cabista && !temCabistaReal) throw new Error("Escolha o cabista para este status.");

        const alt = {
            status: novo,
            statusGrupo: cfg.grupo,
            etaStatus: novo,
            etaGrupo: cfg.grupo,
            etaAtualizadoEm: agora,
            etaAtualizadoPor: por,
            etaHistorico: FV.arrayUnion({
                status: novo, em: agora, por,
                ...(cabista ? { cabista: cabista.nome } : {}),
                ...(texto ? { obs: texto } : {})
            })
        };

        if (SEM_CABISTA.includes(novo)) {
            // Triagem Vivo e Em aberto: o caso sai da caixa de qualquer cabista
            Object.assign(alt, {
                etaStatus: FV.delete(), etaGrupo: FV.delete(),
                etaCabistaId: FV.delete(), etaCabistaNome: FV.delete(), etaCabistaEmail: FV.delete(),
                etaCabistaOrigemId: FV.delete(), etaCabistaOrigemNome: FV.delete(),
                etaDespachadoEm: FV.delete(), etaMotivo: FV.delete(), etaFimEm: FV.delete(),
                responsavelTratativa: FV.delete()
            });
            if (cfg.grupo === "Triagem Vivo") {
                alt.triagemStatus = novo;
                alt.triagemEm = agora;
                alt.triagemPor = por;
                alt.triagemTexto = novo === "Reprovado" ? texto : FV.delete();
            }
        } else if (novo === "Aberto suspeita") {
            // Vai para a caixa "Gestão de Suspeitas"; guarda quem era o cabista
            if (item.etaCabistaId !== SUSPEITAS.id) {
                Object.assign(alt, {
                    etaCabistaOrigemId: item.etaCabistaId || "",
                    etaCabistaOrigemNome: item.etaCabistaNome || "",
                    etaCabistaId: SUSPEITAS.id,
                    etaCabistaNome: SUSPEITAS.nome,
                    etaCabistaEmail: "",
                    etaDespachadoEm: agora,
                    responsavelTratativa: SUSPEITAS.nome
                });
                if (!item.areaAtuacao) { alt.areaAtuacao = SUSPEITAS.area; alt.direcionadoEm = FV.serverTimestamp(); }
            }
            alt.etaMotivo = texto;
            alt.etaFimEm = FV.delete();
        } else {
            if (cabista && cabista.id !== item.etaCabistaId) {
                const area = cabista.area || item.areaAtuacao || "Rede Externa";
                Object.assign(alt, {
                    etaCabistaId: cabista.id,
                    etaCabistaNome: cabista.nome,
                    etaCabistaEmail: cabista.email || "",
                    etaCabistaOrigemId: FV.delete(),
                    etaCabistaOrigemNome: FV.delete(),
                    etaDespachadoEm: agora,
                    responsavelTratativa: cabista.nome,
                    areaAtuacao: area
                });
                if (item.areaAtuacao !== area || !item.direcionadoEm) alt.direcionadoEm = FV.serverTimestamp();
            }
            alt.etaMotivo = texto && novo !== "Fechado" ? texto : FV.delete();
            alt.etaFimEm = cfg.fim ? agora : FV.delete();
        }

        if (novo === "Fechado") {
            if (opcoes.comFoto) alt.fotoFechamentoEm = agora;
            alt.justificativaEncerramento = texto;
            alt.encerradoEm = FV.serverTimestamp();
            alt.encerradoPor = uid;
        }
        if (["Fechado", "Reprovado"].includes(anterior) && novo !== anterior) alt.reabertoEm = FV.serverTimestamp();
        return alt;
    }

    // ------------------------------------------------------
    // FOTO DE FECHAMENTO — "Anexar foto da caixa com sinal"
    // Guardada em fotos_fechamento/{id da ocorrência}, reduzida no
    // próprio aparelho para caber no Firestore.
    // ------------------------------------------------------
    const TITULO_FOTO = "Anexar foto da caixa com sinal";
    const LIMITE_FOTO = 850000; // caracteres do data URL

    function estilosFoto() {
        if (document.getElementById("estilos-foto-cabista")) return;
        const el = document.createElement("style");
        el.id = "estilos-foto-cabista";
        el.textContent = `
.ff-fundo{position:fixed;inset:0;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;z-index:9999;padding:16px;font-family:'Segoe UI',Tahoma,sans-serif}
.ff-caixa{background:#fff;border-radius:14px;max-width:420px;width:100%;padding:20px;box-shadow:0 20px 40px rgba(0,0,0,.3)}
.ff-caixa h2{font-size:1.1rem;color:#4a0072;margin:0 0 4px}
.ff-caixa p{font-size:.85rem;color:#64748b;margin:0 0 14px}
.ff-escolher{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;border:2px dashed #a78bfa;border-radius:12px;padding:22px;cursor:pointer;color:#5b21b6;font-weight:700;text-align:center;background:#faf5ff}
.ff-escolher input{display:none}
.ff-previa{width:100%;max-height:300px;object-fit:contain;border-radius:10px;margin-top:12px;background:#f1f5f9}
.ff-erro{color:#b91c1c;font-size:.82rem;margin-top:8px;min-height:1em}
.ff-botoes{display:flex;gap:8px;justify-content:flex-end;margin-top:14px}
.ff-botoes button{border:none;border-radius:8px;padding:10px 16px;font-weight:700;cursor:pointer;font-size:.9rem}
.ff-ok{background:#1d4ed8;color:#fff}.ff-ok:disabled{opacity:.45;cursor:not-allowed}
.ff-cancelar{background:#e2e8f0;color:#334155}
.ff-ver img{max-width:100%;max-height:75vh;display:block;margin:0 auto;border-radius:10px}`;
        document.head.append(el);
    }

    function lerImagem(arquivo) {
        return new Promise((ok, erro) => {
            const url = URL.createObjectURL(arquivo);
            const img = new Image();
            img.onload = () => { URL.revokeObjectURL(url); ok(img); };
            img.onerror = () => { URL.revokeObjectURL(url); erro(new Error("Arquivo não é uma imagem válida.")); };
            img.src = url;
        });
    }

    // Reduz a foto (lado maior até 1280 px, JPEG) até caber no limite
    async function comprimirFoto(arquivo) {
        const img = await lerImagem(arquivo);
        for (const [lado, qualidade] of [[1280, .72], [1024, .65], [800, .6], [640, .55]]) {
            const escala = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight));
            const c = document.createElement("canvas");
            c.width = Math.round(img.naturalWidth * escala);
            c.height = Math.round(img.naturalHeight * escala);
            c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
            const dados = c.toDataURL("image/jpeg", qualidade);
            if (dados.length <= LIMITE_FOTO) return dados;
        }
        throw new Error("A foto ficou grande demais. Tente outra foto.");
    }

    // Abre a janela e devolve a foto (data URL) ou null se cancelar
    function pedirFotoFechamento(idOcorrencia) {
        estilosFoto();
        return new Promise(resolver => {
            const fundo = document.createElement("div");
            fundo.className = "ff-fundo";
            fundo.innerHTML = `<div class="ff-caixa" role="dialog" aria-modal="true" aria-label="${TITULO_FOTO}">
                <h2>📷 ${TITULO_FOTO}</h2>
                <p>Obrigatória para fechar${idOcorrencia ? " " + idOcorrencia : " a atividade"}.</p>
                <label class="ff-escolher">
                    <span style="font-size:2rem">📸</span>
                    <span class="ff-rotulo">Tirar foto ou escolher da galeria</span>
                    <input type="file" accept="image/*" capture="environment">
                </label>
                <img class="ff-previa" alt="Prévia da foto" hidden>
                <div class="ff-erro" role="alert"></div>
                <div class="ff-botoes">
                    <button type="button" class="ff-cancelar">Cancelar</button>
                    <button type="button" class="ff-ok" disabled>Anexar e fechar</button>
                </div></div>`;
            document.body.append(fundo);
            let foto = null;
            const input = fundo.querySelector("input");
            const previa = fundo.querySelector(".ff-previa");
            const erro = fundo.querySelector(".ff-erro");
            const ok = fundo.querySelector(".ff-ok");
            const sair = valor => { fundo.remove(); resolver(valor); };
            input.addEventListener("change", async () => {
                const arquivo = input.files && input.files[0];
                if (!arquivo) return;
                erro.textContent = "Preparando a foto…";
                ok.disabled = true;
                try {
                    foto = await comprimirFoto(arquivo);
                    previa.src = foto;
                    previa.hidden = false;
                    fundo.querySelector(".ff-rotulo").textContent = "Trocar foto";
                    erro.textContent = "";
                    ok.disabled = false;
                } catch (e) {
                    foto = null;
                    erro.textContent = e.message;
                }
            });
            fundo.querySelector(".ff-cancelar").addEventListener("click", () => sair(null));
            ok.addEventListener("click", () => foto && sair(foto));
        });
    }

    async function salvarFotoFechamento(db, docId, foto, por, FV) {
        await db.collection("fotos_fechamento").doc(docId).set({
            ocorrenciaId: docId,
            foto,
            por: por || "",
            enviadoEm: FV.serverTimestamp()
        });
    }

    async function verFotoFechamento(db, docId, idOcorrencia) {
        estilosFoto();
        const fundo = document.createElement("div");
        fundo.className = "ff-fundo";
        fundo.innerHTML = `<div class="ff-caixa ff-ver" style="max-width:720px"><h2>📷 Foto da caixa com sinal ${idOcorrencia || ""}</h2>
            <p class="ff-msg">Carregando…</p><div class="ff-botoes"><button type="button" class="ff-cancelar">Fechar</button></div></div>`;
        document.body.append(fundo);
        fundo.querySelector(".ff-cancelar").addEventListener("click", () => fundo.remove());
        fundo.addEventListener("click", ev => { if (ev.target === fundo) fundo.remove(); });
        try {
            const doc = await db.collection("fotos_fechamento").doc(docId).get();
            const msg = fundo.querySelector(".ff-msg");
            if (!doc.exists || !doc.data().foto) { msg.textContent = "Foto não encontrada."; return; }
            const img = document.createElement("img");
            img.src = doc.data().foto;
            img.alt = "Foto da caixa com sinal";
            msg.replaceWith(img);
        } catch (e) {
            fundo.querySelector(".ff-msg").textContent = "Não foi possível abrir a foto (" + (e.code || e.message) + ").";
        }
    }

    // ------------------------------------------------------
    // CNL POR AT e FAC completa
    // FAC = CNL + sigla da AT + "_" + cabo + "-F#" + primária
    // Ex.: 11185 + DD + _08 + -F#59  ->  11185DD_08-F#59
    // A tabela oficial fica no Firestore (coleção cnl_ats, um documento
    // por sigla). Esta cópia serve para criar a coleção na primeira vez
    // e para a FAC funcionar mesmo se a leitura falhar.
    // ------------------------------------------------------
    const CNL_PADRAO = {"AS": {"at": "Bairro Assunção", "cnl": "11548", "cluster": "ABC"},
        "BA": {"at": "Bairro Alvarenga", "cnl": "11548", "cluster": "ABC"},
        "BE": {"at": "Bairro Eldorado", "cnl": "11185", "cluster": "ABC"},
        "BG": {"at": "Bairro Casa Grande", "cnl": "11185", "cluster": "ABC"},
        "CB": {"at": "Castelo Branco", "cnl": "11548", "cluster": "ABC"},
        "CM": {"at": "Camilopolis", "cnl": "11633", "cluster": "ABC"},
        "CP": {"at": "Campestre", "cnl": "11633", "cluster": "ABC"},
        "DD": {"at": "Diadema", "cnl": "11185", "cluster": "ABC"},
        "DM": {"at": "Demarchi", "cnl": "11548", "cluster": "ABC"},
        "FZ": {"at": "Ferrazópolis", "cnl": "11548", "cluster": "ABC"},
        "HT": {"at": "Homero Thon", "cnl": "11633", "cluster": "ABC"},
        "PI": {"at": "Pinheirinho", "cnl": "11633", "cluster": "ABC"},
        "PL": {"at": "Planalto", "cnl": "11548", "cluster": "ABC"},
        "PM": {"at": "Prestes Maia", "cnl": "11185", "cluster": "ABC"},
        "PO": {"at": "Parque Oratório", "cnl": "11633", "cluster": "ABC"},
        "PS": {"at": "Vila Pires", "cnl": "11633", "cluster": "ABC"},
        "RG": {"at": "Riacho Grande", "cnl": "11873", "cluster": "ABC"},
        "RR": {"at": "Rudge Ramos", "cnl": "11548", "cluster": "ABC"},
        "SA": {"at": "Santo André", "cnl": "11633", "cluster": "ABC"},
        "SB": {"at": "São Bernardo do Campo", "cnl": "11548", "cluster": "ABC"},
        "SC": {"at": "São Caetano do Sul", "cnl": "11550", "cluster": "ABC"},
        "ST": {"at": "Santa Teresinha", "cnl": "11633", "cluster": "ABC"},
        "TM": {"at": "Santa Maria", "cnl": "11550", "cluster": "ABC"},
        "UT": {"at": "Utinga", "cnl": "11633", "cluster": "ABC"},
        "VD": {"at": "Vila Paulicéia Diadema", "cnl": "11185", "cluster": "ABC"},
        "VG": {"at": "Vila Gerti", "cnl": "11550", "cluster": "ABC"},
        "VM": {"at": "Vila Metalurgica", "cnl": "11633", "cluster": "ABC"},
        "VP": {"at": "Vila Pauliceia", "cnl": "11548", "cluster": "ABC"},
        "AB": {"at": "Assis Brasil", "cnl": "11370", "cluster": "Mogi das Cruzes"},
        "AJ": {"at": "Aruja", "cnl": "11048", "cluster": "Mogi das Cruzes"},
        "AO": {"at": "Arujazinho", "cnl": "11048", "cluster": "Mogi das Cruzes"},
        "BC": {"at": "Bras Cubas", "cnl": "11381", "cluster": "Mogi das Cruzes"},
        "BM": {"at": "Biritiba Mirim", "cnl": "11082", "cluster": "Mogi das Cruzes"},
        "BP": {"at": "Bairro Palmeira", "cnl": "11641", "cluster": "Mogi das Cruzes"},
        "BS": {"at": "Bom Sucesso", "cnl": "11300", "cluster": "Mogi das Cruzes"},
        "FV": {"at": "Ferraz de Vasconcelos", "cnl": "11220", "cluster": "Mogi das Cruzes"},
        "GM": {"at": "Guararema", "cnl": "11251", "cluster": "Mogi das Cruzes"},
        "ID": {"at": "Jardim Industrial", "cnl": "11300", "cluster": "Mogi das Cruzes"},
        "IT": {"at": "Itaquaquecetuba", "cnl": "11300", "cluster": "Mogi das Cruzes"},
        "JI": {"at": "Jardim Itapeva", "cnl": "11370", "cluster": "Mogi das Cruzes"},
        "JP": {"at": "Jardim São Pedro", "cnl": "11381", "cluster": "Mogi das Cruzes"},
        "MA": {"at": "Maua", "cnl": "11370", "cluster": "Mogi das Cruzes"},
        "MO": {"at": "Mogi das Cruzes", "cnl": "11381", "cluster": "Mogi das Cruzes"},
        "PA": {"at": "Poa", "cnl": "11488", "cluster": "Mogi das Cruzes"},
        "PG": {"at": "Ponte Grande", "cnl": "11381", "cluster": "Mogi das Cruzes"},
        "PJ": {"at": "Papa João", "cnl": "11370", "cluster": "Mogi das Cruzes"},
        "RP": {"at": "Ribeirão Pires", "cnl": "11528", "cluster": "Mogi das Cruzes"},
        "SM": {"at": "Sonia Maria", "cnl": "11370", "cluster": "Mogi das Cruzes"},
        "SZ": {"at": "Suzano", "cnl": "11641", "cluster": "Mogi das Cruzes"},
        "VE": {"at": "Vila Emilia", "cnl": "11641", "cluster": "Mogi das Cruzes"},
        "VJ": {"at": "Vila Japão", "cnl": "11300", "cluster": "Mogi das Cruzes"}};
    const mapaCNL = {};
    Object.entries(CNL_PADRAO).forEach(([sigla, d]) => { mapaCNL[sigla] = d.cnl; });

    function cnlDaAT(at) {
        return mapaCNL[String(at || "").trim().toUpperCase()] || "";
    }

    function fac(item) {
        const at = String(item.at || "").trim().toUpperCase();
        let cabo = String(item.cabo ?? "").trim();
        const primaria = String(item.primaria ?? "").trim();
        if (!cabo && !primaria) return "";
        let base;
        if (/^\d{4,6}[A-Z]{2}_/i.test(cabo)) {
            base = cabo.toUpperCase();                 // já veio completo (ex.: 11185DD_08)
        } else {
            if (/^\d$/.test(cabo)) cabo = "0" + cabo;  // 8 -> 08
            base = cnlDaAT(at) + at + "_" + cabo;
        }
        return base + "-F#" + primaria;
    }

    // Lê a tabela do Firestore; se a coleção ainda estiver vazia e quem
    // está logado for da Gestão, grava a tabela padrão (uma vez só).
    async function carregarCNL(db, podeGravar) {
        try {
            const snap = await db.collection("cnl_ats").get();
            if (snap.empty) {
                if (!podeGravar) return false;
                const lote = db.batch();
                Object.entries(CNL_PADRAO).forEach(([sigla, d]) => {
                    lote.set(db.collection("cnl_ats").doc(sigla), { sigla, at: d.at, cluster: d.cluster, cnl: d.cnl });
                });
                await lote.commit();
                return true;
            }
            snap.docs.forEach(doc => {
                const d = doc.data();
                if (d && d.cnl) mapaCNL[String(d.sigla || doc.id).toUpperCase()] = String(d.cnl);
            });
            return true;
        } catch (e) {
            console.warn("Tabela CNL do Firestore indisponível; usando a tabela padrão.", e.code || e.message);
            return false;
        }
    }

    window.StatusCabista = {
        CNL_PADRAO, cnlDaAT, fac, carregarCNL,
        TITULO_FOTO, pedirFotoFechamento, salvarFotoFechamento, verFotoFechamento,
        LISTA, POR_NOME, GRUPOS, GRUPOS_COM_SUB, SUSPEITAS, SEM_CABISTA,
        ehTriagem, rotulo, passaFiltro,
        NOMES: LISTA.map(s => s.nome),
        normalizar, grupo, config, classe, aplicarCores, montarAlteracao
    };
})();


// ======================================================
// ATs DE ATUAÇÃO DO CABISTA (usado pelo ETA e pela Gestão)
// Cada cabista tem a lista de siglas das ATs que atende
// (campo "ats" no cadastro). Só pode receber casos dessas ATs.
// Cabista sem nenhuma AT cadastrada não recebe casos.
// ======================================================
(function () {
    const SC = window.StatusCabista;

    function siglaAT(v) { return String(v || "").trim().toUpperCase(); }

    function atsDoCabista(cabista) {
        return Array.isArray(cabista && cabista.ats) ? cabista.ats.map(siglaAT).filter(Boolean) : [];
    }

    function podeAtender(cabista, item) {
        if (!cabista) return { ok: false, motivo: "Selecione um cabista." };
        if (cabista.fixo) return { ok: true, motivo: "" };
        const ats = atsDoCabista(cabista);
        if (!ats.length) return { ok: false, motivo: cabista.nome + " não tem nenhuma AT de atuação cadastrada. Edite o cabista na tela ETA e marque as ATs." };
        const at = siglaAT(item && item.at);
        if (!at) return { ok: false, motivo: "O caso não tem AT informada." };
        if (!ats.includes(at)) return { ok: false, motivo: cabista.nome + " não atende a AT " + at + ". ATs dele: " + ats.join(", ") + "." };
        return { ok: true, motivo: "" };
    }

    Object.assign(SC, { siglaAT, atsDoCabista, podeAtender });
})();
