
"use strict";

// ======================================================
// PROJETO CABISTA — GESTÃO / TESTE TELEGRAM
// Firebase Authentication + Firestore + Cloudflare
// ======================================================

const firebaseConfig = {
    apiKey: "AIzaSyBBxp4rFHT67f68dh8VKEzaTVHIwAsEHUY",
    authDomain: "projeto-cabista-abc-mogi.firebaseapp.com",
    projectId: "projeto-cabista-abc-mogi",
    storageBucket: "projeto-cabista-abc-mogi.firebasestorage.app",
    messagingSenderId: "1088680332633",
    appId: "1:1088680332633:web:2163f9d686ead7c7c05048",
};

const USUARIOS_WORKER = "https://cabista-usuarios.olhovivoabcmogi.workers.dev";
let podeExcluirOcorrencias = false;

async function verificarPermissaoExclusao(usuario) {
    podeExcluirOcorrencias = false;
    if (!usuario || usuario.isAnonymous) return;
    try {
        const token = await usuario.getIdToken();
        const resposta = await fetch(USUARIOS_WORKER + "/api/gestor", {
            headers: { Authorization: "Bearer " + token }
        });
        const dados = await resposta.json();
        podeExcluirOcorrencias = resposta.ok && dados.autorizado === true;
    } catch (erro) {
        console.error("Falha ao verificar permissão de exclusão:", erro);
    }
    renderizarLista();
}

async function excluirOcorrenciaPeloWorker(item, botao) {
    if (!podeExcluirOcorrencias || !usuarioGestor || !auth.currentUser ||
        auth.currentUser.uid !== usuarioGestor.uid) {
        alert("Você não tem permissão para excluir ocorrências.");
        return;
    }
    const identificacao = obterIdOcorrencia(item);
    if (!confirm("ATENÇÃO: excluir definitivamente " + identificacao +
        "? A ocorrência e a foto serão removidas do Firestore. Esta ação não pode ser desfeita.")) return;
    const motivoInformado = prompt("Justificativa obrigatória para excluir " +
        identificacao + " (10 a 500 caracteres):");
    if (motivoInformado === null) return;
    const motivo = motivoInformado.trim();
    if (motivo.length < 10 || motivo.length > 500) {
        alert("Informe uma justificativa entre 10 e 500 caracteres.");
        return;
    }
    if (!confirm("Confirma a exclusão PERMANENTE de " + identificacao + "?")) return;
    botao.disabled = true;
    botao.textContent = "Excluindo...";
    try {
        const token = await auth.currentUser.getIdToken();
        const resposta = await fetch(USUARIOS_WORKER + "/api/ocorrencias/excluir", {
            method: "POST",
            headers: {
                Authorization: "Bearer " + token,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ idOcorrencia: item.docId, motivo })
        });
        const dados = await resposta.json();
        if (!resposta.ok || dados.ok !== true || dados.auditoriaRegistrada !== true) {
            throw new Error(dados.erro || "Não foi possível confirmar a exclusão.");
        }
        alert(identificacao + " excluída. Auditoria registrada.");
        // O listener em tempo real remove automaticamente a ocorrência da tela.
    } catch (erro) {
        console.error("Exclusão auditada:", erro);
        alert("Exclusão não confirmada: " + erro.message);
    } finally {
        botao.disabled = false;
        botao.textContent = "Excluir ocorrência";
    }
}

const TELEGRAM_WORKER =
    "https://cabista-telegram.olhovivoabcmogi.workers.dev/";

if (!firebase.apps.length) {
    firebase.initializeApp(firebaseConfig);
}

const db = firebase.firestore();
const auth = firebase.auth();

// Controle provisório de gestores: espelha os UIDs já autorizados nas regras do Firestore.
// AST e Rede Externa só serão habilitados com perfis e regras próprios.
const GESTORES_AUTORIZADOS = new Set([
    "UqOz2IJB9FQHZNf2C8DRIWrd1Ms2"
]);


let filtroAtual = "todos";
let visaoAtual = "geral";
let perfilPortal = null;
const AREA_POR_PERFIL = { AST: "AST", REDE_EXTERNA: "Rede Externa", QUALIDADE: "Qualidade" };
const filtrosDetalhados = {cluster:"", at:"", responsavel:""};
let listaGlobalOcorrencias = [];
let cancelarEscuta = null;
let usuarioGestor = null;
let operacoesEmAndamento = new Set();

const EMOJI = {
    alerta: "\u{1F6A8}",
    tecnico: "\u{1F464}",
    ocorrencia: "\u{1F4CC}",
    observacoes: "\u{1F4DD}",
    relogio: "\u{1F552}",
    gps: "\u{1F4CD}",
    concluido: "\u2705",
    positivo: "\u{1F44D}",
    whatsapp: "\u{1F4AC}"
};

// ======================================================
// ÁREAS TÉCNICAS — SIGLA E DESCRIÇÃO
// ======================================================

const NOMES_AT = {
    AD: "Aricanduva",
    AN: "Anhangabaú",
    AS: "Casa Grande",
    BC: "Benjamim Constante",
    BR: "Brás",
    CO: "Consolação",
    GU: "Guarani",
    IG: "Iguatemi",
    IP: "Ipiranga",
    LI: "Liberdade",
    MO: "Mooca",
    RR: "Carrão",
    SF: "São Francisco",
    SI: "Santa Ifigênia",
    SS: "São Matheus",
    VA: "Vila Alpina",
    VP: "Vila Prudente",
    ZE: "Zelina"
};

function obterDescricaoAT(item) {
    const valor = String(item.at || "")
        .trim();

    if (!valor) {
        return "Não informada";
    }

    const sigla = valor.toUpperCase();

    if (NOMES_AT[sigla]) {
        return sigla + " - " + NOMES_AT[sigla];
    }

    return valor;
}

// ======================================================
// LOGIN FIREBASE
// ======================================================

document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll(".aba-area").forEach(botao => {
        botao.addEventListener("click", () => {
            if (perfilPortal !== "GESTAO" && botao.dataset.visao !== AREA_POR_PERFIL[perfilPortal]) return;
            visaoAtual = botao.dataset.visao;
            filtroAtual = "todos";
            document.querySelectorAll(".filter-btn").forEach(b => b.classList.toggle("active", b.textContent.trim() === "Todos"));
            document.querySelectorAll(".aba-area").forEach(b => b.classList.toggle("ativa", b === botao));
            atualizarFiltrosDetalhados();
            renderizarLista();
        });
    });
    for (const [nome, id] of [["cluster","filtro-cluster"],["at","filtro-at"],["responsavel","filtro-responsavel"]]) {
        document.getElementById(id)?.addEventListener("change", evento => {
            filtrosDetalhados[nome] = evento.target.value;
            renderizarLista();
        });
    }
    document.getElementById("btn-exportar-csv")?.addEventListener("click", exportarCSVVisao);

    const telaLogin = document.getElementById("tela-login");
    const portal = document.getElementById("portal-gestao");
    const formulario = document.getElementById("form-login");
    const erroLogin = document.getElementById("login-erro");
    const botaoLogin = document.getElementById("btn-login");
    const botaoSair = document.getElementById("btn-sair");

    telaLogin.hidden = true;
    portal.hidden = true;

    formulario.addEventListener("submit", async (evento) => {
        evento.preventDefault();

        const email = document.getElementById("login-email")
            .value.trim();

        const senha = document.getElementById("login-senha").value;

        erroLogin.textContent = "";
        botaoLogin.disabled = true;
        botaoLogin.textContent = "Entrando...";

        try {
            await auth.signInWithEmailAndPassword(email, senha);
            document.getElementById("login-senha").value = "";
        } catch (erro) {
            console.error("Erro no login:", erro.code);
            erroLogin.textContent =
                "Não foi possível entrar. Confira o e-mail e a senha.";
        } finally {
            botaoLogin.disabled = false;
            botaoLogin.textContent = "Entrar na Gestão";
        }
    });

    botaoSair.addEventListener("click", async () => {
        await auth.signOut();
    });

    auth.onAuthStateChanged(async (usuario) => {
        usuarioGestor = null;
        perfilPortal = null;
        podeExcluirOcorrencias = false;
        if (cancelarEscuta) {
            cancelarEscuta();
            cancelarEscuta = null;
        }
        listaGlobalOcorrencias = [];
        portal.hidden = true;
        telaLogin.hidden = true;

        if (!usuario || usuario.isAnonymous) {
            telaLogin.hidden = false;
            return;
        }

        // Consulta somente o próprio perfil. Firestore impede leitura de outros usuários.
        try {
            if (GESTORES_AUTORIZADOS.has(usuario.uid)) {
                perfilPortal = "GESTAO";
            } else {
                const registro = await db.collection("usuarios").doc(usuario.uid).get();
                const dados = registro.exists ? registro.data() : null;
                if (!dados || dados.ativo !== true || !Object.hasOwn(AREA_POR_PERFIL, dados.perfil)) {
                    throw new Error("PERFIL_NAO_AUTORIZADO");
                }
                perfilPortal = dados.perfil;
            }
        } catch (erro) {
            console.error("Permissão do portal:", erro.code || erro.message);
            await auth.signOut();
            telaLogin.hidden = false;
            erroLogin.textContent = "Acesso não autorizado para este perfil. Contate a Gestão.";
            return;
        }

        usuarioGestor = usuario;
        erroLogin.textContent = "";
        telaLogin.hidden = true;
        portal.hidden = false;
        const restrito = perfilPortal !== "GESTAO";
        visaoAtual = restrito ? AREA_POR_PERFIL[perfilPortal] : "geral";
        document.querySelectorAll(".aba-area").forEach(botao => {
            botao.hidden = restrito && botao.dataset.visao !== visaoAtual;
            botao.classList.toggle("ativa", botao.dataset.visao === visaoAtual);
        });
        document.getElementById("usuario-logado").textContent =
            (restrito ? "Área: " + visaoAtual : "Gestor") + " — " + (usuario.email || "");
        escutarOcorrenciasTempoReal();
        if (!restrito) {
            escutarCabistas();
            SC.carregarCNL(db, true);
            await verificarPermissaoExclusao(usuario);
        }
    });
});

// ======================================================
// STATUS E CABISTAS (compartilhados com o ETA)
// ======================================================

function opcoesStatusHTML() {
    return SC.GRUPOS.map(grupo => {
        const itens = SC.LISTA.filter(s => s.grupo === grupo)
            .map(s => `<option value="${escaparHTML(s.nome)}">${escaparHTML(s.icone + " " + s.nome)}</option>`).join("");
        return SC.GRUPOS_COM_SUB.includes(grupo) ? `<optgroup label="${escaparHTML(grupo)}">${itens}</optgroup>` : itens;
    }).join("");
}

function preencherSeletorCabistas(seletor, atual) {
    const ativos = listaCabistas.filter(c => c.ativo !== false)
        .sort((a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR"));
    seletor.innerHTML = '<option value="">Selecione o cabista…</option>' +
        ativos.map(c => `<option value="${escaparHTML(c.id)}">${escaparHTML(c.nome)}</option>`).join("");
    seletor.value = atual || "";
}

function escutarCabistas() {
    if (cancelarEscutaCabistas) cancelarEscutaCabistas();
    cancelarEscutaCabistas = db.collection("cabistas").onSnapshot(
        snap => { listaCabistas = snap.docs.map(d => ({ id: d.id, ...d.data() })); },
        erro => console.error("Cabistas:", erro)
    );
}

// ======================================================
// FIRESTORE — OCORRÊNCIAS EM TEMPO REAL
// ======================================================

function escutarOcorrenciasTempoReal() {
    const consulta = perfilPortal === "GESTAO"
        ? db.collection("ocorrencias").orderBy("numeroOcorrencia", "desc")
        : db.collection("ocorrencias").where("areaAtuacao", "==", AREA_POR_PERFIL[perfilPortal]);
    cancelarEscuta = consulta.onSnapshot(
            (snapshot) => {
                listaGlobalOcorrencias = snapshot.docs.map((doc) => ({
                    docId: doc.id,
                    ...doc.data()
                }));
                if (perfilPortal !== "GESTAO") {
                    listaGlobalOcorrencias.sort((a, b) => Number(b.numeroOcorrencia || 0) - Number(a.numeroOcorrencia || 0));
                }

                atualizarFiltrosDetalhados();
                renderizarLista();
            },
            (erro) => {
                console.error("Erro ao carregar ocorrências:", erro);
                const container =
                    document.getElementById("lista-ocorrencias");

                container.textContent =
                    "Não foi possível carregar as ocorrências. " +
                    "Verifique as permissões do Firebase.";
            }
        );
}

// ======================================================
// FILTROS
// ======================================================

// Status únicos (status-comum.js) — os mesmos do ETA do Cabista.
const SC = window.StatusCabista;
SC.aplicarCores();
let listaCabistas = [];
let cancelarEscutaCabistas = null;

function normalizarStatus(status) {
    return SC.normalizar(status);
}

function rotuloStatus(status) {
    return SC.rotulo(status);
}

function filtrarOcorrencias(status, botao) {
    filtroAtual = status;

    document.querySelectorAll(".filter-btn")
        .forEach((elemento) => {
            elemento.classList.remove("active");
        });

    if (botao) {
        botao.classList.add("active");
    }

    renderizarLista();
}

// ======================================================
// FUNÇÕES AUXILIARES
// ======================================================

function obterIdOcorrencia(item) {
    const numero = String(item.numeroOcorrencia || "")
        .replace(/\D/g, "");

    if (numero) {
        return "#OCOR-" + numero.padStart(4, "0");
    }

    return "#" + item.docId;
}

function escaparHTML(valor) {
    return String(valor == null ? "" : valor)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

// ======================================================
// CONTATO E SLA — ETAPA 1
// ======================================================
function gpsDaOcorrencia(item) {
    const lat = Number(item.lat), lng = Number(item.lng);
    return item.lat != null && item.lng != null && item.lat !== "" && item.lng !== "" &&
        Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
        ? `https://www.google.com/maps?q=${lat},${lng}` : "Não informado";
}
function montarMensagemEmail(item) {
    return [
        "Projeto Cabista — " + obterIdOcorrencia(item),
        "Ocorrência: " + obterIdOcorrencia(item),
        "Atividade: " + (item.tipoAtividade || "Não informada"),
        "Matrícula: " + (item.matricula || "Não informada"),
        "PON: " + (item.ponAtividade || "Não informado"),
        "Cabo: " + (item.cabo || "Não informado") + " | Primária: " + (item.primaria || "Não informada"),
        "Fotos no Zeus: " + (item.fotosZeus || "Não informado"),
        "Manobra p/ contagem: " + (item.manobraContagem || "Não informado"),
        "Falha: " + (item.tipoFalha || "Não informada"),
        "Técnico: " + (item.nome || "Não informado"),
        "Contato: " + (item.contato || "Não informado"),
        "Cluster: " + (item.cluster || "Não informado"),
        "AT: " + obterDescricaoAT(item),
        "Endereço: " + enderecoCompleto(item),
        "Área de atuação: " + (item.areaAtuacao || "Não atribuída"),
        "Responsável: " + (item.responsavelTratativa || "Não informado"),
        "Status: " + normalizarStatus(item.status),
        "Justificativa: " + (item.justificativaEncerramento || "Não registrada"),
        "Observações: " + (item.observacoes || "Nenhuma"),
        "GPS: " + gpsDaOcorrencia(item)
    ].join("\n");
}
function linkEmail(item) {
    return "mailto:?subject=" + encodeURIComponent("Projeto Cabista — " + obterIdOcorrencia(item) + " — " + (item.tipoFalha || "Ocorrência")) +
        "&body=" + encodeURIComponent(montarMensagemEmail(item));
}
function dataEmMs(valor) {
    if (!valor) return NaN;
    if (typeof valor.toMillis === "function") return valor.toMillis();
    if (valor.seconds != null) return valor.seconds * 1000;
    return new Date(valor).getTime();
}
function farolSla(item) {
    if (!['AST','Rede Externa'].includes(item.areaAtuacao) || !item.direcionadoEm) return null;
    const limite = item.areaAtuacao === 'AST' ? 48 : 72;
    const inicio = dataEmMs(item.direcionadoEm);
    const encerrado = ['Fechado','Reprovado'].includes(normalizarStatus(item.status));
    const fim = encerrado && item.encerradoEm ? dataEmMs(item.encerradoEm) : Date.now();
    if (!Number.isFinite(inicio) || !Number.isFinite(fim)) return null;
    const horas = Math.max(0,(fim-inicio)/3600000);
    const cor = horas >= limite ? 'vermelho' : horas >= limite * .75 ? 'amarelo' : 'verde';
    return { cor, horas, limite, encerrado };
}
// ======================================================
// WHATSAPP — MENSAGEM DE FECHAMENTO
// ======================================================

function montarMensagemFechamento(item) {
    const possuiGps =
        item.lat != null &&
        item.lng != null &&
        item.lat !== "" &&
        item.lng !== "";

    const linkGps = possuiGps
        ? "https://www.google.com/maps?q=" +
          item.lat + "," + item.lng
        : "Não informado";

    return [
        EMOJI.alerta + " Projeto Cabista - Ocorrência " + (normalizarStatus(item.status) === "Improcedente" ? "Improcedente" : "Fechada"),
        "",
        EMOJI.tecnico + " Técnico: " +
            (item.nome || "N/A") +
            " (" + (item.contato || "N/A") + ")",
        "",
        "🏢 Cluster: " +
            (item.cluster || "Não informado"),
        "📍 AT: " + obterDescricaoAT(item),
        "🔧 Atividade: " + (item.tipoAtividade || "N/A"),
        "🪪 Matrícula: " + (item.matricula || "N/A"),
        "🔌 PON: " + (item.ponAtividade || "N/A"),
        "🧵 Cabo: " + (item.cabo || "N/A") + " | Primária: " + (item.primaria || "N/A"),
        "📷 Fotos no Zeus: " + (item.fotosZeus || "N/A"),
        "🔁 Manobra p/ contagem: " + (item.manobraContagem || "N/A"),
        "",
        EMOJI.ocorrencia + " Ocorrência: " +
            obterIdOcorrencia(item) +
            " - " + (item.tipoFalha || "N/A"),
        EMOJI.observacoes + " Observações: " +
            (item.observacoes || "Nenhuma"),
        EMOJI.relogio + " Data/Hora: " +
            (item.dataHora || "N/A"),
        "🏠 Endereço: " + enderecoCompleto(item),
        "Área de Atuação: " + (item.areaAtuacao || "Não atribuída"),
        EMOJI.gps + " GPS: " + linkGps,
        "",
        "📝 Justificativa da Gestão: " + (item.justificativaEncerramento || "Não registrada"),
        EMOJI.concluido + " Status: " + normalizarStatus(item.status).toUpperCase() + " pela Gestão."
    ].join("\n");
}

// ======================================================
// WHATSAPP — LINK COMPATÍVEL COM CELULAR
// ======================================================

function obterTelefoneWhatsApp(contato) {
    let telefone = String(contato || "").replace(/\D/g, "");

    if (telefone.length === 10 || telefone.length === 11) {
        telefone = "55" + telefone;
    }

    if (
        !telefone.startsWith("55") ||
        (telefone.length !== 12 && telefone.length !== 13)
    ) {
        return null;
    }

    return telefone;
}

function montarMensagemReprovacao(item, texto) {
    return [
        "Olá" + (item.nome ? ", " + item.nome : "") + "!",
        "",
        "Seu acionamento " + obterIdOcorrencia(item) + " no Projeto Cabista foi *REPROVADO* na Triagem Vivo.",
        item.tipoFalha ? "Tipo de falha: " + item.tipoFalha : "",
        item.cluster ? "Cluster: " + item.cluster + (item.at ? " · AT " + item.at : "") : "",
        "",
        "*Motivo da reprovação:*",
        texto
    ].filter((linha, i, arr) => linha !== "" || arr[i - 1] !== "").join("\n");
}

function obterLinkWhatsAppReprovacao(item, texto) {
    const telefone = obterTelefoneWhatsApp(item.contato);
    if (!telefone) return null;
    return "https://wa.me/" + telefone + "?text=" + encodeURIComponent(montarMensagemReprovacao(item, texto));
}

function obterLinkWhatsApp(item) {
    const telefone = obterTelefoneWhatsApp(item.contato);

    if (!telefone) {
        return null;
    }

    // wa.me permite abrir o aplicativo do WhatsApp
    // quando o navegador e o aparelho oferecem suporte.
    return "https://wa.me/" +
        telefone +
        "?text=" +
        encodeURIComponent(montarMensagemFechamento(item));
}

// ======================================================
// VISÕES, INDICADORES E EXPORTAÇÃO
// ======================================================
function enderecoCompleto(item) {
    const linha = [item.logradouro, item.numero].filter(v => String(v ?? "").trim()).join(", ");
    return [linha, item.bairro, item.cidade, item.uf, item.cep ? "CEP " + item.cep : ""]
        .filter(v => String(v ?? "").trim()).join(" - ") || "Não informado";
}

function ocorrenciasDaVisao() {
    return listaGlobalOcorrencias.filter(item => visaoAtual === "geral" || item.areaAtuacao === visaoAtual);
}

function atualizarFiltrosDetalhados() {
    const base = ocorrenciasDaVisao();
    for (const [campo, id] of [["cluster","filtro-cluster"],["at","filtro-at"],["responsavelTratativa","filtro-responsavel"]]) {
        const seletor = document.getElementById(id);
        if (!seletor) continue;
        const valores = [...new Set(base.map(item => String(item[campo] || "").trim()).filter(Boolean))]
            .sort((a,b) => a.localeCompare(b,"pt-BR"));
        const atual = seletor.value;
        seletor.replaceChildren();
        const todos = document.createElement("option");
        todos.value = "";
        todos.textContent = campo === "at" ? "Todas" : "Todos";
        seletor.append(todos);
        for (const valor of valores) {
            const opcao = document.createElement("option");
            opcao.value = valor;
            opcao.textContent = valor;
            seletor.append(opcao);
        }
        seletor.value = valores.includes(atual) ? atual : "";
        filtrosDetalhados[campo === "responsavelTratativa" ? "responsavel" : campo] = seletor.value;
    }
}

function ocorrenciasFiltradas(incluirStatus = true) {
    return ocorrenciasDaVisao().filter(item =>
        (!incluirStatus || SC.passaFiltro(item.status, filtroAtual)) &&
        (!filtrosDetalhados.cluster || item.cluster === filtrosDetalhados.cluster) &&
        (!filtrosDetalhados.at || item.at === filtrosDetalhados.at) &&
        (!filtrosDetalhados.responsavel || item.responsavelTratativa === filtrosDetalhados.responsavel)
    );
}

function atualizarIndicadores() {
    const base = ocorrenciasFiltradas(false);
    const painel = document.getElementById("painel-indicadores");
    if (!painel) return;
    // Um indicador por grupo; grupos com subestados mostram também cada subestado
    const itens = [["Total",base.length]];
    for (const grupo of SC.GRUPOS) {
        const subs = SC.LISTA.filter(s => s.grupo === grupo);
        itens.push([grupo, base.filter(i => SC.grupo(i.status) === grupo).length]);
        if (subs.length > 1) subs.forEach(s =>
            itens.push(["· " + s.nome, base.filter(i => normalizarStatus(i.status) === s.nome).length]));
    }
    painel.replaceChildren();
    for (const [rotulo, valor] of itens) {
        const bloco = document.createElement("div");
        bloco.className = "indicador";
        const numero = document.createElement("strong");
        numero.textContent = valor;
        const titulo = document.createElement("span");
        titulo.textContent = rotulo;
        bloco.append(numero,titulo);
        painel.append(bloco);
    }
}

function exportarCSVVisao() {
    // Gestão Geral exporta todos os registros da visão; nas áreas, respeita os filtros.
    const itens = visaoAtual === "geral" ? listaGlobalOcorrencias : ocorrenciasFiltradas();
    if (!itens.length) return alert("Não existem ocorrências para exportar.");
    const colunas = ["ID","Data/Hora","Técnico","Contato","Cluster","AT","Tipo de Atividade","Matrícula","PON da Atividade","Cabo","Primária","CNL","FAC (CNL+AT_Cabo-F#Primária)","Fotos no Zeus","Manobra p/ Contagem","Tipo de Falha","Status",
        "Responsável pela Tratativa","Observações","Latitude","Longitude","Área de Atuação",
        "Logradouro","Número","Bairro","Cidade","UF","CEP"];
    const valorSeguro = valor => '"' + String(valor ?? "").replace(/^[=+@\-\t\r]/,"'").replace(/"/g,'""') + '"';
    const linhas = itens.map(item => [obterIdOcorrencia(item),item.dataHora,item.nome,item.contato,
        item.cluster,obterDescricaoAT(item),item.tipoAtividade,item.matricula,item.ponAtividade,item.cabo,item.primaria,SC.cnlDaAT(item.at),SC.fac(item),item.fotosZeus,item.manobraContagem,item.tipoFalha,item.status,item.responsavelTratativa,
        item.observacoes,item.lat,item.lng,item.areaAtuacao,item.logradouro,item.numero,item.bairro,
        item.cidade,item.uf,item.cep].map(valorSeguro).join(";"));
    const conteudo = "\uFEFF" + colunas.map(valorSeguro).join(";") + "\n" + linhas.join("\n") + "\n";
    const url = URL.createObjectURL(new Blob([conteudo],{type:"text/csv;charset=utf-8;"}));
    const a = document.createElement("a");
    a.href = url;
    a.download = "projeto_cabista_" + (visaoAtual === "geral" ? "gestao_geral" : visaoAtual === "AST" ? "ast" : visaoAtual === "Qualidade" ? "qualidade" : "rede_externa") + ".csv";
    document.body.append(a);a.click();a.remove();
    setTimeout(() => URL.revokeObjectURL(url),1000);
}

// ======================================================
// RENDERIZAÇÃO
// ======================================================

function renderizarLista() {
    const container = document.getElementById("lista-ocorrencias");
    if (!container) return;

    atualizarIndicadores();
    let ocorrencias = ocorrenciasFiltradas();

    ocorrencias.sort((a, b) => {
        const numeroA = Number(
            String(a.numeroOcorrencia || "").replace(/\D/g, "")
        ) || 0;

        const numeroB = Number(
            String(b.numeroOcorrencia || "").replace(/\D/g, "")
        ) || 0;

        return numeroB - numeroA;
    });

    container.innerHTML = "";

    if (!ocorrencias.length) {
        container.innerHTML = `
            <p style="
                text-align:center;
                color:#64748b;
                padding:30px;
            ">
                Nenhuma ocorrência encontrada.
            </p>
        `;
        return;
    }

    ocorrencias.forEach((item) => {
        const status = normalizarStatus(item.status);
        const id = obterIdOcorrencia(item);

        const statusClass = SC.classe(status);

        const card = document.createElement("div");
        card.className = "ocorrencia-card";

        card.innerHTML = `
            <div style="
                display:flex;
                justify-content:space-between;
                align-items:center;
                margin-bottom:12px;
                gap:10px;
            ">
                <strong style="
                    font-size:1.05rem;
                    color:#1e293b;
                ">
                    ${escaparHTML(id)} -
                    ${escaparHTML(item.tipoFalha || "N/A")}
                </strong>

                <span class="status-badge ${statusClass}">
                    ${escaparHTML(SC.config(status).icone + " " + rotuloStatus(status))}
                </span>
            </div>

            <div class="ocorrencia-content-grid">
                <div>
                    <p style="
                        font-size:0.9rem;
                        color:#334155;
                        margin-bottom:6px;
                    ">
                        <strong>Técnico:</strong>
                        ${escaparHTML(item.nome || "N/A")}
                        (${escaparHTML(item.contato || "N/A")})
                    </p>

                    <p style="
                        font-size:0.9rem;
                        color:#334155;
                        margin-bottom:6px;
                    ">
                        <strong>Cluster:</strong>
                        ${escaparHTML(item.cluster || "Não informado")}
                    </p>

                    <p style="
                        font-size:0.9rem;
                        color:#334155;
                        margin-bottom:6px;
                    ">
                        <strong>AT:</strong>
                        ${escaparHTML(obterDescricaoAT(item))}
                    </p>

                    <p style="
                        font-size:0.9rem;
                        color:#334155;
                        margin-bottom:6px;
                    ">
                        <strong>Tipo de Atividade:</strong>
                        ${escaparHTML(item.tipoAtividade || "Não informado")}
                    </p>

                    <p style="font-size:0.9rem;color:#334155;margin-bottom:6px;">
                        <strong>Matrícula:</strong>
                        ${escaparHTML(item.matricula || "Não informada")}
                        &nbsp;|&nbsp; <strong>PON:</strong>
                        ${escaparHTML(item.ponAtividade || "Não informado")}
                    </p>

                    <p style="font-size:0.9rem;color:#334155;margin-bottom:6px;">
                        <strong>Cabo:</strong>
                        ${escaparHTML(item.cabo || "-")}
                        &nbsp;|&nbsp; <strong>Primária:</strong>
                        ${escaparHTML(item.primaria || "-")}
                    </p>

                    <p style="font-size:0.9rem;color:#334155;margin-bottom:6px;">
                        <strong>Fotos no Zeus:</strong>
                        ${escaparHTML(item.fotosZeus || "Não informado")}
                        &nbsp;|&nbsp; <strong>Manobra p/ contagem:</strong>
                        ${escaparHTML(item.manobraContagem || "Não informado")}
                    </p>

                    <p style="
                        font-size:0.9rem;
                        color:#334155;
                        margin-bottom:6px;
                    ">
                        <strong>Observações:</strong>
                        ${escaparHTML(item.observacoes || "Nenhuma")}
                    </p>

                    <p style="
                        font-size:0.85rem;
                        color:#64748b;
                        margin-bottom:12px;
                    ">
                        ${EMOJI.relogio}
                        <strong>Data/Hora:</strong>
                        ${escaparHTML(item.dataHora || "N/A")}
                        |
                        ${EMOJI.gps}
                        <strong>GPS:</strong>
                        ${escaparHTML(item.lat ?? "N/A")},
                        ${escaparHTML(item.lng ?? "N/A")}
                    </p>

                    <p class="endereco-ocorrencia"><strong>Endereço:</strong> ${escaparHTML(enderecoCompleto(item))}</p>
                    <p style="font-size:0.9rem;color:#334155;margin-bottom:8px;">
                        <strong>Área de Atuação:</strong> ${escaparHTML(item.areaAtuacao || "Não atribuída")}
                    </p>
                    <p style="
                        font-size:0.9rem;
                        color:#334155;
                        margin-bottom:8px;
                    ">
                        <strong>Cabista:</strong>
                        ${escaparHTML(
                            item.etaCabistaNome || item.responsavelTratativa || "Não atribuído"
                        )}
                        ${item.etaCabistaOrigemNome ? `<br><small>Cabista de origem: ${escaparHTML(item.etaCabistaOrigemNome)}</small>` : ""}
                    </p>
                    ${item.fotoFechamentoEm ? `
                    <p style="margin-bottom:8px;"><button type="button" class="btn-ver-foto-fechamento" style="background:#1d4ed8;color:#fff;border:none;border-radius:6px;padding:6px 12px;font-weight:600;cursor:pointer;">📷 Ver foto da caixa com sinal</button></p>` : ""}
                    ${normalizarStatus(item.status) === "Reprovado" && item.triagemTexto ? `
                    <p style="font-size:0.9rem;color:#881337;background:#fff1f2;border:1px solid #fecdd3;border-radius:6px;padding:8px;margin-bottom:8px;">
                        <strong>Reprovado na Triagem Vivo:</strong> ${escaparHTML(item.triagemTexto)}
                    </p>` : ""}

                    <div style="
                        display:flex;
                        gap:10px;
                        align-items:center;
                        background:#f8fafc;
                        padding:10px;
                        border-radius:8px;
                        border:1px solid #e2e8f0;
                        flex-wrap:wrap;
                    ">
                        <label style="
                            font-size:0.85rem;
                            font-weight:700;
                            color:#475569;
                        ">
                            Alterar Status:
                        </label>

                        <select class="seletor-status" style="
                            padding:6px 10px;
                            border-radius:6px;
                            border:1px solid #cbd5e1;
                            font-size:0.85rem;
                            background:#fff;
                        ">
                            ${opcoesStatusHTML()}
                        </select>
                    </div>

                    <div class="responsavel-tratativa painel-eta" hidden>
                        <label class="rotulo-cabista"><strong>Cabista:</strong></label>
                        <select class="input-cabista" aria-label="Cabista"></select>
                        <label class="rotulo-motivo" hidden><strong>Motivo:</strong></label>
                        <textarea class="input-motivo" maxlength="3000" hidden></textarea>
                        <button type="button" class="btn-confirmar-tratativa">Confirmar</button>
                        <button type="button" class="btn-cancelar-tratativa" style="background:#64748b;">Cancelar</button>
                    </div>

                     <div class="area-sla" style="margin:8px 0;"></div>
                     <p class="historico-justificativa" style="font-size:.86rem;color:#334155;"></p>
                     <div class="justificativa-encerramento" hidden>
                         <label class="rotulo-justificativa"><strong>Justificativa obrigatória:</strong></label>
                         <textarea class="input-justificativa" maxlength="3000" placeholder="Descreva o motivo e as ações realizadas..."></textarea>
                         <button type="button" class="btn-confirmar-encerramento">Confirmar</button>
                         <button type="button" class="btn-cancelar-encerramento">Cancelar</button>
                     </div>
                     <div class="area-whatsapp" style="margin-top:12px;"></div>
                </div>

                <div class="area-foto"></div>
            </div>
        `;

        const seletor = card.querySelector(".seletor-status");
        seletor.value = status;
        if (perfilPortal !== "GESTAO") {
            seletor.disabled = true;
            seletor.closest("div")?.setAttribute("title", "Somente Gestão Geral pode alterar ocorrências");
        }

        if (operacoesEmAndamento.has(item.docId)) {
            seletor.disabled = true;
        }

        const areaResponsavel = card.querySelector(".painel-eta");
        const seletorCabista = card.querySelector(".input-cabista");
        const rotuloCabista = card.querySelector(".rotulo-cabista");
        const rotuloMotivo = card.querySelector(".rotulo-motivo");
        const inputMotivo = card.querySelector(".input-motivo");
        const confirmarTratativa = card.querySelector(".btn-confirmar-tratativa");
        const cancelarTratativa = card.querySelector(".btn-cancelar-tratativa");
        const painelJustificativa = card.querySelector(".justificativa-encerramento");
        const botaoVerFoto = card.querySelector(".btn-ver-foto-fechamento");
        if (botaoVerFoto) botaoVerFoto.addEventListener("click", () =>
            SC.verFotoFechamento(db, item.docId, obterIdOcorrencia(item)));
        const textoJustificativa = card.querySelector(".input-justificativa");
        const confirmarEncerramento = card.querySelector(".btn-confirmar-encerramento");

        const salvarAlteracao = async (novoStatus, opcoes = {}) => {
            seletor.disabled = true;
            confirmarTratativa.disabled = true;
            confirmarEncerramento.disabled = true;
            try {
                const sucesso = await mudarStatus(item.docId, novoStatus, item, opcoes);
                if (!sucesso) seletor.value = status;
                return sucesso;
            } finally {
                seletor.disabled = false;
                confirmarTratativa.disabled = false;
                confirmarEncerramento.disabled = false;
            }
        };

        const fecharPaineis = () => {
            areaResponsavel.hidden = true;
            painelJustificativa.hidden = true;
        };

        card.querySelector(".btn-cancelar-encerramento").addEventListener("click", () => {
            fecharPaineis();
            seletor.value = status;
        });
        confirmarEncerramento.addEventListener("click", async () => {
            const justificativa = textoJustificativa.value.trim();
            if (!justificativa) return alert("A justificativa é obrigatória.");
            const foto = await SC.pedirFotoFechamento(obterIdOcorrencia(item));
            if (!foto) return alert("Fechamento cancelado: a foto da caixa com sinal é obrigatória.");
            if (await salvarAlteracao("Fechado", { motivo: justificativa, foto })) fecharPaineis();
        });
         const historico = card.querySelector(".historico-justificativa");
         if (item.justificativaEncerramento) historico.textContent =
             "Justificativa da Gestão: " + item.justificativaEncerramento;
         const sla = farolSla(item);
         if (sla) {
             const tag = document.createElement("span");
             tag.className = "sla-farol sla-" + sla.cor;
             tag.textContent = "SLA " + (sla.encerrado ? "histórico" : "em andamento") +
                 ": " + sla.horas.toFixed(1).replace(".",",") + "h / " + sla.limite + "h";
             card.querySelector(".area-sla").append(tag);
         }
        seletor.addEventListener("change", async () => {
            const novoStatus = seletor.value;
            fecharPaineis();
            if (novoStatus === status) return;
            const cfg = SC.POR_NOME[novoStatus];

            if (novoStatus === "Fechado") {
                painelJustificativa.hidden = false;
                card.querySelector(".rotulo-justificativa").textContent = cfg.motivo;
                textoJustificativa.value = "";
                textoJustificativa.focus();
                return;
            }
            if (novoStatus === "Em aberto") {
                if (!confirm("Voltar " + obterIdOcorrencia(item) + " para Em aberto? O cabista será retirado.")) {
                    seletor.value = status;
                    return;
                }
                await salvarAlteracao("Em aberto");
                return;
            }
            const precisaCabista = cfg.cabista && (!item.etaCabistaId || item.etaCabistaId === SC.SUSPEITAS.id);
            if (!precisaCabista && !cfg.motivo) {
                await salvarAlteracao(novoStatus);
                return;
            }
            // Painel: escolher cabista (se ainda não tiver) e/ou motivo
            preencherSeletorCabistas(seletorCabista, item.etaCabistaId);
            rotuloCabista.hidden = seletorCabista.hidden = !precisaCabista;
            rotuloMotivo.hidden = inputMotivo.hidden = !cfg.motivo;
            rotuloMotivo.textContent = cfg.motivo || "";
            inputMotivo.value = "";
            areaResponsavel.hidden = false;
            (precisaCabista ? seletorCabista : inputMotivo).focus();
        });

        confirmarTratativa.addEventListener("click", async () => {
            const novoStatus = seletor.value;
            const cfg = SC.POR_NOME[novoStatus];
            let cabista = null;
            if (!seletorCabista.hidden) {
                cabista = listaCabistas.find(c => c.id === seletorCabista.value) || null;
                if (!cabista) {
                    alert(listaCabistas.length ? "Escolha o cabista." :
                        "Nenhum cabista cadastrado. Cadastre na tela ETA do Cabista.");
                    return;
                }
            }
            const motivo = inputMotivo.hidden ? "" : inputMotivo.value.trim();
            if (cfg.motivo && !motivo) {
                alert("Preencha o motivo.");
                inputMotivo.focus();
                return;
            }
            // Reprovado: abre o WhatsApp do técnico com o texto da triagem.
            // A janela é aberta já no clique para o navegador não bloquear.
            let janelaWhats = null;
            if (novoStatus === "Reprovado") janelaWhats = window.open("about:blank", "_blank");
            const ok = await salvarAlteracao(novoStatus, { cabista, motivo });
            if (janelaWhats) {
                const link = ok ? obterLinkWhatsAppReprovacao(item, motivo) : null;
                if (link) janelaWhats.location.href = link;
                else {
                    janelaWhats.close();
                    if (ok) alert("Reprovado salvo, mas o telefone do técnico é inválido para WhatsApp: " + (item.contato || "não informado"));
                }
            }
            if (ok) fecharPaineis();
        });

        cancelarTratativa.addEventListener("click", () => {
            fecharPaineis();
            seletor.value = status;
        });

        const areaFoto = card.querySelector(".area-foto");

        const fotosCabista = [
            ["foto", "Falha em campo"],
            ["fotoHgu", "Conector interno no HGU"],
            ["fotoCtop", "Luz no Drop na CTOP"],
            ["fotoSecundaria", "Conectado na secundária"]
        ].filter(([campo]) => item[campo]);

        if (fotosCabista.length) {
            fotosCabista.forEach(([campo, legenda]) => {
                const bloco = document.createElement("figure");
                bloco.className = "ocorrencia-figura";
                const foto = document.createElement("img");
                foto.src = item[campo];
                foto.alt = legenda;
                foto.title = legenda + " (toque para ampliar)";
                foto.className = "ocorrencia-foto";
                foto.addEventListener("click", () => {
                    const janela = window.open();
                    if (janela) {
                        janela.document.title = legenda;
                        janela.document.body.style.margin = "0";
                        const ampliada = janela.document.createElement("img");
                        ampliada.src = item[campo];
                        ampliada.style.maxWidth = "100%";
                        janela.document.body.appendChild(ampliada);
                    }
                });
                const texto = document.createElement("figcaption");
                texto.textContent = legenda;
                bloco.appendChild(foto);
                bloco.appendChild(texto);
                areaFoto.appendChild(bloco);
            });
        } else {
            areaFoto.textContent = "Sem foto";
            areaFoto.style.color = "#94a3b8";
            areaFoto.style.fontSize = "0.8rem";
        }

        {
             const areaAcoes = card.querySelector(".area-whatsapp");
             areaAcoes.classList.add("acoes-ocorrencia");
             const email = document.createElement("a");
             email.className = "acao-email";
             email.textContent = "✉ Enviar por e-mail";
             email.href = linkEmail(item);
             areaAcoes.appendChild(email);
         }
        if (status === "Fechado") {
            const areaWhatsApp =
                card.querySelector(".area-whatsapp");

            const botao = document.createElement("a");
            botao.textContent =
                EMOJI.whatsapp + " Enviar WhatsApp";

            botao.style.cssText = `
                display:inline-block;
                background:#25D366;
                color:white;
                border:none;
                border-radius:8px;
                padding:12px 18px;
                font-size:0.9rem;
                font-weight:bold;
                text-decoration:none;
                text-align:center;
                cursor:pointer;
                width:100%;
                max-width:280px;
                box-sizing:border-box;
            `;

            const link = obterLinkWhatsApp(item);

            if (link) {
                botao.href = link;

                // Navega na mesma aba para permitir que
                // o navegador encaminhe ao aplicativo.
                botao.removeAttribute("target");
                botao.removeAttribute("rel");
            } else {
                botao.href = "#";
                botao.addEventListener("click", (evento) => {
                    evento.preventDefault();
                    alert("Telefone inválido ou não cadastrado.");
                });
            }

            areaWhatsApp.appendChild(botao);
        }

        if (podeExcluirOcorrencias && visaoAtual === "geral") {
            const areaAcoes = card.querySelector(".area-whatsapp");
            const botaoExcluir = document.createElement("button");
            botaoExcluir.type = "button";
            botaoExcluir.className = "acao-excluir-ocorrencia";
            botaoExcluir.textContent = "Excluir ocorrência";
            botaoExcluir.addEventListener("click", () =>
                excluirOcorrenciaPeloWorker(item, botaoExcluir));
            areaAcoes.appendChild(botaoExcluir);
        }
        container.appendChild(card);
    });
}

// ======================================================
// TELEGRAM — WORKER CLOUDFLARE
// ======================================================

async function notificarTelegram(docId) {
    const usuario = auth.currentUser;

    if (!usuario || usuario.isAnonymous) {
        throw new Error(
            "Gestor não autenticado. Entre novamente na Gestão."
        );
    }

    const token = await usuario.getIdToken();

    const resposta = await fetch(TELEGRAM_WORKER, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + token
        },
        body: JSON.stringify({
            ocorrenciaId: docId
        })
    });

    let resultado = {};

    try {
        resultado = await resposta.json();
    } catch (_) {
        throw new Error(
            "O Worker retornou uma resposta inválida."
        );
    }

    if (!resposta.ok || !resultado.ok) {
        throw new Error(
            resultado.erro ||
            "Falha ao enviar notificação ao Telegram."
        );
    }

    return resultado;
}

// ======================================================
// ALTERAÇÃO DE STATUS
// ======================================================

async function mudarStatus(docId, novoStatus, dadosOcorrencia, opcoes = {}) {
    if (operacoesEmAndamento.has(docId)) {
        return false;
    }

    if (perfilPortal !== "GESTAO" || !auth.currentUser || auth.currentUser.isAnonymous || !GESTORES_AUTORIZADOS.has(auth.currentUser.uid)) {
        alert("Sessão inválida. Entre novamente na Gestão.");
        return false;
    }

    operacoesEmAndamento.add(docId);

    let statusSalvo = false;

    try {
        // Mesma gravação usada pelo ETA do Cabista (status-comum.js)
        // A foto do fechamento é gravada antes, para nenhum caso ficar fechado sem ela
        if (opcoes.foto) {
            await SC.salvarFotoFechamento(db, docId, opcoes.foto,
                auth.currentUser.email || auth.currentUser.uid, firebase.firestore.FieldValue);
        }
        const alteracoes = SC.montarAlteracao(dadosOcorrencia, novoStatus, {
            comFoto: !!opcoes.foto,
            cabista: opcoes.cabista || null,
            motivo: opcoes.motivo || "",
            uid: auth.currentUser.uid,
            por: auth.currentUser.email || auth.currentUser.uid,
            FV: firebase.firestore.FieldValue
        });
        await db.collection("ocorrencias")
            .doc(docId)
            .update(alteracoes);

        statusSalvo = true;

        console.log(
            "Status atualizado:",
            obterIdOcorrencia(dadosOcorrencia),
            novoStatus
        );

        if (
            novoStatus === "Fechado" &&
            normalizarStatus(dadosOcorrencia.status) !== "Fechado"
        ) {
            try {
                const resultado = await notificarTelegram(docId);

                console.log(
                    "Resultado do Telegram:",
                    resultado
                );

                if (resultado.jaEnviado) {
                    console.log(
                        "Notificação já registrada anteriormente."
                    );
                } else {
                    console.log(
                        "Telegram confirmou o envio."
                    );
                }
            } catch (erroTelegram) {
                console.error(
                    "Falha na notificação Telegram:",
                    erroTelegram
                );

                alert(
                    "A ocorrência foi fechada no Firebase, " +
                    "mas o Telegram não confirmou o envio.\n\n" +
                    erroTelegram.message
                );
            }
        }
    } catch (erro) {
        console.error("Erro ao atualizar status:", erro);

        alert(
            statusSalvo
                ? "O status foi salvo, mas ocorreu um erro posterior."
                : "Erro ao atualizar status no Firebase. " +
                  (erro.message || "")
        );

        if (!statusSalvo) {
            renderizarLista();
        }
        return statusSalvo;
    } finally {
        operacoesEmAndamento.delete(docId);
    }
    return true;
}
