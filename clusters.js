
"use strict";

/*
 * PROJETO CABISTA — Administração de Clusters e ATs
 * Integração com Worker 1.4.0 e Firebase
 *
 * Mantém o HTML e o design existentes.
 * Não cria dados demonstrativos.
 * Não exclui documentos do Firebase.
 */

const firebaseConfig = {
  apiKey: "AIzaSyBBxp4rFHT67f68dh8VKEzaTVHIwAsEHUY",
  authDomain: "projeto-cabista-abc-mogi.firebaseapp.com",
  projectId: "projeto-cabista-abc-mogi",
  storageBucket: "projeto-cabista-abc-mogi.firebasestorage.app",
  messagingSenderId: "1088680332633",
  appId: "1:1088680332633:web:2163f9d686ead7c7c05048",
};

const URL_WORKER_USUARIOS =
  "https://cabista-usuarios.olhovivoabcmogi.workers.dev";

const URL_WORKER_CLUSTERS =
  "https://cabista-clusters.olhovivoabcmogi.workers.dev";

if (!firebase.apps.length) {
  firebase.initializeApp(firebaseConfig);
}

const auth = firebase.auth();
const $ = id => document.getElementById(id);

let gestorAtual = null;
let verificacaoAtual = 0;
let clusters = [];
let ats = [];
let dadosCarregados = false;
let operacaoEmAndamento = false;

function normalizar(valor) {
  return String(valor || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function limparNome(valor) {
  return String(valor || "").trim().replace(/\s+/g, " ");
}

function nomeValido(nome) {
  return nome.length >= 3 && nome.length <= 100;
}

function autorizado() {
  return Boolean(
    gestorAtual &&
    auth.currentUser &&
    !auth.currentUser.isAnonymous &&
    auth.currentUser.uid === gestorAtual.uid
  );
}

function informar(mensagem, erro = false) {
  const resultado = $("resultado");
  resultado.hidden = false;
  resultado.textContent = mensagem;
  resultado.style.borderColor = erro ? "#fca5a5" : "#86efac";
  resultado.style.background = erro ? "#fef2f2" : "#f0fdf4";
  resultado.style.color = erro ? "#991b1b" : "#166534";
}

function atualizarAviso(texto, erro = false) {
  const aviso = document.querySelector("#pagina-clusters .aviso");
  if (!aviso) return;

  aviso.replaceChildren();

  const titulo = document.createElement("strong");
  titulo.textContent = erro
    ? "Atenção — integração indisponível"
    : "Integração com Firebase";

  const paragrafo = document.createElement("p");
  paragrafo.textContent = texto;

  aviso.append(titulo, paragrafo);

  aviso.style.background = erro ? "#fef3c7" : "#f0fdf4";
  aviso.style.borderColor = erro ? "#fcd34d" : "#86efac";
  aviso.style.color = erro ? "#92400e" : "#166534";
}

function bloquearFormulario(formulario, bloqueado) {
  if (!formulario) return;

  formulario.querySelectorAll("input, select, button")
    .forEach(elemento => {
      elemento.disabled = bloqueado;
    });
}

function atualizarBloqueios() {
  const bloquear = !autorizado() ||
    !dadosCarregados ||
    operacaoEmAndamento;

  bloquearFormulario($("form-cluster"), bloquear);
  bloquearFormulario($("form-at"), bloquear);

  document.querySelectorAll(
    "#lista-clusters button, #lista-ats button"
  ).forEach(botao => {
    botao.disabled = bloquear;
  });
}

function negarAcesso(mensagem) {
  gestorAtual = null;
  dadosCarregados = false;
  clusters = [];
  ats = [];

  $("carregando").hidden = true;
  $("pagina-clusters").hidden = true;
  $("acesso-negado").hidden = false;
  $("mensagem-acesso").textContent = mensagem;
}

function permitirAcesso(usuario) {
  gestorAtual = usuario;

  $("carregando").hidden = true;
  $("acesso-negado").hidden = true;
  $("pagina-clusters").hidden = false;

  $("usuario-logado").textContent =
    "Gestor: " + (usuario.email || "");

  atualizarAviso("Consultando os registros reais do Firebase...");
  atualizarBloqueios();
}

async function verificarGestor(usuario) {
  if (!usuario || usuario.isAnonymous) return false;

  const token = await usuario.getIdToken();

  const resposta = await fetch(
    URL_WORKER_USUARIOS + "/api/gestor",
    {
      method: "GET",
      headers: {
        Authorization: "Bearer " + token
      },
      cache: "no-store"
    }
  );

  if (resposta.status === 401 || resposta.status === 403) {
    return false;
  }

  if (!resposta.ok) {
    throw new Error(
      "Não foi possível verificar a permissão. HTTP " +
      resposta.status
    );
  }

  const dados = await resposta.json();

  return (
    dados.autorizado === true &&
    dados.uid === usuario.uid &&
    String(dados.perfil || "").trim().toUpperCase() === "GESTÃO"
  );
}

async function requisicaoAPI(caminho, metodo = "GET", corpo = null) {
  if (!autorizado()) {
    throw new Error("Sessão administrativa inválida.");
  }

  const token = await auth.currentUser.getIdToken();

  const opcoes = {
    method: metodo,
    headers: {
      Authorization: "Bearer " + token
    },
    cache: "no-store"
  };

  if (corpo !== null) {
    opcoes.headers["Content-Type"] = "application/json";
    opcoes.body = JSON.stringify(corpo);
  }

  let resposta;

  try {
    resposta = await fetch(
      URL_WORKER_CLUSTERS + caminho,
      opcoes
    );
  } catch {
    throw new Error(
      "Não foi possível comunicar com o servidor. " +
      "Verifique a conexão."
    );
  }

  let dados;

  try {
    dados = await resposta.json();
  } catch {
    throw new Error("O servidor retornou uma resposta inválida.");
  }

  if (!resposta.ok || dados.sucesso === false) {
    const mensagens = {
      ACESSO_NAO_AUTORIZADO: "Você não tem autorização para esta operação.",
      CLUSTER_POSSUI_ATS_ATIVAS:
        "Este cluster possui ATs ativas. Desative ou transfira as ATs antes.",
      CLUSTER_INEXISTENTE_OU_INATIVO:
        "O cluster selecionado não existe ou está inativo.",
      CLUSTER_NAO_ENCONTRADO: "Cluster não encontrado.",
      AT_NAO_ENCONTRADA: "AT não encontrada.",
      NOME_CLUSTER_JA_EXISTE: "Já existe um cluster com esse nome.",
      CADASTRO_ALTERADO_POR_OUTRO_GESTOR:
        "O cadastro foi alterado por outro gestor. Atualize a página.",
      CADASTRO_NAO_ENCONTRADO: "Cadastro não encontrado.",
      SIGLA_INVALIDA:
        "A sigla deve conter somente letras e números, até 12 caracteres.",
      NENHUMA_ALTERACAO: "Nenhuma alteração foi informada.",
      FALHA_INTERNA:
        "O servidor não conseguiu concluir a operação."
    };

    const codigo = String(dados.erro || "");
    throw new Error(
      mensagens[codigo] ||
      (codigo ? "Erro do servidor: " + codigo :
        "Erro HTTP " + resposta.status)
    );
  }

  return dados;
}

function validarListagem(dados) {
  if (
    dados.gestorAutorizado !== true ||
    !Array.isArray(dados.clusters) ||
    !Array.isArray(dados.ats) ||
    typeof dados.somenteLeitura !== "boolean" ||
    typeof dados.cadastroHabilitado !== "boolean"
  ) {
    throw new Error(
      "A estrutura de resposta do servidor não é compatível."
    );
  }

  if (
    dados.somenteLeitura !== false ||
    dados.cadastroHabilitado !== true
  ) {
    throw new Error(
      "O servidor ainda não confirmou a habilitação dos cadastros."
    );
  }

  const clustersValidos = dados.clusters.every(c =>
    typeof c.id === "string" &&
    typeof c.nome === "string" &&
    typeof c.ativo === "boolean"
  );

  const atsValidas = dados.ats.every(a =>
    typeof a.id === "string" &&
    typeof a.sigla === "string" &&
    typeof a.nome === "string" &&
    typeof a.clusterId === "string" &&
    typeof a.ativo === "boolean"
  );

  if (!clustersValidos || !atsValidas) {
    throw new Error("Há registros com formato inesperado.");
  }
}

async function carregarRegistros() {
  dadosCarregados = false;
  atualizarBloqueios();

  const dados = await requisicaoAPI("/api/clusters-ats");
  validarListagem(dados);

  clusters = dados.clusters;
  ats = dados.ats;
  dadosCarregados = true;

  renderizarTudo();

  atualizarAviso(
    "Cadastros conectados ao Firebase. " +
    "As alterações confirmadas pelo servidor são armazenadas no banco."
  );

  return dados;
}

function clusterPorId(id) {
  return clusters.find(c => c.id === id);
}

function atPorId(id) {
  return ats.find(a => a.id === id);
}

function nomeCluster(id) {
  return clusterPorId(id)?.nome || "Cluster não localizado";
}

function celula(valor) {
  const td = document.createElement("td");
  td.textContent = String(valor ?? "");
  return td;
}

function celulaStatus(ativo) {
  const td = document.createElement("td");
  const span = document.createElement("span");

  span.className = "status " + (ativo ? "ativo" : "inativo");
  span.textContent = ativo ? "Ativo" : "Inativo";

  td.appendChild(span);
  return td;
}

function botao(texto, classe, acao) {
  const elemento = document.createElement("button");

  elemento.type = "button";
  elemento.className = classe;
  elemento.textContent = texto;
  elemento.disabled = !dadosCarregados || operacaoEmAndamento;

  elemento.addEventListener("click", acao);

  return elemento;
}

function celulaAcoes(...botoes) {
  const td = document.createElement("td");
  const div = document.createElement("div");

  div.className = "acoes";
  botoes.forEach(b => div.appendChild(b));

  td.appendChild(div);
  return td;
}

function preencherSelect(select, opcoes, textoInicial) {
  const anterior = select.value;

  select.replaceChildren();
  select.add(new Option(textoInicial, ""));

  opcoes.forEach(c => {
    select.add(new Option(c.nome, c.id));
  });

  if ([...select.options].some(o => o.value === anterior)) {
    select.value = anterior;
  }
}

function renderizarSeletores() {
  preencherSelect(
    $("filtro-cluster"),
    clusters,
    "Todos os clusters"
  );

  preencherSelect(
    $("cluster-at"),
    clusters.filter(c => c.ativo),
    "Selecione um cluster ativo"
  );
}

function renderizarClusters() {
  const corpo = $("lista-clusters");
  corpo.replaceChildren();

  for (const cluster of clusters) {
    const tr = document.createElement("tr");

    const quantidade = ats.filter(
      a => a.clusterId === cluster.id
    ).length;

    tr.append(
      celula(cluster.nome),
      celula(quantidade),
      celulaStatus(cluster.ativo),
      celulaAcoes(
        botao("Editar", "secundario", () =>
          editarCluster(cluster.id)
        ),
        botao(
          cluster.ativo ? "Desativar" : "Ativar",
          cluster.ativo ? "perigo" : "sucesso",
          () => alternarCluster(cluster.id)
        )
      )
    );

    corpo.appendChild(tr);
  }
}

function renderizarATs() {
  const filtroCluster = $("filtro-cluster").value;
  const filtroSituacao = $("filtro-situacao").value;

  const exibidas = ats.filter(a => {
    const correspondeCluster =
      !filtroCluster || a.clusterId === filtroCluster;

    const correspondeSituacao =
      filtroSituacao === "TODAS" ||
      (filtroSituacao === "ATIVA" && a.ativo) ||
      (filtroSituacao === "INATIVA" && !a.ativo);

    return correspondeCluster && correspondeSituacao;
  });

  $("resumo-ats").textContent =
    `${exibidas.length} AT(s) exibida(s) de ` +
    `${ats.length} cadastrada(s) no Firebase.`;

  const corpo = $("lista-ats");
  corpo.replaceChildren();

  for (const at of exibidas) {
    const tr = document.createElement("tr");

    tr.append(
      celula(at.sigla),
      celula(at.nome),
      celula(nomeCluster(at.clusterId)),
      celulaStatus(at.ativo),
      celulaAcoes(
        botao("Editar", "secundario", () => editarAT(at.id)),
        botao("Transferir", "secundario", () =>
          transferirAT(at.id)
        ),
        botao(
          at.ativo ? "Desativar" : "Ativar",
          at.ativo ? "perigo" : "sucesso",
          () => alternarAT(at.id)
        )
      )
    );

    corpo.appendChild(tr);
  }
}

function renderizarTudo() {
  renderizarSeletores();
  renderizarClusters();
  renderizarATs();
  atualizarBloqueios();
}

async function executarOperacao(acao, mensagemSucesso) {
  if (!autorizado() || !dadosCarregados || operacaoEmAndamento) {
    informar(
      "Aguarde a conclusão da consulta ou verifique sua sessão.",
      true
    );
    return false;
  }

  operacaoEmAndamento = true;
  atualizarBloqueios();

  try {
    await acao();

    // Uma gravação confirmada será seguida de nova leitura.
    // Assim, a tela reflete o estado real do banco.
    await carregarRegistros();

    informar(mensagemSucesso);
    return true;

  } catch (erro) {
    informar(erro.message, true);

    // Se houve falha após uma tentativa de gravação,
    // evitamos novas alterações sem consultar novamente.
    dadosCarregados = false;
    atualizarBloqueios();

    atualizarAviso(
      "Não foi possível confirmar o estado atual dos cadastros. " +
      "Atualize a página antes de realizar outra alteração.",
      true
    );

    console.error("Projeto Cabista — operação:", erro.message);
    return false;

  } finally {
    operacaoEmAndamento = false;
    atualizarBloqueios();
  }
}

async function editarCluster(id) {
  const cluster = clusterPorId(id);
  if (!cluster) return;

  const resposta = prompt(
    "Informe o novo nome do cluster:",
    cluster.nome
  );

  if (resposta === null) return;

  const nome = limparNome(resposta);

  if (!nomeValido(nome)) {
    informar("O nome deve ter entre 3 e 100 caracteres.", true);
    return;
  }

  if (
    clusters.some(c =>
      c.id !== id && normalizar(c.nome) === normalizar(nome)
    )
  ) {
    informar("Já existe um cluster com esse nome.", true);
    return;
  }

  if (nome === cluster.nome) {
    informar("Nenhuma alteração realizada.");
    return;
  }

  await executarOperacao(
    () => requisicaoAPI("/api/clusters", "PATCH", { id, nome }),
    "Nome do cluster atualizado no Firebase."
  );
}

async function alternarCluster(id) {
  const cluster = clusterPorId(id);
  if (!cluster) return;

  const novoStatus = !cluster.ativo;
  const acao = novoStatus ? "ativar" : "desativar";

  if (!confirm(
    `Deseja realmente ${acao} o cluster "${cluster.nome}"?\n\n` +
    "Nenhum cadastro será excluído."
  )) return;

  await executarOperacao(
    () => requisicaoAPI("/api/clusters", "PATCH", {
      id,
      ativo: novoStatus
    }),
    "Situação do cluster atualizada no Firebase."
  );
}

async function editarAT(id) {
  const at = atPorId(id);
  if (!at) return;

  const resposta = prompt(
    `Informe o novo nome da AT ${at.sigla}:`,
    at.nome
  );

  if (resposta === null) return;

  const nome = limparNome(resposta);

  if (!nomeValido(nome)) {
    informar("O nome deve ter entre 3 e 100 caracteres.", true);
    return;
  }

  if (nome === at.nome) {
    informar("Nenhuma alteração realizada.");
    return;
  }

  await executarOperacao(
    () => requisicaoAPI("/api/ats", "PATCH", { id, nome }),
    "Nome da AT atualizado no Firebase."
  );
}

async function transferirAT(id) {
  const at = atPorId(id);
  if (!at) return;

  const opcoes = clusters.filter(
    c => c.ativo && c.id !== at.clusterId
  );

  if (!opcoes.length) {
    informar(
      "Não existe outro cluster ativo disponível para transferência.",
      true
    );
    return;
  }

  const textoOpcoes = opcoes.map(
    (c, i) => `${i + 1} - ${c.nome}`
  ).join("\n");

  const resposta = prompt(
    `Transferir AT ${at.sigla}.\n\n` +
    `Cluster atual: ${nomeCluster(at.clusterId)}\n\n` +
    `Selecione o número do destino:\n${textoOpcoes}`
  );

  if (resposta === null) return;

  const indice = Number(resposta);

  if (
    !Number.isInteger(indice) ||
    indice < 1 ||
    indice > opcoes.length
  ) {
    informar("Selecione um número válido.", true);
    return;
  }

  const destino = opcoes[indice - 1];

  if (!confirm(
    `Confirma a transferência da AT ${at.sigla} para ` +
    `"${destino.nome}"?`
  )) return;

  await executarOperacao(
    () => requisicaoAPI("/api/ats", "PATCH", {
      id,
      clusterId: destino.id
    }),
    "AT transferida com sucesso no Firebase."
  );
}

async function alternarAT(id) {
  const at = atPorId(id);
  if (!at) return;

  const novoStatus = !at.ativo;
  const acao = novoStatus ? "ativar" : "desativar";

  if (!confirm(
    `Deseja realmente ${acao} a AT ${at.sigla}?\n\n` +
    "O registro e seu vínculo serão preservados."
  )) return;

  await executarOperacao(
    () => requisicaoAPI("/api/ats", "PATCH", {
      id,
      ativo: novoStatus
    }),
    "Situação da AT atualizada no Firebase."
  );
}

$("form-cluster").addEventListener("submit", async evento => {
  evento.preventDefault();

  const nome = limparNome($("nome-cluster").value);

  if (!nomeValido(nome)) {
    informar("O nome deve ter entre 3 e 100 caracteres.", true);
    return;
  }

  if (
    clusters.some(c => normalizar(c.nome) === normalizar(nome))
  ) {
    informar("Já existe um cluster com esse nome.", true);
    return;
  }

  if (!confirm(
    `Confirma o cadastro do cluster "${nome}" no Firebase?`
  )) return;

  const sucesso = await executarOperacao(
    () => requisicaoAPI("/api/clusters", "POST", { nome }),
    "Cluster cadastrado com sucesso no Firebase."
  );

  if (sucesso) $("form-cluster").reset();
});

$("form-at").addEventListener("submit", async evento => {
  evento.preventDefault();

  const sigla = limparNome(
    $("sigla-at").value
  ).toUpperCase();

  const nome = limparNome($("nome-at").value);
  const clusterId = $("cluster-at").value;

  if (!/^[A-Z0-9]{1,10}$/.test(sigla)) {
    informar(
      "A sigla deve conter de 1 a 10 letras ou números, sem hífen.",
      true
    );
    return;
  }

  if (!nomeValido(nome)) {
    informar("O nome deve ter entre 3 e 100 caracteres.", true);
    return;
  }

  if (!clusterPorId(clusterId)?.ativo) {
    informar("Selecione um cluster ativo.", true);
    return;
  }

  if (
    ats.some(a => normalizar(a.sigla) === normalizar(sigla))
  ) {
    informar(
      "Já existe uma AT com essa sigla. " +
      "As siglas devem ser únicas no banco.",
      true
    );
    return;
  }

  if (!confirm(
    `Confirma o cadastro da AT ${sigla} — ${nome}\n` +
    `no cluster "${nomeCluster(clusterId)}"?`
  )) return;

  const sucesso = await executarOperacao(
    () => requisicaoAPI("/api/ats", "POST", {
      sigla,
      nome,
      clusterId
    }),
    "AT cadastrada com sucesso no Firebase."
  );

  if (sucesso) $("form-at").reset();
});

$("filtro-cluster").addEventListener(
  "change",
  renderizarATs
);

$("filtro-situacao").addEventListener(
  "change",
  renderizarATs
);

auth.onAuthStateChanged(async usuario => {
  const verificacao = ++verificacaoAtual;

  gestorAtual = null;
  dadosCarregados = false;
  clusters = [];
  ats = [];

  $("carregando").hidden = false;
  $("pagina-clusters").hidden = true;
  $("acesso-negado").hidden = true;

  if (!usuario || usuario.isAnonymous) {
    negarAcesso("Entre primeiro no Portal de Gestão.");
    return;
  }

  try {
    const permitido = await verificarGestor(usuario);

    if (verificacao !== verificacaoAtual) return;

    if (!permitido) {
      negarAcesso("Usuário sem permissão administrativa.");
      return;
    }

    permitirAcesso(usuario);
    await carregarRegistros();

    if (verificacao !== verificacaoAtual) return;

  } catch (erro) {
    if (verificacao !== verificacaoAtual) return;

    if (!gestorAtual) {
      negarAcesso(
        "Não foi possível verificar sua permissão administrativa."
      );
    } else {
      dadosCarregados = false;
      renderizarTudo();

      atualizarAviso(
        "Não foi possível consultar os registros reais: " +
        erro.message,
        true
      );

      informar(
        "Nenhuma alteração foi realizada. " +
        "Verifique a integração antes de cadastrar.",
        true
      );
    }

    console.error("Projeto Cabista — integração:", erro.message);
  }
});
