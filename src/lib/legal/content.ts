import en from '../../../messages/en.json';
import ja from '../../../messages/ja.json';
import {APP_NAME} from '@/lib/brand';

export type LegalLocale = 'en' | 'ja';
export type LegalKind = 'privacy' | 'terms';
type Section = {title: string; paragraphs: string[]; links?: {label:string;href:string}[]};
type Document = {title: string; introduction: string; updated: string; sections: Section[]};
export const legalLocale = (value: string): LegalLocale => value === 'ja' ? 'ja' : 'en';
export const LEGAL_CONTACT_EMAIL = 'privacy@noexcusesfoodapp.tech';
// Operator details supplied by RT. Keep them in one place; nothing in brackets ships.
export const OPERATOR = {
  legalName: 'AI Insight Collective LLC',
  place: 'Delaware, United States',
} as const;
export const legalLanguageNames = {en: 'English', ja: '日本語'} as const;
export const legalLabels = {
  en: {contact: 'Privacy questions and account deletion requests', language: 'Language', privacy: 'Privacy Policy', terms: 'Terms of Service', home: 'Home', navigation: 'Privacy and terms', about: 'About us', whoRuns: 'Who runs this', contactPage: 'Contact', howItWorks: 'How it works', apiAndAgents: 'API and agents', agreementBefore: 'By joining, you agree to the ', agreementBetween: ' and acknowledge the ', agreementAfter: '.'},
  ja: {contact: 'プライバシーのお問い合わせ・アカウント削除のご依頼', language: '言語', privacy: 'プライバシーポリシー', terms: '利用規約', home: 'ホーム', navigation: 'プライバシーと利用規約', about: '私たちについて', whoRuns: '運営者', contactPage: 'お問い合わせ', howItWorks: 'しくみ', apiAndAgents: 'API とエージェント', agreementBefore: '登録することで、', agreementBetween: 'に同意し、', agreementAfter: 'を確認したものとします。'},
} satisfies Record<LegalLocale, Record<string, string>>;
// About us and Contact page text. The app description reuses messages about.description.
export const aboutPage: Record<LegalLocale, {title: string; description: string}> = {
  en: {title: legalLabels.en.about, description: en.about.description.replaceAll('__APP_NAME__', APP_NAME)},
  ja: {title: legalLabels.ja.about, description: ja.about.description.replaceAll('__APP_NAME__', APP_NAME)},
};
export const contactPage: Record<LegalLocale, {title: string}> = {
  en: {title: legalLabels.en.contactPage},
  ja: {title: legalLabels.ja.contactPage},
};

// Source-grounded policy copy. Review provenance and factual limits live in
// docs/legal/1593-privacy-terms-checklist.md, not in the person's signup flow.
export const legalDocuments: Record<LegalLocale, Record<LegalKind, Document>> = {
  en: {
    privacy: {
      title: 'Privacy Policy', introduction: `${APP_NAME} records meals and estimates their nutrition. This page describes the information used to provide that service and the controls available in the app.`, updated: 'Last updated: 17 December 2026',
      sections: [
        {title: 'What we do with your data', paragraphs: [
          'We don’t sell your data or share it with advertisers. We don’t use third-party advertising or analytics trackers. A share-link cookie can associate your account with the person whose link you used when signing up or signing in.',
          'Meal photos and text go to Meta’s Model API: SAM 3.1 and Muse Spark 1.3. Voice entries use Muse Voice Transcribe 1.0. The optional identification setting sends images and text to Muse Spark Open hosted by Baseten; other analysis steps still use Meta. While meal analysis runs on OpenAI, meal photos and text go to OpenAI’s API (GPT-5.4 mini) instead of Meta’s Model API.',
          'Meta’s Model API terms govern how it handles this content. Training use depends on the applicable service terms: some services allow content to be used for training. Meta may also retain content flagged for a possible policy violation. See its current terms and data commitments below.',
          'Baseten states that it does not use customer content to train models. Its retention rules depend on the product and configuration; this page does not promise zero retention for every provider record.',
          'OpenAI states that it does not use API content to train its models unless the customer opts in, which we have not. It can keep API inputs and outputs for up to 30 days to provide the service and identify abuse, or longer where the law requires it.',
          'Photos, meal records and account data are stored with Supabase. Deleted meals can be restored for 30 days before scheduled purge and photo cleanup. Model-call traces become eligible for deletion after 30 days, ordinary finished jobs after 14 days and failed jobs after 60 days. The exceptions and cleanup limits are explained below.',
          'There is currently no account-deletion button in the app. To request deletion, email privacy@noexcusesfoodapp.tech. Meal deletion is separate, and no immediate erasure of all backups or provider records is promised.',
        ], links: [
          {label:'Meta Model API terms',href:'https://dev.meta.ai/legal/terms-of-service'},
          {label:'Meta Model API data commitments',href:'https://dev.meta.ai/legal/commitments'},
          {label:'Baseten security practices',href:'https://www.baseten.co/security-practices/'},
          {label:'Baseten data processing agreement',href:'https://www.baseten.co/dpa/'},
          {label:'OpenAI API data controls',href:'https://developers.openai.com/api/docs/guides/your-data'},
          {label:'OpenAI enterprise privacy',href:'https://openai.com/enterprise-privacy/'},
        ]},
        {title: 'Information we use', paragraphs: [
          'Account information includes your email address, sign-in credentials, handle, optional display name, profile photo and language settings. Meal records include photos, captions, comments and corrections, foods, portions, nutrition estimates, leftovers, drinks, meal times and time zones. Saved meals and your feedback on estimates are also stored.',
          'If you record a medicine, vitamin or other supplement under Meds & vitamins, the app stores the name, amount, unit and time you enter. These entries are not sent for meal analysis, have no audience setting and are never shown to other people in the app, in a share link or through the API. They are deleted when your account is deleted.',
          'If you use the microphone, audio is sent for transcription. The resulting text is used in the field where you spoke. If you allow location access, the app can store a meal’s latitude, longitude and location accuracy. Microphone and location access depend on your browser permission.',
          'Social information includes follows, follow requests, audiences and share-link settings. Push notifications use a device subscription endpoint and encryption keys. Error records can include failure codes, upload size and type, job details and model request and response text. A freeze report you choose to send includes recent screen and camera events, browser information, app build and camera permission state.',
          'Cookies and browser storage keep your sign-in session, language, time zone, local drafts and cached app content. The share-link attribution cookie lasts up to 30 days; an attribution attached to your account is stored separately as account information. Hosting and delivery services also receive connection information needed to handle your requests, such as your IP address and browser headers.',
        ]},
        {title: 'Meal analysis and other service providers', paragraphs: [
          'Meta’s Model API processes meal images and text using SAM 3.1 and Muse Spark 1.3, and microphone audio using Muse Voice Transcribe 1.0. An optional identification setting uses Meta’s Muse Spark Open model hosted by Baseten; other analysis steps still use Meta. While meal analysis runs on OpenAI, OpenAI’s API (GPT-5.4 mini) processes meal images and text in place of Meta’s Model API; voice transcription still uses Meta. Which steps run depends on the kind of meal, corrections and enabled features.',
          'Food names and searches are looked up through USDA FoodData Central. Barcode searches can also use Open Food Facts. Supabase stores meal photos and records and provides sign-in. Vercel hosts the web app and server routes. Account confirmation and password-reset emails go through Supabase Auth’s configured email delivery service.',
          'If you enable push, delivery goes through your browser’s push provider, such as Apple, Google, Mozilla or Microsoft. Where enabled, hCaptcha handles the sign-in anti-abuse challenge.',
          'When you choose a sharing destination, such as Messages, WhatsApp, LINE, X or Facebook, the selected app receives the link or image you share. Its own service and recipients can retain that information.',
          'These services can process information outside your country. Storage locations, email delivery and AI processing locations depend on the service and deployment; this page does not promise that all processing stays in one country.',
        ]},
        {title: 'Who can see a meal', paragraphs: [
          'New accounts post to Everyone by default. Existing accounts keep their current audience setting. Everyone meals can be opened by people who are signed out as well as people using the app. Followers meals are visible to approved followers. Only me meals stay out of other people’s feeds. Check the audience on each meal before posting. Change it from the meal’s audience control, or change the default for future meals in Profile’s sharing settings. The settings also offer a separate choice to apply an audience to earlier meals.',
          'A share link is a separate way to give access: anyone holding an active link can open that meal without signing in. You can turn the link off; hiding your name changes the link’s displayed content. Making a meal’s audience more private does not turn off an active share link. To end access through that link, turn it off or replace it with a new link in the meal’s sharing controls. Deleting the meal ends that link permanently; restoring the meal does not restore the link. Turning off access cannot recall screenshots, downloaded images or copies already shared elsewhere.',
          en.privacyAdminVisibility,
          en.privacyOwnerAccess,
          'Administrators can access meal records, captions, processing activity and reports to operate the service and investigate problems. Only me is an audience control for other app users; it does not prevent operational access by administrators.',
        ]},
        {title: 'Deleting meals and retaining records', paragraphs: [
          'To delete a meal, open its menu and choose Delete, then Delete meal. It leaves the normal feed and its share link stops working. Profile → Recently deleted lets you restore it for 30 days. After that period, a scheduled purge deletes the meal’s database record and queues removal of its photos and derived images. Background cleanup can finish later; this is not an instant erasure of every copy.',
          'To delete a Meds & vitamins entry, open it and choose Delete entry. It is deleted at once and is not kept in Recently deleted.',
          'The database cleanup rules select model-call traces older than 30 days, ordinary finished jobs older than 14 days, failed jobs older than 60 days and scheduler-run details older than 7 days. Jobs needed to reproduce corrections, leftovers or an active meal can remain with that meal. Cleanup runs in bounded batches, so these ages are eligibility thresholds rather than guaranteed deletion deadlines.',
          'The app does not currently offer a whole-account deletion button. Deleting a meal is not the same as deleting your account. Separate diagnostic records, operational records, provider records and backups do not all follow the meal’s 30-day restore window; no fixed erasure deadline for all of them is promised here.',
        ]},
        {title: 'Your choices', paragraphs: [
          'You can edit meal details, change audiences and sharing, delete meals, choose a language, and manage microphone, location and notification permissions in your browser or device settings. Profile includes a report preview before you send a freeze report. Do not put passwords, medical records or other people’s private information in captions or reports.',
        ]},
      ],
    },
    terms: {
      title: 'Terms of Service', introduction: `These terms describe using ${APP_NAME} to record food, review nutrition estimates and share meals.`, updated: 'Last updated: 17 December 2026',
      sections: [
        {title: 'Using your account', paragraphs: ['Keep your sign-in details secure and use an account you are entitled to use. You are responsible for the content you submit and the audience or share link you choose. New accounts start with Everyone as their meal audience; existing accounts keep their setting. You can stop using the app at any time. Stopping use or signing out does not delete stored meals or the account.']},
        {title: 'Nutrition estimates', paragraphs: ['Food identification, portions and nutrition numbers are estimates and can be incomplete or wrong. Review and correct the foods and amounts before relying on them. Missing information is not a measured zero.', 'The app does not provide medical advice, diagnosis or treatment. Do not use an estimate to make medication, allergy or other medical decisions. Consult a qualified health professional for medical or dietary needs.', 'Meds & vitamins entries record only what you type. The app does not check a name, dose or time, does not remind you and does not warn about interactions.']},
        {title: 'Content and sharing', paragraphs: ['Submit only content you have permission to use. Do not upload unlawful content, harass others, impersonate someone, expose private information without permission, or attempt to access another person’s account or private meals.', 'Do not interfere with the service, bypass access controls or abuse automated requests. Your photos and text are processed to provide the app’s recording, analysis and sharing features as described in the privacy policy. Share only what you intend others to see; recipients can keep their own copies.']},
        {title: 'Availability and account access', paragraphs: ['Features and providers can change, and processing or delivery can fail. The app may limit requests or restrict or terminate account access to protect the service and respond to misuse. These terms do not promise uninterrupted availability, a particular nutrition result, or that losing access automatically deletes stored data.']},
        {title: 'Deleting content', paragraphs: ['Use a meal’s menu to delete it. Recently deleted offers a 30-day restore period, followed by scheduled purge and photo cleanup. Account deletion, diagnostic records and backups have different handling; see the privacy policy.']},
      ],
    },
  },
  ja: {
    privacy: {
      title: 'プライバシーポリシー', introduction: `${APP_NAME}は食事を記録し、栄養を推定するアプリです。このページでは、サービスに使用する情報とアプリ内の設定について説明します。`, updated: '最終更新：2026年12月17日',
      sections: [
        {title: 'データの取り扱いについて', paragraphs: [
          'データを販売したり、広告主と共有したりしません。第三者の広告・アクセス解析用トラッカーは使用していません。登録・ログイン時に、共有リンクのCookieから、そのリンクを共有した人をアカウントに関連付けることがあります。',
          '食事の写真とテキストは、MetaのModel APIに送信し、SAM 3.1とMuse Spark 1.3で処理します。音声入力にはMuse Voice Transcribe 1.0を使用します。任意の食品識別設定では、BasetenがホストするMuse Spark Openに画像とテキストを送信し、その他の分析工程には引き続きMetaを使用します。食事の分析をOpenAIに切り替えている間は、食事の写真とテキストをMetaのModel APIではなくOpenAIのAPI(GPT-5.4 mini)に送信します。',
          'これらの内容の取り扱いには、MetaのModel APIの利用規約が適用されます。学習への利用はサービスの条件によって異なり、一部のサービスでは内容を学習に使用することが認められています。また、規約違反の可能性があると判定された内容をMetaが保持することがあります。下記の現在の利用規約とデータの取り扱いをご確認ください。',
          'Basetenは、顧客のコンテンツをモデルの学習に使用しないとしています。保存の扱いは製品や設定によって異なります。このページは、提供者のすべての記録が保存されないことを保証するものではありません。',
          'OpenAIは、顧客が同意しない限りAPIの内容をモデルの学習に使用しないとしています。当社は同意していません。OpenAIは、サービスの提供と不正利用の検出のため、APIの入力と出力を最大30日間保持することがあり、法律で必要な場合はそれ以上保持することがあります。',
          '写真、食事の記録、アカウント情報はSupabaseに保存します。削除した食事は30日間復元でき、その後、定期処理でデータと写真を削除します。モデル呼び出しの記録は30日、通常の完了した処理は14日、失敗した処理は60日を過ぎると削除対象になります。例外や削除処理の制限は下記で説明します。',
          '現在、アプリ内にはアカウントを削除するボタンはありません。削除をご希望の場合は、privacy@noexcusesfoodapp.techにメールしてください。食事の削除とは別の手続きです。バックアップや提供者の記録まですべて即時に消去されることは保証していません。',
        ], links: [
          {label:'Meta Model APIの利用規約',href:'https://dev.meta.ai/legal/terms-of-service'},
          {label:'Meta Model APIのデータの取り扱い',href:'https://dev.meta.ai/legal/commitments'},
          {label:'Basetenのセキュリティ方針',href:'https://www.baseten.co/security-practices/'},
          {label:'Basetenのデータ処理契約',href:'https://www.baseten.co/dpa/'},
          {label:'OpenAI APIのデータの取り扱い',href:'https://developers.openai.com/api/docs/guides/your-data'},
          {label:'OpenAIのエンタープライズ向けプライバシー',href:'https://openai.com/enterprise-privacy/'},
        ]},
        {title: '使用する情報', paragraphs: [
          'アカウント情報には、メールアドレス、ログイン認証情報、ハンドル、任意の表示名、プロフィール写真、言語設定が含まれます。食事には、写真、説明文、コメントと修正、食品、分量、栄養の推定値、食べ残し、飲み物、食事の日時とタイムゾーンが記録されます。保存した食事や推定値への評価も保存されます。',
          '「薬・サプリ」で薬、ビタミン、その他のサプリメントを記録すると、入力した名前、量、単位、時間を保存します。これらの記録は食事の分析には送信されず、公開範囲の設定はなく、アプリ内、共有リンク、APIのいずれでも他の人に表示されません。アカウントを削除すると、これらの記録も削除されます。',
          'マイクを使用すると、音声が文字起こしのために送信され、そのテキストが入力欄に使用されます。位置情報を許可した場合は、食事の緯度、経度、位置の精度を保存することがあります。マイクと位置情報の使用にはブラウザーの許可が必要です。',
          '交流に関する情報には、フォロー、フォローリクエスト、公開範囲、共有リンクの設定が含まれます。プッシュ通知には端末の購読先と暗号鍵を使用します。エラー記録には、エラーコード、アップロードのサイズと種類、処理の詳細、モデルへのリクエストと応答のテキストが含まれることがあります。送信を選んだフリーズ報告には、最近の画面とカメラの操作、ブラウザー情報、アプリのビルド、カメラの許可状態が含まれます。',
          'Cookieとブラウザーの保存領域は、ログイン状態、言語、タイムゾーン、下書き、キャッシュに使用します。共有リンク用Cookieの有効期間は最大30日です。アカウントに関連付けた共有元の記録は、Cookieとは別のアカウント情報として保存します。ホスティングや配信のサービスには、リクエストの処理に必要なIPアドレスやブラウザーのヘッダーなどの接続情報も送られます。',
        ]},
        {title: '分析とサービス提供者', paragraphs: [
          'MetaのModel APIは、SAM 3.1とMuse Spark 1.3で食事の画像やテキストを、Muse Voice Transcribe 1.0で音声を処理します。任意の食品識別設定では、BasetenがホストするMetaのMuse Spark Openを使用します。その場合も他の分析工程にはMetaを使用します。食事の分析をOpenAIに切り替えている間は、MetaのModel APIに代わってOpenAIのAPI(GPT-5.4 mini)が食事の画像やテキストを処理します。音声の文字起こしには引き続きMetaを使用します。実行する工程は、食事の種類、修正、使用する機能によって異なります。',
          '食品名や検索語はUSDA FoodData Centralで検索します。バーコード検索にはOpen Food Factsも使用することがあります。Supabaseは食事の写真と記録を保存し、ログイン機能を提供します。Vercelはウェブアプリとサーバー処理をホストします。確認メールやパスワード再設定メールは、Supabase Authに設定されたメール配信サービスを通じて送信します。',
          'プッシュ通知を有効にした場合は、Apple、Google、Mozilla、Microsoftなど、ブラウザーの通知配信サービスを通じて通知します。設定されている場合、ログイン時の不正利用防止にhCaptchaを使用します。',
          'メッセージ、WhatsApp、LINE、X、Facebookなどの共有先を選択すると、共有するリンクや画像が選択したアプリに渡されます。そのサービスや受信者が情報を保持することがあります。',
          'これらのサービスは、お住まいの国外で情報を処理することがあります。保存先、メール配信先、AIの処理場所はサービスや運用設定によって異なり、すべての処理を一つの国に限定するものではありません。',
        ]},
        {title: '食事を見ることができる人', paragraphs: [
          '新しいアカウントでは、食事の公開範囲の初期設定は「全員」です。既存のアカウントの設定は変わりません。「全員」の食事は、ログインしていない人も見ることができます。「フォロワー」は承認済みのフォロワーに公開されます。「自分のみ」の食事は、他の人のフィードには表示されません。投稿前に食事の公開範囲を確認してください。食事の公開範囲の操作から変更でき、プロフィールの共有設定で今後の食事の初期設定も変更できます。過去の食事にも適用する操作は別に選択できます。',
          '共有リンクは、公開範囲とは別に食事へのアクセスを許可します。有効なリンクを持つ人は、ログインせずにその食事を見ることができます。リンクを無効にすることも、名前の表示をオフにすることもできます。食事の公開範囲を狭めても、有効な共有リンクは無効になりません。そのリンクによるアクセスを止めるには、食事の共有設定でリンクをオフにするか、新しいリンクに置き換えてください。食事を削除すると、そのリンクは永久に無効になります。食事を復元しても、リンクは復元されません。ただし、すでに撮られたスクリーンショットや保存・共有されたコピーは回収できません。',
          ja.privacyAdminVisibility,
          ja.privacyOwnerAccess,
          '管理者は、サービスの運用や問題の調査のために、食事、説明文、処理の記録、報告を見ることができます。「自分のみ」は他の利用者に対する公開範囲であり、運用する管理者によるアクセスを防ぐ設定ではありません。',
        ]},
        {title: '食事の削除と記録の保存', paragraphs: [
          '食事のメニューで「削除」、続けて「食事を削除」を選ぶと、通常のフィードから消え、共有リンクも使えなくなります。プロフィールの「最近削除した投稿」から30日間は復元できます。その後、定期処理で食事のデータを削除し、写真や派生画像の削除を順次実行します。バックグラウンドでの処理には時間がかかることがあり、すべてのコピーが即時に消えるわけではありません。',
          '「薬・サプリ」の記録を削除するには、記録を開いて「記録を削除」を選びます。記録はすぐに削除され、「最近削除した投稿」には保存されません。',
          'データベースの削除規則では、モデル呼び出しの記録は30日、通常の完了した処理は14日、失敗した処理は60日、定期処理の実行詳細は7日を過ぎると削除対象になります。修正、食べ残し、実行中の食事に必要な処理の情報は、その食事とともに残ることがあります。少量ずつ削除するため、この日数は削除対象になる時期であり、削除完了の期限ではありません。',
          '現在、アプリ内にはアカウント全体を削除するボタンはありません。食事の削除はアカウントの削除とは異なります。診断情報、運用記録、提供者が保持する記録、バックアップのすべてが食事と同じ30日の復元期間に従うわけではなく、すべての消去に共通する期限は保証していません。',
        ]},
        {title: '変更できる設定', paragraphs: ['食事の内容や公開範囲を変更し、共有リンクを管理し、食事を削除し、言語を選択できます。マイク、位置情報、通知の許可はブラウザーや端末で管理できます。プロフィールでは、フリーズ報告を送信する前に内容を確認できます。説明文や報告に、パスワード、医療記録、他の人の個人情報を書かないでください。']},
      ],
    },
    terms: {
      title: '利用規約', introduction: `この規約は、${APP_NAME}で食事を記録し、栄養の推定値を確認し、食事を共有する際の利用について説明します。`, updated: '最終更新：2026年12月17日',
      sections: [
        {title: 'アカウントの利用', paragraphs: ['ご自身が利用する権限を持つアカウントを使用し、ログイン情報を安全に管理してください。投稿する内容と選択する公開範囲、共有リンクは、ご自身で確認してください。新しいアカウントの食事の初期公開範囲は「全員」です。既存のアカウントの設定は変わりません。利用はいつでも中止できますが、利用の中止やログアウトだけでは、食事やアカウントは削除されません。']},
        {title: '栄養の推定値', paragraphs: ['食品の識別、分量、栄養の数値は推定であり、不完全または誤っていることがあります。利用する前に食品や分量を確認し、必要に応じて修正してください。情報がないことは、測定値がゼロであることを意味しません。', '本アプリは医療上の助言、診断、治療を提供しません。薬の使用、アレルギーなどの医療上の判断に推定値を使用しないでください。医療や食事に関する必要事項は、適切な資格を持つ専門家に相談してください。', '「薬・サプリ」の記録は、入力された内容をそのまま保存するものです。本アプリは名前、用量、時間を確認せず、通知や飲み合わせの警告も行いません。']},
        {title: '投稿と共有', paragraphs: ['使用する権限のある内容だけを投稿してください。違法な内容の投稿、嫌がらせ、なりすまし、許可のない個人情報の公開、他の人のアカウントや非公開の食事への不正アクセスは禁止します。', 'サービスの妨害、アクセス制御の回避、自動リクエストの濫用をしないでください。写真やテキストは、プライバシーポリシーに説明する記録、分析、共有の機能に使用します。他の人に見せたい内容だけを共有してください。受け取った人がコピーを保持することがあります。']},
        {title: 'サービスとアカウントへのアクセス', paragraphs: ['機能や提供者は変わることがあり、処理や配信が失敗することもあります。サービスの保護や不正利用への対応のため、リクエストを制限したり、アカウントへのアクセスを制限または停止したりすることがあります。継続的な利用可能性、特定の栄養結果、アクセスを失った際の自動的なデータ削除を保証するものではありません。']},
        {title: '内容の削除', paragraphs: ['食事のメニューから削除できます。30日間の復元期間の後、定期処理によるデータ削除と写真の削除が行われます。アカウントの削除、診断記録、バックアップの扱いは異なります。プライバシーポリシーを確認してください。']},
      ],
    },
  },
};
