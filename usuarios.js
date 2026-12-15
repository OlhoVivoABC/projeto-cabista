
"use strict";

/*
 * PROJETO CABISTA
 * ADMINISTRACAO DE USUARIOS
 *
 * Versao 1.9 - Cadastro e convites pelo Cloudflare
 *
 * Cadastro de usuarios via Worker, Firebase e Google Apps Script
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

if (!firebase.apps.length) {
  firebase.initializeApp(firebaseConfig);
}

const auth = firebase.auth();

let gestorAtual = null;
let verificacaoAtual = 0;
let validacaoEmAndamento = false;

const pagina = document.getElementById(
  "pagina-usuarios"
);

const carregando = document.getElementById(
  "carregando"
);

const acessoNegado = document.getElementById(
  "acesso-negado"
);

const mensagemAcesso = document.getElementById(
  "mensagem-acesso"
);

const formulario = document.getElementById(
  "form-usuario"
);

const resultado = document.getElementById(
  "resultado"
);

const botaoValidar = document.getElementById(
  "btn-validar"
);

function exibirAcessoNegado(mensagem) {
  gestorAtual = null;

  carregando.hidden = true;
  pagina.hidden = true;
  acessoNegado.hidden = false;

  mensagemAcesso.textContent = mensagem;
}

function exibirPagina(usuario) {
  gestorAtual = usuario;

  carregando.hidden = true;
  acessoNegado.hidden = true;
  pagina.hidden = false;

  document.getElementById(
    "usuario-logado"
  ).textContent =
    "Gestor: " + (usuario.email || "");
}

async function verificarGestorNoWorker(usuario) {
  if (!usuario || usuario.isAnonymous) {
    return false;
  }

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

  let dados;

  try {
    dados = await resposta.json();
  } catch (_) {
    throw new Error(
      "O Worker retornou uma resposta inválida."
    );
  }

  if (!resposta.ok) {
    if (
      resposta.status === 401 ||
      resposta.status === 403
    ) {
      return false;
    }

    throw new Error(
      "Falha na verificação administrativa. " +
      "HTTP " + resposta.status
    );
  }

  return (
    dados.autorizado === true &&
    String(dados.uid || "") === usuario.uid &&
    String(dados.perfil || "")
      .trim()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase() === "GESTAO"
  );
}

auth.onAuthStateChanged(async usuario => {
  const numeroVerificacao = ++verificacaoAtual;

  gestorAtual = null;

  carregando.hidden = false;
  pagina.hidden = true;
  acessoNegado.hidden = true;

  if (!usuario || usuario.isAnonymous) {
    exibirAcessoNegado(
      "Entre primeiro no Portal de Gestão."
    );
    return;
  }

  try {
    const autorizado =
      await verificarGestorNoWorker(usuario);

    if (numeroVerificacao !== verificacaoAtual) {
      return;
    }

    if (!autorizado) {
      exibirAcessoNegado(
        "Usuário sem permissão de Gestão."
      );
      return;
    }

    exibirPagina(usuario);

  } catch (erro) {
    if (numeroVerificacao !== verificacaoAtual) {
      return;
    }

    console.error(
      "Falha ao verificar gestor:",
      erro.message
    );

    exibirAcessoNegado(
      "Não foi possível verificar sua permissão. " +
      "Confira a conexão com o serviço de usuários."
    );
  }
});

function validarFormulario(dados) {
  if (
    dados.nome.length < 3 ||
    dados.nome.length > 120
  ) {
    return "Informe um nome completo válido.";
  }

  if (
    dados.email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
      dados.email
    )
  ) {
    return "Informe um e-mail válido.";
  }

  if (
    !["GESTAO", "AST", "REDE_EXTERNA", "QUALIDADE"]
      .includes(dados.perfil)
  ) {
    return "Selecione um perfil válido.";
  }

  return null;
}

function nomeDoPerfil(perfil) {
  const nomes = {
    GESTAO: "Gestão da Qualidade",
    AST: "Assistência - AST",
    REDE_EXTERNA: "Rede Externa",
    QUALIDADE: "Qualidade"
  };

  return nomes[perfil] || perfil;
}

function mostrarResultado(mensagem) {
  resultado.hidden = false;
  resultado.textContent = mensagem;
}

async function validarNoWorker(dados, usuario) {
  const token = await usuario.getIdToken();

  const resposta = await fetch(
    URL_WORKER_USUARIOS + "/api/usuarios/cadastrar",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token
      },
      body: JSON.stringify(dados),
      cache: "no-store"
    }
  );

  let retorno;

  try {
    retorno = await resposta.json();
  } catch (_) {
    throw new Error(
      "O Worker retornou uma resposta inválida."
    );
  }

  if (!resposta.ok) {
    throw new Error(
      retorno.erro ||
      "Falha na validação administrativa. " +
      "HTTP " + resposta.status
    );
  }

  if (
    retorno.ok !== true ||
    retorno.cadastroRealizado !== true ||
    retorno.conviteEnviado !== true ||
    retorno.email !== dados.email
  ) {
    throw new Error("O Worker nao confirmou o cadastro e o envio do convite.");
  }

  return retorno;
}

formulario.addEventListener(
  "submit",
  async evento => {
    evento.preventDefault();

    if (validacaoEmAndamento) {
      return;
    }

    const usuario = auth.currentUser;

    if (
      !gestorAtual ||
      !usuario ||
      usuario.uid !== gestorAtual.uid
    ) {
      mostrarResultado(
        "Sessão inválida. " +
        "Entre novamente na Gestão."
      );
      return;
    }

    const dados = {
      nome: document.getElementById(
        "nome"
      ).value.trim(),

      email: document.getElementById(
        "email"
      ).value.trim().toLowerCase(),

      perfil: document.getElementById(
        "perfil"
      ).value
    };

    const erro = validarFormulario(dados);

    if (erro) {
      mostrarResultado(erro);
      return;
    }

    validacaoEmAndamento = true;
    botaoValidar.disabled = true;
    botaoValidar.textContent = "Cadastrando...";

    mostrarResultado(
      "Criando conta e enviando convite. Aguarde..."
    );

    try {
      const retorno = await validarNoWorker(
        dados,
        usuario
      );

      if (
        !auth.currentUser ||
        auth.currentUser.uid !== usuario.uid ||
        !gestorAtual ||
        gestorAtual.uid !== usuario.uid
      ) {
        mostrarResultado(
          "A sessão foi alterada durante " +
          "a validação. Entre novamente."
        );
        return;
      }

      mostrarResultado(
        "CADASTRO CONCLUÍDO COM SUCESSO\n\n" +
        "Nome: " + dados.nome + "\n" +
        "E-mail: " + dados.email + "\n" +
        "Perfil: " + nomeDoPerfil(dados.perfil) + "\n" +
        "Cluster: " + (retorno.cluster || "CENTRO") + "\n\n" +
        "Conta criada: SIM\n" +
        "Convite confirmado pelo servico: SIM\n\n" +
        "O destinatário deve verificar a caixa de entrada e o spam."
      );
      document.getElementById("nome").value = "";
      document.getElementById("email").value = "";
      document.getElementById("perfil").value = "";

    } catch (erroValidacao) {
      console.error(
        "Erro na validação administrativa:",
        erroValidacao.message
      );

      mostrarResultado(
        "CADASTRO NÃO CONCLUÍDO OU ENVIO NÃO CONFIRMADO\n\n" +
        "Motivo: " + erroValidacao.message + "\n\n" +
        "Se a conta foi criada parcialmente, não tente cadastrar novamente."
      );

    } finally {
      validacaoEmAndamento = false;
      botaoValidar.disabled = false;
      botaoValidar.textContent =
        "Cadastrar e enviar convite";
    }
  }
);

formulario.addEventListener(
  "reset",
  () => {
    if (validacaoEmAndamento) {
      return;
    }

    resultado.hidden = true;
    resultado.textContent = "";
  }
);
