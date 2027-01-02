// Texts only Peepshow has. Rows are [ru, zh, ja, es, pt], as in i18n.onboarding.ts.
// The sentence that names its origin stays in English: LICENSE section 6 gives the wording.
const ROWS: Record<string, readonly [string, string, string, string, string]> = {
  'This build sends none. Diagnostics stay in a log on this computer.': [
    'Эта сборка ничего не отправляет. Диагностика остаётся в журнале на этом компьютере.',
    '此版本不会发送任何统计数据。诊断信息只保存在本机的日志中。',
    'このビルドは何も送信しません。診断情報はこのコンピューター上のログに残ります。',
    'Esta versión no envía ninguna. Los diagnósticos se quedan en un registro en este ordenador.',
    'Esta versão não envia nenhuma. Os diagnósticos ficam em um registro neste computador.',
  ],
  'Not set up in this build. Add a calendar link instead.': [
    'В этой сборке не настроено. Добавьте календарь по ссылке.',
    '此版本未配置该登录方式。请改为添加日历链接。',
    'このビルドでは設定されていません。代わりにカレンダーのリンクを追加してください。',
    'No está configurado en esta versión. Añade un enlace de calendario en su lugar.',
    'Não está configurado nesta versão. Adicione um link de calendário.',
  ],
  'Run generated code on this computer against test cases, and self-correct. The code can reach your files and the network.': [
    'Запускает сгенерированный код на этом компьютере, проверяет его на тестах и исправляет ошибки. Код имеет доступ к вашим файлам и сети.',
    '在本机上用测试用例运行生成的代码并自动修正。这些代码可以访问您的文件和网络。',
    '生成されたコードをこのコンピューター上でテストケースに対して実行し、自動で修正します。コードはファイルとネットワークにアクセスできます。',
    'Ejecuta en este ordenador el código generado con casos de prueba y se corrige solo. El código puede acceder a tus archivos y a la red.',
    'Executa neste computador o código gerado com casos de teste e se corrige sozinho. O código pode acessar seus arquivos e a rede.',
  ],
  'Starts the companion with Natively and hands it the keys of the AI providers you approved. It is a program of its own, outside the network policy.': [
    'Запускает Companion вместе с Natively и передаёт ему ключи AI-провайдеров, которые вы разрешили. Это отдельная программа, и сетевая политика на неё не распространяется.',
    '随 Natively 启动 Companion，并把您已批准的 AI 提供商的密钥交给它。它是独立的程序，不受网络策略约束。',
    'Natively とともに Companion を起動し、許可した AI プロバイダーのキーを渡します。独立したプログラムのため、ネットワークポリシーの対象外です。',
    'Inicia Companion con Natively y le entrega las claves de los proveedores de IA que aprobaste. Es un programa aparte, fuera de la política de red.',
    'Inicia o Companion junto com o Natively e entrega a ele as chaves dos provedores de IA que você aprovou. É um programa à parte, fora da política de rede.',
  ],
  // electron/main.ts checkForUpdates
  'Peepshow does not update itself: an official update would replace it with Natively. For a newer version, pull the source and build it again.': [
    'Peepshow не обновляется сам: официальное обновление заменило бы его на Natively. Чтобы получить новую версию, загрузите исходный код и соберите его заново.',
    'Peepshow 不会自动更新：官方更新会用 Natively 取代它。如需新版本，请拉取源代码并重新构建。',
    'Peepshow は自動では更新されません。公式の更新を入れると Natively に置き換わるためです。新しいバージョンにするには、ソースを取得してビルドし直してください。',
    'Peepshow no se actualiza solo: una actualización oficial lo sustituiría por Natively. Para una versión más reciente, descarga el código fuente y compílalo de nuevo.',
    'O Peepshow não se atualiza sozinho: uma atualização oficial o substituiria pelo Natively. Para uma versão mais nova, baixe o código-fonte e compile de novo.',
  ],
};

function column(i: 0 | 1 | 2 | 3 | 4): Record<string, string> {
  return Object.fromEntries(Object.entries(ROWS).map(([en, row]) => [en, row[i]]));
}

export const PEEPSHOW_RU = column(0);
export const PEEPSHOW_ZH = column(1);
export const PEEPSHOW_JA = column(2);
export const PEEPSHOW_ES = column(3);
export const PEEPSHOW_PT = column(4);
