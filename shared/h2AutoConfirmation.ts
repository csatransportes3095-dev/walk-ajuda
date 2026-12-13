import { z } from "zod";

/** Gabarito aprovado: textos editáveis; navegação, contadores e permissões são do servidor. */
export const H2_AUTO_CONFIRMATION_DEFAULTS = {
  "identificationWelcome": "⚡ *H2 COLOMBIANO* 🇨🇴\n\n👋 Seja bem-vindo!\n\n📋 *VOCÊ JÁ É NOSSO CLIENTE?*\n\n1️⃣ *SIM*\n\n2️⃣ *NÃO*\n\n💰 3 — Minhas indicações.\n\n⌨️ Digite a opção desejada.",
  "existingCustomerPrompt": "✅ *JÁ SOU CLIENTE*\n\n📱 Informe seu telefone cadastrado com DDD.\n\n🔢 Digite os 11 números.\n\n🔙 *0* para voltar.\n\n🏠 *MENU* para início.",
  "indicatorChoice": "🆕 *NOVO CLIENTE*\n\n🤝 *VOCÊ POSSUI UM INDICADOR?*\n\n1️⃣ *SIM*\n\n2️⃣ *NÃO*\n\n🔙 *0* para voltar.\n\n🏠 *MENU* para início.",
  "newCustomerPrompt": "🤝 *VALIDAÇÃO DO INDICADOR*\n\n📱 Informe o telefone com DDD da pessoa que indicou você.\n\n🔢 Digite os 11 números.\n\n🔙 *0* para voltar.\n\n🏠 *MENU* para início.",
  "phonePrompt": "💰 *MINHAS INDICAÇÕES*\n\n🔐 Precisamos confirmar sua identidade.\n\n📱 Informe seu próprio telefone cadastrado com DDD.\n\n🔙 *0* para voltar.\n\n🏠 *MENU* para início.",
  "phoneInvalid": "⚠️ *TELEFONE INVÁLIDO*\n\n📱 Informe seu celular com DDD.\n\n🔢 O telefone deve conter 11 números.",
  "phoneNotFound": "⚠️ *CADASTRO NÃO VALIDADO*\n\nNão foi possível confirmar seu cadastro.\n\n📱 Confira o telefone e o DDD informado.",
  "referrerPhoneInvalid": "⚠️ *TELEFONE DO INDICADOR INVÁLIDO*\n\n📱 Informe o celular da pessoa que indicou você.\n\n🔢 Digite os 11 números com DDD.",
  "referrerNotFound": "🚫 *INDICADOR NÃO VALIDADO*\n\nNão foi possível confirmar o indicador informado.\n\n📱 Confira o telefone com a pessoa que indicou você.",
  "referralsPhoneInvalid": "⚠️ *MINHAS INDICAÇÕES*\n\nO telefone informado está fora do formato correto.\n\n📱 Digite seu próprio celular cadastrado com DDD.",
  "referralsPhoneNotFound": "🚫 *CONSULTA NÃO VALIDADA*\n\nNão foi possível confirmar seu acesso às indicações.\n\n📱 Confira seu telefone cadastrado.",
  "noIndicatorMessage": "🔐 *INDICADOR OBRIGATÓRIO*\n\nPara iniciar seu primeiro cadastro, é necessário possuir um indicador válido.\n\n👨‍💻 Digite *ATENDENTE* caso precise de orientação.\n\n🔙 *0* para voltar.\n\n🏠 *MENU* para início.",
  "codeSent": "🔐 *CONFIRMAÇÃO DE SEGURANÇA*\n\n📧 Código enviado ao seu e-mail cadastrado.\n\n📲 Envio pelo WhatsApp em processamento.\n\n⚠️ *VERIFIQUE TAMBÉM A PASTA DE SPAM.*\n\n🔢 Digite o código de 6 números.\n\n⏳ Validade de 10 minutos.\n\n🔙 *0* para voltar.",
  "codePrompt": "🔐 *AGUARDANDO CONFIRMAÇÃO*\n\n🔢 Informe o código de 6 números.\n\n📧 Confira seu e-mail cadastrado e a pasta de spam.\n\n🔙 *0* para voltar.\n\n🏠 *MENU* para início.",
  "codeInvalid": "❌ *CÓDIGO INCORRETO*\n\nConfira os 6 números do último código recebido.\n\n🔢 Digite novamente.\n\n🔙 *0* para voltar.",
  "codeResendWait": "⏳ *AGUARDE UM MOMENTO*\n\nPor segurança, aguarde o intervalo de 1 minuto entre as solicitações de código.\n\n📧 Enquanto isso, confira seu e-mail e a pasta de spam.",
  "codeRateLimit": "🔒 *LIMITE DE SEGURANÇA ATINGIDO*\n\nVocê atingiu o limite de tentativas permitido.\n\n⏳ Aguarde a liberação de uma nova solicitação.\n\n👨‍💻 Digite *ATENDENTE* se precisar de ajuda.",
  "codeRequestWait": "⏳ *SOLICITAÇÃO EM PROCESSAMENTO*\n\nEstamos processando sua solicitação.\n\nPor favor, aguarde antes de tentar novamente.",
  "codeSendFailed": "⚠️ *NÃO FOI POSSÍVEL ENVIAR O CÓDIGO*\n\nOcorreu uma dificuldade no envio.\n\n🔄 Digite *REENVIAR* quando uma nova solicitação estiver disponível.\n\n🔙 *0* para voltar.\n\n👨‍💻 *ATENDENTE* para ajuda.",
  "customerProfileUpdate": "📝 *ATUALIZAÇÃO CADASTRAL*\n\nExistem informações pendentes no seu cadastro.\n\n🌐 Atualize seus dados pelo site:\n\nhttps://h2colombiano.com/login\n\n✅ Após concluir, retorne ao atendimento.\n\n🏠 *MENU* para início.",
  "customerAccessNotConfirmed": "🚫 *ACESSO NÃO CONFIRMADO*\n\nNão foi possível validar seu acesso.\n\n📱 Confira os dados informados.\n\n👨‍💻 Digite *ATENDENTE* caso o problema continue.\n\n🏠 *MENU* para início.",
  "referrerRateLimit": "🔒 *LIMITE DE CONSULTAS ATINGIDO*\n\nForam realizadas muitas solicitações de validação do indicador.\n\n⏳ Aguarde e tente novamente mais tarde.\n\n👨‍💻 Digite *ATENDENTE* para ajuda.",
  "referralHumanHelp": "👨‍💻 *ATENDIMENTO HUMANO*\n\n✅ Sua solicitação de atendimento foi recebida. O robô será pausado nesta conversa.\n\n🕐 Horário de atendimento:\n\n*11H ÀS 23H*\n\n💬 Aguarde o retorno da nossa equipe aqui na conversa.\n\n🏠 Após a liberação da pausa, digite *MENU* para início.",
  "codeNotReceived": "📧 *NÃO RECEBEU SEU CÓDIGO?*\n\nConfira seu e-mail cadastrado.\n\n⚠️ *VERIFIQUE TAMBÉM A PASTA DE SPAM.*\n\n🔄 Digite *REENVIAR* para solicitar outro código, respeitando o intervalo de segurança.\n\n👨‍💻 *ATENDENTE* para ajuda.",
  "codeExpired": "⏰ *CÓDIGO EXPIRADO*\n\nO prazo de validade do código terminou.\n\n🔄 Digite *REENVIAR* para solicitar um novo código.\n\n🔙 *0* para voltar.",
  "customerConfirmed": "✅ *ACESSO CONFIRMADO*\n\n🔐 Sua identidade foi validada com sucesso.\n\n💬 Agora me informe como podemos ajudar você.",
  "indicatorConfirmed": "✅ *INDICADOR VALIDADO*\n\n🤝 Seu indicador foi confirmado com sucesso.\n\n💬 Agora podemos continuar seu atendimento como novo cliente.",
  "suspended": "⛔ *ATENDIMENTO SUSPENSO*\n\n🔒 Por segurança, seu atendimento automático foi suspenso.\n\n👨‍💻 Aguarde a liberação pela nossa equipe.",
  "emailOnlyCodeSent": "📧 *CÓDIGO ENVIADO POR E-MAIL*\n\nO envio pelo WhatsApp está indisponível no momento.\n\n⚠️ *VERIFIQUE TAMBÉM A PASTA DE SPAM.*\n\n🔢 Digite o código de 6 números recebido no e-mail.\n\n⏳ Validade de 10 minutos."
} as const;

export const H2_AUTO_CONFIRMATION_GROUPS = [
  {
    "id": "inicio",
    "title": "Boas-vindas e identificação",
    "description": "Estas mensagens são enviadas pelo servidor antes do fluxo de atendimento.",
    "fields": [
      {
        "key": "identificationWelcome",
        "label": "Mensagem inicial por conversa",
        "help": "SIM/1 = cliente; NÃO/2 = novo cliente; 3 = minhas indicações."
      },
      {
        "key": "existingCustomerPrompt",
        "label": "Já sou cliente: solicitar telefone",
        "help": ""
      },
      {
        "key": "indicatorChoice",
        "label": "Novo cliente: você possui um indicador? (SIM/NÃO)",
        "help": "Aceita SIM/1 e NÃO/2 somente nesta pergunta."
      },
      {
        "key": "newCustomerPrompt",
        "label": "Novo cliente com indicador: solicitar telefone",
        "help": ""
      },
      {
        "key": "phonePrompt",
        "label": "Minhas indicações: solicitar telefone",
        "help": ""
      }
    ]
  },
  {
    "id": "validacao",
    "title": "Confirmações e erros de telefone",
    "description": "O contador real e os comandos são acrescentados automaticamente. Não escreva números de tentativas manualmente.",
    "fields": [
      {
        "key": "phoneInvalid",
        "label": "Telefone do cliente em formato inválido",
        "help": "O contador de 3 tentativas e os comandos 0/MENU são gerados pelo sistema."
      },
      {
        "key": "phoneNotFound",
        "label": "Cadastro não confirmado",
        "help": "O contador de 3 tentativas e os comandos 0/MENU são gerados pelo sistema."
      },
      {
        "key": "referrerPhoneInvalid",
        "label": "Telefone do indicador em formato inválido",
        "help": "O contador de 3 tentativas e os comandos 0/MENU são gerados pelo sistema."
      },
      {
        "key": "referrerNotFound",
        "label": "Indicador não validado",
        "help": "O contador de 3 tentativas e os comandos 0/MENU são gerados pelo sistema."
      },
      {
        "key": "referralsPhoneInvalid",
        "label": "Telefone para consultar indicações inválido",
        "help": "O contador de 3 tentativas e os comandos 0/MENU são gerados pelo sistema."
      },
      {
        "key": "referralsPhoneNotFound",
        "label": "Cadastro de indicações não confirmado",
        "help": "O contador de 3 tentativas e os comandos 0/MENU são gerados pelo sistema."
      },
      {
        "key": "noIndicatorMessage",
        "label": "Cliente informa que não tem indicador",
        "help": ""
      },
      {
        "key": "suspended",
        "label": "Atendimento suspenso após 3 falhas",
        "help": "Contador automático; não oferece comandos para retirar bloqueios."
      }
    ]
  },
  {
    "id": "email",
    "title": "Confirmação de e-mail e código",
    "description": "O código de 6 dígitos, validade, envio e limite de tentativas não são alterados por estes textos.",
    "fields": [
      {
        "key": "codeSent",
        "label": "Código enviado: e-mail aceito e WhatsApp em processamento",
        "help": ""
      },
      {
        "key": "codePrompt",
        "label": "Pedir código com 6 números",
        "help": ""
      },
      {
        "key": "codeInvalid",
        "label": "Código incorreto",
        "help": ""
      },
      {
        "key": "codeResendWait",
        "label": "Aguardar para pedir outro código",
        "help": ""
      },
      {
        "key": "codeRateLimit",
        "label": "Limite de tentativas de código/telefone",
        "help": ""
      },
      {
        "key": "codeRequestWait",
        "label": "Código ainda sendo processado",
        "help": ""
      },
      {
        "key": "codeSendFailed",
        "label": "Não foi possível enviar o código",
        "help": ""
      },
      {
        "key": "codeNotReceived",
        "label": "Cliente não recebeu o código",
        "help": "REENVIAR mantém o intervalo e os limites atuais."
      },
      {
        "key": "codeExpired",
        "label": "Código expirado",
        "help": "Não confundir com código incorreto."
      },
      {
        "key": "emailOnlyCodeSent",
        "label": "Código enviado somente por e-mail",
        "help": "Somente quando a fila de WhatsApp não aceita o envio."
      }
    ]
  },
  {
    "id": "outros",
    "title": "Cadastro e atendimento",
    "description": "Mensagens de situações especiais, sem alterar validações ou permissões.",
    "fields": [
      {
        "key": "customerProfileUpdate",
        "label": "Cadastro incompleto — atualizar dados",
        "help": ""
      },
      {
        "key": "customerAccessNotConfirmed",
        "label": "Acesso do cliente não confirmado",
        "help": ""
      },
      {
        "key": "referrerRateLimit",
        "label": "Muitas tentativas de indicar",
        "help": ""
      },
      {
        "key": "referralHumanHelp",
        "label": "Atendimento humano — ATENDENTE",
        "help": "Aciona a pausa de atendimento existente no APK; MENU só retorna depois que a pausa é liberada. Não promete prazo nem abertura de chamado externo."
      },
      {
        "key": "customerConfirmed",
        "label": "Acesso confirmado após validação",
        "help": "Somente após autenticação válida; a consulta de indicações mantém o resultado protegido."
      },
      {
        "key": "indicatorConfirmed",
        "label": "Indicador confirmado",
        "help": "Somente após validar um indicador autorizado."
      }
    ]
  }
] as const;

export const h2AutoConfirmationSchema = z.object({
  identificationWelcome: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.identificationWelcome),
  existingCustomerPrompt: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.existingCustomerPrompt),
  indicatorChoice: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.indicatorChoice),
  newCustomerPrompt: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.newCustomerPrompt),
  phonePrompt: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.phonePrompt),
  phoneInvalid: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.phoneInvalid),
  phoneNotFound: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.phoneNotFound),
  referrerPhoneInvalid: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.referrerPhoneInvalid),
  referrerNotFound: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.referrerNotFound),
  referralsPhoneInvalid: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.referralsPhoneInvalid),
  referralsPhoneNotFound: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.referralsPhoneNotFound),
  noIndicatorMessage: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.noIndicatorMessage),
  codeSent: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.codeSent),
  codePrompt: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.codePrompt),
  codeInvalid: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.codeInvalid),
  codeResendWait: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.codeResendWait),
  codeRateLimit: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.codeRateLimit),
  codeRequestWait: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.codeRequestWait),
  codeSendFailed: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.codeSendFailed),
  customerProfileUpdate: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.customerProfileUpdate),
  customerAccessNotConfirmed: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.customerAccessNotConfirmed),
  referrerRateLimit: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.referrerRateLimit),
  referralHumanHelp: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.referralHumanHelp),
  codeNotReceived: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.codeNotReceived),
  codeExpired: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.codeExpired),
  customerConfirmed: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.customerConfirmed),
  indicatorConfirmed: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.indicatorConfirmed),
  suspended: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.suspended),
  emailOnlyCodeSent: z.string().trim().min(1).max(2000).default(H2_AUTO_CONFIRMATION_DEFAULTS.emailOnlyCodeSent),
});
export type H2AutoConfirmation = z.infer<typeof h2AutoConfirmationSchema>;
export type H2AutoConfirmationKey = keyof H2AutoConfirmation;
